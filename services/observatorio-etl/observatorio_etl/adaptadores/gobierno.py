"""Gobernanza: CNC (ICO), SNP (ICM), CNII, SUIOS, MINTEL, CNT y MTOP."""
from __future__ import annotations

import re

import pandas as pd

from .. import territorio as T
from ..lectura import columna, hojas, leer, leer_excel
from ..periodos import Periodo, a_fecha, anio_desde_texto
from ..resultado import emitir, emitir_tabla, ubicar
from ..texto import a_entero_texto, a_numero, norm
from . import Contexto, fuente


@fuente("cnc_ico", "CNC", "Índice de Capacidad Operativa de los GAD", r"CNC_INDICECAPACIDADOPERATIVA|CAPACIDAD OPERATIVA",
        ["GOB-01"], periodicidad="Anual")
def ico(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["periodo", "dpa_inec"]).df
    res.filas_leidas = len(df)
    if "GADP" in norm(ctx.nombre) or "PROVINCIAL" in norm(ctx.ruta):
        res.no_aplica("Galápagos no tiene GAD provincial (el CGREG cumple ese rol y el CNC no lo evalúa): el ICO "
                      "provincial no aplica y el archivo no se carga.")
        return
    c_dpa = columna(df, "dpa_inec", obligatoria=False)
    if c_dpa is None:
        if not res.incidencias:
            res.error("estructura", "Falta la columna dpa_inec.")
        return
    df["_canton"] = df[c_dpa].map(T.canton_por_codigo)
    gal = df["_canton"].notna()
    res.descartar("fuera_galapagos", int((~gal).sum()), "GAD de otras provincias.", "info")
    df = df[gal].copy()
    c_tot = columna(df, "sum_ico_municipal", "sum_ico")
    df["ico"] = a_numero(df[c_tot])
    anio = df[columna(df, "periodo")].map(anio_desde_texto)
    ejes = {"Planificación": ("eje_planificacion", "ico_cpd_vte_1", "cpd_vte_1"),
            "Gestión financiera": ("eje_financiero", "ico_cgf_vte_2", "cgf_vte_2"),
            "Participación ciudadana": ("eje_participacion_ciud", "ico_cpc_vte_3", "cpc_vte_3")}
    filas, no_reporto = [], []
    for i, f in df.iterrows():
        if pd.isna(f["ico"]) or not anio[i]:
            continue
        p = Periodo.anio(int(anio[i]))
        filas.append({"territorio": f["_canton"], "periodo": p, "valor": float(f["ico"])})
        for eje, cands in ejes.items():
            c = columna(df, *cands, obligatoria=False)
            if c:
                v = a_numero(pd.Series([f[c]])).iloc[0]
                if pd.notna(v) and abs(float(v) - 99.99) < 1e-6:
                    # Diccionario del CNC: 99,99 = el GAD no reportó ese eje.
                    no_reporto.append([f["_canton"], p.etiqueta, eje])
                    continue
                if pd.notna(v):
                    filas.append({"territorio": f["_canton"], "periodo": p, "valor": float(v), "desag": {"eje": eje}})
    res.filas_validas = len(df)
    if no_reporto:
        res.info("no_reporto", f"{len(no_reporto)} ejes con el código 99,99 («el GAD no reportó», según el diccionario del "
                 "CNC): no se publican como valor.", len(no_reporto), no_reporto)
    emitir_tabla(res, filas, "GOB-01", nota="Suma de los tres ejes del ICO (escala del CNC). No se promedia a nivel provincial.")


@fuente("snp_icm", "SNP", "Índice de cumplimiento de metas de los GAD", r"INDICECUMPLIMIENTOMETAS|CUMPLIMIENTO DE METAS",
        ["GOB-02"], periodicidad="Anual")
