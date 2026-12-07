"""Energía: reportes de ARCONEL (energía producida por central y facturación a clientes
regulados por parroquia), exportados del portal de estadísticas del sector eléctrico.

En Galápagos la generación térmica la reporta CELEC EP Termopichincha y la renovable la
Empresa Eléctrica Provincial Galápagos; las dos van en el sistema «No incorporado» (no
están conectadas al Sistema Nacional Interconectado).
"""
from __future__ import annotations

import pandas as pd

from ..lectura import columna, leer
from ..periodos import Periodo, anio_desde_texto, mes_desde_texto
from .. import territorio as T
from ..resultado import canton_de_isla, emitir_razon, ubicar
from ..texto import a_numero, norm
from . import Contexto, fuente

URL_ARCONEL = "https://www.controlrecursosyenergia.gob.ec/estadisticas-del-sector-electrico/"

# Sistema eléctrico de cada isla según el nombre de la central. Baltra (eólica y solar) está
# interconectada con Santa Cruz: su energía cuenta en el sistema de Santa Cruz.
SISTEMA_ISLA = (("FLOREANA", "ISL-FLO"), ("ISABELA", "ISL-ISA"), ("SAN CRISTOBAL", "ISL-SCR"),
                ("SANTA CRUZ", "ISL-SCZ"), ("BALTRA", "ISL-SCZ"), ("PUERTO AYORA", "ISL-SCZ"))
EMPRESAS_GALAPAGOS = ("GALAPAGOS", "TERMOPICHINCHA")


def _isla_de_central(central: object) -> str | None:
    n = norm(central)
    for clave, isla in SISTEMA_ISLA:
        if clave in n:
            return isla
    return None


@fuente("arconel_generacion", "ARCONEL", "Energía producida por central (sistemas no incorporados de Galápagos)",
        r"ARCONEL.*ENERGIA_?PRODUCIDA|RPCONSOLIDADOENERGIAPRODUCIDA", ["ENE-01"], periodicidad="Mensual", url=URL_ARCONEL)
def generacion(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["Central", "Tipo Energia", "Energia Bruta (MWh)"]).df
    res.filas_leidas = len(df)
    c_anio = columna(df, "Anio", "Año", obligatoria=False)
    anio_archivo = anio_desde_texto(ctx.nombre)
    if not c_anio and not anio_archivo:
        res.error("periodo", "El reporte no trae el año: inclúyalo en el nombre del archivo "
                             "(p. ej. ARCONEL_EnergiaProducida_2025.xlsx).")
        return
    empresa = df[columna(df, "Empresa")].map(norm)
    sistema = df[columna(df, "Sistema")].map(norm)
    df["_isla"] = df[columna(df, "Central")].map(_isla_de_central)
    galapagos = empresa.map(lambda e: any(k in e for k in EMPRESAS_GALAPAGOS)) & sistema.str.startswith("NO INC") \
        & df["_isla"].notna()
    df = df[galapagos].copy()
    if df.empty:
        res.error("sin_valores", "El reporte no trae centrales de Galápagos (E.E. Galápagos o CELEC Termopichincha "
                                 "en sistemas no incorporados).")
        return
    df["_canton"] = df["_isla"].map(canton_de_isla)
    df["_parroquia"] = None
    df["mwh"] = a_numero(df[columna(df, "Energia Bruta (MWh)")]).fillna(0)
    df["anio"] = df[c_anio].map(anio_desde_texto) if c_anio else anio_archivo
    df["mes"] = df[columna(df, "Id Mes", "Mes")].map(mes_desde_texto)
    malas = df["mes"].isna() | df["anio"].isna()
    res.descartar("fecha_invalida", int(malas.sum()), "Filas sin mes o año legible.")
    df = df[~malas].copy()
    df["_periodo"] = [Periodo.mes(int(a), int(m)) for a, m in zip(df["anio"], df["mes"])]
    df["renovable"] = df[columna(df, "Tipo Energia")].map(lambda v: norm(v) == "RENOVABLE")
    df["mwh_ren"] = df["mwh"].where(df["renovable"], 0.0)
    df["tecnologia"] = df[columna(df, "Tipo Central")].map(lambda v: str(v).strip() or None).where(df["renovable"])
    res.filas_validas = len(df)
    res.meta["centrales"] = sorted(df[columna(df, "Central")].dropna().unique().tolist())

    # Mensual y, para los años con los 12 meses, el total del año.
    _emitir_renovable(res, df)
    meses = df.groupby("anio")["mes"].nunique()
    completos = [a for a, n in meses.items() if n == 12]
    if completos:
        anual = df[df["anio"].isin(completos)].copy()
        anual["_periodo"] = [Periodo.anio(int(a)) for a in anual["anio"]]
        _emitir_renovable(res, anual)


