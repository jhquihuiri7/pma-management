"""MINEDUC: registros administrativos AMIE (inicio y fin de año lectivo)."""
from __future__ import annotations

import re

import pandas as pd

from ..lectura import columna, leer_hoja_con
from ..periodos import Periodo
from ..resultado import emitir, emitir_razon, ubicar
from ..texto import a_numero, norm
from . import Contexto, fuente


def _anio_lectivo(ctx: Contexto, df: pd.DataFrame) -> Periodo | None:
    c = columna(df, "Año lectivo", "Año_Lectivo", "Anio lectivo", obligatoria=False)
    textos = [ctx.nombre] + (df[c].dropna().astype(str).head(50).tolist() if c else [])
    for t in textos:
        m = re.search(r"(20\d\d)\s*[-_/]\s*(20\d\d)", t)
        if m and int(m.group(2)) == int(m.group(1)) + 1:
            return Periodo.anio_lectivo(int(m.group(1)))
    return None


# La misma categoría se escribe distinto según el año («Educación Ordinaria», «Ordinario»,
# «Educación Regular»; «Urbanal», «UrbanaINEC»). Se publica una sola grafía por categoría.
CATEGORIAS = {
    "tipo_educacion": {"ORDINARIA": "Ordinaria", "ORDINARIO": "Ordinaria", "REGULAR": "Ordinaria",
                       "ESPECIAL": "Especial", "ESPECIALIZADA": "Especial",
                       "POPULAR PERMANENTE": "Popular permanente", "PERMANENTE": "Popular permanente"},
    "area": {"URBANA": "Urbana", "URBANAL": "Urbana", "URBANAINEC": "Urbana", "URBANA INEC": "Urbana",
             "RURAL": "Rural", "RURALINEC": "Rural", "RURAL INEC": "Rural"},
    "sostenimiento": {"FISCAL": "Fiscal", "FISCOMISIONAL": "Fiscomisional", "MUNICIPAL": "Municipal",
                      "PARTICULAR": "Particular", "PARTICULAR LAICO": "Particular",
                      "PARTICULAR RELIGIOSO": "Particular"},
}

# Bases de fin de año que el propio MINEDUC publicó incompletas (auditoría 2026-12, M-07):
# 2014-2015 trae 6.764 estudiantes en Galápagos frente a 7.753 matriculados al inicio.
FIN_INCOMPLETO = {2014: "La base de fin de año 2014-2015 está incompleta (6.764 estudiantes frente a 7.753 "
                        "matriculados al inicio): la tasa de abandono no es comparable con los demás años."}


def _categoria(res, df: pd.DataFrame, columna_origen: str | None, destino: str) -> None:
    if not columna_origen:
        df[destino] = None
        return
    dic = CATEGORIAS[destino]
    crudo = df[columna_origen].map(lambda v: re.sub(r"^EDUCACION ", "", norm(v)))
    df[destino] = crudo.map(lambda t: dic.get(t, t.capitalize() if t else None))
    nuevas = sorted({t for t in crudo if t and t not in dic})
    if nuevas:
        res.advertencia(f"{destino}_nueva", f"Categorías de {destino.replace('_', ' ')} que no están en el "
                        "diccionario (se publican tal cual): revisar si son una grafía nueva de una existente.",
                        len(nuevas), nuevas[:5])


def _comunes(ctx: Contexto):
    res = ctx.res
    # 2019-2020 Inicio trae primero una hoja auxiliar (lista de provincias y cantones).
    tabla = leer_hoja_con(ctx.ruta, [("AMIE", "Codigo_Institucion", "Código Institución"), "PROVINCIA"])
    if tabla is None:
        res.error("estructura", "Ninguna hoja del archivo trae el código AMIE de la institución y la provincia.")
        return None, None
    df = tabla.df
    res.filas_leidas = len(df)
    periodo = _anio_lectivo(ctx, df)
    if periodo is None:
        res.error("periodo", "No se pudo identificar el año lectivo (ni en el nombre del archivo ni en la columna).")
        return None, None
    # Los encabezados cambian de un año a otro (con y sin guion bajo, con y sin tilde).
    c_prov = columna(df, "Cod_Provincia", "Provincia")
    c_cant = columna(df, "Cod_Cantón", "Cod_Canton", "Cantón", "Canton")
    c_parr = columna(df, "Cod_Parroquia", "Parroquia")
    df = ubicar(res, df, c_prov, c_cant, c_parr)
    c_amie = columna(df, "AMIE", "Codigo_Institucion", "Código Institución")
    df["amie"] = df[c_amie].astype(str).str.strip().str.upper()
    malos = ~df["amie"].str.fullmatch(r"\d{2}[A-Z]\d{5}")
    if malos.any():
        res.advertencia("amie_formato", "Códigos AMIE con formato inusual (se conservan).", int(malos.sum()),
                        df.loc[malos, "amie"].head(5).tolist())
    dup = df.duplicated("amie")
    res.descartar("amie_duplicado", int(dup.sum()), "Instituciones repetidas (mismo código AMIE).")
    df = df[~dup].copy()
    for destino, cands in {"estudiantes": ("Total_Estudiantes", "Total Estudiantes"),
                           "docentes": ("Total_Docentes", "Total Docentes"),
                           "est_f": ("Estudiantes_Femenino", "Estudiantes Femenino"),
                           "est_m": ("Estudiantes_Masculino", "Estudiantes-Masculino", "Estudiantes Masculino")}.items():
        c = columna(df, *cands, obligatoria=destino in ("estudiantes", "docentes"))
        df[destino] = a_numero(df[c]) if c else float("nan")
    neg = (df["estudiantes"] < 0) | (df["docentes"] < 0)
    res.descartar("valores_negativos", int(neg.sum()), "Instituciones con estudiantes o docentes negativos.")
    df = df[~neg].copy()
    suma = df["est_f"].fillna(0) + df["est_m"].fillna(0)
    incoh = df["est_f"].notna() & (suma - df["estudiantes"]).abs().gt(0.5)
    if incoh.any():
        res.advertencia("sexo_no_cuadra", "Mujeres + hombres no suman el total de estudiantes: se usa el total.",
                        int(incoh.sum()), df.loc[incoh, "amie"].head(5).tolist())
    _categoria(res, df, columna(df, "Sostenimiento", obligatoria=False), "sostenimiento")
    _categoria(res, df, columna(df, "Área", "Area", obligatoria=False), "area")
    _categoria(res, df, columna(df, "Tipo Educación", "Tipo_Educación", "Tipo_Educacion", obligatoria=False),
               "tipo_educacion")
    df["_periodo"] = [periodo] * len(df)
    res.filas_validas = len(df)
    return df, periodo