def icm(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["Cod. INEC", "TIPO DE GAD"]).df
    res.filas_leidas = len(df)
    c_cod = columna(df, "Cod. INEC", "Cod INEC")
    filas = []
    columnas_anio = [(c, anio_desde_texto(c)) for c in df.columns if norm(c).startswith("ICM") and anio_desde_texto(c)]
    validas = 0
    for _, f in df.iterrows():
        cod = re.sub(r"\D", "", str(f[c_cod]))
        if cod == T.PROVINCIA:
            terr = T.PROVINCIA
        else:
            terr = T.parroquia_por_codigo(cod) or T.canton_por_codigo(cod)
        if not terr:
            continue
        validas += 1
        tipo = norm(f[columna(df, "TIPO DE GAD")]).capitalize()
        for c, anio in columnas_anio:
            v = a_numero(pd.Series([f[c]])).iloc[0]
            if pd.isna(v):
                continue
            if v > 1.0001:
                res.advertencia("icm_fuera_rango", f"ICM mayor que 1 en {terr} {anio}: se publica con calidad baja.", 1)
            filas.append({"territorio": terr, "periodo": Periodo.anio(anio), "valor": float(v) * 100,
                          "calidad": "baja" if v > 1.0001 else "buena", "desag": None,
                          "nota": "En la provincia es el ICM del CGREG (cumple el rol de GAD provincial)." if terr == T.PROVINCIA
                          else f"GAD {tipo.lower()}."})
    res.filas_validas = validas
    res.descartar("fuera_galapagos", len(df) - validas, "GAD de otras provincias.", "info")
    emitir_tabla(res, filas, "GOB-02")


@fuente("cnii_consejos", "CNII", "Directorio de consejos y juntas cantonales de protección de derechos", r"CNII_DIR",
        ["GOB-04"], periodicidad="Anual")
def cnii(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["Provincia", "Cantón"]).df
    res.filas_leidas = len(df)
    df = ubicar(res, df, columna(df, "Provincia"), columna(df, "Cantón", "Canton"))
    tipo = "Junta" if "JCPD" in norm(ctx.nombre) or columna(df, "Nombre_JCPD", obligatoria=False) else "Consejo"
    c_ex = columna(df, "CCPD_existente", "JCPD_EstadoMiembro", obligatoria=False)
    if c_ex and tipo == "Consejo":
        no = df[c_ex].map(norm).eq("NO")
        res.descartar("no_conformado", int(no.sum()), "Consejos registrados como no existentes.", "info")
        df = df[~no].copy()
    # El directorio de juntas trae una fila por MIEMBRO (Galápagos: 7 filas para 3 juntas): se
    # cuenta cada organismo una vez por cantón.
    c_nombre = columna(df, "Nombre_JCPD" if tipo == "Junta" else "Nombre_CCPD", obligatoria=False)
    if c_nombre:
        antes = len(df)
        df = df.assign(_org=df[c_nombre].map(norm)).drop_duplicates(["_canton", "_org"])
        if antes > len(df):
            res.info("filas_por_miembro", f"{antes} filas para {len(df)} organismos: el directorio trae una fila por "
                     "miembro; se cuenta cada organismo una vez.", antes - len(df))
    anio = anio_desde_texto(ctx.nombre)
    df["_periodo"] = [Periodo.anio(anio)] * len(df)
    df["organismo"] = "Consejo cantonal" if tipo == "Consejo" else "Junta cantonal"
    res.filas_validas = len(df)
    if df.empty:
        res.info("sin_casos", "El directorio no registra organismos en Galápagos.")
        return
    # Consejos y juntas llegan en archivos distintos: cada uno emite su parte y el total
    # (consejos + juntas) lo calcula el paso de derivados.
    emitir(res, df, "GOB-04", desags=["organismo"], niveles=["provincia", "canton"], sin_total=True)


@fuente("suios_organizaciones", "SUIOS", "Organizaciones sociales registradas en Galápagos", r"SUIOS|ORGANIZACIONES_GALAPAGOS",
        ["GOB-07"], periodicidad="Corte")
