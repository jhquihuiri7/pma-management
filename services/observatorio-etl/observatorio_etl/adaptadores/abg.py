"""ABG — Agencia de Regulación y Control de la Bioseguridad para Galápagos."""
from __future__ import annotations

import pandas as pd

from .. import territorio as T
from ..lectura import columna, leer
from ..periodos import MESES, Periodo, a_fecha, anio_desde_texto
from ..resultado import canton_de_isla, emitir, meses_cubiertos, meses_parciales
from ..texto import a_entero_texto, a_numero, norm
from . import Contexto, fuente

ISLA_POR_CANTON_CABECERA = {"2001": "ISL-SCR", "2002": "ISL-ISA", "2003": "ISL-SCZ"}
LUGARES_ISLA = {
    "BAHIA NAUFRAGIO": "ISL-SCR", "BAHIA TIJERETAS": "ISL-SCR", "PUERTO BAQUERIZO": "ISL-SCR",
    "BAHIA ACADEMIA": "ISL-SCZ", "PUERTO AYORA": "ISL-SCZ", "ITABACA": "ISL-SCZ",
    "PUERTO SEYMOUR": "ISL-BAL", "BALTRA": "ISL-BAL",
    "PUERTO VILLAMIL": "ISL-ISA", "ISABELA": "ISL-ISA", "FLOREANA": "ISL-FLO", "VELASCO IBARRA": "ISL-FLO",
}


def _codigos(res, df, cp, cc, cq) -> pd.DataFrame:
    # La ABG solo opera en Galápagos: un código de provincia distinto de 20 es un error de
    # digitación (el archivo de caracoles de 2021 trae «50» en todas las filas). Se usa el 20 y el
    # cantón y la parroquia del archivo, que sí son de Galápagos.
    provincias = df[cp].map(lambda v: a_entero_texto(v).zfill(2) if a_entero_texto(v) else "") if cp \
        else pd.Series([T.PROVINCIA] * len(df), index=df.index)
    otra = provincias.ne(T.PROVINCIA) & provincias.ne("")
    if otra.any():
        res.advertencia("provincia_corregida", "Código de provincia distinto de 20 (Galápagos) en un archivo de la ABG: "
                        "se toma como Galápagos y se ubica por cantón y parroquia.", int(otra.sum()),
                        sorted(provincias[otra].unique().tolist())[:5])
    comp = [T.componer_dpa(T.PROVINCIA, c, q) for c, q in zip(df[cc], df[cq] if cq else [None] * len(df))]
    df = df.copy()
    df["_canton"] = [c for c, _ in comp]
    df["_parroquia"] = [q for _, q in comp]
    sin = df["_canton"].isna()
    res.descartar("territorio_invalido", int(sin.sum()), "Códigos de provincia/cantón/parroquia vacíos o que no son de "
                  "Galápagos.", "advertencia", df.loc[sin, [c for c in (cp, cc, cq) if c]].astype(str).head(5).values.tolist())
    return df[~sin].copy()


def _fechas(res, df, c, minimo="2015-01-01") -> pd.DataFrame:
    df = df.copy()
    df["fecha"] = a_fecha(df[c], minimo=pd.Timestamp(minimo).date())
    sin = df["fecha"].isna()
    res.descartar("fecha_invalida", int(sin.sum()), "Fecha vacía o fuera de rango.")
    df = df[~sin].copy()
    df["_periodo"] = df["fecha"].map(lambda d: Periodo.mes(d.year, d.month))
    return df


def _cobertura(nombre: str, fechas: pd.Series) -> set[Periodo]:
    """Meses que cubre un archivo de campañas de la ABG: de enero al mes del nombre
    («…_m_2023diciembre» → ene–dic 2023; «…_2021noviembre» → ene–nov 2021) más los meses
    entre la primera y la última fecha. Un mes cubierto sin filas es un mes sin campañas (0)."""
    cubiertos = meses_cubiertos(fechas)
    anio = anio_desde_texto(nombre)
    if anio:
        # Nombres completos de mes («ENERO»…); en «enero-diciembre» cuenta el último.
        mes = max((n for k, n in MESES.items() if len(k) > 3 and k in norm(nombre)), default=12)
        cubiertos |= {Periodo.mes(anio, m) for m in range(1, mes + 1)}
    return cubiertos


