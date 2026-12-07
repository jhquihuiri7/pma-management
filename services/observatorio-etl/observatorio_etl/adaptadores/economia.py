"""Economía y empleo: MDT, CFN, MPCEIP, SENESCYT e INEVAL."""
from __future__ import annotations

import re

import pandas as pd

from ..lectura import columna, leer
from ..periodos import Periodo, a_fecha, anio_desde_texto
from ..resultado import emitir, ubicar
from ..texto import a_numero, norm
from . import Contexto, fuente


def _cap(v):
    n = norm(v)
    return n.capitalize() if n else None


@fuente("mdt_contratos", "MDT", "Contratos vigentes en el Sistema Único de Trabajo", r"CONTRATOSVIGENTES|CONTRATOS VIGENTES",
        ["ECO-06"], periodicidad="Anual (corte)")
def contratos(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["genero", "provincia_contrato_u", "Cantidad de Contratos"]).df
    res.filas_leidas = len(df)
    df = ubicar(res, df, columna(df, "provincia_contrato_u", "provincia"), None)
    df["n"] = a_numero(df[columna(df, "Cantidad de Contratos")])
    df = df[df["n"].notna() & (df["n"] >= 0)].copy()
    meses = {"ENERO": 1, "FEBRERO": 2, "MARZO": 3, "ABRIL": 4, "MAYO": 5, "JUNIO": 6, "JULIO": 7, "AGOSTO": 8,
             "SEPTIEMBRE": 9, "OCTUBRE": 10, "NOVIEMBRE": 11, "DICIEMBRE": 12}
    anio = anio_desde_texto(ctx.nombre)
    mes = next((v for k, v in meses.items() if k in norm(ctx.nombre)), None)
    corte = Periodo.mes(anio, mes).fin if anio and mes else ctx.fecha_corte
    df["_periodo"] = [Periodo.corte(corte)] * len(df)
    df["sexo"] = df[columna(df, "genero")].map(lambda v: {"HOMBRE": "Hombre", "MUJER": "Mujer"}.get(norm(v)))
    df["tipo_contrato"] = df[columna(df, "tipo_contrato")].map(_cap)
    df["sector"] = df[columna(df, "nombre_padre_activ_econ_empresa")].map(_cap)
    res.filas_validas = len(df)
    emitir(res, df, "ECO-06", valor="n", desags=["sexo", "tipo_contrato", "sector"], niveles=["provincia"],
           nota="Contratos registrados vigentes a la fecha de corte.")


@fuente("cfn_credito", "CFN", "Volumen de crédito y contingentes (CFN)", r"CFN_VCC|VOLUMEN DE CREDITO Y CONTINGENTES",
        ["ECO-05"], periodicidad="Mensual")
def credito(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["FECHA", "PROVINCIA", "MONTO OTORGADO"]).df
    res.filas_leidas = len(df)
    df = ubicar(res, df, columna(df, "PROVINCIA"), columna(df, "CANTON"))
    df["fecha"] = a_fecha(df[columna(df, "FECHA")])
    df = df[df["fecha"].notna()].copy()
    df["_periodo"] = df["fecha"].map(lambda d: Periodo.mes(d.year, d.month))
    df["monto"] = a_numero(df[columna(df, "MONTO OTORGADO")])
    df = df[df["monto"].notna()].copy()
    df["entidad"] = "CFN"
    df["tipo_credito"] = df[columna(df, "TIPO DE CREDITO")].map(_cap)
    df["sector"] = df[columna(df, "SECTOR")].map(_cap)
    res.filas_validas = len(df)
    res.info("cobertura_parcial", "Esta base cubre solo el crédito de la CFN; el volumen del sistema financiero completo "
             "viene en el paquete del SNP (Superintendencia de Bancos). Se publica bajo «entidad = CFN» para no "
             "reemplazar los desgloses del sistema financiero.")
    # Siempre cruzado con la entidad: con la clave «tipo_credito=…» sola, el crédito de la CFN
    # reemplazaba al del sistema financiero completo (pymes ene-2023: 515.600 en vez de 669.868).
    emitir(res, df, "ECO-05", valor="monto", desags=["entidad"],
           cruces=[("entidad", "tipo_credito"), ("entidad", "sector")], niveles=["provincia", "canton"],
           sin_total=True, nota="Crédito otorgado por la CFN.")


