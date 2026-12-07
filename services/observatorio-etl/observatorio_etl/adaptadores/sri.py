"""SRI: recaudación, ventas, catastro RUC, contribuyentes activos, inscripciones,
cierres y vehículos nuevos."""
from __future__ import annotations

import re

import pandas as pd

from .. import territorio as T
from ..lectura import columna, leer, leer_csv_por_partes
from ..periodos import Periodo, a_fecha, anio_desde_texto, mes_desde_texto
from ..resultado import emitir, meses_con_datos, meses_parciales, ubicar
from ..texto import a_numero, norm
from . import Contexto, fuente

SECCIONES_CIIU = {
    "A": "Agricultura y pesca", "B": "Minas y canteras", "C": "Manufactura", "D": "Electricidad y gas",
    "E": "Agua y saneamiento", "F": "Construcción", "G": "Comercio", "H": "Transporte y almacenamiento",
    "I": "Alojamiento y comidas", "J": "Información y comunicación", "K": "Financieras y seguros",
    "L": "Inmobiliarias", "M": "Profesionales y científicas", "N": "Servicios administrativos",
    "O": "Administración pública", "P": "Enseñanza", "Q": "Salud", "R": "Artes y recreación",
    "S": "Otros servicios", "T": "Hogares empleadores", "U": "Organismos extraterritoriales",
}
# Códigos de cantón del SRI (vehículos) → DPA.
CANTON_SRI = {"42001": "2001", "42002": "2002", "42003": "2003"}


def _seccion(valor: object) -> str:
    n = norm(valor)
    letra = n[:1] if n else ""
    return SECCIONES_CIIU.get(letra, "Sin actividad")


def _periodo_mensual(res, df, c_anio, c_mes, anio_archivo: int | None = None):
    anios = df[c_anio].map(anio_desde_texto)
    meses = df[c_mes].map(mes_desde_texto)
    malos = anios.isna() | meses.isna()
    res.descartar("periodo_invalido", int(malos.sum()), "Filas sin año o mes legibles.")
    if anio_archivo:
        # Filas de otro año en un archivo anual: si se usaran, reemplazarían el mes ya
        # publicado con el archivo de su propio año (que trae el mes completo).
        otro = ~malos & (anios != anio_archivo)
        if otro.any():
            res.descartar("otro_anio", int(otro.sum()), f"Filas de un año distinto al del archivo ({anio_archivo}): "
                          "no se usan para no reemplazar los meses del archivo de su año.", "advertencia")
            malos = malos | otro
    df = df[~malos].copy()
    df["_periodo"] = [Periodo.mes(int(a), int(m)) for a, m in zip(anios[~malos], meses[~malos])]
    return df


def _meses_faltantes(res, df, etiqueta: str, cubiertos: set | None = None) -> None:
    """Avisa si dentro del rango del archivo falta algún mes para Galápagos. Un mes que el
    archivo nacional sí cubre no falta: Galápagos no tuvo registros y se publica 0."""
    if df.empty:
        return
    por_anio: dict[int, set[int]] = {}
    for p in df["_periodo"].unique():
        por_anio.setdefault(p.inicio.year, set()).add(p.inicio.month)
    for anio, meses in por_anio.items():
        tope = max(meses)
        faltan = [m for m in range(1, tope + 1) if m not in meses]
        ceros = [m for m in faltan if cubiertos and Periodo.mes(anio, m) in cubiertos]
        faltan = [m for m in faltan if m not in ceros]
        if ceros:
            res.info("mes_sin_registros", f"{etiqueta} {anio}: Galápagos no tiene registros en los meses "
                     f"{', '.join(str(m) for m in ceros)}, que el archivo nacional sí cubre: se publican como 0.", len(ceros))
        if faltan:
            res.advertencia("mes_faltante", f"{etiqueta} {anio}: el archivo no trae datos de Galápagos para los meses "
                            f"{', '.join(str(m) for m in faltan)}. El total anual queda como incompleto.", len(faltan))


