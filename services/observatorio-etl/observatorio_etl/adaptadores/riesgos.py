"""Riesgos y seguridad: ECU 911, Ministerio del Interior (homicidios, detenidos,
desaparecidos) y comités comunitarios de la SNGR."""
from __future__ import annotations

import pandas as pd

from ..lectura import columna, hojas, leer, leer_excel
from ..periodos import Periodo, a_fecha, anio_desde_texto
from ..resultado import emitir, meses_parciales, ubicar
from ..texto import norm
from . import Contexto, fuente


def _mensual(res, df, c_fecha, etiqueta="Fecha") -> pd.DataFrame:
    df = df.copy()
    df["fecha"] = a_fecha(df[c_fecha], minimo=pd.Timestamp("2000-01-01").date())
    sin = df["fecha"].isna()
    res.descartar("fecha_invalida", int(sin.sum()), f"{etiqueta} vacía o fuera de rango.")
    df = df[~sin].copy()
    df["_periodo"] = df["fecha"].map(lambda d: Periodo.mes(d.year, d.month))
    return df


def _hoja_datos(ruta: str, esperadas: list[str]):
    for h in hojas(ruta):
        t = leer_excel(ruta, hoja=h, esperadas=esperadas)
        if all(columna(t.df, e, obligatoria=False) for e in esperadas[:1]):
            return t.df
    return pd.DataFrame()


@fuente("ecu911_incidentes", "ECU 911", "Base de incidentes atendidos", r"ECU ?911|INCIDENTES_", ["RIE-01"],
        periodicidad="Mensual", url="https://www.ecu911.gob.ec/datos-abiertos/")
def ecu911(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["FECHA", "PROVINCIA", "SERVICIO"]).df
    res.filas_leidas = len(df)
    df = ubicar(res, df, columna(df, "provincia"), columna(df, "Canton"),
                columna(df, "Cod_Parroquia", "Parroquia"))
    df = _mensual(res, df, columna(df, "Fecha"))
    df["servicio"] = df[columna(df, "Servicio")].map(lambda v: v.strip() if isinstance(v, str) and v.strip() else "Sin servicio")
    sin_serv = (df["servicio"] == "Sin servicio").sum()
    if sin_serv:
        res.info("sin_servicio", f"{sin_serv} incidentes sin servicio asignado: cuentan en el total.", int(sin_serv))
    c_sub = columna(df, "Subtipo", obligatoria=False)
    res.filas_validas = len(df)
    emitir(res, df, "RIE-01", desags=["servicio"], anual=True,
           parciales=meses_parciales(df["fecha"], tolerancia_dias=1))
    if c_sub:
        res.meta["subtipos_frecuentes"] = df[c_sub].value_counts().head(10).to_dict()


def _mdi(ctx: Contexto, indicador: str, esperadas: list[str], col_fecha: tuple[str, ...], desags: dict) -> None:
    res = ctx.res
    df = _hoja_datos(ctx.ruta, esperadas)
    if df.empty:
        res.error("estructura", "No se encontró la hoja de datos (la primera hoja del MDI es solo de contenido).")
        return
    res.filas_leidas = len(df)
    df = ubicar(res, df, columna(df, "codigo_provincia", "provincia", "nombre_provincia"),
                columna(df, "codigo_canton", "canton", "nombre_canton"),
                columna(df, "codigo_parroquia", obligatoria=False))
    df = _mensual(res, df, columna(df, *col_fecha))
    nombres = []
    for nombre, cands in desags.items():
        c = columna(df, *cands, obligatoria=False)
        if c:
            df[nombre] = df[c].map(lambda v: norm(v).capitalize() if norm(v) not in ("", "SIN_DATO", "SE_DESCONOCE",
                                                                                         "NO_APLICA") else None)
            nombres.append(nombre)
    res.filas_validas = len(df)
    emitir(res, df, indicador, desags=nombres, niveles=["provincia", "canton"], anual=True,
           parciales=meses_parciales(df["fecha"], tolerancia_dias=1) if len(df) else None)
    if df.empty:
        res.info("sin_casos", "El archivo no registra casos en Galápagos en el periodo.")


@fuente("mdi_homicidios", "Ministerio del Interior", "Homicidios intencionales", r"HOMICIDIOS?INTENCIONAL|MDI_HOMICIDIOS",
        ["AUX-HOM"], periodicidad="Mensual")
