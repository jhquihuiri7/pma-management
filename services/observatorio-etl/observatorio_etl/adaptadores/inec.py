"""INEC: estadísticas vitales (nacidos vivos, defunciones, matrimonios, divorcios)
y camas hospitalarias / egresos.

Las bases del INEC llegan en dos formatos: con códigos (prov_insc = 20) o con
etiquetas (prov_insc = 'Galápagos'). El resolvedor territorial acepta ambos.
"""
from __future__ import annotations

import re

import pandas as pd

from ..lectura import columna, leer, leer_csv
from ..periodos import Periodo, anio_desde_texto
from ..resultado import emitir, emitir_razon, emitir_tabla, ubicar
from ..texto import a_numero, norm
from .. import territorio as T
from . import Contexto, fuente

NOTA_OCURRENCIA = ("Por año de ocurrencia. Solo se emiten los años en que el archivo trae inscripciones; los hechos "
                   "de años anteriores inscritos tarde quedan en la incidencia «otro_anio».")


def _anios_validos(res, df, c_evento, c_insc) -> pd.DataFrame:
    """Año del hecho, quedándose solo con los años que el archivo cubre como año de inscripción."""
    df = df.copy()
    df["anio"] = df[c_evento].map(anio_desde_texto)
    insc = set(df[c_insc].map(anio_desde_texto).dropna().astype(int)) if c_insc else set()
    sin = df["anio"].isna()
    res.descartar("sin_anio", int(sin.sum()), "Registros sin año del hecho.")
    df = df[~sin]
    if insc:
        otro = ~df["anio"].astype(int).isin(insc)
        res.descartar("otro_anio", int(otro.sum()), "Hechos ocurridos en años que el archivo no cubre como año de "
                      "inscripción (inscripciones tardías): no se emiten para no pisar el dato de ese año.", "info",
                      df.loc[otro, "anio"].astype(int).value_counts().head(5).to_dict().items())
        df = df[~otro]
    df["_periodo"] = df["anio"].map(lambda a: Periodo.anio(int(a)))
    return df


def _sexo(v) -> str | None:
    n = norm(v)
    return {"1": "Hombre", "HOMBRE": "Hombre", "2": "Mujer", "MUJER": "Mujer"}.get(n)


@fuente("inec_env", "INEC", "Registro estadístico de nacidos vivos (ENV)", r"NACIDO|(^|[/_ ])ENV[_ ]",
        ["AUX-NAC", "POB-05"], periodicidad="Anual", url="https://www.ecuadorencifras.gob.ec/")
def nacidos(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["prov_res", "cant_res", "anio_nac"]).df
    res.filas_leidas = len(df)
    # Residencia habitual de la madre (criterio INEC para tasas).
    df = ubicar(res, df, columna(df, "prov_res"), columna(df, "cant_res"), columna(df, "parr_res", obligatoria=False))
    df = _anios_validos(res, df, columna(df, "anio_nac"), columna(df, "anio_insc", obligatoria=False))
    df["edad"] = a_numero(df[columna(df, "edad_mad")])
    imposible = df["edad"].notna() & ((df["edad"] < 10) | (df["edad"] > 60))
    if imposible.any():
        res.advertencia("edad_madre", "Edades de la madre fuera de 10–60 años: no entran en POB-05.", int(imposible.sum()))
    df["sexo"] = df[columna(df, "sexo")].map(_sexo)
    res.filas_validas = len(df)
    emitir(res, df, "AUX-NAC", desags=["sexo"], nota="Por residencia habitual de la madre. " + NOTA_OCURRENCIA)
    base = df[df["edad"].notna() & ~imposible].copy()
    base["adolescente"] = (base["edad"] < 20).astype(int)
    base["uno"] = 1
    emitir_razon(res, base, "POB-05", "adolescente", "uno", niveles=["provincia", "canton"],
                 nota="Madres menores de 20 años sobre el total de nacidos vivos con edad de la madre conocida.")