def _rum(ctx: Contexto, tipo: str) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["Año", "Período", "Provincia"]).df
    res.filas_leidas = len(df)
    anios_pais = df[columna(df, "Año")].map(anio_desde_texto).dropna().astype(int).tolist()
    per_pais = a_numero(df[columna(df, "Período")]).dropna().astype(int).tolist()
    anios_pais, per_pais = zip(*sorted(set(zip(anios_pais, per_pais)))) if anios_pais and len(anios_pais) == len(per_pais) else ((), ())
    df = ubicar(res, df, columna(df, "Provincia"), None)
    c_n = next(c for c in df.columns if "CANTIDAD" in norm(c))
    df["n"] = a_numero(df[c_n])
    df["anio"] = df[columna(df, "Año")].map(anio_desde_texto)
    per = a_numero(df[columna(df, "Período")])
    df = df[df["anio"].notna() & per.notna() & df["n"].notna()].copy()
    # El diccionario del MPCEIP define el período como TRIMESTRE: 1 (enero a marzo), 2 (abril a
    # junio), 3 (julio a septiembre) y 4 (octubre a diciembre).
    fuera = ~per[df.index].isin([1, 2, 3, 4])
    if fuera.any():
        res.error("periodo", f"{int(fuera.sum())} filas traen un período distinto de 1 a 4 (trimestres).")
        df = df[~fuera].copy()
    df["_periodo"] = [Periodo.trimestre(int(a), int(p)) for a, p in zip(df["anio"], per[df.index])]
    df["tipo_unidad"] = tipo
    c_cat = next((c for c in df.columns if norm(c).startswith("CATEGORIZACION")), None)
    df["categoria"] = df[c_cat].map(_cap) if c_cat else None
    res.filas_validas = len(df)
    nota = "Unidades registradas en el trimestre (RUM para mipymes, RUA para artesanos)."
    if df.empty:
        # El archivo es de un solo trimestre: si no trae filas de Galápagos, ese trimestre es 0.
        periodos = {Periodo.trimestre(int(a), int(p)) for a, p in zip(anios_pais, per_pais) if 1 <= p <= 4}
        for p in periodos:
            res.agregar("ECO-09", "20", p, 0.0, desag={"tipo_unidad": tipo},
                        nota="Sin registros de Galápagos en el trimestre. " + nota)
        if periodos:
            res.info("sin_casos", "El archivo no registra unidades de Galápagos en el trimestre: se publica 0.")
        return
    emitir(res, df, "ECO-09", valor="n", desags=["tipo_unidad", "categoria"], niveles=["provincia"], sin_total=True,
           nota=nota)


@fuente("mpceip_mipymes", "MPCEIP", "Categorización de mipymes (RUM)", r"CATEGORIZACION.?MIPYMES", ["ECO-09"],
        periodicidad="Trimestral")
def mipymes(ctx: Contexto) -> None:
    _rum(ctx, "Mipymes")


@fuente("mpceip_artesanos", "MPCEIP", "Categorización de artesanos (RUA)", r"CATEGORIZACION.?ARTESANOS", ["ECO-09"],
        periodicidad="Trimestral")
def artesanos(ctx: Contexto) -> None:
    _rum(ctx, "Artesanos")