def homicidios(ctx: Contexto) -> None:
    _mdi(ctx, "AUX-HOM", ["tipo_muerte", "codigo_provincia"], ("fecha_infraccion",),
         {"sexo": ("sexo",), "arma": ("arma",)})
    _sin_casos_cero(ctx, "AUX-HOM")


@fuente("mdi_detenidos", "Ministerio del Interior", "Personas detenidas y aprehendidas", r"DETENIDOS",
        ["SEG-02"], periodicidad="Mensual")
def detenidos(ctx: Contexto) -> None:
    _mdi(ctx, "SEG-02", ["codigo_iccs", "codigo_provincia"], ("fecha_detencion_aprehension",),
         {"tipo": ("tipo",), "sexo": ("sexo",), "infraccion": ("presunta_infraccion",)})


@fuente("mdi_desaparecidos", "Ministerio del Interior", "Personas desaparecidas", r"DESAPARECIDAS",
        ["SEG-03"], periodicidad="Mensual")
def desaparecidos(ctx: Contexto) -> None:
    _mdi(ctx, "SEG-03", ["fecha_desaparicion", "codigo_provincia"], ("fecha_desaparicion", "fecha_denuncia"),
         {"situacion": ("situacion_actual",), "sexo": ("sexo",)})


def _sin_casos_cero(ctx: Contexto, indicador: str) -> None:
    """Un mes sin homicidios en Galápagos es un 0 real, no un dato faltante: se emiten
    los ceros de los meses que el archivo cubre a nivel nacional."""
    res = ctx.res
    df = _hoja_datos(ctx.ruta, ["tipo_muerte", "codigo_provincia"])
    if df.empty:
        return
    f = a_fecha(df[columna(df, "fecha_infraccion")], minimo=pd.Timestamp("2000-01-01").date()).dropna()
    if f.empty:
        return
    parciales = meses_parciales(f, tolerancia_dias=1)
    from .. import territorio as T
    meses = sorted({(d.year, d.month) for d in f})
    for anio, mes in meses:
        p = Periodo.mes(anio, mes)
        for terr in [T.PROVINCIA, *T.CANTONES]:
            clave_existe = any(v.indicador == indicador and v.territorio == terr and v.periodo == p and not v.desag
                               for v in res.valores.values())
            if not clave_existe:
                res.agregar(indicador, terr, p, 0.0, calidad="aceptable" if p in parciales else "buena",
                            nota=parciales.get(p))
    anios = {a for a, _ in meses}
    for anio in anios:
        n = len({m for a, m in meses if a == anio})
        p = Periodo.anio(anio)
        for terr in [T.PROVINCIA, *T.CANTONES]:
            if not any(v.indicador == indicador and v.territorio == terr and v.periodo == p and not v.desag
                       for v in res.valores.values()):
                res.agregar(indicador, terr, p, 0.0, calidad="buena" if n == 12 else "aceptable",
                            nota=None if n == 12 else f"Año incompleto: el archivo trae {n} de 12 meses.")


@fuente("sngr_comites", "SNGR", "Comités comunitarios de gestión de riesgos", r"COMITES_COMUNITARIOS|COMITES COMUNITARIOS",
        ["RIE-03"], periodicidad="Anual")
def comites(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["PROVINCIA", "CANTON", "PARROQUIA"]).df
    res.filas_leidas = len(df)
    df = ubicar(res, df, columna(df, "PROVINCIA"), columna(df, "CANTÓN", "CANTON"), columna(df, "PARROQUIA"))
    df["anio"] = df[columna(df, "AÑO", "ANIO")].map(anio_desde_texto)
    df = df[df["anio"].notna()].copy()
    df["_periodo"] = df["anio"].map(lambda a: Periodo.anio(int(a)))
    df["proceso"] = df[columna(df, "PROCESO")].map(lambda v: norm(v).capitalize() or None)
    df["amenaza"] = df[columna(df, "PRINCIPAL AMENAZA")].map(lambda v: norm(v).capitalize() or None)
    res.filas_validas = len(df)
    if df.empty:
        res.info("sin_casos", "El archivo no registra comités en Galápagos.")
    emitir(res, df, "RIE-03", desags=["proceso", "amenaza"])
