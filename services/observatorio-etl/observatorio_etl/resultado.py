"""Lo que produce un adaptador: valores en formato largo, incidencias y bitácora.

Las reglas estadísticas comunes viven aquí para que ningún adaptador las olvide:
- agregación consistente parroquia → cantón → provincia (las sumas cuadran por
  construcción, porque se calculan desde las mismas filas);
- totales anuales desde series mensuales solo con el año completo; si faltan
  meses, el total se marca 'aceptable' y dice cuántos meses tiene;
- supresión de celdas de 1 a 4 casos en indicadores sensibles al desagregar;
- calidad 'baja' para tasas calculadas con menos de 20 casos.
"""
from __future__ import annotations

import json
import math
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date
from typing import Callable, Iterable

import pandas as pd

from . import territorio as T
from .periodos import Periodo
from .texto import norm

MIN_CASOS_PUBLICABLES = 5     # 1 a 4 casos en indicadores sensibles → suprimido
MIN_CASOS_ESTABLE = 20        # tasas con menos casos → calidad 'baja'
MAX_SIN_FECHA = 0.05          # más filas sin fecha legible → la carga queda con error

NIVEL_TERRITORIO = {T.PAIS: "pais", T.PROVINCIA: "provincia"}
NIVEL_TERRITORIO.update({c: "canton" for c in T.CANTONES})
NIVEL_TERRITORIO.update({p: "parroquia" for p in T.PARROQUIAS})


def clave_desagregacion(desag: dict | None) -> str:
    if not desag:
        return ""
    return "|".join(f"{k}={desag[k]}" for k in sorted(desag))


@dataclass
class Valor:
    indicador: str
    territorio: str
    periodo: Periodo
    valor: float | None
    numerador: float | None = None
    denominador: float | None = None
    n_casos: int | None = None
    desag: dict = field(default_factory=dict)
    calidad: str = "buena"
    nota: str | None = None

    @property
    def clave(self) -> tuple:
        return (self.indicador, self.territorio, self.periodo.tipo, self.periodo.inicio, self.periodo.fin,
                clave_desagregacion(self.desag))


@dataclass
class Incidencia:
    severidad: str  # error | advertencia | info
    regla: str
    mensaje: str
    filas: int = 0
    ejemplos: list = field(default_factory=list)


