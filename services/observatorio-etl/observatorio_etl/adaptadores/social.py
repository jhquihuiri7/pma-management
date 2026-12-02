"""Inclusión social: CONADIS, Bono Joaquín Gallegos Lara, usuarios de servicios
MIES/MDH y Registro Social."""
from __future__ import annotations

import re

import pandas as pd

from ..lectura import columna, leer
from ..periodos import Periodo, anio_desde_texto, mes_desde_texto
from ..resultado import emitir, ubicar
from ..texto import a_numero, norm
from . import Contexto, fuente


def _anio_archivo(ctx: Contexto) -> int | None:
    return anio_desde_texto(ctx.nombre)


def _cap(v):
    n = norm(v)
    return n.capitalize() if n else None


@fuente("conadis_registro", "CONADIS", "Registro Nacional de Discapacidades", r"PERSONAS.CON.DISCAPACIDAD",
        ["INC-01"], periodicidad="Anual (corte)")
def discapacidad(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["PROVINCIA", "CANTON", "PARROQUIA", "TIPO DISCAPACIDAD"]).df
    res.filas_leidas = len(df)
    anio = _anio_archivo(ctx)
    if not anio:
        res.error("periodo", "El nombre del archivo debe incluir el año del corte.")
        return
    df = ubicar(res, df, columna(df, "PROVINCIA"), columna(df, "CANTON"), columna(df, "PARROQUIA"))
    df["n"] = a_numero(df[columna(df, "NÚMERO DE PERSONAS", "NUMERO DE PERSONAS")])
    malos = df["n"].isna() | (df["n"] < 0)
    res.descartar("valor_invalido", int(malos.sum()), "Número de personas ilegible o negativo.")
    df = df[~malos].copy()
    df["tipo"] = df[columna(df, "TIPO DISCAPACIDAD")].map(_cap)
    df["grado"] = df[columna(df, "PORCENTAJE DISCAPACIDAD")].map(lambda v: str(v).strip() or None)
    df["sexo"] = df[columna(df, "SEXO")].map(lambda v: {"F": "Mujer", "M": "Hombre"}.get(norm(v)[:1]))
    df["grupo_etario"] = df[columna(df, "GRUPO ETARIO")].map(_cap)
    df["_periodo"] = [Periodo.anio(anio)] * len(df)
    res.filas_validas = len(df)
    emitir(res, df, "INC-01", valor="n", desags=["tipo", "grado", "sexo", "grupo_etario"],
           nota="Personas registradas vigentes al cierre del año.")


@fuente("conadis_bjgl", "CONADIS / MIES", "Bono Joaquín Gallegos Lara", r"BONOJOAQUIN|JOAQUIN GALLEGOS", ["INC-03"],
        periodicidad="Anual")
def bjgl(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["PROVINCIA", "RECUENTO"]).df
    res.filas_leidas = len(df)
    anio = _anio_archivo(ctx)
    if not anio:
        res.error("periodo", "El nombre del archivo debe incluir el año.")
        return
    df = ubicar(res, df, columna(df, "PROVINCIA"), None)
    df["n"] = a_numero(df[columna(df, "RECUENTO")])
    df = df[df["n"].notna() & (df["n"] >= 0)].copy()
    df["tipo"] = df[columna(df, "TIPO DE DISCAPACIDAD")].map(_cap)
    df["sexo"] = df[columna(df, "GÉNERO", "GENERO")].map(lambda v: {"F": "Mujer", "M": "Hombre"}.get(norm(v)[:1]))
    df["grupo_etario"] = df[columna(df, "GRUPOETARIO", "GRUPO ETARIO")].map(_cap)
    df["_periodo"] = [Periodo.anio(anio)] * len(df)
    res.filas_validas = len(df)
    emitir(res, df, "INC-03", valor="n", desags=["tipo", "sexo", "grupo_etario"], niveles=["provincia"])