def _anio_nombre(nombre: str) -> int | None:
    m = re.search(r"(20\d\d)", nombre)
    return int(m.group(1)) if m else None


def _leer_filtrado(ctx: Contexto, col_provincia_candidatas: list[str]) -> pd.DataFrame:
    """Lee CSV grandes por partes y se queda con las filas que mencionan Galápagos
    (en provincia) o con los cantones homónimos para poder informar incoherencias."""
    res = ctx.res
    partes = []
    total = 0
    iterador, _, _ = leer_csv_por_partes(ctx.ruta)
    for parte in iterador:
        total += len(parte)
        cp = columna(parte, *col_provincia_candidatas)
        mask = parte[cp].map(lambda v: T.es_provincia(v))
        partes.append(parte[mask])
    res.filas_leidas = total
    df = pd.concat(partes) if partes else pd.DataFrame()
    res.descartar("fuera_galapagos", total - len(df), "Filas de otras provincias (no se usan).", "info")
    return df


@fuente("sri_recaudacion", "SRI", "Recaudación tributaria por cantón", r"SRI.*RECAUDACION|RECAUDACION_20",
        ["GOB-05"], periodicidad="Mensual", url="https://www.sri.gob.ec/datasets")
def recaudacion(ctx: Contexto) -> None:
    res = ctx.res
    df = _leer_filtrado(ctx, ["PROVINCIA"])
    if df.empty:
        return
    c_v = columna(df, "VALOR_RECAUDADO", "VALOR")
    df = ubicar(res, df, columna(df, "PROVINCIA"), columna(df, "CANTON"), conservar_incoherentes=True)
    # Filas con provincia Galápagos y cantón vacío o de otra provincia: el SRI las suma a San
    # Cristóbal (capital provincial) en su tabla por cantón; se hace igual para que los cantones
    # sumen el total provincial (auditoría 2026-12, M-04).
    sin_canton = df["_canton"].isna()
    if sin_canton.any():
        df.loc[sin_canton, "_canton"] = "2001"
        # El aviso de ubicar («cuentan solo en el total provincial») ya no es cierto aquí.
        res.incidencias = [i for i in res.incidencias if i.regla != "territorio_incoherente"]
        ejemplos = df.loc[sin_canton, columna(df, "CANTON")].astype(str).value_counts().head(5).index.tolist()
        res.info("canton_capital", f"{int(sin_canton.sum())} registros con provincia Galápagos y cantón vacío o de otra "
                 "provincia se asignan a San Cristóbal (capital provincial), como en la tabla por cantón del SRI.",
                 int(sin_canton.sum()), ejemplos)
    df = _periodo_mensual(res, df, columna(df, "ANIO", "AÑO"), columna(df, "MES"), _anio_nombre(ctx.nombre))
    df["valor"] = a_numero(df[c_v])
    nulos = df["valor"].isna()
    res.descartar("valor_invalido", int(nulos.sum()), "Valor recaudado ilegible.")
    df = df[~nulos].copy()
    neg = df["valor"] < 0
    if neg.any():
        res.info("valores_negativos", f"{int(neg.sum())} registros negativos (compensaciones o devoluciones): se "
                 "suman tal como los publica el SRI.", int(neg.sum()))
    df["grupo_impuesto"] = df[columna(df, "GRUPO_IMPUESTO")].map(lambda v: norm(v).capitalize() or "Sin grupo")
    c_tc = columna(df, "TIPO_CONTRIBUYENTE", obligatoria=False)
    if c_tc:
        df["tipo_contribuyente"] = df[c_tc].map(lambda v: norm(v).capitalize() or None)
    res.filas_validas = len(df)
    _meses_faltantes(res, df, "Recaudación")
    emitir(res, df, "GOB-05", valor="valor", desags=["grupo_impuesto"] + (["tipo_contribuyente"] if c_tc else []),
           niveles=["provincia", "canton"], anual=True)