CAPITULOS_CIE10 = [
    ("A00", "B99", "Infecciosas y parasitarias"), ("C00", "D48", "Tumores"),
    ("D50", "D89", "Sangre e inmunidad"), ("E00", "E90", "Endocrinas y metabólicas"),
    ("F00", "F99", "Trastornos mentales"), ("G00", "G99", "Sistema nervioso"),
    ("I00", "I99", "Sistema circulatorio"), ("J00", "J99", "Sistema respiratorio"),
    ("K00", "K93", "Sistema digestivo"), ("N00", "N99", "Sistema genitourinario"),
    ("O00", "O99", "Embarazo, parto y puerperio"), ("P00", "P96", "Afecciones perinatales"),
    ("Q00", "Q99", "Malformaciones congénitas"), ("R00", "R99", "Mal definidas"),
    ("U00", "U99", "COVID-19 y códigos especiales"), ("V01", "Y98", "Causas externas"),
    ("H00", "H95", "Ojo y oído"), ("L00", "L99", "Piel"), ("M00", "M99", "Sistema osteomuscular"),
]


def _capitulo(v: object) -> str | None:
    n = norm(v)
    if not n:
        return None
    if "COVID" in n:
        return "COVID-19 y códigos especiales"
    m = re.match(r"^([A-Z]\d{2})", n)
    if not m:
        return None
    cod = m.group(1)
    for ini, fin, nombre in CAPITULOS_CIE10:
        if ini <= cod <= fin:
            return nombre
    return None


@fuente("inec_edg", "INEC", "Registro estadístico de defunciones generales (EDG)", r"(^|[/_ ])EDG[_ ]|DEFUNCIONES GENERALES",
        ["AUX-DEF", "SAL-05"], periodicidad="Anual", url="https://www.ecuadorencifras.gob.ec/")
def defunciones(ctx: Contexto) -> None:
    res = ctx.res
    # La base consolidada (EDG 2020-2024, 1,4 GB de XML) se lee en flujo y solo con estas columnas.
    df = leer(ctx.ruta, esperadas=["prov_res", "anio_fall"],
              columnas_usadas=["prov_res", "cant_res", "parr_res", "prov_fall", "cant_fall", "parr_fall",
                               "anio_fall", "anio_insc", "sexo", "causa"]).df
    res.filas_leidas = len(df)
    c_prov_res = columna(df, "prov_res")
    c_cant_res = columna(df, "cant_res", obligatoria=False)
    canton_por_ocurrencia = c_cant_res is None
    if canton_por_ocurrencia:
        # La base trae solo la provincia de residencia: el cantón se toma del lugar de
        # fallecimiento cuando también es Galápagos (si no, la defunción cuenta solo en la provincia).
        res.info("canton_por_ocurrencia", "La base no trae cantón de residencia: el cantón se asigna por lugar de "
                 "fallecimiento cuando este es Galápagos; el resto cuenta solo en el total provincial.")
        res_ok = df[c_prov_res].map(T.es_provincia)
        res.descartar("fuera_galapagos", int((~res_ok).sum()), "Defunciones de residentes de otras provincias.", "info")
        df = df[res_ok].copy()
        ub = ubicar(res, df, columna(df, "prov_fall"), columna(df, "cant_fall"), columna(df, "parr_fall"))
        df["_canton"] = None
        df["_parroquia"] = None
        df.loc[ub.index, "_canton"] = ub["_canton"]
        res._descartes.pop("fuera_galapagos", None)
        res.descartar("fuera_galapagos", int((~res_ok).sum()), "Defunciones de residentes de otras provincias.", "info")
        for regla in ("territorio_incoherente", "territorio_vacio"):
            res._descartes.pop(regla, None)
    else:
        df = ubicar(res, df, c_prov_res, c_cant_res, columna(df, "parr_res", obligatoria=False))
    df = _anios_validos(res, df, columna(df, "anio_fall"), columna(df, "anio_insc", obligatoria=False))
    df["sexo"] = df[columna(df, "sexo")].map(_sexo)
    res.filas_validas = len(df)
    emitir(res, df, "AUX-DEF", desags=["sexo"], niveles=["provincia", "canton"],
           nota="Por residencia habitual del fallecido. " + NOTA_OCURRENCIA)
    if canton_por_ocurrencia:
        # La provincia sí es la de residencia; el cantón no (auditoría 2026-12, M-03).
        for v in res.valores.values():
            if v.indicador == "AUX-DEF" and v.territorio != T.PROVINCIA:
                v.nota = ("Residentes de Galápagos que fallecieron en este cantón: la base no trae el cantón de "
                          "residencia, así que quien falleció fuera de las islas no cuenta en ningún cantón y los "
                          "cantones no suman el total provincial. " + NOTA_OCURRENCIA)
    c_causa = columna(df, "causa4", "causa", obligatoria=False)
    if c_causa:
        df["grupo_causa"] = df[c_causa].map(_capitulo)
        sin = df["grupo_causa"].isna()
        if sin.any():
            res.info("causa_no_clasificada", f"{int(sin.sum())} defunciones con causa no clasificable en capítulos "
                     "CIE-10: cuentan como «Otras».", int(sin.sum()))
        df["grupo_causa"] = df["grupo_causa"].fillna("Otras")
        filas = []
        for (per,), sub in df.groupby(["_periodo"]):
            total = len(sub)
            for grupo, n in sub["grupo_causa"].value_counts().items():
                filas.append({"territorio": T.PROVINCIA, "periodo": per, "valor": n / total * 100, "numerador": n,
                              "denominador": total, "n_casos": total, "desag": {"grupo_causa": grupo}})
        emitir_tabla(res, filas, "SAL-05", nota="Porcentaje de defunciones de residentes por gran grupo de causas (CIE-10).")