class Resultado:
    def __init__(self, fuente: str):
        self.fuente = fuente
        self.valores: dict[tuple, Valor] = {}
        self.incidencias: list[Incidencia] = []
        self.filas_leidas = 0
        self.filas_validas = 0
        self.version_esquema: str | None = None
        self._descartes: Counter = Counter()
        self._descartes_cerrados: Counter = Counter()
        self._ejemplos: dict[str, list] = defaultdict(list)
        self._mensajes_descarte: dict[str, tuple[str, str]] = {}
        self.meta: dict = {}

    # ── incidencias ────────────────────────────────────────────────────────
    def error(self, regla: str, mensaje: str, filas: int = 0, ejemplos: Iterable = ()) -> None:
        self.incidencias.append(Incidencia("error", regla, mensaje, filas, list(ejemplos)[:5]))

    def advertencia(self, regla: str, mensaje: str, filas: int = 0, ejemplos: Iterable = ()) -> None:
        self.incidencias.append(Incidencia("advertencia", regla, mensaje, filas, list(ejemplos)[:5]))

    def info(self, regla: str, mensaje: str, filas: int = 0, ejemplos: Iterable = ()) -> None:
        self.incidencias.append(Incidencia("info", regla, mensaje, filas, list(ejemplos)[:5]))

    def no_aplica(self, mensaje: str) -> None:
        """El archivo es de la fuente pero no tiene datos que correspondan a Galápagos o no son
        datos (ficha de metadatos, ICO de GAD provinciales): la carga se rechaza con este motivo
        en vez de quedar «con errores»."""
        self.meta["no_aplica"] = mensaje
        self.info("no_aplica", mensaje)

    def descartar(self, regla: str, n: int, mensaje: str, severidad: str = "advertencia", ejemplos: Iterable = ()) -> None:
        """Acumula filas descartadas por motivo; al final se vuelve una incidencia por motivo."""
        if n <= 0:
            return
        self._descartes[regla] += int(n)
        self._mensajes_descarte[regla] = (severidad, mensaje)
        ej = self._ejemplos[regla]
        for e in ejemplos:
            if len(ej) >= 5:
                break
            ej.append(e)

    @property
    def filas_descartadas(self) -> int:
        todos = self._descartes + self._descartes_cerrados
        return sum(n for r, n in todos.items() if not r.startswith("fuera_"))

    @property
    def tiene_errores(self) -> bool:
        return any(i.severidad == "error" for i in self.incidencias)

    # ── valores ────────────────────────────────────────────────────────────
    def agregar(self, indicador: str, territorio: str, periodo: Periodo, valor: float | None, *,
                numerador: float | None = None, denominador: float | None = None, n_casos: int | None = None,
                desag: dict | None = None, calidad: str = "buena", nota: str | None = None) -> None:
        desag = {str(k): str(v) for k, v in (desag or {}).items() if v is not None and str(v) != ""}
        v = _limpio(valor)
        val = Valor(indicador, territorio, periodo, v, _limpio(numerador), _limpio(denominador),
                    None if n_casos is None or (isinstance(n_casos, float) and math.isnan(n_casos)) else int(n_casos),
                    desag, calidad, nota)
        if v is None and calidad != "suprimido":
            return
        self.valores[val.clave] = val

    def cerrar(self, catalogo: dict | None = None) -> None:
        """Convierte los descartes en incidencias y aplica las reglas comunes."""
        for regla, n in self._descartes.items():
            severidad, mensaje = self._mensajes_descarte[regla]
            self.incidencias.append(Incidencia(severidad, regla, mensaje, n, self._ejemplos.get(regla, [])))
        self._descartes_cerrados.update(self._descartes)
        self._descartes.clear()
        # Fechas que no se pudieron leer: si son muchas, el formato cambió (p. ej. «11-Dic-20») y
        # publicar lo que queda daría un mes o un año con menos casos de los reales.
        sin_fecha = self._descartes_cerrados.get("fecha_invalida", 0)
        base = sin_fecha + max(self.filas_validas, 0)
        if sin_fecha >= 5 and base and sin_fecha / base > MAX_SIN_FECHA:
            self.error("fechas_ilegibles", f"{sin_fecha} de {base} filas ({sin_fecha / base:.0%}) no tienen una fecha "
                       "legible: el formato de fecha del archivo no se reconoce. No se publica para no dejar meses "
                       "incompletos.", sin_fecha)
        if catalogo:
            aplicar_reglas(self, catalogo)
        if not self.valores and not self.tiene_errores and not self.meta.get("no_aplica"):
            self.error("sin_valores", "El archivo no produjo ningún valor para Galápagos. Revise que sea la fuente correcta "
                       "y que contenga filas de la provincia 20.")

    def periodo_cubierto(self) -> tuple[date | None, date | None]:
        if not self.valores:
            return None, None
        inicios = [v.periodo.inicio for v in self.valores.values()]
        fines = [v.periodo.fin for v in self.valores.values()]
        return min(inicios), max(fines)

    def resumen(self) -> dict:
        por_ind = Counter(v.indicador for v in self.valores.values())
        return {
            "indicadores": dict(sorted(por_ind.items())),
            "descartes": {i.regla: i.filas for i in self.incidencias if i.filas},
            **self.meta,
        }


def _limpio(x):
    if x is None:
        return None
    try:
        f = float(x)
    except (TypeError, ValueError):
        return None
    if math.isnan(f) or math.isinf(f):
        return None
    return round(f, 6)


