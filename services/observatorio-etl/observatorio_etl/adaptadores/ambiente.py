"""Ambiente: MAATE (SNAP, superficie bajo conservación y superficie DPA)."""
from __future__ import annotations

from ..lectura import columna, leer
from ..periodos import Periodo, anio_desde_texto
from ..resultado import emitir, ubicar
from ..texto import a_numero, norm
from . import Contexto, fuente


def _base(ctx: Contexto, esperadas):
    res = ctx.res
    df = leer(ctx.ruta, esperadas=esperadas).df
    res.filas_leidas = len(df)
    df = ubicar(res, df, columna(df, "DPA_PROVIN"), columna(df, "DPA_CANTON"), columna(df, "DPA_PARROQ", obligatoria=False))
    df["ha"] = a_numero(df[columna(df, "AREA_HA")])
    malas = df["ha"].isna() | (df["ha"] < 0)
    res.descartar("area_invalida", int(malas.sum()), "Superficies vacías o negativas.")
    return df[~malas].copy()


@fuente("maate_snap", "MAATE", "Superficie conservada en el SNAP", r"MAATE_SNAP|SISTEMA NACIONAL DE AREAS PROTEGIDAS",
        ["AMB-01"], periodicidad="Anual")
def snap(ctx: Contexto) -> None:
    res = ctx.res
    df = _base(ctx, ["ANIO_REPORT", "DPA_PROVIN", "AREA_HA", "PSJ"])
    marino = df[columna(df, "PSJ")].map(norm).str.contains("MARINO") & ~df[columna(df, "PSJ")].map(norm).str.contains("TERRESTRE")
    if marino.any():
        res.info("reserva_marina", "La Reserva Marina queda fuera de los límites DPA (que son terrestres): la base solo trae "
                 "astillas de pocas hectáreas. Se excluye; AMB-01 mide la superficie terrestre protegida.", int(marino.sum()))
    df = df[~marino].copy()
    df["anio"] = df[columna(df, "ANIO_REPORT")].map(anio_desde_texto)
    df["_periodo"] = df["anio"].map(lambda a: Periodo.anio(int(a)))
    df["categoria"] = df[columna(df, "MAP")].map(lambda v: norm(v).capitalize() or None)
    df["ambito"] = "Terrestre"
    res.filas_validas = len(df)
    emitir(res, df, "AMB-01", valor="ha", desags=["categoria"], niveles=["provincia", "canton"])


@fuente("maate_conservacion", "MAATE", "Superficie bajo conservación o manejo ambiental", r"SUPERFICIEBAJOCONSERVACION",
        ["AMB-01"], periodicidad="Anual")
def conservacion(ctx: Contexto) -> None:
    res = ctx.res
    df = _base(ctx, ["ANIO_REPORT", "DPA_PROVIN", "AREA_HA", "CAT_GESTION"])
    c_amb = columna(df, "TXT_1", obligatoria=False)
    if c_amb:
        mar = df[c_amb].map(norm).str.startswith("MARIN")
        df = df[~mar].copy()
    df["anio"] = df[columna(df, "ANIO_REPORT")].map(anio_desde_texto)
    df["_periodo"] = df["anio"].map(lambda a: Periodo.anio(int(a)))
    df["categoria"] = df[columna(df, "CAT_GESTION")].map(lambda v: norm(v) or None)
    res.filas_validas = len(df)
    emitir(res, df, "AMB-01", valor="ha", desags=["categoria"])


@fuente("maate_superficie_dpa", "MAATE", "Superficie del territorio por división político-administrativa",
        r"SUPERFICIETERRITORIALDPA|SUPERF_TERRIT", ["AUX-SUP"], periodicidad="Anual")
def superficie(ctx: Contexto) -> None:
    res = ctx.res
    df = _base(ctx, ["DPA_ANIO", "DPA_PROVIN", "AREA_HA"])
    df["anio"] = df[columna(df, "DPA_ANIO")].map(anio_desde_texto)
    df["_periodo"] = df["anio"].map(lambda a: Periodo.anio(int(a)))
    res.filas_validas = len(df)
    emitir(res, df, "AUX-SUP", valor="ha", nota="Superficie terrestre según la cartografía DPA del año.")
