"""DIRNEA (Armada): zarpes y arribos, certificados de naves y de gente de mar."""
from __future__ import annotations

import csv

import pandas as pd

from ..lectura import columna, leer
from ..periodos import Periodo, a_fecha
from ..resultado import canton_de_isla, emitir, meses_parciales
from ..texto import norm
from . import Contexto, fuente

CAPITANIAS = {"CAPAYO": "ISL-SCZ", "CAPBAQ": "ISL-SCR", "CAPVIL": "ISL-ISA", "CAPSEY": "ISL-BAL", "CAPFLO": "ISL-FLO"}


def _isla_capitania(res, df) -> pd.DataFrame:
    c = columna(df, "Capitanía de puerto", "Capitania de puerto", "Capitanía")
    df = df.copy()
    df["capitania"] = df[c].map(norm)
    df["_isla"] = df["capitania"].map(lambda v: next((i for k, i in CAPITANIAS.items() if v.startswith(k)), None))
    sin = df["_isla"].isna()
    if sin.any():
        res.info("capitania_provincial", f"{int(sin.sum())} registros emitidos por la Dirección Regional o una capitanía "
                 "sin isla identificable: cuentan solo en el total provincial.", int(sin.sum()),
                 df.loc[sin, "capitania"].unique()[:5].tolist())
    df["_canton"] = df["_isla"].map(canton_de_isla)
    res.info("capitanias", "Las capitanías se traducen a islas: CAPAYO→Santa Cruz, CAPBAQ→San Cristóbal, "
             "CAPVIL→Isabela, CAPSEY→Baltra.")
    return df


def _galapagos(res, df) -> pd.DataFrame:
    c = columna(df, "Provincia")
    gal = df[c].map(norm).str.startswith("GALAPAGOS")
    res.descartar("fuera_galapagos", int((~gal).sum()), "Filas de otras provincias (no se usan).", "info")
    return df[gal].copy()


@fuente("dirnea_zarpes", "DIRNEA", "Zarpes y arribos emitidos", r"ZARPES", ["CON-04"], periodicidad="Mensual")
def zarpes(ctx: Contexto) -> None:
    res = ctx.res
    tabla = leer(ctx.ruta, esperadas=["Provincia", "Capitanía de puerto", "Zarpes emitidos"])
    df = tabla.df
    res.filas_leidas = len(df)
    if tabla.cortada_en_limite_excel():
        res.error("archivo_cortado", f"El archivo tiene {len(df):,} filas, el máximo de una hoja de Excel antigua (.xls): "
                  "está incompleto. Los totales saldrían subestimados; pida la base completa a la DIRNEA.", len(df))
    df = _galapagos(res, df)
    df = _isla_capitania(res, df)
    filas = []
    for tipo, col in (("Zarpe", columna(df, "Zarpes emitidos")), ("Arribo", columna(df, "Arribos emitidos"))):
        f = a_fecha(df[col], minimo=pd.Timestamp("2015-01-01").date())
        filas.append(df.assign(fecha=f, movimiento=tipo)[f.notna()])
    d = pd.concat(filas)
    d["_periodo"] = d["fecha"].map(lambda x: Periodo.mes(x.year, x.month))
    d["trafico"] = d[columna(d, "Tráfico", "Trafico")].map(lambda v: norm(v).capitalize() or None)
    res.filas_validas = len(df)
    emitir(res, d, "CON-04", desags=["movimiento", "trafico"], niveles=["provincia", "canton", "isla"], anual=True,
           parciales=meses_parciales(d["fecha"], tolerancia_dias=1),
           nota="Permisos emitidos (zarpes y arribos) por capitanía de puerto.")


def _corte(ctx):
    return Periodo.corte(ctx.fecha_corte)


def _csv_anidado(res, df: pd.DataFrame) -> pd.DataFrame:
    """El archivo de naves 2024 trae las seis primeras columnas como un CSV con comas dentro de
    un CSV con punto y coma («Provincia,Dirección Regional,…,Uso;;;;;;Fecha de corte», y los
    valores con coma entre comillas dobles). Esa columna se vuelve a partir con el lector CSV."""
    for c in list(df.columns):
        nombres = next(csv.reader([str(c)]))
        if len(nombres) < 3:
            continue
        nombres = [n.strip() for n in nombres]
        filas = [next(csv.reader([v])) if isinstance(v, str) and v else [] for v in df[c]]
        malas = sum(len(f) != len(nombres) for f in filas if f)
        filas = [(f + [""] * len(nombres))[:len(nombres)] for f in filas]
        partes = pd.DataFrame(filas, columns=nombres, index=df.index)
        df = pd.concat([partes, df.drop(columns=[c])], axis=1)
        res.info("csv_anidado", f"La columna «{c[:60]}…» traía {len(nombres)} columnas separadas por comas dentro del "
                 "archivo separado por punto y coma: se separaron.", int(malas), [])
    return df


def _cortes_archivo(res, ctx, df: pd.DataFrame) -> pd.Series:
    """El corte de cada fila según la columna «Fecha de corte» del archivo (el de 2024 trae dos:
    30/6 y 31/12, uno por semestre); si no la trae, el de la carga para todas las filas."""
    general = _corte(ctx)
    c = columna(df, "Fecha de corte", obligatoria=False)
    if not c:
        return pd.Series([general] * len(df), index=df.index, dtype=object)
    f = a_fecha(df[c])
    if f.isna().all():
        return pd.Series([general] * len(df), index=df.index, dtype=object)
    sin = f.isna()
    if sin.any():
        res.advertencia("sin_fecha_corte", "Filas sin fecha de corte: se les asigna la más reciente del archivo.",
                        int(sin.sum()))
        f = f.fillna(f.max())
    if f.dt.date.nunique() > 1:
        res.info("varias_fechas_corte", "El archivo trae más de una fecha de corte: se publica un valor por cada una.",
                 int(f.dt.date.nunique()), sorted({str(x) for x in f.dt.date})[-5:])
    return f.map(lambda d: Periodo.corte(d.date()))


@fuente("dirnea_naves", "DIRNEA", "Certificados estatutarios de naves emitidos", r"CERTIFICADOS.?ESTATUTARIOS.?(DE.?)?NAVES",
        ["CON-05"], periodicidad="Corte")
def naves(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["Provincia", "Capitanía de puerto", "Tipo de Nave"]).df
    df = _csv_anidado(res, df)
    if columna(df, "Tipo de Nave", obligatoria=False) is None:
        res.error("estructura", "El archivo parece ser el diccionario de datos, no el conjunto de datos.")
        return
    res.filas_leidas = len(df)
    df = _galapagos(res, df)
    df = _isla_capitania(res, df)
    df["_periodo"] = _cortes_archivo(res, ctx, df)
    df["certificado"] = df[columna(df, "Certificado Estatutario Emitido", "Certificado Estatutario")].map(
        lambda v: norm(v).capitalize() or None)
    df["tipo_nave"] = df[columna(df, "Tipo de Nave")].map(lambda v: norm(v).capitalize() or None)
    df["uso"] = df[columna(df, "Uso")].map(lambda v: norm(v).capitalize() or None)
    res.filas_validas = len(df)
    res.info("sin_fecha", "La base no trae fecha de emisión: se registra con la fecha de corte del archivo o, si no "
             "la trae, con la de la carga.")
    emitir(res, df, "CON-05", desags=["certificado", "tipo_nave", "uso"], niveles=["provincia", "canton", "isla"])