def aplicar_reglas(res: Resultado, catalogo: dict) -> None:
    suprimidos = 0
    bajos = 0
    desconocidos = set()
    for clave, v in list(res.valores.items()):
        meta = catalogo.get(v.indicador)
        if meta is None:
            desconocidos.add(v.indicador)
            del res.valores[clave]
            continue
        nivel = NIVEL_TERRITORIO.get(v.territorio, "otro")
        detalle = bool(v.desag) or nivel in {"canton", "parroquia"}
        if meta.get("sensible") and v.valor is not None:
            casos = v.n_casos if v.n_casos is not None else (v.valor if meta.get("agregacion") == "suma" else None)
            if casos is not None and 0 < casos < MIN_CASOS_PUBLICABLES and detalle:
                # Sin ninguna cifra: n_casos es justo el número que se protege, y con
                # el denominador y otra celda publicada se puede despejar.
                v.valor = None
                v.numerador = None
                v.denominador = None
                v.n_casos = None
                v.calidad = "suprimido"
                v.nota = NOTA_SUPRIMIDA
                suprimidos += 1
                continue
        if meta.get("agregacion") != "suma" and v.n_casos is not None and v.n_casos < MIN_CASOS_ESTABLE \
                and v.calidad == "buena" and v.valor is not None:
            v.calidad = "baja"
            v.nota = _sumar_nota(v.nota, f"Calculado con {v.n_casos} casos: interpretar con cautela.")
            bajos += 1
    if desconocidos:
        res.error("indicador_desconocido", f"El adaptador produjo indicadores que no están en el catálogo: "
                  f"{', '.join(sorted(desconocidos))}.")
    if suprimidos:
        res.info("supresion_celdas", f"{suprimidos} celdas con 1 a 4 casos se publicaron como suprimidas.", suprimidos)
        complementarias = supresion_complementaria(res, catalogo)
        if complementarias:
            res.info("supresion_complementaria", f"{complementarias} celdas más se suprimieron para que las de 1 a 4 casos "
                     "no se puedan deducir restando del total o sumando las demás.", complementarias)
    if bajos:
        res.info("pocos_casos", f"{bajos} valores calculados con menos de 20 casos quedaron con calidad baja.", bajos)


# Una sola nota para la supresión primaria y la complementaria: si se distinguieran, quien
# descarga el CSV sabría cuál de las celdas suprimidas es la de pocos casos y la despejaría.
NOTA_SUPRIMIDA = ("Celda suprimida para proteger a las personas: tiene menos de 5 casos o permitiría deducir "
                  "otra que los tiene.")


def _padre_territorial(territorio: str) -> str | None:
    if territorio in T.CANTONES:
        return T.PROVINCIA
    if territorio in T.PARROQUIAS:
        return T.PARROQUIAS[territorio][0]
    return None