@fuente("sri_ventas", "SRI", "Ventas y compras declaradas por cantón", r"SRI_VENTAS|SRI.*VENTAS_20",
        ["ECO-01"], periodicidad="Mensual", url="https://www.sri.gob.ec/datasets")
def ventas(ctx: Contexto) -> None:
    res = ctx.res
    df = _leer_filtrado(ctx, ["PROVINCIA"])
    if df.empty:
        return
    c_tot = columna(df, "TOTAL_VENTAS")
    if columna(df, "VENTAS_NETAS_TARIFA_GRAVADA", obligatoria=False):
        res.version_esquema = "2024+ (tarifa gravada, 5 % y variable)"
    else:
        res.version_esquema = "hasta 2023 (tarifa 12 %)"
    df = ubicar(res, df, columna(df, "PROVINCIA"), columna(df, "CANTON"), conservar_incoherentes=True)
    df = _periodo_mensual(res, df, columna(df, "AÑO", "ANIO"), columna(df, "MES"), _anio_nombre(ctx.nombre))
    df["ventas"] = a_numero(df[c_tot])
    malos = df["ventas"].isna()
    res.descartar("valor_invalido", int(malos.sum()), "Total de ventas ilegible.")
    df = df[~malos].copy()
    # Control interno: el total debe ser la suma de sus componentes (tolerancia 1 USD o 0,1 %).
    comps = [c for c in df.columns if norm(c).startswith("VENTAS_NETAS") or norm(c) == "EXPORTACIONES"]
    if comps:
        suma = sum(a_numero(df[c]).fillna(0) for c in comps)
        dif = (suma - df["ventas"]).abs()
        malas = dif > (df["ventas"].abs() * 0.001).clip(lower=1)
        if malas.any():
            res.advertencia("total_no_cuadra", f"En {int(malas.sum())} filas el total de ventas no es la suma de sus "
                            "componentes: se usa el total publicado.", int(malas.sum()))
    df["sector"] = df[columna(df, "CODIGO_SECTOR_N1")].map(_seccion)
    res.filas_validas = len(df)
    _meses_faltantes(res, df, "Ventas")
    emitir(res, df, "ECO-01", valor="ventas", desags=["sector"], niveles=["provincia", "canton"], anual=True)


@fuente("sri_activos", "SRI", "Contribuyentes activos (catastro mensual)", r"SRI_ACTIVOS|SRI.*ACTIVOS_20",
        ["ECO-03"], periodicidad="Mensual")
def activos(ctx: Contexto) -> None:
    res = ctx.res
    df = _leer_filtrado(ctx, ["DESCRIPCION_PROVINCIA"])
    if df.empty:
        return
    df = ubicar(res, df, columna(df, "DESCRIPCION_PROVINCIA"), columna(df, "DESCRIPCION_CANTON"),
                columna(df, "DESCRIPCION_PARROQUIA"), conservar_incoherentes=True)
    df = _periodo_mensual(res, df, columna(df, "DFC_ANIO_PK"), columna(df, "DFC_DESCRIPCION_MES"),
                          _anio_nombre(ctx.nombre))
    df["total"] = a_numero(df[columna(df, "TOTAL")])
    df = df[df["total"].notna()].copy()
    df["sector"] = df[columna(df, "CODIGO_OPERA_FAMILIA")].map(_seccion)
    c_tipo = columna(df, "DESCRIPCION_TIPO", obligatoria=False)
    if c_tipo:
        df["tipo"] = df[c_tipo].map(lambda v: norm(v).capitalize() or None)
    res.filas_validas = len(df)
    _meses_faltantes(res, df, "Contribuyentes activos")
    # Es un stock: no se suma a lo largo del año (sin total anual).
    emitir(res, df, "ECO-03", valor="total", desags=["sector"] + (["tipo"] if c_tipo else []))


