"""Inclusión social: CONADIS, Bono Joaquín Gallegos Lara, usuarios de servicios
MIES/MDH y Registro Social."""
from __future__ import annotations

import os
import re

import pandas as pd

from ..lectura import ColumnaFaltante, columna, leer, leer_hoja_con
from ..periodos import Periodo, a_fecha, anio_desde_texto, mes_desde_texto
from ..resultado import emitir, ubicar
from ..texto import a_numero, norm
from . import Contexto, fuente


def _hoja_con(ruta: str, esperadas: list[str]):
    """La primera hoja que trae todas las columnas esperadas (la primera suele ser de metadatos)."""
    t = leer_hoja_con(ruta, esperadas)
    return t.df if t is not None else None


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
    if columna(df, "Recuento", obligatoria=False) and not columna(df, "CANTON", obligatoria=False):
        # conadis_personasdiscapacidadregistrosocial_2021.csv: personas con discapacidad que están
        # en el Registro Social, agregadas por provincia. Es otro universo, no el registro nacional.
        res.no_aplica("El archivo es la tabla de personas con discapacidad del Registro Social (agregada por "
                      "provincia, sin cantón), no el Registro Nacional de Discapacidades: no corresponde a INC-01.")
        return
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


def _periodo_nombre(nombre: str) -> tuple[Periodo, Periodo | None] | None:
    """(periodo del archivo, trimestre que cierra) a partir del NOMBRE del archivo.

    Solo el nombre: la ruta del NAS incluye el identificador de la carga
    (…-889185e2005d/…) y de ahí salía el año 2005. Un archivo mensual es el mes; el
    trimestre se publica solo con el mes que lo cierra (marzo, junio, septiembre y
    diciembre), no con el último archivo que se publique del trimestre."""
    n = norm(nombre)
    anio = anio_desde_texto(n)
    if not anio:
        return None
    for i, palabra in enumerate(("PRIMER", "SEGUNDO", "TERCER", "CUARTO"), start=1):
        if f"{palabra} TRIMESTRE" in n:
            t = Periodo.trimestre(anio, i)
            return t, t
    m = mes_desde_texto(re.sub(r".*" + str(anio), "", n)) or mes_desde_texto(n.split(str(anio))[0][-12:])
    if m:
        return Periodo.mes(anio, m), (Periodo.trimestre(anio, m // 3) if m % 3 == 0 else None)
    return None


@fuente("mies_usuarios", "MIES / MDH", "Usuarios de unidades de atención", r"USUARIOS.?DE.?LA.?UNIDAD|USUARIOS DE UNIDAD",
        ["INC-02"], periodicidad="Trimestral")
def usuarios(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["Provincia", "id_provincia", "Servicio"]).df
    res.filas_leidas = len(df)
    periodos = _periodo_nombre(ctx.nombre)
    if periodos is None:
        res.error("periodo", "No se pudo identificar el mes o el trimestre (incluya año y mes o trimestre en el nombre).")
        return
    periodo, trimestre = periodos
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
           nota="Usuarios atendidos en el mes (incluye mujeres gestantes)." if periodo.tipo == "mes"
           else "Usuarios atendidos en el trimestre (incluye mujeres gestantes).")
    if trimestre is not None and trimestre != periodo:
        df["_periodo"] = [trimestre] * len(df)
        emitir(res, df, "INC-02", valor="n", desags=["servicio", "modalidad"],
               nota=f"Usuarios del mes que cierra el trimestre ({periodo.etiqueta}); incluye mujeres gestantes.")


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
    # «hogares_rs18.csv» (rs18 = versión del índice, no el año) se publica con el mismo nombre
    # cada año: el año está en la carpeta original («…Registro Social- 2024/»).
    anio = anio_desde_texto(ctx.nombre)
    if not anio and ctx.opciones.get("origen"):
        anio = anio_desde_texto(os.path.dirname(ctx.opciones["origen"]))
        if anio:
            res.info("anio_por_carpeta", f"El nombre no trae el año: se usa {anio}, el de la carpeta de origen.")
    if not anio:
        res.error("periodo", "Ni el nombre del archivo ni la carpeta de origen indican el año del Registro Social: "
                  "vuelva a subirlo con el año en el nombre (p. ej. urs_hogares_2025.csv).")
        return
    df["n"] = a_numero(df[columna(df, "tot_hogares")])
    df["_periodo"] = [Periodo.anio(anio)] * len(df)
    res.filas_validas = len(df)
    emitir(res, df, "INC-06", valor="n")


@fuente("sdh_atenciones", "Secretaría de Derechos Humanos", "Matriz integral de registros de atención",
        r"SDH_MATRIZ|MATRIZ INTEGRAL DE REGISTROS", ["INC-05"], periodicidad="Mensual (archivo semestral)")
def sdh(ctx: Contexto) -> None:
    res = ctx.res
    esperadas = ["Mes", "Residencia_provincia", "Residencia_cantón"]
    df = _hoja_con(ctx.ruta, esperadas)
    if df is None:
        # Con las columnas de la primera hoja, el motor distingue una ficha «_pm» (se rechaza)
        # de una base con otra estructura (queda con error).
        raise ColumnaFaltante(esperadas, list(leer(ctx.ruta, esperadas=esperadas).df.columns))
    res.filas_leidas = len(df)
    anio = anio_desde_texto(ctx.nombre)
    if not anio:
        # «…-julio-diciembre-31.xlsx» no trae el año: es el de la fecha de ingreso más reciente.
        f = a_fecha(df[columna(df, "Caso_fecha_ingreso_SDH")]).dropna()
        anio = int(f.max().year) if len(f) else None
        if not anio:
            res.error("periodo", "No se pudo identificar el año (ni en el nombre ni en las fechas de ingreso).")
            return
        res.info("anio_por_fechas", f"El nombre no trae el año: se usa {anio}, el de la fecha de ingreso más reciente.")
    c_cant = columna(df, "Residencia_cantón", "Residencia_canton")
    df[c_cant] = df[c_cant].astype(str).str.replace("_", " ")
    df = ubicar(res, df, columna(df, "Residencia_provincia"), c_cant)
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
    if not anio:
        res.error("periodo", "El nombre debe indicar el año (y el trimestre, p. ej. ..._2025_2t.xlsx).")
        return
    if m:
        periodo = Periodo.trimestre(anio, int(m.group(1) or m.group(2)))
    else:
        # «datos_abiertos_gestantes_2024.xlsx»: archivo anual, sin trimestre ni columna de fecha.
        periodo = Periodo.anio(anio)
        res.advertencia("periodo_anual", "El nombre no indica el trimestre y el archivo no trae fecha: se publica como "
                        "total del año (una gestante con alertas en varios trimestres puede contarse más de una vez).")
    # «MIES_…» en 2025-2T y «MIES-…» en 2025-1T y 2024: el separador cambia entre archivos.
    alertas = [c for c in df.columns if re.match(r"^(MIES|MSP)[-_ ]", norm(c))]
    if not alertas:
        res.error("estructura", "No se encontraron las columnas de alertas (MIES_… / MSP_…).")
        return
    partes = []
    for c in alertas:
        con = df[df[c].map(norm).str.startswith("TIENE ALERTA")]
        nombre = "MIES: acceso a servicios" if norm(c).startswith("MIES") else (
            "MSP: control con atención" if re.search(r"CON[-_ ]*ATE", norm(c)) else "MSP: control sin atención")
        partes.append(con.assign(tipo_alerta=nombre))
    alguna = df[df[alertas].apply(lambda r: any(norm(v).startswith("TIENE ALERTA") for v in r), axis=1)].copy()
    alguna["_periodo"] = [periodo] * len(alguna)
    res.filas_validas = len(df)
    emitir(res, alguna, "SAL-06", niveles=["provincia", "canton"],
           nota="Mujeres gestantes con al menos una alerta de seguimiento (prevención de la desnutrición crónica infantil). "
                "La base abierta de la STECSDI no incluye a los menores de 24 meses.")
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