def supresion_complementaria(res: Resultado, catalogo: dict) -> int:
    """Auditoría 2026-12, E-13: suprimir una celda de 1 a 4 casos no basta si el total del grupo y
    las demás celdas se publican (homicidios abr-2017: Galápagos 1, San Cristóbal 0, Isabela 0 →
    Santa Cruz «suprimido» = 1). En cada grupo que suma a un total publicado —los cantones de la
    provincia, las parroquias de un cantón y las categorías de una desagregación— con una sola celda
    suprimida —también los meses de un año con total anual publicado— se suprime también la más
    pequeña de las demás (la menor positiva; un 0 solo si no hay
    otra), salvo que el total menos las demás dé 5 o más (las partes no suman el total y la resta no
    despeja nada). Si el total del grupo está suprimido y todas sus partes publicadas, se suprime la
    menor parte, para que el total no se reconstruya sumando. Se repite hasta que ningún grupo
    cambie. Solo en indicadores sensibles que se suman (conteos)."""
    sensibles = {i for i, m in catalogo.items() if m.get("sensible") and m.get("agregacion") == "suma"}
    celdas: dict[tuple, Valor] = {}
    for v in res.valores.values():
        if v.indicador in sensibles:
            celdas[(v.indicador, v.periodo, v.territorio, clave_desagregacion(v.desag))] = v
    if not any(v.calidad == "suprimido" for v in celdas.values()):
        return 0
    # (clave del total, tipo de grupo) → claves de sus partes. Tres formas de despejar una celda:
    # territorio (cantones → provincia), categorías (sexo → total) y tiempo (meses → año).
    grupos: dict[tuple, list[tuple]] = defaultdict(list)
    for (ind, per, terr, dk), v in celdas.items():
        clave = (ind, per, terr, dk)
        padre = _padre_territorial(terr)
        if padre:
            grupos[((ind, per, padre, dk), "territorio")].append(clave)
        for k in v.desag or {}:
            resto = {kk: vv for kk, vv in v.desag.items() if kk != k}
            grupos[((ind, per, terr, clave_desagregacion(resto)), "por " + k)].append(clave)
        if per.tipo == "mes":
            grupos[((ind, Periodo.anio(per.inicio.year), terr, dk), "meses")].append(clave)

    def suprimir(clave) -> None:
        c = celdas[clave]
        c.valor = c.numerador = c.denominador = c.n_casos = None
        c.calidad = "suprimido"
        c.nota = NOTA_SUPRIMIDA

    total = 0
    for _ in range(50):
        cambios = 0
        for (clave_total, _), partes in grupos.items():
            padre = celdas.get(clave_total)
            if padre is None:
                continue
            sup = [p for p in partes if celdas[p].calidad == "suprimido"]
            libres = [p for p in partes if celdas[p].calidad != "suprimido" and celdas[p].valor is not None]
            if not libres:
                continue
            suma_libres = sum(celdas[p].valor for p in libres)
            padre_publicado = padre.calidad != "suprimido" and padre.valor is not None
            # Solo hace falta si la resta (o la suma) deja un número de 1 a 4: cuando las partes no
            # suman el total (defunciones fuera de la provincia, registros sin parroquia, «sin dato»),
            # el resto es mayor y no dice de la celda suprimida más de lo que ya se sabe.
            despejable = padre_publicado and len(sup) == 1 and padre.valor - suma_libres < MIN_CASOS_PUBLICABLES
            reconstruible = not padre_publicado and not sup and 0 < suma_libres < MIN_CASOS_PUBLICABLES
            if despejable or reconstruible:
                suprimir(min(libres, key=lambda p: (celdas[p].valor == 0, celdas[p].valor)))
                cambios += 1
        total += cambios
        if not cambios:
            break
    return total


def _sumar_nota(actual: str | None, nueva: str) -> str:
    return nueva if not actual else f"{actual} {nueva}"


