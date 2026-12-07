"""INEC, Estadística de Información Ambiental Económica en GAD municipales: gestión de
residuos sólidos (RES-01) y agua potable (AGU-01 y AGU-02).

Es una encuesta anual a los 221 municipios: cada GAD declara promedios (toneladas al día,
metros cúbicos al mes) y el valor del año se estima a partir de ellos. Los archivos no traen
el año de referencia en ninguna columna: sale del nombre del archivo. Los paquetes del INEC
llevan en el nombre el año de PUBLICACIÓN (…_2023_12_CSV trae los datos de 2022), así que
esos nombres se rechazan y se pide renombrar el archivo con el año de referencia.
"""
from __future__ import annotations

import calendar

import pandas as pd

from .. import territorio as T
from ..lectura import columna, leer
from ..periodos import Periodo, anio_desde_texto
from ..resultado import emitir_tabla, ubicar
from ..texto import a_numero, norm
from . import Contexto, fuente

URL_RESIDUOS = "https://www.ecuadorencifras.gob.ec/gestion-de-residuos-solidos/"
URL_AGUA = "https://www.ecuadorencifras.gob.ec/agua-potable-alcantarillado/"


def _gad_municipal(ctx: Contexto, esperadas: list[str], ejemplo: str):
    res = ctx.res
    nombre = norm(ctx.nombre)
    anio = anio_desde_texto(nombre)
    if not anio or "DATOS_ABIERTOS" in nombre:
        res.error("periodo", "El nombre del archivo debe llevar el año de referencia de la encuesta "
                             f"(p. ej. {ejemplo}): los paquetes del INEC llevan en el nombre el año de publicación.")
        return None, None
    df = leer(ctx.ruta, esperadas=esperadas).df
    res.filas_leidas = len(df)
    df = ubicar(res, df, columna(df, "Prov", "Provin"), columna(df, "IDCANTON", "CantonId"))
    res.filas_validas = len(df)
    return df, anio


def _numero(df: pd.DataFrame, *nombres: str) -> pd.Series:
    c = columna(df, *nombres, obligatoria=False)
    return a_numero(df[c]) if c else pd.Series(float("nan"), index=df.index)


def _con_provincia(filas: list[dict], anio: int, completos: set[str]) -> list[dict]:
    """Suma la provincia solo si los tres cantones declararon: con uno sin dato el total
    provincial quedaría subestimado sin que se note."""
    if completos != set(T.CANTONES):
        return filas
    suma: dict[tuple, float] = {}
    for f in filas:
        k = tuple(sorted((f.get("desag") or {}).items()))
        suma[k] = suma.get(k, 0.0) + f["valor"]
    return filas + [{"territorio": T.PROVINCIA, "periodo": Periodo.anio(anio), "valor": v,
                     "desag": dict(k) or None} for k, v in suma.items()]


@fuente("inec_gad_residuos", "INEC", "Gestión de residuos sólidos en los GAD municipales",
        r"GADM_RESIDUOS|GADM_?GIRS|GRS_GADM|BASE_GIRS|BDD_GIRS|BASE_FINAL_GIRS", ["RES-01"], periodicidad="Anual",
        url=URL_RESIDUOS)
def gad_residuos(ctx: Contexto) -> None:
    res = ctx.res
    df, anio = _gad_municipal(ctx, ["CantonId", "MR453"], "INEC_GADM_RESIDUOS_2023.csv")
    if df is None:
        return
    dias = 366 if calendar.isleap(anio) else 365
    total = _numero(df, "MR453")
    partes = {"Orgánicos": _numero(df, "MR4522"), "Inorgánicos": _numero(df, "MR4523")}
    filas, completos, sin = [], set(), []
    periodo = Periodo.anio(anio)
    for i, r in df.iterrows():
        t = total[i]
        if pd.isna(t):
            sin.append(T.CANTONES[r["_canton"]])
            continue
        completos.add(r["_canton"])
        filas.append({"territorio": r["_canton"], "periodo": periodo, "valor": t * dias})
        # Algunos GAD declaran el total pero no lo separan (Isabela 2022: 0 + 0 de 2 t/día): esos
        # ceros no son «nada orgánico», el total va entero a «Sin clasificar».
        separados = {tipo: serie[i] for tipo, serie in partes.items() if pd.notna(serie[i])}
        if not sum(separados.values()):
            separados = {}
        conocidos = sum(separados.values())
        for tipo, v in separados.items():
            filas.append({"territorio": r["_canton"], "periodo": periodo, "valor": v * dias, "desag": {"tipo": tipo}})
        if t - conocidos > 0.005:
            filas.append({"territorio": r["_canton"], "periodo": periodo, "valor": (t - conocidos) * dias,
                          "desag": {"tipo": "Sin clasificar"}})
    if sin:
        res.info("sin_dato_gad", f"{', '.join(sin)} no declaró las toneladas recolectadas en {anio}: no se publica "
                 "el cantón ni el total provincial.", len(sin))
    emitir_tabla(res, _con_provincia(filas, anio, completos), "RES-01", calidad="aceptable",
                 nota=f"Estimación anual: toneladas recolectadas al día que el GAD declaró al INEC × {dias} días.")


# Volúmenes mensuales de agua facturada (m³/mes, promedio). Con el parámetro de ARCA, el
# volumen facturado es el medido más el estimado (sin medidor o con medidor dañado) más el
# facturado en bloque a otros prestadores.
AGUA_FACTURADA = {"MA543": "Medido", "MA544": "Estimado (sin medidor o con medidor dañado)",
                  "MA545": "Facturado a otros prestadores"}