def _anulados(res, df, *cols) -> pd.DataFrame:
    mask = pd.Series(False, index=df.index)
    for c in cols:
        if c:
            mask |= df[c].map(norm).eq("ANULADO")
    res.descartar("anulado", int(mask.sum()), "Registros marcados como ANULADO.", "info")
    return df[~mask].copy()


@fuente("abg_retenciones", "ABG", "Retenciones y rechazos de productos en puerto", r"ABG.?RETENCIONES",
        ["BIO-01"], periodicidad="Mensual")
def retenciones(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["FECHA", "TIPO DE REGISTRO"]).df
    res.filas_leidas = len(df)
    df = _anulados(res, df, columna(df, "TIPO DE REGISTRO"), columna(df, "CATEGORÍA DEL PRODUCTO", obligatoria=False))
    df = _codigos(res, df, columna(df, "LUGAR DE INSPECCIÓN CÓDIGO DE PROVINCIA"),
                  columna(df, "LUGAR DE INSPECCIÓN CÓDIGO DE CANTÓN"), columna(df, "LUGAR DE INSPECCIÓN CÓDIGO DE PARROQUIA"))
    df["_isla"] = df["_canton"].map(ISLA_POR_CANTON_CABECERA)
    # Los archivos abiertos son solo del puerto de Santa Cruz; la ABG controla también San
    # Cristóbal, Isabela y Floreana. Un archivo de un solo cantón no es el total provincial.
    niveles = ["provincia", "canton", "isla"]
    if df["_canton"].nunique() == 1:
        niveles = ["canton", "isla"]
        res.info("cobertura_parcial", "El archivo solo trae un puerto (un cantón): no se publica como total de "
                 "Galápagos.", len(df))
    df = _fechas(res, df, columna(df, "FECHA"))
    df["tipo_registro"] = df[columna(df, "TIPO DE REGISTRO")].map(lambda v: norm(v).capitalize())
    df["categoria"] = df[columna(df, "CATEGORÍA DEL PRODUCTO")].map(lambda v: norm(v).capitalize() or None)
    df["transporte"] = df[columna(df, "SISTEMA DE TRANSPORTE")].map(lambda v: norm(v).capitalize() or None)
    res.filas_validas = len(df)
    emitir(res, df, "BIO-01", desags=["tipo_registro", "categoria", "transporte"], niveles=niveles,
           anual=True, parciales=meses_parciales(df["fecha"], tolerancia_dias=3))


@fuente("abg_plaguicidas", "ABG", "Ingreso de plaguicidas a Galápagos", r"ABG.?INGRESO.?PLAGUICIDAS|PLAGUICIDAS",
        ["BIO-02"], periodicidad="Mensual")
def plaguicidas(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["FECHA", "PRODUCTOS"]).df
    res.filas_leidas = len(df)
    df = _codigos(res, df, columna(df, "PROVINCIA_DESTINO"), columna(df, "CANTON_DESTINO"),
                  columna(df, "PARROQUIA_DESTINO", obligatoria=False))
    # Fechas d/m/aa (1/7/25)
    df = _fechas(res, df, columna(df, "FECHA"))
    df["tipo"] = df[columna(df, "TIPO")].map(lambda v: norm(v).capitalize() or None)
    df["categoria_toxicologica"] = df[columna(df, "CATEGORIA_TOXICOLOGICA")].map(lambda v: norm(v) or None)
    res.filas_validas = len(df)
    emitir(res, df, "BIO-02", desags=["tipo", "categoria_toxicologica"], niveles=["provincia", "canton"], anual=True)


@fuente("abg_casco", "ABG", "Inspecciones de casco a embarcaciones", r"INSPECCIONESCASCO|INSPECCION DE CASCO",
        ["BIO-03"], periodicidad="Mensual")