def suios(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["NOMBRE", "DIRECCION"]).df
    res.filas_leidas = len(df)
    c_dir = columna(df, "DIRECCION", "Dirección")
    partes = df[c_dir].astype(str).str.extract(r"\[([^\]]*)\]")[0].fillna("").str.split(",")
    df["prov"] = partes.map(lambda p: p[0].strip() if len(p) > 0 else "")
    df["cant"] = partes.map(lambda p: p[1].strip() if len(p) > 1 and "NO DEFINIDO" not in norm(p[1]) else None)
    df["parr"] = partes.map(lambda p: p[2].strip() if len(p) > 2 and "NO DEFINIDO" not in norm(p[2]) else None)
    df = ubicar(res, df, "prov", "cant", "parr")
    c_nom = columna(df, "NOMBRE")
    dup = df[c_nom].map(norm).duplicated()
    res.descartar("organizacion_duplicada", int(dup.sum()), "Organizaciones repetidas (mismo nombre).")
    df = df[~dup].copy()
    sin_canton = df["_canton"].isna().sum()
    if sin_canton:
        res.info("sin_canton", f"{sin_canton} organizaciones sin cantón definido: cuentan solo en el total provincial.",
                 int(sin_canton))
    df["_periodo"] = [Periodo.corte(ctx.fecha_corte)] * len(df)
    res.filas_validas = len(df)
    emitir(res, df, "GOB-07", nota="Organizaciones con dirección registrada en Galápagos en el SUIOS a la fecha de descarga.")


@fuente("mintel_ciudades", "MINTEL", "Nivel de madurez de ciudades inteligentes y sostenibles", r"MINTEL-KPI|CIUDADES INTELIGENTES",
        ["CON-02"], periodicidad="Anual")
def mintel(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["PROVINCIA (texto)", "Código de Cantón - DPA (texto)"]).df
    res.filas_leidas = len(df)
    # 2020 usa «Código Cantón» y preguntas con código (E1.1, I1, D1…); desde 2022, «Código de
    # Cantón - DPA (texto)» sin el cero inicial (101) y la pregunta completa como encabezado.
    c_cant = columna(df, "Código de Cantón - DPA (texto)", "Código de Cantón", "Código Cantón")
    df["_canton"] = df[c_cant].map(lambda v: T.canton_por_codigo(a_entero_texto(v).zfill(4)) if a_entero_texto(v) else None)
    df = df[df["_canton"].notna()].copy()
    preguntas = [c for c in df.columns if re.match(r"^\d+(\.\d+)?\.? ¿", str(c).strip())
                 or re.fullmatch(r"[EIDSV]\d+(\.\d+)*", str(c).strip())]
    if not preguntas:
        res.error("estructura", "No se encontraron las columnas de preguntas de madurez (ni «1.1 ¿…» ni E1.1, I1…).")
        return
    c_anio = columna(df, "Año de medición (numérico)", "Año de medición", "Año")
    filas = []
    sin_dato = 0
    for _, f in df.iterrows():
        resp = [norm(f[c]) for c in preguntas]
        validas = [r for r in resp if r in ("SI", "NO")]
        anio = anio_desde_texto(f[c_anio])
        if not validas or not anio:
            sin_dato += 1
            continue
        si = sum(r == "SI" for r in validas)
        filas.append({"territorio": f["_canton"], "periodo": Periodo.anio(anio), "valor": si / len(validas) * 100,
                      "numerador": si, "denominador": len(validas), "n_casos": len(validas),
                      "calidad": "buena" if len(validas) == len(preguntas) else "aceptable",
                      "nota": "Porcentaje de criterios de madurez cumplidos sobre los respondidos."})
    res.filas_validas = len(df)
    if sin_dato and not filas:
        # 2023 y 2024: los tres cantones figuran con N/D. Es un archivo válido sin nada que
        # publicar para Galápagos, no un error de carga.
        res.no_aplica(f"La medición de este año no tiene respuestas de los cantones de Galápagos (N/D en los "
                      f"{sin_dato}): no hay valores que publicar.")
        return
    if sin_dato:
        res.advertencia("sin_respuestas", f"{sin_dato} cantones de Galápagos no tienen respuestas (N/D) en la medición: "
                        "no se calcula el nivel de madurez.", sin_dato)
    emitir_tabla(res, filas, "CON-02")