def _emitir_renovable(res, df: pd.DataFrame) -> None:
    """Porcentaje renovable sobre TODA la energía producida, y la parte de cada tecnología
    renovable sobre ese mismo total (solar + eólica = renovable)."""
    nota = ("Porcentaje de la energía bruta producida en las centrales de Galápagos que es renovable (solar y eólica). "
            "Baltra cuenta en el sistema de Santa Cruz.")
    trabajo = df.assign(_provincia=T.PROVINCIA)
    tecnologias = sorted(t for t in trabajo["tecnologia"].dropna().unique())
    for t in tecnologias:
        trabajo["_t_" + t] = trabajo["mwh"].where(trabajo["tecnologia"] == t, 0.0)
    columnas = ["mwh", "mwh_ren", *("_t_" + t for t in tecnologias)]
    for nivel in ("_provincia", "_canton", "_isla"):
        tabla = trabajo.groupby(["_periodo", nivel], sort=False)[columnas].sum()
        for (periodo, territorio), fila in tabla.iterrows():
            total = fila["mwh"]
            if total <= 0:
                continue
            res.agregar("ENE-01", territorio, periodo, fila["mwh_ren"] / total * 100, numerador=fila["mwh_ren"],
                        denominador=total, nota=nota)
            for t in tecnologias:
                res.agregar("ENE-01", territorio, periodo, fila["_t_" + t] / total * 100, numerador=fila["_t_" + t],
                            denominador=total, desag={"tecnologia": t}, nota=nota)


@fuente("arconel_facturacion", "ARCONEL", "Facturación a clientes regulados por parroquia",
        r"ARCONEL.*FACTURACION|RPCONSOLIDADOFACCLIREG", ["ENE-02"], periodicidad="Mensual", url=URL_ARCONEL)
def facturacion(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["Provincia", "Numero Clientes", "Energia Facturada (kWh)"]).df
    res.filas_leidas = len(df)
    df = ubicar(res, df, columna(df, "Provincia"), columna(df, "Canton"), columna(df, "Parroquia"))
    df["anio"] = df[columna(df, "Anio", "Año")].map(anio_desde_texto)
    df["mes"] = df[columna(df, "Mes")].map(mes_desde_texto)
    malas = df["mes"].isna() | df["anio"].isna()
    res.descartar("fecha_invalida", int(malas.sum()), "Filas sin mes o año legible.")
    df = df[~malas].copy()
    df["_periodo"] = [Periodo.mes(int(a), int(m)) for a, m in zip(df["anio"], df["mes"])]
    df["kwh"] = a_numero(df[columna(df, "Energia Facturada (kWh)")]).fillna(0)
    df["clientes"] = a_numero(df[columna(df, "Numero Clientes")]).fillna(0)
    # El alumbrado público es un solo «cliente» con cientos de miles de kWh: cuenta en el total
    # (como lo calcula ARCONEL) pero no se publica como categoría.
    df["grupo"] = df[columna(df, "Grupo Consumo")].map(
        lambda v: None if norm(v).startswith("ALUMBRADO") else (str(v).strip().capitalize() or None))
    res.filas_validas = len(df)
    emitir_razon(res, df, "ENE-02", "kwh", "clientes", factor=1.0, desags=["grupo"],
                 niveles=["provincia", "canton", "parroquia"],
                 nota="Energía facturada en el mes dividida para los clientes regulados facturados ese mes.")
    if not df.empty:
        res.meta["empresas"] = sorted(df[columna(df, "Empresa")].dropna().astype(str).unique().tolist())