# ── emisión agregada ───────────────────────────────────────────────────────
def emitir(res: Resultado, df: pd.DataFrame, indicador: str, *, periodo: str = "_periodo",
           valor: str | None = None, agg: str = "sum", desags: Iterable[str] = (),
           cruces: Iterable[tuple[str, ...]] = (), niveles: Iterable[str] = ("provincia", "canton", "parroquia"),
           transformar: Callable[[float], float] | None = None, calidad: str = "buena", nota: str | None = None,
           anual: bool = False, solo_total: bool = False, sin_total: bool = False,
           parciales: dict | None = None, cubiertos: Iterable[Periodo] | None = None) -> int:
    """Agrega `df` (una fila por registro) y emite valores en todos los niveles.

    `df` debe traer `_canton` y, si aplica, `_parroquia` (códigos DPA o None),
    `_isla` (ISL-*) y una columna `periodo` con objetos Periodo. `valor`=None
    cuenta filas. Con `anual=True` además emite el total anual de una serie
    mensual, marcando los años incompletos. `parciales` = {Periodo: nota} para
    meses que el archivo cubre solo en parte (quedan como 'aceptable').

    `cubiertos`: los meses que el archivo cubre (en un archivo nacional, los meses
    con registros en cualquier provincia). Un mes cubierto sin registros de
    Galápagos es un 0 real, no un dato faltante: se emite 0 en la provincia y en
    cada cantón, y cuenta para decidir si el año está completo.
    """
    cubiertos = {p for p in (cubiertos or ()) if p.tipo == "mes"}
    if df.empty and not cubiertos:
        return 0
    if df.empty:
        df = pd.DataFrame({periodo: pd.Series([], dtype=object), "_canton": pd.Series([], dtype=object)})
    desags = list(desags)
    grupos = [()] if solo_total else [()] + [(d,) for d in desags] + [tuple(c) for c in cruces]
    if sin_total:  # el total ya lo emitió otra llamada (p. ej. otra base de cálculo)
        grupos = [g for g in grupos if g]
    trabajo = df.copy()
    trabajo["_provincia"] = T.PROVINCIA
    if "_canton" not in trabajo:
        trabajo["_canton"] = None
    if "_parroquia" not in trabajo:
        trabajo["_parroquia"] = None
    if "_isla" not in trabajo:
        trabajo["_isla"] = None
    col_nivel = {"provincia": "_provincia", "canton": "_canton", "parroquia": "_parroquia", "isla": "_isla"}
    if valor is not None:
        trabajo["_v"] = pd.to_numeric(trabajo[valor], errors="coerce")
    else:
        trabajo["_v"] = 1.0
    emitidos = 0
    series = [(periodo, None)]
    meses_por_anio: Counter = Counter()
    if anual:
        trabajo["_anio"] = trabajo[periodo].map(lambda p: Periodo.anio(p.inicio.year))
        meses_set = (set(trabajo[periodo]) | cubiertos) - set((parciales or {}).keys())
        meses_por_anio = Counter(p.inicio.year for p in meses_set if p.tipo == "mes")
        series.append(("_anio", dict(meses_por_anio)))
    con_total: set = set()   # (periodo, territorio) ya emitidos como total
    for col_periodo, cobertura in series:
        for nivel in niveles:
            cn = col_nivel[nivel]
            base = trabajo[trabajo[cn].notna()]
            if base.empty:
                continue
            for g in grupos:
                claves = [col_periodo, cn, *g]
                sub = base
                for d in g:
                    sub = sub[sub[d].notna() & (sub[d].astype(str) != "")]
                if sub.empty:
                    continue
                agrupado = sub.groupby(claves, dropna=False, sort=False)["_v"]
                if agg == "sum":
                    tabla = agrupado.agg(["sum", "count"])
                elif agg == "mean":
                    tabla = agrupado.agg(["mean", "count"])
                elif agg == "median":
                    tabla = agrupado.agg(["median", "count"])
                else:
                    raise ValueError(agg)
                for llave, fila in tabla.iterrows():
                    llave = llave if isinstance(llave, tuple) else (llave,)
                    per, terr = llave[0], llave[1]
                    desag = {d: llave[2 + i] for i, d in enumerate(g)}
                    v = float(fila.iloc[0])
                    if transformar is not None:
                        v = transformar(v)
                    cal, nt = calidad, nota
                    if parciales and per in parciales:
                        cal, nt = "aceptable", parciales[per]
                    if cobertura is not None:
                        # Solo años completos: un total anual parcial, cargado desde un archivo
                        # mensual, pisaría el total verdadero al versionar. Los años incompletos
                        # se suman después (derivados) cuando estén publicados los 12 meses.
                        if cobertura.get(per.inicio.year, 0) < 12:
                            continue
                    res.agregar(indicador, terr, per, v, n_casos=int(fila["count"]) if agg != "sum" else None,
                                desag=desag, calidad=cal, nota=nt)
                    emitidos += 1
                    if not g:
                        con_total.add((per, terr))
    if cubiertos and agg == "sum" and not sin_total:
        territorios = {"provincia": [T.PROVINCIA], "canton": list(T.CANTONES)}
        for nivel in niveles:
            for terr in territorios.get(nivel, []):
                for mes in sorted(cubiertos):
                    if (mes, terr) in con_total:
                        continue
                    nt = (parciales or {}).get(mes)
                    res.agregar(indicador, terr, mes, 0.0, calidad="aceptable" if nt else calidad,
                                nota=nt or "Sin registros en el mes (el archivo cubre el mes a nivel nacional).")
                    emitidos += 1
                if anual:
                    for anio, n in meses_por_anio.items():
                        per = Periodo.anio(anio)
                        if n >= 12 and (per, terr) not in con_total:
                            res.agregar(indicador, terr, per, 0.0, calidad=calidad,
                                        nota="Sin registros en el año (el archivo cubre los 12 meses).")
                            emitidos += 1
    return emitidos


