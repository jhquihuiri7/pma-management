"""Clima y océano: INAMHI (precipitación y temperatura mensual por estación) e
INOCAR (altura horaria predicha de marea)."""
from __future__ import annotations

import pandas as pd

from .. import territorio as T
from ..lectura import columna, leer
from ..periodos import Periodo, anio_desde_texto
from ..resultado import emitir_tabla
from ..texto import a_numero, norm
from . import Contexto, fuente

MESES_COL = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]
# Rangos físicamente plausibles para Galápagos (se marcan, no se corrigen).
RANGOS = {"CLI-01": (0, 2500), "CLI-02": (10, 35)}  # El Niño 1982-83 superó 1.500 mm/mes en la parte alta


def _inamhi(ctx: Contexto, indicador: str, variable: str) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["Estacion", "anio", "ene"]).df
    res.filas_leidas = len(df)
    c_est = columna(df, "Estacion", "Código", "Codigo")
    df["_est"] = "EST-" + df[c_est].astype(str).str.strip().str.upper()
    gal = df["_est"].isin(T.ESTACIONES.keys())
    res.descartar("fuera_galapagos", int((~gal).sum()), "Estaciones fuera de Galápagos (no se usan).", "info")
    df = df[gal].copy()
    res.filas_validas = len(df)
    if df.empty:
        return
    c_anio = columna(df, "anio", "año")
    minimo, maximo = RANGOS[indicador]
    filas, fuera, dups = [], [], 0
    vistos = set()
    for _, fila in df.iterrows():
        anio = anio_desde_texto(fila[c_anio])
        if not anio:
            continue
        valores = a_numero(pd.Series([fila.get(columna(df, m)) for m in MESES_COL]))
        for i, v in enumerate(valores, start=1):
            if pd.isna(v):
                continue
            k = (fila["_est"], anio, i)
            if k in vistos:
                dups += 1
                continue
            vistos.add(k)
            calidad, nota = "buena", None
            if not (minimo <= v <= maximo):
                fuera.append([fila["_est"], f"{anio}-{i:02d}", v])
                calidad, nota = "baja", f"Valor fuera del rango plausible para Galápagos ({minimo}–{maximo})."
            filas.append({"territorio": fila["_est"], "periodo": Periodo.mes(anio, i), "valor": float(v),
                          "calidad": calidad, "nota": nota})
    if dups:
        res.advertencia("estacion_mes_duplicado", "Estación-mes repetido: se conserva el primero.", dups)
    if fuera:
        res.advertencia("fuera_de_rango", f"{len(fuera)} valores de {variable} fuera del rango plausible: se publican con "
                        "calidad baja para revisión.", len(fuera), fuera[:5])
    emitir_tabla(res, filas, indicador)
    res.meta["estaciones"] = sorted(df["_est"].unique().tolist())


@fuente("inamhi_precipitacion", "INAMHI", "Precipitación total mensual por estación", r"INAMHI.?PRECIPITACION|PRECIPITACION TOTAL",
        ["CLI-01"], periodicidad="Mensual", url="https://www.inamhi.gob.ec/")
def precipitacion(ctx: Contexto) -> None:
    _inamhi(ctx, "CLI-01", "precipitación")


@fuente("inamhi_temperatura", "INAMHI", "Temperatura media mensual por estación", r"INAMHI.?TEMPERATURAMEDIA|TEMPERATURA MEDIA",
        ["CLI-02"], periodicidad="Mensual", url="https://www.inamhi.gob.ec/")
def temperatura(ctx: Contexto) -> None:
    _inamhi(ctx, "CLI-02", "temperatura media")


PUERTOS_COL = {"SANTA_CRUZ": "PTO-SCZ", "SANTA CRUZ": "PTO-SCZ", "BALTRA": "PTO-BAL"}


@fuente("inocar_marea", "INOCAR", "Altura horaria predicha de marea", r"INOCAR_ALTURA_HORARIA|ALTURA HORARIA PREDICHA",
        ["CLI-03"], periodicidad="Diaria (archivo anual)", url="https://www.inocar.mil.ec/")
def marea(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["FECHA", "SANTA_CRUZ"]).df
    res.filas_leidas = len(df)
    # La columna de la fecha se llama «FECHA», «YYYY-MM-DD» (2021) o no tiene nombre (2022).
    c_f = columna(df, "FECHA", "YYYY-MM-DD", obligatoria=False) or df.columns[0]
    # Formato mixto: «2025-01-01» a medianoche y «2025-01-01 01:00:00» en las demás horas. Sin
    # format="ISO8601" pandas fija el formato con la primera fila y pierde 23 de cada 24 horas
    # (la carga .xls de 2024 publicó pleamar = bajamar y rango 0).
    f = pd.to_datetime(df[c_f].astype(str).str.strip().str.replace("T", " "), format="ISO8601", errors="coerce")
    malas = f.isna()
    res.descartar("fecha_invalida", int(malas.sum()), "Horas sin fecha legible.")
    filas = []
    for col in df.columns:
        puerto = PUERTOS_COL.get(norm(col).replace(" ", "_")) or PUERTOS_COL.get(norm(col))
        if not puerto:
            continue
        serie = pd.DataFrame({"f": f, "v": a_numero(df[col])}).dropna()
        dup = serie.duplicated("f")
        if dup.any():
            res.advertencia("hora_duplicada", f"{puerto}: horas repetidas, se conserva la primera.", int(dup.sum()))
            serie = serie[~dup]
        diario = serie.groupby(serie["f"].dt.date)["v"].agg(["max", "min", "count"])
        incompletos = diario[diario["count"] < 24]
        if len(incompletos):
            res.info("dia_incompleto", f"{puerto}: {len(incompletos)} días con menos de 24 horas predichas.", len(incompletos))
        for dia, r in diario.iterrows():
            p = Periodo.dia(dia)
            cal = "buena" if r["count"] >= 24 else "aceptable"
            filas.append({"territorio": puerto, "periodo": p, "valor": float(r["max"]), "calidad": cal, "n_casos": int(r["count"]),
                          "nota": "Pleamar máxima del día (altura predicha sobre el nivel de reducción)."})
            filas.append({"territorio": puerto, "periodo": p, "valor": float(r["min"]), "calidad": cal, "n_casos": int(r["count"]),
                          "desag": {"estadistico": "Bajamar mínima"}})
            filas.append({"territorio": puerto, "periodo": p, "valor": float(r["max"] - r["min"]), "calidad": cal,
                          "n_casos": int(r["count"]), "desag": {"estadistico": "Rango"}})
    res.filas_validas = int((~malas).sum())
    if not filas:
        res.error("sin_puertos", "El archivo no trae columnas de los mareógrafos de Galápagos (SANTA_CRUZ, BALTRA).")
        return
    rangos = [x["valor"] for x in filas if (x.get("desag") or {}).get("estadistico") == "Rango"]
    if rangos and sum(1 for r in rangos if r <= 0) > 0.5 * len(rangos):
        res.error("marea_sin_rango", "La mayoría de los días tienen pleamar = bajamar (rango 0): las horas no se leyeron bien. "
                  "No se publica.", sum(1 for r in rangos if r <= 0))
    emitir_tabla(res, filas, "CLI-03")
