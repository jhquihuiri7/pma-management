"""Riesgos y seguridad: ECU 911, Ministerio del Interior (homicidios, detenidos,
desaparecidos) y comités comunitarios de la SNGR."""
from __future__ import annotations

import re

import pandas as pd

from ..lectura import columna, hojas, leer, leer_excel
from ..periodos import Periodo, a_fecha, anio_desde_texto
from .. import territorio as T
from ..resultado import emitir, emitir_tabla, meses_con_datos, meses_parciales, ubicar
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


def _hoja_datos(ruta: str, esperadas: list[str], columnas_usadas: list[str] | None = None):
    for h in hojas(ruta):
        t = leer_excel(ruta, hoja=h, esperadas=esperadas, columnas_usadas=columnas_usadas)
        if all(columna(t.df, e, obligatoria=False) for e in esperadas[:1]):
            return t.df
    return pd.DataFrame()


# Siniestros de tránsito (SEG-05): subtipos del ECU 911 que describen un choque, atropello,
# volcamiento u otro accidente de vehículos, en cualquier servicio (Tránsito y Movilidad,
# Gestión Sanitaria o Seguridad Ciudadana). No cuentan los operativos ni las contravenciones.
SINIESTRO = re.compile(r"ACCIDENTE.*TRANSITO|TRANSITO.*ACCIDENTE|CHOQUE|ATROPELL|ARROLLAM|ESTRELLAM|PERDIDA DE CARRIL|"
                       r"VOLCAM|ENCUNETAM|ROZAMIENTO|COLISION|ATIPICO|CAIDA DE PASAJERO")
# Emergencias marítimas (SEG-06): incidentes de la Armada en espacios acuáticos. «Espacios
# acuáticos» es una categoría general del ECU 911 (hasta 2025 incluye casi todo lo que ocurre en
# el mar); los controles de embarcaciones, patrullajes y apoyos a otras instituciones no cuentan.
MARITIMO = re.compile(r"ESPACIOS ACUATICOS|EMBARCACION|NAUFRAG|HOMBRE AL AGUA|DERRAME")
NO_MARITIMO = re.compile(r"CONTROL|PATRULL|ROBO")


def _gravedad(sub: str) -> str:
    s = norm(sub).replace("_", " ")
    if "MUERTE" in s or "FALLEC" in s:
        return "Con fallecidos"
    if "CON HERIDOS" in s:
        return "Con heridos"
    if "SIN HERIDOS" in s or "DANOS MATERIALES" in s:
        return "Sin heridos"
    return "Sin detalle"


@fuente("ecu911_incidentes", "ECU 911", "Base de incidentes atendidos", r"ECU ?911|INCIDENTES_", ["RIE-01", "SEG-05", "SEG-06"],
        periodicidad="Mensual", url="https://www.ecu911.gob.ec/datos-abiertos/")
def ecu911(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["FECHA", "PROVINCIA", "SERVICIO"]).df
    res.filas_leidas = len(df)
    # Meses que cubre el archivo nacional: un mes sin siniestros en Galápagos es un 0.
    cubiertos = meses_con_datos(a_fecha(df[columna(df, "Fecha")], minimo=pd.Timestamp("2000-01-01").date()))
    df = ubicar(res, df, columna(df, "provincia"), columna(df, "Canton"),
                columna(df, "Cod_Parroquia", "Parroquia"))
    df = _mensual(res, df, columna(df, "Fecha"))
    df["servicio"] = df[columna(df, "Servicio")].map(lambda v: v.strip() if isinstance(v, str) and v.strip() else "Sin servicio")
    sin_serv = (df["servicio"] == "Sin servicio").sum()
    if sin_serv:
        res.info("sin_servicio", f"{sin_serv} incidentes sin servicio asignado: cuentan en el total.", int(sin_serv))
    c_sub = columna(df, "Subtipo", obligatoria=False)
    res.filas_validas = len(df)
    parciales = meses_parciales(df["fecha"], tolerancia_dias=1)
    emitir(res, df, "RIE-01", desags=["servicio"], anual=True, parciales=parciales)
    if not c_sub:
        return
    res.meta["subtipos_frecuentes"] = df[c_sub].value_counts().head(10).to_dict()
    sub = df[c_sub].map(lambda v: norm(v).replace("_", " ") if isinstance(v, str) else "")
    serv = df["servicio"].map(lambda v: norm(v).replace("_", " "))
    siniestros = df[sub.str.contains(SINIESTRO)].copy()
    siniestros["gravedad"] = siniestros[c_sub].map(_gravedad)
    emitir(res, siniestros, "SEG-05", desags=["gravedad"], niveles=["provincia", "canton"], anual=True,
           parciales=parciales, cubiertos=cubiertos,
           nota="Incidentes de tránsito (choques, atropellos, volcamientos y otros) coordinados por el ECU 911.")
    marit = df[sub.str.contains(MARITIMO) & ~sub.str.contains(NO_MARITIMO) & serv.str.contains("MILITAR")].copy()
    marit["tipo"] = marit[c_sub].map(lambda v: str(v).strip() or None)
    emitir(res, marit, "SEG-06", desags=["tipo"], niveles=["provincia", "canton"], anual=True,
           parciales=parciales, cubiertos=cubiertos, calidad="aceptable",
           nota="Incidentes de la Armada en espacios acuáticos coordinados por el ECU 911, sin los controles de "
                "embarcaciones. «Espacios acuáticos» es una categoría general del ECU 911 que puede incluir "
                "actividades que no son emergencias.")


