"""Catastro turístico (MINTUR/MPCEI) — alojamiento y establecimientos."""
from __future__ import annotations

import pandas as pd

from ..lectura import EXT_EXCEL, columna, extension, hojas, leer, leer_excel
from ..periodos import Periodo, a_fecha
from ..resultado import emitir, ubicar
from ..texto import a_numero, norm
from . import Contexto, fuente

ACTIVIDADES = {
    "ALOJAMIENTO": "Alojamiento", "ALIMENTOS Y BEBIDAS": "Alimentos y bebidas",
    "OPERACION E INTERMEDIACION": "Operación e intermediación", "TRANSPORTE TURISTICO": "Transporte turístico",
    "PARQUES DE ATRACCIONES ESTABLES": "Parques de atracciones",
    "CENTRO DE TURISMO COMUNITARIO": "Turismo comunitario",
    "ORGANIZADORES DE EVENTOS, CONGRESOS Y CONVENCIONES": "Eventos y convenciones",
}
VIGENTES = {"RATIFICADO", "REGISTRADO", "ACTIVO", "PENDIENTE DE INSPECCION"}


def _corte(ctx: Contexto, df: pd.DataFrame, c_fecha: str | None) -> Periodo:
    """El catastro es una foto: el corte es la última fecha de registro o la del archivo."""
    import re
    m = re.search(r"(20\d\d)", ctx.nombre)
    if c_fecha:
        f = a_fecha(df[c_fecha]).max()
        if pd.notna(f) and (not m or f.year == int(m.group(1))):
            return Periodo.corte(f.date())
    if m:
        anio = int(m.group(1))
        if ctx.fecha_corte and ctx.fecha_corte.year == anio:
            return Periodo.corte(ctx.fecha_corte)
        return Periodo.corte(pd.Timestamp(anio, 12, 31).date())
    return Periodo.corte(ctx.fecha_corte)


def _base(ctx: Contexto, hoja_preferida: str | None = None):
    res = ctx.res
    esperadas = ["RUC", "PROVINCIA", "CANTON", "PARROQUIA"]
    if extension(ctx.ruta) in EXT_EXCEL:
        tablas = (leer_excel(ctx.ruta, hoja=h, esperadas=esperadas) for h in hojas(ctx.ruta))
    else:  # el catastro también se publica en CSV
        tablas = iter([leer(ctx.ruta, esperadas=esperadas)])
    hoja = None
    vistas = []
    for t in tablas:
        vistas.extend(t.df.columns)
        if columna(t.df, "Actividad / Modalidad", obligatoria=False) and columna(t.df, "Provincia", obligatoria=False):
            hoja = t.hoja or "csv"
            break
    if hoja is None and not any(c for c in vistas if str(c).strip().upper() == "RUC"):
        # P. ej. «base-de-datos-de-catastro-de-organizaciones-sociales_*.csv» de la Secretaría de Pueblos
        # (registro de trámites: NÚMERO, FECHA, QUIPUX, REMITENTE): no es un catastro turístico.
        res.no_aplica("El archivo no es un catastro turístico (no trae RUC ni actividad turística): no corresponde a "
                      "esta fuente.")
        return None
    if hoja is None:
        res.error("estructura", "No se encontró la hoja con el detalle del catastro (columnas RUC, Provincia, "
                  "Actividad / Modalidad). Las hojas de tablas dinámicas no se usan.")
        return None
    df = t.df
    res.filas_leidas = len(df)
    c_prov = columna(df, "Provincia")
    c_cant = columna(df, "Cantón", "Canton")
    c_parr = columna(df, "Parroquia")
    df = ubicar(res, df, c_prov, c_cant, c_parr)
    c_est = columna(df, "Estado Registro del Establecimiento", obligatoria=False)
    if c_est:
        estado = df[c_est].map(norm)
        no_vig = ~estado.isin(VIGENTES) & (estado != "")
        res.descartar("registro_no_vigente", int(no_vig.sum()), "Establecimientos con registro no vigente "
                      "(cancelado, inactivo, etc.).", "info", estado[no_vig].unique()[:5].tolist())
        df = df[~no_vig].copy()
    c_ruc = columna(df, "RUC")
    c_est_ruc = columna(df, "Código de Establecimiento RUC", obligatoria=False)
    c_reg = columna(df, "Número de Registro", obligatoria=False)
    clave = [c for c in (c_reg,) if c] or [c for c in (c_ruc, c_est_ruc) if c]
    dup = df.duplicated(clave, keep="first")
    res.descartar("establecimiento_duplicado", int(dup.sum()), "Establecimientos repetidos (mismo número de registro).",
                  "advertencia", df.loc[dup, clave[0]].head(5).tolist())
    df = df[~dup].copy()
    c_act = columna(df, "Actividad / Modalidad", "Actividad")
    df["actividad"] = df[c_act].map(lambda v: ACTIVIDADES.get(norm(v), norm(v).capitalize() or "Sin actividad"))
    c_clas = columna(df, "Clasificación", obligatoria=False)
    df["clasificacion"] = df[c_clas].map(lambda v: norm(v).capitalize() or None) if c_clas else None
    df["_periodo"] = [_corte(ctx, df, columna(df, "Fecha de Registro", obligatoria=False))] * len(df)
    res.filas_validas = len(df)
    return df


