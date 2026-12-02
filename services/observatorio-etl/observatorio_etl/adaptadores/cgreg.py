"""CGREG: registro de la Tarjeta de Control de Tránsito (TCT) y convenios."""
from __future__ import annotations

import pandas as pd

from ..lectura import columna, hojas, leer_excel
from ..periodos import Periodo, a_fecha, anio_desde_texto
from ..resultado import (canton_de_isla, colas_atipicas, emitir, isla_por_nombre, meses_parciales)
from ..texto import norm
from . import Contexto, fuente

TOP_PAISES = 15
ESTADIA_MAXIMA_DIAS = 180


def _categoria(valor: object) -> str | None:
    n = norm(valor)
    if n.startswith("TURIST"):
        return "Turista"
    if n.startswith("TRANSEUN"):
        return "Transeúnte"
    return None


def _actividad(valor: object) -> str:
    n = norm(valor)
    if not n:
        return "No registrada"
    equivalencias = {
        "TURISMO": "Turismo", "NEGOCIOS": "Negocios", "EVENTOS ORGANIZADOS": "Eventos organizados",
        "VISITA FAMILIAR O AMIGO": "Visita familiar o amigo", "INVESTIGACION": "Investigación",
        "SERVICIOS RELIGIOSOS": "Servicios religiosos", "CONTRATO DE TRABAJO": "Contrato de trabajo",
    }
    return equivalencias.get(n, n.capitalize())


def _aeropuerto(valor: object) -> str | None:
    n = norm(valor)
    if not n:
        return None
    for codigo, nombre in (("UIO", "Quito"), ("GYE", "Guayaquil"), ("MEC", "Manta")):
        if codigo in n or nombre.upper() in n:
            return nombre
    if "GAL" in n or "BALTRA" in n or "CRISTOBAL" in n:
        return "Galápagos (vuelo interno)"
    return "Otro"


@fuente("cgreg_tct", "CGREG", "Registro de la Tarjeta de Control de Tránsito (TCT)", r"TCT",
        ["TUR-02", "POB-07", "TUR-07"], periodicidad="Diaria (se carga por año o semestre)",
        descripcion="Cada fila es un ingreso a Galápagos. No se guardan datos personales: el ETL solo agrega.")
def tct(ctx: Contexto) -> None:
    res = ctx.res
    partes = []
    versiones = []
    for hoja in hojas(ctx.ruta):
        tabla = leer_excel(ctx.ruta, hoja=hoja, esperadas=["NUMERO TCT", "NACIONALIDAD", "GENERO"])
        df = tabla.df
        if df.empty or columna(df, "NUMERO TCT", obligatoria=False) is None:
            continue
        if tabla.cortada_en_limite_excel():
            res.error("archivo_cortado", f"La hoja {hoja!r} tiene exactamente el número máximo de filas de Excel: "
                      "probablemente está incompleta.", tabla.filas)
        c_cat = columna(df, "CATEGORIA", "CAEGORIA")
        c_ing = columna(df, "FECHA INGRESO", "FECHA ENTRADA")
        c_sal = columna(df, "FECHA SALIDA", obligatoria=False)
        c_nac = columna(df, "NACIONALIDAD")
        c_act = columna(df, "ACTIVIDAD", obligatoria=False)
        c_mot = columna(df, "MOTIVO TRANSEUNTE", obligatoria=False)
        c_aer = columna(df, "AEROPUERTO ENTRADA", obligatoria=False)
        c_num = columna(df, "NUMERO TCT")
        version = "v2-2025" if c_mot is None else "v1"
        versiones.append(f"{hoja}:{version}")
        parte = pd.DataFrame({
            "numero": df[c_num].astype(str).str.strip(),
            "categoria": df[c_cat].map(_categoria),
            "ingreso": a_fecha(df[c_ing], minimo=pd.Timestamp("2010-01-01").date()),
            "salida": a_fecha(df[c_sal], minimo=pd.Timestamp("2010-01-01").date()) if c_sal else pd.NaT,
            "nacionalidad": df[c_nac].map(norm),
            "actividad": df[c_act].map(_actividad) if c_act else "No registrada",
            "motivo": df[c_mot].map(lambda v: str(v).strip() or None) if c_mot else None,
            "aeropuerto": df[c_aer].map(_aeropuerto) if c_aer else None,
            "hoja": hoja,
        })
        res.filas_leidas += len(parte)
        partes.append(parte)
    if not partes:
        res.error("estructura", "Ninguna hoja tiene las columnas del registro TCT (NUMERO TCT, NACIONALIDAD...).")
        return
    res.version_esquema = ", ".join(versiones)
    if len({v.split(":")[1] for v in versiones}) > 1:
        res.info("cambio_esquema", "El archivo mezcla el formato anterior y el del 29 de mayo de 2025: se armonizaron "
                 "categoría, actividad y fechas. El motivo legal del transeúnte y el aeropuerto de origen solo existen "
                 "en el formato anterior.")
    df = pd.concat(partes, ignore_index=True)

    vacios = df["numero"].isin(["", "nan", "None"])
    df = df[~vacios]
    res.descartar("tct_sin_numero", int(vacios.sum()), "Filas sin número de TCT.")
    dup = df.duplicated("numero", keep="first")
    res.descartar("tct_duplicada", int(dup.sum()), "TCT repetidas (el mismo número aparece en varias hojas o filas); "
                  "se cuenta una sola vez.", "advertencia", df.loc[dup, "numero"].head(5).tolist())
    df = df[~dup]
    sin_cat = df["categoria"].isna()
    res.descartar("tct_categoria", int(sin_cat.sum()), "Filas sin categoría turista o transeúnte.")
    df = df[~sin_cat]
    sin_fecha = df["ingreso"].isna()
    res.descartar("tct_fecha_ingreso", int(sin_fecha.sum()), "Fecha de ingreso vacía o fuera de rango.")
    df = df[~sin_fecha].copy()
    raros = colas_atipicas(df["ingreso"])
    res.descartar("tct_fecha_aislada", int(raros.sum()), "Ingresos en meses de los extremos del archivo con muy pocos "
                  "registros (probable error de digitación del año): no se cuentan.", "advertencia",
                  df.loc[raros, "ingreso"].dt.date.astype(str).head(5).tolist())
    df = df[~raros].copy()
    res.filas_validas = len(df)

    df["_periodo"] = df["ingreso"].map(lambda d: Periodo.mes(d.year, d.month))
    df["_canton"] = None
    df["procedencia"] = df["nacionalidad"].map(lambda n: "Nacional" if n in {"ECUADOR", "ECUATORIANA"} else "Extranjera")
    top = df.loc[df["procedencia"] == "Extranjera", "nacionalidad"].value_counts().head(TOP_PAISES).index
    df["pais"] = df["nacionalidad"].where(df["nacionalidad"].isin(top) | (df["procedencia"] == "Nacional"), "OTROS PAISES")
    df["pais"] = df["pais"].map(lambda n: n.title() if n != "OTROS PAISES" else "Otros países")
    parciales = meses_parciales(df["ingreso"])

    emitir(res, df, "TUR-02", desags=["categoria", "procedencia", "pais", "actividad", "aeropuerto"],
           cruces=[("categoria", "procedencia")], niveles=["provincia"], anual=True, parciales=parciales)

    tr = df[df["categoria"] == "Transeúnte"].copy()
    tr["motivo"] = tr["motivo"].where(tr["motivo"].notna(), None)
    emitir(res, tr, "POB-07", desags=["actividad", "motivo"], niveles=["provincia"], anual=True, parciales=parciales)

    tu = df[(df["categoria"] == "Turista") & df["salida"].notna()].copy()
    tu["dias"] = (tu["salida"] - tu["ingreso"]).dt.days
    invalida = (tu["dias"] < 0) | (tu["dias"] > ESTADIA_MAXIMA_DIAS)
    res.descartar("tct_estadia", int(invalida.sum()), f"Estadías negativas o mayores a {ESTADIA_MAXIMA_DIAS} días: "
                  "no entran al cálculo de la estadía (el resto del registro sí se cuenta).", "advertencia",
                  tu.loc[invalida, ["ingreso", "salida"]].astype(str).head(5).values.tolist())
    tu = tu[~invalida]
    # La salida registrada en la TCT es la declarada al ingresar (plan de viaje).
    emitir(res, tu, "TUR-07", valor="dias", agg="median", desags=["procedencia"], niveles=["provincia"],
           calidad="buena", nota="Estadía declarada al obtener la TCT (fecha de salida prevista).")
    res.meta["tct_por_categoria"] = df["categoria"].value_counts().to_dict()