def casco(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["FECHA", "LUGAR_INSPECCION"]).df
    res.filas_leidas = len(df)
    c_lugar = columna(df, "LUGAR_INSPECCION")
    df = _anulados(res, df, c_lugar, columna(df, "RESULTADO", obligatoria=False))
    c_cod = columna(df, "CODIGO")
    dup = df.duplicated(c_cod) & df[c_cod].map(norm).ne("")
    res.descartar("codigo_duplicado", int(dup.sum()), "Inspecciones con código repetido.", "advertencia",
                  df.loc[dup, c_cod].head(5).tolist())
    df = df[~dup].copy()

    def isla(lugar):
        n = norm(lugar)
        for k, v in LUGARES_ISLA.items():
            if k in n:
                return v
        return None
    df["_isla"] = df[c_lugar].map(isla)
    sin = df["_isla"].isna()
    res.descartar("lugar_desconocido", int(sin.sum()), "Lugar de inspección no reconocido (no se puede asignar isla).",
                  "advertencia", df.loc[sin, c_lugar].unique()[:5].tolist())
    df = df[~sin].copy()
    df["_canton"] = df["_isla"].map(canton_de_isla)
    df = _fechas(res, df, columna(df, "FECHA"))
    df["procedencia"] = df[columna(df, "PROCEDENCIA")].map(lambda v: norm(v).capitalize() or None)
    df["resultado"] = df[columna(df, "RESULTADO")].map(lambda v: norm(v).capitalize() or None)
    res.filas_validas = len(df)
    emitir(res, df, "BIO-03", desags=["procedencia", "resultado"], niveles=["provincia", "canton", "isla"], anual=True)


@fuente("abg_caracol", "ABG", "Control del caracol gigante africano", r"CARACOLES|CARACOL", ["BIO-04"],
        periodicidad="Mensual")
def caracol(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["fecha", "codigo_provincia", "total_caracoles"]).df
    res.filas_leidas = len(df)
    df = _codigos(res, df, columna(df, "codigo_provincia"), columna(df, "codigo_canton"), columna(df, "codigo_parroquia"))
    df = _fechas(res, df, columna(df, "fecha"))
    c_vivos = columna(df, "total_caracoles_vivos", obligatoria=False)
    if c_vivos is None:
        # 2021: el archivo trae un solo total por jornada, sin separar vivos y muertos.
        df["_v"] = a_numero(df[columna(df, "total_caracoles")]).fillna(0)
        res.info("sin_estado", "El archivo no separa caracoles vivos y muertos: se publica solo el total retirado.")
        res.filas_validas = len(df)
        emitir(res, df[df["_v"] > 0], "BIO-04", valor="_v", anual=True,
               nota="Individuos retirados en las jornadas de control (el archivo no separa vivos y muertos).")
        return
    vivos = a_numero(df[c_vivos]).fillna(0)
    muertos = a_numero(df[columna(df, "total_caracoles")]).fillna(0)
    # Control: el total de vivos debe ser la suma de sus estadios.
    est = [c for c in df.columns if norm(c).startswith("NUMERO_") and norm(c).endswith("_VIVOS")]
    if est:
        suma = sum(a_numero(df[c]).fillna(0) for c in est)
        malas = (suma - vivos).abs() > 0.5
        if malas.any():
            res.advertencia("total_no_cuadra", "El total de caracoles vivos no coincide con la suma por estadio; se usa "
                            "el total.", int(malas.sum()))
    filas = [df.assign(_v=vivos, estado="Vivos"), df.assign(_v=muertos, estado="Muertos")]
    d = pd.concat(filas)
    d = d[d["_v"] > 0]
    res.filas_validas = len(df)
    emitir(res, d, "BIO-04", valor="_v", desags=["estado"], anual=True,
           nota="Individuos retirados (vivos y muertos) en las jornadas de control.")


@fuente("abg_esterilizacion", "ABG", "Esterilización de perros y gatos", r"ESTERILIZACION", ["BIO-05"],
        periodicidad="Mensual")