@fuente("mintur_catastro", "MINTUR / BanEcuador", "Catastro nacional de establecimientos turísticos",
        r"^(?!.*ORGANIZACIONES.SOCIALES).*(CATASTRO.*(NACIONAL|BANECUADOR)|CATASTRO TURISTICO/)", ["TUR-06"],
        periodicidad="Quincenal / corte")
def catastro(ctx: Contexto) -> None:
    df = _base(ctx)
    if df is None or df.empty:
        return
    emitir(ctx.res, df, "TUR-06", desags=["actividad", "clasificacion"])


@fuente("mpcei_alojamiento", "MPCEI / MINTUR", "Catastro turístico de alojamiento", r"ALOJAMIENTO.*CATASTRO|MPCEI/",
        ["TUR-04", "TUR-05"], periodicidad="Anual (corte)")
def alojamiento(ctx: Contexto) -> None:
    res = ctx.res
    df = _base(ctx)
    if df is None or df.empty:
        return
    df = df[df["actividad"] == "Alojamiento"].copy()
    c_pl = columna(df, "Total Plazas")
    c_hab = columna(df, "Total Habitaciones / tiendas de campaña", "Total Habitaciones", obligatoria=False)
    c_tr = columna(df, "Total Trabajadores", obligatoria=False)
    c_th = columna(df, "Total de Trabajadores Hombres", obligatoria=False)
    c_tm = columna(df, "Total de Trabajadores Mujeres", obligatoria=False)
    df["plazas"] = a_numero(df[c_pl])
    if c_hab:
        df["habitaciones"] = a_numero(df[c_hab])
    # Plazas imposibles: sin plazas, o más de 20 plazas por habitación.
    malas = df["plazas"].isna() | (df["plazas"] <= 0)
    if c_hab:
        malas |= (df["habitaciones"] > 0) & (df["plazas"] / df["habitaciones"] > 20)
    res.descartar("plazas_invalidas", int(malas.sum()), "Establecimientos sin plazas o con más de 20 plazas por "
                  "habitación: no entran a TUR-04 (sí a TUR-06).", "advertencia")
    ok = df[~malas]
    emitir(res, ok, "TUR-04", valor="plazas", desags=["clasificacion"])
    if c_tr:
        df["trabajadores"] = a_numero(df[c_tr])
        tr = df[df["trabajadores"].notna() & (df["trabajadores"] >= 0)].copy()
        if c_th and c_tm:
            h = a_numero(tr[c_th]).fillna(0)
            m = a_numero(tr[c_tm]).fillna(0)
            incoh = (h + m - tr["trabajadores"]).abs() > 0.5
            if incoh.any():
                res.advertencia("trabajadores_incoherentes", "Hombres + mujeres no suman el total de trabajadores; "
                                "se usa el total declarado.", int(incoh.sum()))
            filas = []
            for sexo, serie in (("Hombre", h), ("Mujer", m)):
                parte = tr.copy()
                parte["trabajadores"] = serie
                parte["sexo"] = sexo
                filas.append(parte)
            por_sexo = pd.concat(filas)
            emitir(res, tr, "TUR-05", valor="trabajadores", desags=["clasificacion"])
            emitir(res, por_sexo, "TUR-05", valor="trabajadores", desags=["sexo"], sin_total=True)
        else:
            emitir(res, tr, "TUR-05", valor="trabajadores", desags=["clasificacion"])