@fuente("cgreg_convenios", "CGREG", "Registro de convenios del CGREG", r"CONVENIOS.*(CGREG|2009)|REGISTRO CONVENIOS",
        ["GOB-03"], periodicidad="Anual")
def convenios(ctx: Contexto) -> None:
    res = ctx.res
    tabla = leer_excel(ctx.ruta, hoja="RESUMEN", esperadas=["COD", "AÑO", "OBJETO", "SECTOR"])
    df = tabla.df
    c_anio = columna(df, "AÑO", "ANIO")
    c_isla = columna(df, "isla", "ISLA BENEFICIO")
    c_sector = columna(df, "SECTOR")
    c_aporte = columna(df, "CON O SIN APORTE DEL CGREG", obligatoria=False)
    c_estado = columna(df, "ESTADO DE CUMPLIMIENTO", obligatoria=False)
    c_cod = columna(df, "COD")
    df = df[df[c_cod].astype(str).str.strip() != ""].copy()
    res.filas_leidas = len(df)
    df["anio"] = df[c_anio].map(anio_desde_texto)
    sin = df["anio"].isna()
    res.descartar("convenio_sin_anio", int(sin.sum()), "Convenios sin año legible.")
    df = df[~sin].copy()
    df["_isla"] = df[c_isla].map(isla_por_nombre)
    df["_canton"] = df["_isla"].map(canton_de_isla)
    df["sector"] = df[c_sector].map(lambda v: norm(v).capitalize() or "Sin sector")
    if c_aporte:
        df["aporte"] = df[c_aporte].map(lambda v: "Con aporte económico" if norm(v).startswith("CON") else "Sin aporte económico")
    if c_estado:
        df["estado"] = df[c_estado].map(lambda v: norm(v).capitalize() or "Sin dato")
    df["_periodo"] = df["anio"].map(lambda a: Periodo.anio(int(a)))
    res.filas_validas = len(df)
    desags = ["sector"] + (["aporte"] if c_aporte else []) + (["estado"] if c_estado else [])
    emitir(res, df, "GOB-03", desags=desags, niveles=["provincia", "canton", "isla"])
    prov = df["_isla"].isna().sum()
    if prov:
        res.info("convenio_provincial", f"{prov} convenios son de alcance provincial (sin isla): cuentan solo en el total.", int(prov))
