"""DPNG: base histórica de visitantes a las áreas protegidas de Galápagos."""
from __future__ import annotations

import pandas as pd

from ..lectura import columna, hojas, leer_excel
from ..periodos import Periodo, a_fecha
from ..resultado import canton_de_isla, emitir, meses_parciales
from ..texto import a_numero, norm
from . import Contexto, fuente

PUERTO_A_ISLA = {"BALTRA": "ISL-BAL", "SAN CRISTOBAL": "ISL-SCR", "ISABELA": "ISL-ISA", "SANTA CRUZ": "ISL-SCZ"}


@fuente("dpng_visitantes", "DPNG", "Base histórica de visitantes a las áreas protegidas", r"DPNG|VISITANTES",
        ["TUR-01"], periodicidad="Mensual",
        descripcion="Ingresos de visitantes por puerto de entrada (aeropuerto) y procedencia.",
        url="https://www.galapagos.gob.ec/estadisticas/")
def visitantes(ctx: Contexto) -> None:
    res = ctx.res
    nombres = hojas(ctx.ruta)
    hoja = next((h for h in nombres if norm(h) in {"BASE_HISTORICA", "BASE HISTORICA"}), None)
    if hoja is None:
        hoja = next((h for h in nombres if "BASE" in norm(h)), nombres[0])
    tabla = leer_excel(ctx.ruta, hoja=hoja, esperadas=["FECHA", "PUERTO DE ENTRADA", "PROCEDENCIA", "TOTAL"])
    df = tabla.df
    res.filas_leidas = len(df)
    c_fecha = columna(df, "Fecha")
    c_puerto = columna(df, "Puerto de entrada", "Puerto")
    c_proc = columna(df, "Procedencia")
    c_total = columna(df, "Total", "Visitantes")
    d = pd.DataFrame({
        "fecha": a_fecha(df[c_fecha], minimo=pd.Timestamp("1979-01-01").date()),
        "puerto": df[c_puerto].map(norm),
        "procedencia": df[c_proc].map(lambda v: "Extranjera" if norm(v).startswith("EXTRAN") else
                                       ("Nacional" if norm(v).startswith("NACION") else None)),
        "total": a_numero(df[c_total]),
    })
    sin_fecha = d["fecha"].isna()
    res.descartar("fecha_invalida", int(sin_fecha.sum()), "Filas sin fecha válida.")
    d = d[~sin_fecha]
    d["_isla"] = d["puerto"].map(PUERTO_A_ISLA)
    sin_isla = d["_isla"].isna()
    res.descartar("puerto_desconocido", int(sin_isla.sum()), "Puerto de entrada no reconocido.", "advertencia",
                  d.loc[sin_isla, "puerto"].unique()[:5].tolist())
    d = d[~sin_isla]
    neg = d["total"].isna() | (d["total"] < 0)
    res.descartar("total_invalido", int(neg.sum()), "Total vacío o negativo.")
    d = d[~neg].copy()
    # Varias filas con la misma fecha, puerto y procedencia son legítimas (un registro
    # por vuelo o por día dentro del mes): no se deduplican. El control contra el
    # resumen oficial de abajo es el que detecta dobles cargas.
    res.filas_validas = len(d)
    d["_canton"] = d["_isla"].map(canton_de_isla)
    d["_periodo"] = d["fecha"].map(lambda f: Periodo.mes(f.year, f.month))
    d["puerto_entrada"] = d["puerto"].str.title()
    emitir(res, d, "TUR-01", valor="total", desags=["procedencia", "puerto_entrada"], niveles=["provincia", "isla"],
           anual=True, parciales=meses_parciales(d["fecha"], tolerancia_dias=6))
    # Control cruzado contra la hoja de resumen anual que publica la propia DPNG.
    resumen = next((h for h in nombres if norm(h) in {"RESUMEN", "1979_2025"}), None)
    if resumen:
        r = leer_excel(ctx.ruta, hoja=resumen).df
        c_a = r.columns[0]
        c_t = columna(r, "Total general", "Total", obligatoria=False)
        if c_t:
            tot = a_numero(r[c_t])
            oficial = {int(a): t for a, t in zip(r[c_a], tot) if str(a).strip().isdigit()}
            calc = d.groupby(d["fecha"].dt.year)["total"].sum()
            difs = [(a, oficial[a], float(v)) for a, v in calc.items() if a in oficial and oficial[a]
                    and abs(float(v) - oficial[a]) / oficial[a] > 0.005]
            if difs:
                res.advertencia("control_resumen", "El total anual calculado difiere más de 0,5 % del resumen que "
                                "publica la DPNG en el mismo archivo.", len(difs), difs[:5])
            else:
                res.info("control_resumen", "Los totales anuales coinciden con el resumen oficial del archivo.")