def meses_con_datos(fechas: pd.Series, umbral: float = 0.10) -> set[Periodo]:
    """Meses que cubre un archivo NACIONAL: del primer al último mes con registros suficientes.

    En los extremos, un mes con menos de `umbral` × la mediana mensual es una cola de
    errores de digitación (un 2003 por 2023), no un mes que el archivo cubra. Los
    meses interiores cuentan aunque tengan pocos registros (abril de 2020, en el
    confinamiento, casi no tuvo matrículas de vehículos en el país).
    """
    f = pd.to_datetime(fechas, errors="coerce").dropna()
    if f.empty:
        return set()
    conteo = f.dt.to_period("M").value_counts()
    limite = conteo.median() * umbral
    solidos = [p for p, n in conteo.items() if n >= limite]
    if not solidos:
        return set()
    ini, fin = min(solidos), max(solidos)
    return {Periodo.mes(p.year, p.month) for p in pd.period_range(ini, fin, freq="M")}


def meses_cubiertos(fechas: pd.Series) -> set[Periodo]:
    """Todos los meses entre la primera y la última fecha de la serie (inclusive)."""
    f = pd.to_datetime(fechas, errors="coerce").dropna()
    if f.empty:
        return set()
    salida = set()
    a, m = f.min().year, f.min().month
    fin = (f.max().year, f.max().month)
    while (a, m) <= fin:
        salida.add(Periodo.mes(a, m))
        a, m = (a + 1, 1) if m == 12 else (a, m + 1)
    return salida


def ubicar(res: Resultado, df: pd.DataFrame, provincia: str | None, canton: str | None,
           parroquia: str | None = None, exigir_provincia: bool = True,
           provincia_fija: bool = False, conservar_incoherentes: bool = False) -> pd.DataFrame:
    """Agrega `_canton` y `_parroquia` a df, se queda solo con Galápagos y anota
    los descartes. `provincia_fija`: el archivo es solo de Galápagos (ABG)."""
    def valor(fila, col):
        return fila[col] if col is not None else None

    claves = [c for c in (provincia, canton, parroquia) if c is not None]
    unicos = df[claves].drop_duplicates()
    cache = {}
    for _, fila in unicos.iterrows():
        k = tuple(fila[c] for c in claves)
        prov = None if provincia_fija else valor(fila, provincia)
        cache[k] = T.resolver(prov if not provincia_fija else T.PROVINCIA, valor(fila, canton), valor(fila, parroquia),
                              exigir_provincia=exigir_provincia and not provincia_fija)
    llaves = list(zip(*[df[c] for c in claves])) if claves else [()] * len(df)
    ubic = [cache[k] for k in llaves]
    estados = pd.Series([u.estado for u in ubic], index=df.index)
    salida = df.copy()
    salida["_canton"] = [u.canton for u in ubic]
    salida["_parroquia"] = [u.parroquia for u in ubic]
    n_fuera = int((estados == "fuera").sum())
    if n_fuera:
        res.descartar("fuera_galapagos", n_fuera, "Filas de otras provincias (no se usan).", "info")
    incoherentes = salida[estados == "incoherente"]
    if len(incoherentes):
        ejemplos = incoherentes[claves].drop_duplicates().head(5).astype(str).values.tolist()
        if conservar_incoherentes:
            res.advertencia("territorio_incoherente", f"{len(incoherentes)} filas dicen Galápagos pero su cantón o "
                            "parroquia es de otra provincia: cuentan en el total provincial y no en el cantonal.",
                            len(incoherentes), ejemplos)
            salida.loc[estados == "incoherente", ["_canton", "_parroquia"]] = None
            estados = estados.replace("incoherente", "ok")
        else:
            res.descartar("territorio_incoherente", len(incoherentes),
                          "Filas que dicen Galápagos pero su cantón o parroquia no es de Galápagos: se descartan.",
                          "advertencia", ejemplos)
    if parroquia is not None:
        sin_parr = (estados == "ok") & salida["_parroquia"].isna() & df[parroquia].map(lambda v: norm(v) != "")
        if sin_parr.any():
            res.info("parroquia_no_reconocida", f"{int(sin_parr.sum())} filas traen una parroquia que no se pudo "
                     "identificar: cuentan en el cantón y la provincia, no en la parroquia.", int(sin_parr.sum()),
                     df.loc[sin_parr, parroquia].astype(str).unique()[:5].tolist())
    sin = int((estados == "sin_dato").sum())
    if sin:
        res.descartar("territorio_vacio", sin, "Filas sin provincia ni cantón legibles (pueden ser de cualquier "
                      "provincia): no se pueden asignar.", "info")
    return salida[estados == "ok"].copy()