@fuente("mineduc_inicio", "MINEDUC", "Registros administrativos AMIE — inicio de año lectivo",
        r"MINEDUC.*REGISTROS?ADMINISTRATIVOS?.*INICIO|REGISTROSADMINISTRATIVOS.*INICIO", ["EDU-01", "EDU-02", "EDU-03"],
        periodicidad="Anual (año lectivo)", url="https://educacion.gob.ec/datos-abiertos/")
def inicio(ctx: Contexto) -> None:
    res = ctx.res
    df, periodo = _comunes(ctx)
    if df is None or df.empty:
        return
    activas = df[df["estudiantes"] > 0]
    sin_est = len(df) - len(activas)
    if sin_est:
        res.info("sin_estudiantes", f"{sin_est} instituciones registradas sin estudiantes: no cuentan como activas.", sin_est)
    emitir(res, activas, "EDU-01", valor="estudiantes", desags=["sostenimiento", "area", "tipo_educacion"])
    sexo = []
    for etiqueta, col in (("Mujer", "est_f"), ("Hombre", "est_m")):
        if activas[col].notna().any():
            sexo.append(activas.assign(_v=activas[col], sexo=etiqueta))
    if sexo:
        emitir(res, pd.concat(sexo), "EDU-01", valor="_v", desags=["sexo"], sin_total=True)
    emitir(res, activas, "EDU-02", desags=["sostenimiento"])
    sin_doc = activas["docentes"].fillna(0) <= 0
    if sin_doc.any():
        res.advertencia("sin_docentes", "Instituciones con estudiantes y sin docentes registrados: no entran en la "
                        "razón estudiantes por docente.", int(sin_doc.sum()), activas.loc[sin_doc, "amie"].head(5).tolist())
    ok = activas[~sin_doc]
    emitir_razon(res, ok, "EDU-03", "estudiantes", "docentes", factor=1.0, desags=["sostenimiento"],
                 niveles=["provincia", "canton"], n_casos="estudiantes")


@fuente("mineduc_fin", "MINEDUC", "Registros administrativos AMIE — fin de año lectivo",
        r"MINEDUC.*REGISTROS?ADMINISTRATIVOS?.*FIN|REGISTROSADMINISTRATIVOS.*FIN", ["EDU-05"],
        periodicidad="Anual (año lectivo)", url="https://educacion.gob.ec/datos-abiertos/")
def fin(ctx: Contexto) -> None:
    res = ctx.res
    df, periodo = _comunes(ctx)
    if df is None or df.empty:
        return
    cols = [c for c in df.columns if re.search(r"ABANDONO|DESERTOR", norm(c)) and "ESTUDIANTE" in norm(c)
            and "TOTAL" not in norm(c)]
    if not cols:
        res.error("sin_abandono", "El archivo de fin de año no trae columnas de abandono (o desertores): no se puede "
                  "calcular EDU-05.")
        return
    res.version_esquema = "desertores" if any("DESERTOR" in norm(c) for c in cols) else "abandono"
    df["abandono"] = sum(a_numero(df[c]).fillna(0) for c in cols)
    imposible = df["abandono"] > df["estudiantes"]
    res.descartar("abandono_imposible", int(imposible.sum()), "Instituciones con más abandonos que estudiantes.")
    df = df[~imposible & (df["estudiantes"] > 0)].copy()
    res.filas_validas = len(df)
    f = [c for c in cols if "FEMENINO" in norm(c)]
    m = [c for c in cols if "MASCULINO" in norm(c)]
    emitir_razon(res, df, "EDU-05", "abandono", "estudiantes", desags=["sostenimiento"], niveles=["provincia", "canton"])
    if f and m and df["est_f"].notna().any():
        partes = [df.assign(_num=sum(a_numero(df[c]).fillna(0) for c in f), _den=df["est_f"], sexo="Mujer"),
                  df.assign(_num=sum(a_numero(df[c]).fillna(0) for c in m), _den=df["est_m"], sexo="Hombre")]
        # Solo la desagregación por sexo: el total ya se emitió con la base completa.
        _solo_desagregado(res, pd.concat(partes))
    aviso = FIN_INCOMPLETO.get(periodo.anio_inicio)
    if aviso:
        for v in res.valores.values():
            if v.indicador == "EDU-05" and v.calidad != "suprimido":
                v.calidad = "baja"
                v.nota = f"{v.nota} {aviso}" if v.nota else aviso
        res.advertencia("base_incompleta", aviso)


def _solo_desagregado(res, sx: pd.DataFrame) -> None:
    tmp = type(res)(res.fuente)
    emitir_razon(tmp, sx, "EDU-05", "_num", "_den", desags=["sexo"], niveles=["provincia", "canton"])
    for v in tmp.valores.values():
        if v.desag:
            res.valores[v.clave] = v