def _trimestre_nombre(nombre: str) -> Periodo | None:
    n = norm(nombre)
    anio = anio_desde_texto(n)
    if not anio:
        return None
    if "PRIMER TRIMESTRE" in n:
        return Periodo.trimestre(anio, 1)
    if "SEGUNDO TRIMESTRE" in n:
        return Periodo.trimestre(anio, 2)
    if "TERCER TRIMESTRE" in n:
        return Periodo.trimestre(anio, 3)
    if "CUARTO TRIMESTRE" in n:
        return Periodo.trimestre(anio, 4)
    m = mes_desde_texto(re.sub(r".*" + str(anio), "", n)) or mes_desde_texto(n.split(str(anio))[0][-12:])
    if m:
        return Periodo.trimestre(anio, (m - 1) // 3 + 1)
    return None


@fuente("mies_usuarios", "MIES / MDH", "Usuarios de unidades de atención", r"USUARIOS.?DE.?LA.?UNIDAD|USUARIOS DE UNIDAD",
        ["INC-02"], periodicidad="Trimestral")
def usuarios(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["Provincia", "id_provincia", "Servicio"]).df
    res.filas_leidas = len(df)
    periodo = _trimestre_nombre(ctx.ruta)
    if periodo is None:
        res.error("periodo", "No se pudo identificar el trimestre (incluya año y mes o trimestre en el nombre).")
        return
    df = ubicar(res, df, columna(df, "id_provincia", "Provincia"), columna(df, "id_canton", "Canton"),
                columna(df, "id_parroquia", "Parroquia"))
    c_tot = columna(df, "Total general (incluye mujeres gestantes)", "Total general")
    df["n"] = a_numero(df[c_tot])
    df = df[df["n"].notna() & (df["n"] >= 0)].copy()
    df["servicio"] = df[columna(df, "Servicio")].map(_cap)
    df["modalidad"] = df[columna(df, "Modalidad")].map(_cap)
    df["_periodo"] = [periodo] * len(df)
    res.filas_validas = len(df)
    emitir(res, df, "INC-02", valor="n", desags=["servicio", "modalidad"],
           nota="Usuarios atendidos en el trimestre (incluye mujeres gestantes).")


@fuente("urs_hogares", "Unidad del Registro Social", "Registro Social — hogares", r"URS_HOGARES|REGISTRO SOCIAL.*HOGARES",
        ["INC-06"], periodicidad="Anual")
def registro_social(ctx: Contexto) -> None:
    res = ctx.res
    tabla = leer(ctx.ruta, esperadas=["s1_id04_cod", "tot_hogares"])
    df = tabla.df
    res.filas_leidas = len(df)
    if tabla.cortada_en_limite_excel():
        res.error("archivo_cortado", f"El archivo tiene exactamente {len(df):,} filas, el máximo de Excel: fue guardado "
                  "desde Excel y perdió el resto de registros. Las provincias que quedaron al final (Galápagos es la "
                  "20) pueden faltar por completo. Pida la base original a la URS.", len(df))
        return
    df = ubicar(res, df, columna(df, "s1_id04_cod", "s1_id04_des"), columna(df, "s1_id05_cod", "s1_id05_des"),
                columna(df, "s1_id06_cod", "s1_id06_des"))
    anio = anio_desde_texto(ctx.nombre)
    df["n"] = a_numero(df[columna(df, "tot_hogares")])
    df["_periodo"] = [Periodo.anio(anio)] * len(df)
    res.filas_validas = len(df)
    emitir(res, df, "INC-06", valor="n")


@fuente("sdh_atenciones", "Secretaría de Derechos Humanos", "Matriz integral de registros de atención",
        r"SDH_MATRIZ|MATRIZ INTEGRAL DE REGISTROS", ["INC-05"], periodicidad="Mensual (archivo semestral)")
def sdh(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["Mes", "Residencia_provincia", "Residencia_cantón"]).df
    res.filas_leidas = len(df)
    c_cant = columna(df, "Residencia_cantón", "Residencia_canton")
    df[c_cant] = df[c_cant].astype(str).str.replace("_", " ")
    df = ubicar(res, df, columna(df, "Residencia_provincia"), c_cant)
    anio = anio_desde_texto(ctx.nombre)
    meses = df[columna(df, "Mes")].map(mes_desde_texto)
    ok = meses.notna()
    res.descartar("mes_invalido", int((~ok).sum()), "Registros sin mes legible.")
    df = df[ok].copy()
    df["_periodo"] = [Periodo.mes(anio, int(m)) for m in meses[ok]]
    c_v = columna(df, "Violencia_tipo", obligatoria=False)
    df["tipo_violencia"] = df[c_v].map(lambda v: norm(v).replace("_", " ").capitalize() if norm(v) not in ("", "S/D") else None) if c_v else None
    df["sexo"] = df[columna(df, "Víctima_sexo", "Victima_sexo")].map(lambda v: _cap(v) if norm(v) in ("HOMBRE", "MUJER") else None)
    res.filas_validas = len(df)
    res.info("casos_repetidos", "Cada fila es un caso en atención en el mes: un mismo caso aparece en varios meses, por eso "
             "no se suma un total semestral.")
    emitir(res, df, "INC-05", desags=["tipo_violencia", "sexo"], niveles=["provincia", "canton"],
           nota="Casos en atención durante el mes (víctimas directas e indirectas).")


@fuente("stecsdi_gestantes", "STECSDI", "Mujeres gestantes con alertas MSP–MIES", r"STECSDI_MUJERESGESTANTES|MUJERES EMBARAZADAS",
        ["SAL-06"], periodicidad="Trimestral")
def stecsdi(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["PROVINCIA", "CANTON", "EDAD"]).df
    res.filas_leidas = len(df)
    df = ubicar(res, df, columna(df, "PROVINCIA"), columna(df, "CANTON"))
    n = norm(ctx.nombre)
    anio = anio_desde_texto(n)
    m = re.search(r"_([1-4])T\b|([1-4])T(?:\.|_|$)", n)
    if not (anio and m):
        res.error("periodo", "El nombre debe indicar año y trimestre (p. ej. ..._2025_2t.xlsx).")
        return
    periodo = Periodo.trimestre(anio, int(m.group(1) or m.group(2)))
    alertas = [c for c in df.columns if norm(c).startswith(("MIES_", "MSP_"))]
    partes = []
    for c in alertas:
        con = df[df[c].map(norm).str.startswith("TIENE ALERTA")]
        nombre = "MIES: acceso a servicios" if norm(c).startswith("MIES") else ("MSP: control con atención" if "CON_ATE" in norm(c)
                                                                                  else "MSP: control sin atención")
        partes.append(con.assign(tipo_alerta=nombre))
    alguna = df[df[alertas].apply(lambda r: any(norm(v).startswith("TIENE ALERTA") for v in r), axis=1)].copy()
    alguna["_periodo"] = [periodo] * len(alguna)
    res.filas_validas = len(df)
    emitir(res, alguna, "SAL-06", niveles=["provincia", "canton"],
           nota="Mujeres gestantes con al menos una alerta de seguimiento (prevención de la desnutrición crónica infantil).")
    if partes:
        d = pd.concat(partes)
        d["_periodo"] = [periodo] * len(d)
        emitir(res, d, "SAL-06", desags=["tipo_alerta"], niveles=["provincia", "canton"], sin_total=True)


@fuente("conadis_bonos", "CONADIS / MIES", "Bonos y pensiones a personas con discapacidad", r"BONOSPENSIONESDISCAPACIDAD",
        ["INC-04"], periodicidad="Anual")
def bonos_discapacidad(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["Provincia", "Tipo de transferencia"]).df
    res.filas_leidas = len(df)
    df = ubicar(res, df, columna(df, "Provincia"), None)
    anio = anio_desde_texto(ctx.nombre)
    df["_periodo"] = [Periodo.anio(anio)] * len(df)
    df["transferencia"] = df[columna(df, "Tipo de transferencia")].map(_cap)
    df["sexo"] = df[columna(df, "Género", "Genero")].map(lambda v: {"F": "Mujer", "M": "Hombre"}.get(norm(v)[:1]))
    res.filas_validas = len(df)
    emitir(res, df, "INC-04", desags=["transferencia", "sexo"], niveles=["provincia"],
           nota="Personas con discapacidad que reciben un bono o pensión (cada fila es una persona).")