def _movimientos(ctx: Contexto, movimiento: str) -> None:
    res = ctx.res
    df = leer(ctx.ruta).df
    res.filas_leidas = len(df)
    # Meses que cubre el archivo NACIONAL: un mes sin inscripciones en Galápagos (abril de 2020,
    # en el confinamiento) es un 0 y el año sigue teniendo total (auditoría 2026-12, E-03).
    anio_archivo = _anio_nombre(ctx.nombre)
    anios = df[columna(df, "DFC_ANIO_PK")].map(anio_desde_texto)
    meses = df[columna(df, "DFC_DESCRIPCION_MES")].map(mes_desde_texto)
    ok = anios.notna() & meses.notna() & ((anios == anio_archivo) if anio_archivo else True)
    cubiertos = {Periodo.mes(int(a), int(m)) for a, m in zip(anios[ok], meses[ok])}
    df = ubicar(res, df, columna(df, "DESCRIPCION_PROVINCIA"), None)
    df = _periodo_mensual(res, df, columna(df, "DFC_ANIO_PK"), columna(df, "DFC_DESCRIPCION_MES"), anio_archivo)
    df["total"] = a_numero(df[columna(df, "TOTAL")])
    df = df[df["total"].notna()].copy()
    df["sector"] = df[columna(df, "CODIGO_OPERA_FAMILIA")].map(_seccion)
    df["movimiento"] = movimiento
    res.filas_validas = len(df)
    _meses_faltantes(res, df, movimiento, cubiertos)
    if movimiento == "Inscripciones":
        # El valor principal de ECO-04 son las inscripciones (RUC nuevos).
        emitir(res, df, "ECO-04", valor="total", desags=["movimiento", "sector"], niveles=["provincia"], anual=True,
               cubiertos=cubiertos)
    else:
        emitir(res, df, "ECO-04", valor="total", desags=["movimiento"], cruces=[("movimiento", "sector")],
               niveles=["provincia"], anual=True, sin_total=True, cubiertos=cubiertos)


@fuente("sri_inscripciones", "SRI", "Inscripciones de RUC por mes", r"SRI_INSCRIPCIONES", ["ECO-04"],
        periodicidad="Mensual")
def inscripciones(ctx: Contexto) -> None:
    _movimientos(ctx, "Inscripciones")


@fuente("sri_cierres", "SRI", "Cierres (suspensiones) de RUC por mes", r"SRI_CIERRES|SUSPENSIONES CATASTRO",
        ["ECO-04"], periodicidad="Mensual")
def cierres(ctx: Contexto) -> None:
    _movimientos(ctx, "Cierres")


@fuente("sri_ruc", "SRI", "Catastro RUC de Galápagos (establecimientos)", r"SRI_RUC|RUC_GALAPAGOS",
        ["ECO-02", "ECO-03"], periodicidad="Corte")