def json_ejemplos(ejemplos: list) -> str:
    return json.dumps(ejemplos, ensure_ascii=False, default=str)


def meses_parciales(fechas: pd.Series, tolerancia_dias: int = 2) -> dict:
    """Primer y último mes que el archivo cubre solo en parte, según sus fechas.

    Un archivo que va del 1 de enero al 29 de mayo deja mayo incompleto: su
    total no se puede comparar con un mes completo.
    """
    f = fechas.dropna()
    if f.empty:
        return {}
    salida = {}
    minimo, maximo = f.min(), f.max()
    if minimo.day > 1 + tolerancia_dias:
        p = Periodo.mes(minimo.year, minimo.month)
        salida[p] = f"Mes incompleto: el archivo empieza el {minimo.date().isoformat()}."
    ultimo_dia = (maximo + pd.offsets.MonthEnd(0)).day
    if maximo.day < ultimo_dia - tolerancia_dias:
        p = Periodo.mes(maximo.year, maximo.month)
        salida[p] = f"Mes incompleto: el archivo termina el {maximo.date().isoformat()}."
    return salida


def colas_atipicas(fechas: pd.Series, umbral: float = 0.01) -> pd.Series:
    """Marca los registros de meses en los bordes del archivo con muy pocos casos.

    Un archivo de 2024-2025 con 4 registros en enero de 2026 casi siempre trae
    errores de digitación (2026 por 2025). Se recorren los meses desde cada
    extremo y se marcan mientras tengan menos de `umbral` × la mediana mensual.
    """
    meses = fechas.dt.to_period("M")
    conteo = meses.value_counts().sort_index()
    if len(conteo) < 4:
        return pd.Series(False, index=fechas.index)
    limite = conteo.median() * umbral
    malos = set()
    for orden in (conteo.index, conteo.index[::-1]):
        for m in orden:
            if conteo[m] < limite:
                malos.add(m)
            else:
                break
    return meses.isin(malos)


ISLAS_POR_NOMBRE = {
    "SANTA CRUZ": "ISL-SCZ", "ISLA SANTA CRUZ": "ISL-SCZ", "PUERTO AYORA": "ISL-SCZ",
    "SAN CRISTOBAL": "ISL-SCR", "ISLA SAN CRISTOBAL": "ISL-SCR", "PUERTO BAQUERIZO MORENO": "ISL-SCR",
    "ISABELA": "ISL-ISA", "ISLA ISABELA": "ISL-ISA", "PUERTO VILLAMIL": "ISL-ISA",
    "FLOREANA": "ISL-FLO", "ISLA FLOREANA": "ISL-FLO", "SANTA MARIA": "ISL-FLO",
    "BALTRA": "ISL-BAL", "ISLA BALTRA": "ISL-BAL", "SEYMOUR": "ISL-BAL",
}