@fuente("cnt_cobertura", "CNT", "Cobertura del servicio móvil avanzado por provincia", r"COBERTURASERVICIOMOVIL|COBERTURA SMA",
        ["CON-01"], periodicidad="Anual")
def cnt(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["COD_PROVINCIA", "TECNOLOGIA", "AREA_DE_COBERTURA_Km2"]).df
    res.filas_leidas = len(df)
    df = ubicar(res, df, columna(df, "COD_PROVINCIA", "PROVINCIA"), None)
    df["area"] = a_numero(df[columna(df, "AREA_DE_COBERTURA_Km2")])
    df["fecha"] = a_fecha(df[columna(df, "FECHA")])
    filas = []
    for fecha, sub in df.dropna(subset=["fecha", "area"]).groupby("fecha"):
        p = Periodo.corte(fecha.date())
        filas.append({"territorio": T.PROVINCIA, "periodo": p, "valor": float(sub["area"].max()),
                      "nota": "Área cubierta por la mejor tecnología disponible (las áreas por tecnología se superponen, no se suman)."})
        for _, f in sub.iterrows():
            filas.append({"territorio": T.PROVINCIA, "periodo": p, "valor": float(f["area"]),
                          "desag": {"tecnologia": str(f[columna(df, "TECNOLOGIA")]).strip()}})
    res.filas_validas = len(df)
    emitir_tabla(res, filas, "CON-01")


@fuente("mtop_red_vial", "MTOP", "Red vial estatal en kilómetros", r"MTOP_RVE|RED VIAL ESTATAL", ["CON-06"], periodicidad="Anual")
def red_vial(ctx: Contexto) -> None:
    res = ctx.res
    hoja = hojas(ctx.ruta)[0]
    df = leer_excel(ctx.ruta, hoja=hoja, esperadas=["AÑO", "PROVINCIA", "LONGITUD Km."]).df
    res.filas_leidas = len(df)
    df = ubicar(res, df, columna(df, "PROVINCIA"), None)
    df["km"] = a_numero(df[columna(df, "LONGITUD Km.", "LONGITUD")])
    etiqueta = df[columna(df, "AÑO")].astype(str).map(norm)
    df["anio"] = etiqueta.map(anio_desde_texto)
    df["actualizada"] = etiqueta.str.contains("ACTUALIZ")
    # Si un año viene dos veces (original y «actualizada»), se usa la actualizada.
    for anio in df.loc[df["actualizada"], "anio"].dropna().unique():
        orig = (df["anio"] == anio) & ~df["actualizada"]
        if orig.any():
            res.info("serie_actualizada", f"{anio}: se usa la red «actualizada» (nueva medición) y se descarta la versión "
                     "original. Desde ese año la serie no es comparable con los anteriores.", int(orig.sum()))
            df = df[~orig]
    df = df[df["anio"].notna() & df["km"].notna()].copy()
    df["_periodo"] = df["anio"].map(lambda a: Periodo.anio(int(a)))
    desags = []
    # El estado de la vía solo existe desde 2024; 2022 y 2023 traen jerarquía, no estado.
    for nombre, cands in (("estado", ("ESTADO",)), ("jerarquia", ("JERARQUÍA", "JERARQUIA"))):
        c = columna(df, *cands, obligatoria=False)
        if c:
            df[nombre] = df[c].map(lambda v: norm(v).capitalize() or None)
            desags.append(nombre)
        else:
            res.info(f"sin_{nombre}", f"El archivo no trae la columna {cands[0]}: no se desagrega por {nombre}.")
    res.filas_validas = len(df)
    emitir(res, df, "CON-06", valor="km", desags=desags, niveles=["provincia"])