def ruc(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta).df
    res.filas_leidas = len(df)
    df = ubicar(res, df, columna(df, "DESCRIPCION_PROVINCIA_EST"), columna(df, "DESCRIPCION_CANTON_EST"),
                columna(df, "DESCRIPCION_PARROQUIA_EST"))
    c_ruc = columna(df, "NUMERO_RUC")
    c_num = columna(df, "NUMERO_ESTABLECIMIENTO")
    ruc_valido = df[c_ruc].astype(str).str.fullmatch(r"\d{13}")
    res.descartar("ruc_invalido", int((~ruc_valido).sum()), "RUC con formato inválido (no son 13 dígitos).")
    df = df[ruc_valido].copy()
    dup = df.duplicated([c_ruc, c_num])
    res.descartar("establecimiento_duplicado", int(dup.sum()), "Establecimientos repetidos (mismo RUC y número).")
    df = df[~dup].copy()
    act = a_fecha(df[columna(df, "FECHA_ACTUALIZACION")]).max()
    corte = (act.date() if pd.notna(act) else ctx.fecha_corte)
    res.info("fecha_corte", f"Corte del catastro: {corte.isoformat()} (última actualización registrada).")
    df["_periodo"] = [Periodo.corte(corte)] * len(df)
    df["sector"] = df[columna(df, "CODIGO_CIIU")].map(_seccion)
    tipo = columna(df, "TIPO_CONTRIBUYENTE")
    df["tipo"] = df[tipo].map(lambda v: norm(v).capitalize() or None)
    c_clase = columna(df, "CLASE_CONTRIBUYENTE", obligatoria=False)
    if c_clase:
        df["regimen"] = df[c_clase].map(lambda v: {"GEN": "General", "RMP": "RIMPE", "SIM": "Simplificado"}.get(norm(v), None))
    abiertos = df[df[columna(df, "ESTADO_ESTABLECIMIENTO")].map(norm).isin({"ABI", "ABIERTO"})].copy()
    res.filas_validas = len(df)
    # Control de anomalías: una sola actividad CIIU no debería concentrar más del 15 %.
    c_act = columna(df, "ACTIVIDAD_ECONOMICA", obligatoria=False)
    if c_act and len(abiertos):
        top = abiertos[c_act].map(norm).value_counts(normalize=True)
        if len(top) and top.iloc[0] > 0.15:
            res.advertencia("actividad_concentrada", f"La actividad «{top.index[0][:80]}» concentra el "
                            f"{top.iloc[0]:.0%} de los establecimientos abiertos: revisar si es un error de registro.",
                            int((abiertos[c_act].map(norm) == top.index[0]).sum()))
    desag = ["sector", "tipo"] + (["regimen"] if c_clase else [])
    emitir(res, abiertos, "ECO-02", desags=desag)
    activos_ = df[df[columna(df, "ESTADO_CONTRIBUYENTE")].map(norm) == "ACTIVO"].drop_duplicates(c_ruc)
    # Un contribuyente con establecimientos en varias parroquias se cuenta en la de su matriz (número 1 o el menor).
    emitir(res, activos_, "ECO-03", desags=["tipo"] + (["regimen"] if c_clase else []))


@fuente("sri_vehiculos", "SRI", "Vehículos nuevos matriculados", r"VEHICULOS_NUEVOS", ["CON-03"],
        periodicidad="Mensual (archivo anual)")