@fuente("senescyt_oferta", "SENESCYT", "Oferta académica de las IES", r"OFERTA.?ACADEMICA", ["EDU-07"], periodicidad="Corte")
def oferta(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["NOMBRE_IES", "PROVINCIA", "NOMBRE_CARRERA"]).df
    res.filas_leidas = len(df)
    df = ubicar(res, df, columna(df, "PROVINCIA"), columna(df, "CANTÓN", "CANTON"))
    c_est = columna(df, "ESTADO")
    vig = df[c_est].map(norm).str.startswith("VIGENTE")
    res.descartar("no_vigente", int((~vig).sum()), "Carreras no vigentes (cerradas o solo habilitadas para registro de "
                  "títulos).", "info", df.loc[~vig, c_est].unique()[:3].tolist())
    df = df[vig].copy()
    m = re.search(r"(\d{2})(\d{2})(20\d\d)", ctx.nombre)
    corte = pd.Timestamp(int(m.group(3)), int(m.group(2)), int(m.group(1))).date() if m else ctx.fecha_corte
    df["_periodo"] = [Periodo.corte(corte)] * len(df)
    df["nivel"] = df[columna(df, "NIVEL_FORMACIÓN", "NIVEL_FORMACION")].map(_cap)
    df["modalidad"] = df[columna(df, "MODALIDAD")].map(_cap)
    df["financiamiento"] = df[columna(df, "TIPO_FINANCIAMIENTO")].map(_cap)
    res.filas_validas = len(df)
    if df.empty:
        res.info("sin_casos", "No hay carreras vigentes en Galápagos en este corte.")
    emitir(res, df, "EDU-07", desags=["nivel", "modalidad", "financiamiento"], niveles=["provincia", "canton"])


@fuente("ineval_serbachiller", "INEVAL", "Resultados Ser Bachiller", r"SERBACHILLER|SER BACHILLER", ["EDU-06"],
        periodicidad="Anual (ciclo)")
def ser_bachiller(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["codigo", "ciclo", "id_prov", "inev"]).df
    res.filas_leidas = len(df)
    df = ubicar(res, df, columna(df, "id_prov"), columna(df, "id_cant"), columna(df, "id_parr"))
    df["nota"] = a_numero(df[columna(df, "inev")])
    malas = df["nota"].isna() | (df["nota"] < 0) | (df["nota"] > 10)
    res.descartar("nota_invalida", int(malas.sum()), "Notas vacías o fuera de 0–10.")
    df = df[~malas].copy()
    c_desh = columna(df, "deshonestidad", obligatoria=False)
    if c_desh:
        desh = df[c_desh].map(norm).eq("1")
        res.descartar("deshonestidad", int(desh.sum()), "Sustentantes con deshonestidad académica (INEVAL los excluye).", "info")
        df = df[~desh].copy()
    c_ciclo = columna(df, "ciclo")
    def per(c):
        m = re.search(r"(20\d\d)\s*-\s*(20\d\d)", str(c))
        return Periodo.anio_lectivo(int(m.group(1))) if m else None
    df["_periodo"] = df[c_ciclo].map(per)
    df = df[df["_periodo"].notna()].copy()
    df["sexo"] = df[columna(df, "tp_sexo")].map(lambda v: {"1": "Mujer", "2": "Hombre"}.get(norm(v)))
    # Diccionario del INEVAL (ineval_serbachiller2020_dd_2022marzo.ods): tp_sost 1 = Particular,
    # 2 = Municipal, 3 = Fiscomisional, 4 = Fiscal.
    df["sostenimiento"] = df[columna(df, "tp_sost")].map(lambda v: {"1": "Particular", "2": "Municipal", "3": "Fiscomisional",
                                                                     "4": "Fiscal"}.get(norm(v)))
    res.filas_validas = len(df)
    res.info("codigos_ineval", "Códigos de sexo y sostenimiento según el diccionario del INEVAL (sexo 1 = mujer, 2 = hombre; "
             "sostenimiento 1 particular, 2 municipal, 3 fiscomisional, 4 fiscal).")
    emitir(res, df, "EDU-06", valor="nota", agg="mean", desags=["sexo", "sostenimiento"], niveles=["provincia", "canton"],
           nota="Promedio del índice INEV (escala 0–10) de los sustentantes.")