# Un volumen mensual de todo el cantón de 100 m³ o menos no es verosímil: es el consumo de un
# usuario escrito en la casilla del volumen (San Cristóbal 2022–2024 declara 30 en «estimado»,
# igual que su consumo promedio por usuario).
MINIMO_M3_MES = 100


@fuente("inec_gad_agua", "INEC", "Agua potable y alcantarillado en los GAD municipales",
        r"GADM_AGUA|GADM_APA|APA_GADM|EIAEGADMAGUA|(^|/)APA[ _](19|20)\d\d", ["AGU-01", "AGU-02"], periodicidad="Anual",
        url=URL_AGUA)
def gad_agua(ctx: Contexto) -> None:
    res = ctx.res
    df, anio = _gad_municipal(ctx, ["IDCANTON", "MA541"], "INEC_GADM_AGUA_2023.csv")
    if df is None:
        return
    vol = {c: _numero(df, c) for c in AGUA_FACTURADA}
    filas, completos, sin, dudosos = [], set(), [], []
    periodo = Periodo.anio(anio)
    for i, r in df.iterrows():
        canton = T.CANTONES[r["_canton"]]
        medido = vol["MA543"][i]
        if pd.isna(medido) or medido <= MINIMO_M3_MES:
            sin.append(canton)
            continue
        completos.add(r["_canton"])
        total = 0.0
        for c, tipo in AGUA_FACTURADA.items():
            v = vol[c][i]
            if pd.isna(v) or v == 0:
                continue
            if v <= MINIMO_M3_MES:
                dudosos.append(f"{canton}: {tipo.lower()} = {v:g} m³/mes (no verosímil para todo el cantón)")
                continue
            if c != "MA543" and v == medido:
                # Isabela 2020 declara 12.920 m³ medidos y 12.920 estimados: la misma cifra copiada.
                dudosos.append(f"{canton}: {tipo.lower()} = medido ({v:g} m³/mes), parece la misma cifra copiada")
                continue
            total += v
            filas.append({"territorio": r["_canton"], "periodo": periodo, "valor": v * 12, "desag": {"tipo": tipo}})
        filas.append({"territorio": r["_canton"], "periodo": periodo, "valor": total * 12})
    if sin:
        res.info("sin_dato_gad", f"{', '.join(sin)} no declaró el volumen facturado medido en {anio}: no se publica "
                 "el cantón ni el total provincial.", len(sin))
    if dudosos:
        res.advertencia("volumen_dudoso", "Volúmenes que no se suman al agua facturada: " + "; ".join(dudosos) + ".",
                        len(dudosos))
    emitir_tabla(res, _con_provincia(filas, anio, completos), "AGU-01", calidad="aceptable",
                 nota="Estimación anual: volumen facturado promedio al mes que el GAD declaró al INEC × 12 "
                      "(medido + estimado + facturado a otros prestadores).")
    _autorizaciones_caudal(res, df, anio)


SIN_AUTORIZACION = "Sin autorización de caudal (no suma al total)"


def _autorizaciones_caudal(res, df: pd.DataFrame, anio: int) -> None:
    """AGU-02. El registro de autorizaciones del MAATE no trae ninguna en Galápagos; la encuesta
    pregunta (desde 2021) cuántas fuentes de agua cruda del sistema municipal tienen autorización
    de caudal (MA31341) y cuántas no (MA31342). Solo cubre las captaciones del GAD."""
    c_si = columna(df, "MA31341", obligatoria=False)
    c_no = columna(df, "MA31342", obligatoria=False)
    if not c_si or not c_no:
        res.info("sin_autorizaciones", f"La encuesta de {anio} no pregunta por la autorización de caudal de las "
                 "fuentes de agua: no hay AGU-02 para ese año.")
        return
    si, no, fuentes = a_numero(df[c_si]), a_numero(df[c_no]), _numero(df, "MA3131")
    filas, completos, descuadres = [], set(), []
    periodo = Periodo.anio(anio)
    for i, r in df.iterrows():
        if pd.isna(si[i]) and pd.isna(no[i]):
            continue
        con, sin = (0.0 if pd.isna(si[i]) else si[i]), (0.0 if pd.isna(no[i]) else no[i])
        if pd.notna(fuentes[i]) and con + sin != fuentes[i]:
            descuadres.append(f"{T.CANTONES[r['_canton']]}: {con:g} con y {sin:g} sin autorización de {fuentes[i]:g} fuentes")
        completos.add(r["_canton"])
        filas.append({"territorio": r["_canton"], "periodo": periodo, "valor": con})
        if sin:
            filas.append({"territorio": r["_canton"], "periodo": periodo, "valor": sin,
                          "desag": {"estado": SIN_AUTORIZACION}})
    if descuadres:
        res.advertencia("fuentes_descuadre", "Las fuentes con y sin autorización no suman el total de fuentes: "
                        + "; ".join(descuadres) + ".", len(descuadres))
    emitir_tabla(res, _con_provincia(filas, anio, completos), "AGU-02", calidad="aceptable",
                 nota="Fuentes de agua cruda del sistema municipal de agua potable con autorización de caudal, según "
                      "lo que el GAD declaró al INEC. No cubre otros usos del agua.")