def vehiculos(ctx: Contexto) -> None:
    res = ctx.res
    partes, total, meses_pais = [], 0, []
    anio_archivo = _anio_nombre(ctx.nombre)
    iterador, _, _ = leer_csv_por_partes(ctx.ruta)
    for parte in iterador:
        total += len(parte)
        cc = columna(parte, "CANTÓN", "CANTON", "Codigo Canton")
        cod = parte[cc].astype(str).str.strip().str.replace(r"\.0$", "", regex=True)
        # Cobertura del archivo con las fechas de todo el país: un mes sin vehículos en
        # Galápagos es un 0, no un mes que falte.
        meses_pais.append(_fechas_vehiculos(parte, anio_archivo))
        # Ojo: .assign(_cod=cod) sobre una parte vacía la expandiría al índice de `cod`.
        mask = cod.isin(list(CANTON_SRI))
        partes.append(parte[mask].assign(_cod=cod[mask]))
    res.filas_leidas = total
    df = pd.concat(partes) if partes else pd.DataFrame()
    f_pais = pd.concat(meses_pais) if meses_pais else pd.Series(dtype="datetime64[ns]")
    if anio_archivo:
        f_pais = f_pais[f_pais.dt.year == anio_archivo]
    cubiertos = meses_con_datos(f_pais)
    res.descartar("fuera_galapagos", total - len(df), "Vehículos de otros cantones (no se usan).", "info")
    if not df.empty:
        res.info("codigos_sri", "El SRI codifica los cantones de Galápagos como 42001, 42002 y 42003; se tradujeron "
                 "a los códigos DPA 2001, 2002 y 2003.")
        df["_canton"] = df["_cod"].map(CANTON_SRI)
        df["fecha"] = _fechas_vehiculos(df, anio_archivo)
        malos = df["fecha"].isna()
        res.descartar("fecha_invalida", int(malos.sum()), "Vehículos sin fecha de proceso ni de compra.")
        df = df[~malos].copy()
        if anio_archivo:
            # Un archivo anual que trae compras de otro año (p. ej. 12 de 2018 en el de 2019) no
            # puede reemplazar el mes ya publicado con el archivo de ese año: se descartan.
            otro = df["fecha"].dt.year != anio_archivo
            res.descartar("otro_anio", int(otro.sum()), f"Vehículos con fecha de otro año en el archivo de "
                          f"{anio_archivo}: no se usan para no reemplazar los meses del archivo de su año.",
                          "advertencia", df.loc[otro, "fecha"].dt.strftime("%Y-%m-%d").head(5).tolist())
            df = df[~otro].copy()
        df["_periodo"] = df["fecha"].map(lambda d: Periodo.mes(d.year, d.month))
        comb = {"GASOLINA": "Gasolina", "DIESEL": "Diésel", "ELECTRICO": "Eléctrico",
                "HIBRIDO_GASOLINA_BATERIAS": "Híbrido", "HIBRIDO_DIESEL_BATERIAS": "Híbrido"}
        df["combustible"] = df[columna(df, "TIPO COMBUSTIBLE")].map(lambda v: comb.get(norm(v), "Otro"))
        df["clase"] = df[columna(df, "CLASE")].map(lambda v: norm(v).capitalize() or None)
        df = df[df["_periodo"].isin(cubiertos)].copy() if cubiertos else df
    res.filas_validas = len(df)
    parciales = {p: n for p, n in meses_parciales(f_pais, tolerancia_dias=31).items() if p in cubiertos}
    emitir(res, df, "CON-03", desags=["combustible", "clase"], niveles=["provincia", "canton"], anual=True,
           parciales=parciales, cubiertos=cubiertos)
    if df.empty and cubiertos:
        res.info("sin_casos", "El archivo no registra vehículos nuevos en Galápagos: se publican ceros.")


def _fechas_vehiculos(df: pd.DataFrame, anio_archivo: int | None) -> pd.Series:
    """Fecha de proceso (matrícula en el SRI) o, si falta, de compra.

    El SRI cuenta los vehículos nuevos del año por la fecha de proceso: todas las filas
    del archivo anual caen en su año (2020: 11 vehículos; por fecha de compra serían 8,
    porque 3 se compraron antes). El archivo de 2017 solo trae el mes de adquisición."""
    c_proc = columna(df, "FECHA PROCESO (DD/MM/AAAA)", "FECHA PROCESO", obligatoria=False)
    c_compra = columna(df, "FECHA COMPRA (DD/MM/AAAA)", "FECHA COMPRA", obligatoria=False)
    if c_proc or c_compra:
        f = a_fecha(df[c_proc]) if c_proc else pd.Series(pd.NaT, index=df.index, dtype="datetime64[ns]")
        return f.fillna(a_fecha(df[c_compra])) if c_compra else f
    c_mes = columna(df, "Mes Adquisición", "Mes Adquisicion", "Mes registro venta")
    if not anio_archivo:
        return pd.Series(pd.NaT, index=df.index, dtype="datetime64[ns]")
    mes = pd.to_numeric(df[c_mes].map(mes_desde_texto), errors="coerce")
    ok = mes.between(1, 12)
    salida = pd.Series(pd.NaT, index=df.index, dtype="datetime64[ns]")
    if ok.any():
        salida[ok] = pd.to_datetime(pd.DataFrame({"year": anio_archivo, "month": mes[ok].astype(int), "day": 1}))
    return salida