def isla_por_nombre(valor: object) -> str | None:
    from .texto import norm as _n
    n = _n(valor)
    if n in ISLAS_POR_NOMBRE:
        return ISLAS_POR_NOMBRE[n]
    for k, v in ISLAS_POR_NOMBRE.items():
        if k in n:
            return v
    return None


def canton_de_isla(isla: str | None) -> str | None:
    return T.ISLAS[isla][0] if isla in T.ISLAS else None


def emitir_razon(res: Resultado, df: pd.DataFrame, indicador: str, numerador: str, denominador: str, *,
                 factor: float = 100.0, periodo: str = "_periodo", desags: Iterable[str] = (),
                 niveles: Iterable[str] = ("provincia", "canton", "parroquia"), calidad: str = "buena",
                 nota: str | None = None, minimo_denominador: float = 0, n_casos: str | None = None) -> int:
    """Emite sum(numerador)/sum(denominador)×factor en cada nivel y desagregación.

    Guarda numerador y denominador para que la razón se pueda recalcular y para
    que la regla de pocos casos (n < 20) use el denominador. Con denominador 0
    no se emite nada (no se inventa un 0 %).
    """
    if df.empty:
        return 0
    trabajo = df.copy()
    trabajo["_provincia"] = T.PROVINCIA
    for c in ("_canton", "_parroquia", "_isla"):
        if c not in trabajo:
            trabajo[c] = None
    col_nivel = {"provincia": "_provincia", "canton": "_canton", "parroquia": "_parroquia", "isla": "_isla"}
    trabajo["_num"] = pd.to_numeric(trabajo[numerador], errors="coerce").fillna(0)
    trabajo["_den"] = pd.to_numeric(trabajo[denominador], errors="coerce").fillna(0)
    trabajo["_n"] = pd.to_numeric(trabajo[n_casos], errors="coerce").fillna(0) if n_casos else trabajo["_den"]
    emitidos = 0
    for nivel in niveles:
        cn = col_nivel[nivel]
        base = trabajo[trabajo[cn].notna()]
        for g in [()] + [(d,) for d in desags]:
            sub = base
            for d in g:
                sub = sub[sub[d].notna() & (sub[d].astype(str) != "")]
            if sub.empty:
                continue
            tabla = sub.groupby([periodo, cn, *g], dropna=False, sort=False)[["_num", "_den", "_n"]].sum()
            for llave, fila in tabla.iterrows():
                llave = llave if isinstance(llave, tuple) else (llave,)
                if fila["_den"] <= minimo_denominador:
                    continue
                desag = {d: llave[2 + i] for i, d in enumerate(g)}
                res.agregar(indicador, llave[1], llave[0], fila["_num"] / fila["_den"] * factor,
                            numerador=fila["_num"], denominador=fila["_den"], n_casos=int(round(fila["_n"])),
                            desag=desag, calidad=calidad, nota=nota)
                emitidos += 1
    return emitidos


def emitir_tabla(res: Resultado, filas: Iterable[dict], indicador: str, *, calidad: str = "buena",
                 nota: str | None = None) -> int:
    """Para fuentes ya agregadas (tabulados): cada fila trae territorio, periodo,
    valor y opcionalmente desag, numerador, denominador y n_casos."""
    n = 0
    for f in filas:
        res.agregar(indicador, f["territorio"], f["periodo"], f.get("valor"), numerador=f.get("numerador"),
                    denominador=f.get("denominador"), n_casos=f.get("n_casos"), desag=f.get("desag"),
                    calidad=f.get("calidad", calidad), nota=f.get("nota", nota))
        n += 1
    return n