def _hechos_inscritos(ctx: Contexto, indicador: str, etiqueta: str) -> None:
    """Matrimonios y divorcios de residentes: por residencia habitual del contrayente (o
    divorciado) hombre, que es el criterio de las series 1.2.1 y 1.4.1 del INEC y el de sus
    tasas de nupcialidad y divorcialidad. Por lugar de inscripción se contaban también las
    parejas de fuera que se casan o divorcian en Galápagos."""
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["prov_insc", "cant_insc", "anio_insc"]).df
    res.filas_leidas = len(df)
    c_prov = columna(df, "prov_hab1", obligatoria=False)
    c_sexo = columna(df, "sexo_1", obligatoria=False)
    if c_prov and c_sexo:
        hombre = df[c_sexo].map(_sexo) == "Hombre"
        res.descartar("sin_contrayente_hombre", int((~hombre).sum()), "Uniones sin un contrayente hombre en la "
                      "primera posición (parejas de dos mujeres): la serie por residencia del INEC no las cuenta.", "info")
        df = ubicar(res, df[hombre].copy(), c_prov, columna(df, "cant_hab1"), columna(df, "parr_hab1", obligatoria=False))
        nota = (f"{etiqueta} de residentes: por residencia habitual del contrayente hombre y año de inscripción "
                "(criterio de las series por residencia del INEC).")
    else:
        res.advertencia("sin_residencia", "La base no trae la residencia de los contrayentes (prov_hab1, sexo_1): "
                        "se cuenta por lugar de inscripción, que incluye parejas no residentes.")
        df = ubicar(res, df, columna(df, "prov_insc"), columna(df, "cant_insc"), columna(df, "parr_insc", obligatoria=False))
        nota = f"{etiqueta} por lugar y año de inscripción (incluye parejas no residentes)."
    df["anio"] = df[columna(df, "anio_insc")].map(anio_desde_texto)
    sin = df["anio"].isna()
    res.descartar("sin_anio", int(sin.sum()), "Registros sin año de inscripción.")
    df = df[~sin].copy()
    df["_periodo"] = df["anio"].map(lambda a: Periodo.anio(int(a)))
    res.filas_validas = len(df)
    emitir(res, df, indicador, niveles=["provincia", "canton"], nota=nota)


@fuente("inec_ema", "INEC", "Registro estadístico de matrimonios (EMA)", r"(^|[/_ ])EMA[_ ]|MATRIMONIOS",
        ["AUX-MAT"], periodicidad="Anual")
def matrimonios(ctx: Contexto) -> None:
    _hechos_inscritos(ctx, "AUX-MAT", "Matrimonios")


@fuente("inec_edv", "INEC", "Registro estadístico de divorcios (EDV)", r"(^|[/_ ])EDV[_ ]|DIVORCIOS",
        ["AUX-DIV"], periodicidad="Anual")
def divorcios(ctx: Contexto) -> None:
    _hechos_inscritos(ctx, "AUX-DIV", "Divorcios")


@fuente("inec_camas", "INEC", "Registro estadístico de camas y egresos hospitalarios", r"CAMAS_HOSPITALARIAS|CAMAS HOSPITALARIAS",
        ["AUX-CAM", "SAL-08"], periodicidad="Anual")