def esterilizacion(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["fecha", "codigo_provincia", "total_perros"]).df
    res.filas_leidas = len(df)
    df = _codigos(res, df, columna(df, "codigo_provincia"), columna(df, "codigo_canton"), columna(df, "codigo_parroquia"))
    df = _fechas(res, df, columna(df, "fecha"))
    perros = a_numero(df[columna(df, "total_perros")]).fillna(0)
    gatos = a_numero(df[columna(df, "total_gatos")]).fillna(0)
    total = a_numero(df[columna(df, "total_especies_introducidas_esterilizadas")])
    malas = total.notna() & ((perros + gatos - total).abs() > 0.5)
    if malas.any():
        res.advertencia("total_no_cuadra", "Perros + gatos no suman el total esterilizado; se usa perros + gatos.",
                        int(malas.sum()))
    d = pd.concat([df.assign(_v=perros, especie="Perros"), df.assign(_v=gatos, especie="Gatos")])
    res.filas_validas = len(df)
    emitir(res, d, "BIO-05", valor="_v", desags=["especie"], anual=True, cubiertos=_cobertura(ctx.nombre, df["fecha"]))


@fuente("abg_vacunacion", "ABG", "Vacunación de perros", r"VACUNACIONPERROS|VACUNAS? QUINTUPLES", ["BIO-06"],
        periodicidad="Mensual")
def vacunacion(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["codigo_provincia", "vacunacion_fecha_1era_dosis"]).df
    res.filas_leidas = len(df)
    df = _codigos(res, df, columna(df, "codigo_provincia"), columna(df, "codigo_canton"), columna(df, "codigo_parroquia"))
    df = _fechas(res, df, columna(df, "vacunacion_fecha_1era_dosis"))
    m = a_numero(df[columna(df, "canino_macho")]).fillna(0)
    h = a_numero(df[columna(df, "canino_hembra")]).fillna(0)
    df["sexo"] = ["Macho" if a > 0 else ("Hembra" if b > 0 else None) for a, b in zip(m, h)]
    est = a_numero(df[columna(df, "canino_esterilizado")]).fillna(0)
    df["esterilizado"] = ["Sí" if e > 0 else "No" for e in est]
    res.filas_validas = len(df)
    emitir(res, df, "BIO-06", desags=["sexo", "esterilizado"], anual=True, cubiertos=meses_cubiertos(df["fecha"]),
           nota="Cada fila es un perro vacunado (primera dosis).")


@fuente("abg_granjas", "ABG", "Granjas avícolas certificadas", r"GRANJA.?AVICOLA", ["BIO-07"], periodicidad="Corte")
def granjas(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["codigo_provincia", "granja"]).df
    res.filas_leidas = len(df)
    df = _codigos(res, df, columna(df, "codigo_provincia"), columna(df, "codigo_canton"), columna(df, "codigo_parroquia"))
    anio = anio_desde_texto(ctx.nombre)
    meses = {"ENERO": 1, "FEBRERO": 2, "MARZO": 3, "ABRIL": 4, "MAYO": 5, "JUNIO": 6, "JULIO": 7, "AGOSTO": 8,
             "SEPTIEMBRE": 9, "OCTUBRE": 10, "NOVIEMBRE": 11, "DICIEMBRE": 12}
    mes = next((v for k, v in meses.items() if k in norm(ctx.nombre)), 12)
    if not anio:
        res.error("periodo", "El nombre del archivo debe indicar el año de corte (p. ej. ..._2024diciembre.csv).")
        return
    fin = Periodo.mes(anio, mes).fin
    df["_periodo"] = [Periodo.corte(fin)] * len(df)
    c_tipo = columna(df, "tipo_produccion", obligatoria=False)
    desags = []
    if c_tipo:
        df["tipo_produccion"] = df[c_tipo].map(lambda v: norm(v).capitalize() or None)
        desags.append("tipo_produccion")
    else:
        res.info("sin_tipo_produccion", "El archivo no trae el tipo de producción: se publica solo el total de granjas.")
    res.filas_validas = len(df)
    emitir(res, df, "BIO-07", desags=desags)