def _mdi(ctx: Contexto, indicador: str, esperadas: list[str], col_fecha: tuple[str, ...], desags: dict) -> None:
    res = ctx.res
    # La base 2019–2025 de detenidos trae 0,85 GB de XML: se lee en flujo con solo estas columnas.
    usadas = [*esperadas, *col_fecha, "codigo_provincia", "provincia", "nombre_provincia", "codigo_canton", "canton",
              "nombre_canton", "codigo_parroquia", *(c for cands in desags.values() for c in cands)]
    df = _hoja_datos(ctx.ruta, esperadas, usadas)
    if df.empty:
        res.error("estructura", "No se encontró la hoja de datos (la primera hoja del MDI es solo de contenido).")
        return
    res.filas_leidas = len(df)
    # La cobertura se mide con las fechas de todo el país: un mes sin casos en Galápagos
    # es un 0 y el archivo no «empieza» con el primer caso de Galápagos.
    c_fecha = columna(df, *col_fecha)
    f_pais = a_fecha(df[c_fecha], minimo=pd.Timestamp("2000-01-01").date())
    cubiertos = meses_con_datos(f_pais)
    parciales = {p: n for p, n in meses_parciales(f_pais, tolerancia_dias=1).items() if p in cubiertos}
    df = ubicar(res, df, columna(df, "codigo_provincia", "provincia", "nombre_provincia"),
                columna(df, "codigo_canton", "canton", "nombre_canton"),
                columna(df, "codigo_parroquia", obligatoria=False))
    df = _mensual(res, df, c_fecha)
    df = df[df["_periodo"].isin(cubiertos)].copy() if cubiertos else df
    nombres = []
    for nombre, cands in desags.items():
        c = columna(df, *cands, obligatoria=False)
        if c:
            df[nombre] = df[c].map(lambda v: norm(v).capitalize() if norm(v) not in ("", "SIN_DATO", "SE_DESCONOCE",
                                                                                         "NO_APLICA") else None)
            nombres.append(nombre)
    res.filas_validas = len(df)
    emitir(res, df, indicador, desags=nombres, niveles=["provincia", "canton"], anual=True,
           parciales=parciales, cubiertos=cubiertos)
    if df.empty:
        res.info("sin_casos", "El archivo no registra casos en Galápagos en el periodo: se publican ceros.")


@fuente("mdi_homicidios", "Ministerio del Interior", "Homicidios intencionales", r"HOMICIDIOS?INTENCIONAL|MDI_HOMICIDIOS",
        ["AUX-HOM"], periodicidad="Mensual")
def homicidios(ctx: Contexto) -> None:
    _mdi(ctx, "AUX-HOM", ["tipo_muerte", "codigo_provincia"], ("fecha_infraccion",),
         {"sexo": ("sexo",), "arma": ("arma",)})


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


@fuente("sngr_comites", "SNGR", "Comités comunitarios de gestión de riesgos", r"COMITES_COMUNITARIOS|COMITES COMUNITARIOS",
        ["RIE-03"], periodicidad="Anual")
def comites(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["PROVINCIA", "CANTON", "PARROQUIA"]).df
    res.filas_leidas = len(df)
    # Años que el archivo nacional cubre: si Galápagos no tiene comités en uno de ellos, es 0.
    anios_pais = {int(a) for a in df[columna(df, "AÑO", "ANIO")].map(anio_desde_texto).dropna()}
    df = ubicar(res, df, columna(df, "PROVINCIA"), columna(df, "CANTÓN", "CANTON"), columna(df, "PARROQUIA"))
    df["anio"] = df[columna(df, "AÑO", "ANIO")].map(anio_desde_texto)
    df = df[df["anio"].notna()].copy()
    df["_periodo"] = df["anio"].map(lambda a: Periodo.anio(int(a)))
    df["proceso"] = df[columna(df, "PROCESO")].map(lambda v: norm(v).capitalize() or None)
    df["amenaza"] = df[columna(df, "PRINCIPAL AMENAZA")].map(lambda v: norm(v).capitalize() or None)
    res.filas_validas = len(df)
    emitir(res, df, "RIE-03", desags=["proceso", "amenaza"])
    sin = sorted(anios_pais - {int(a) for a in df["anio"]})
    if sin:
        nota = "El archivo nacional de comités del año no registra ninguno en Galápagos."
        emitir_tabla(res, [{"territorio": t, "periodo": Periodo.anio(a), "valor": 0.0}
                           for a in sin for t in [T.PROVINCIA, *T.CANTONES]], "RIE-03", nota=nota)
        res.info("sin_casos", f"El archivo no registra comités en Galápagos en {', '.join(map(str, sin))}: se publica 0.")