def camas(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["prov_ubi", "cant_ubi", "camas_disp"]).df
    res.filas_leidas = len(df)
    anio = anio_desde_texto(ctx.nombre)
    if not anio:
        res.error("periodo", "El nombre del archivo debe incluir el año del registro (p. ej. ..._2024.csv).")
        return
    df = ubicar(res, df, columna(df, "prov_ubi"), columna(df, "cant_ubi"), columna(df, "parr_ubi", obligatoria=False))
    df["camas"] = a_numero(df[columna(df, "camas_disp")])
    c_norm = columna(df, "camas_dnor", obligatoria=False)
    if c_norm:
        dot = a_numero(df[c_norm])
        mas = df["camas"] > dot
        if mas.any():
            res.advertencia("camas_sobre_dotacion", "Establecimientos con más camas disponibles que de dotación normal.",
                            int(mas.sum()))
    df["_periodo"] = [Periodo.anio(anio)] * len(df)
    df["sector"] = df[columna(df, "sector")].map(lambda v: norm(v).capitalize() or None)
    df["clase"] = df[columna(df, "clase")].map(lambda v: norm(v).capitalize() or None)
    res.filas_validas = len(df)
    emitir(res, df, "AUX-CAM", valor="camas", desags=["sector", "clase"], niveles=["provincia", "canton"])
    c_eg = columna(df, "totegres", obligatoria=False)
    if c_eg:
        df["egresos"] = a_numero(df[c_eg])
        emitir(res, df[df["egresos"].notna()], "SAL-08", valor="egresos", desags=["sector"], niveles=["provincia", "canton"],
               nota="Egresos registrados por los establecimientos con internación ubicados en Galápagos.")


# Columnas del RAS (diccionario del INEC 2019–2020): K1 total de médicos, K211 enfermeras,
# K216 enfermeras rurales. El INEC las pondera por jornada (6 horas = 0,75; 4 horas = 0,5),
# por eso pueden tener decimales: son equivalentes a jornada completa.
RAS_PROFESIONES = {"k1": "Médicos", "k211": "Enfermeras", "k216": "Enfermeras"}


@fuente("inec_ras", "INEC", "Registro estadístico de recursos y actividades de salud (RAS)",
        r"RECURSOS Y ACTIVIDADES DE SALUD|(^|/)(INEC_)?RAS[ _](19|20)\d\d", ["AUX-PRS"], periodicidad="Anual",
        url="https://www.ecuadorencifras.gob.ec/actividades-y-recursos-de-salud/")
def ras(ctx: Contexto) -> None:
    res = ctx.res
    anio = anio_desde_texto(ctx.nombre)
    if not anio:
        res.error("periodo", "El nombre del archivo debe incluir el año del registro (p. ej. ras_2020.csv).")
        return
    # El archivo trae ~1.900 columnas (una por profesión y jornada): solo se leen las que se usan.
    usadas = {"prov_ubi", "cant_ubi", "parr_ubi", "sector", *RAS_PROFESIONES}
    if ctx.ruta.lower().endswith(".csv"):
        df = leer_csv(ctx.ruta, esperadas=["prov_ubi", "cant_ubi", "k1"], usecols=lambda c: str(c).strip().lower() in usadas).df
    else:
        df = leer(ctx.ruta, esperadas=["prov_ubi", "cant_ubi", "k1"]).df
    df.columns = [str(c).strip().lower() for c in df.columns]
    res.filas_leidas = len(df)
    faltan = [c for c in RAS_PROFESIONES if c not in df.columns]
    if faltan:
        res.error("estructura", f"Faltan las columnas del personal de salud: {', '.join(faltan)}.")
        return
    df = ubicar(res, df, "prov_ubi", "cant_ubi", "parr_ubi" if "parr_ubi" in df.columns else None)
    res.filas_validas = len(df)
    largo = []
    for col, profesion in RAS_PROFESIONES.items():
        parte = df[["_canton", "_parroquia"]].copy()
        parte["n"] = a_numero(df[col]).fillna(0)
        parte["profesion"] = profesion
        largo.append(parte)
    largo = pd.concat(largo, ignore_index=True)
    largo["_periodo"] = [Periodo.anio(anio)] * len(largo)
    emitir(res, largo, "AUX-PRS", valor="n", desags=["profesion"], niveles=["provincia", "canton"],
           nota="Médicos (todas las especialidades) y enfermeras de los establecimientos de salud ubicados en "
                "Galápagos, en equivalentes a jornada completa como los calcula el INEC (6 horas = 0,75; 4 horas = 0,5).")
