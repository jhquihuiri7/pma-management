"""Plantilla estándar del observatorio.

Para indicadores que no tienen un adaptador propio (GAD municipales, Elecgalápagos,
ARCERNNR, SNGR, ANT, etc.) o para corregir un dato puntual. Un archivo CSV o Excel
con estas columnas (los nombres no distinguen mayúsculas ni tildes):

    indicador     código del catálogo (p. ej. AGU-01)                 obligatorio
    territorio    20, 2001…2003, 200150…, ISL-SCZ, EST-M0191, PTO-SCZ  obligatorio
                  (también acepta el nombre: «Santa Cruz», «Puerto Ayora»)
    periodo       2024 · 2024-03 · 2024-T1 · 2024-S2 · 2024-2025 ·     obligatorio
                  2024-03-15 · Censo 2022 · Corte 2025-01-31
    valor                                                              obligatorio*
    numerador, denominador, n_casos, calidad, nota                     opcionales
    desag_<nombre>  una columna por desagregación (desag_sexo = Mujer)  opcionales

*Si viene numerador y denominador sin valor, el valor se calcula según la unidad
del indicador (%, por mil, por 10.000, por 100.000).
"""
from __future__ import annotations

import re
from datetime import date

import pandas as pd

from .. import territorio as T
from ..catalogo import INDICE
from ..lectura import columna, leer
from ..periodos import Periodo, a_fecha
from ..resultado import emitir_tabla
from ..texto import a_numero, norm
from . import Contexto, fuente

FACTORES = {"%": 100, "POR MIL": 1000, "POR 10.000": 10_000, "POR 100.000": 100_000}


def periodo_desde_texto(texto: object) -> Periodo | None:
    t = norm(texto).replace("/", "-")
    if not t:
        return None
    if m := re.fullmatch(r"CENSO (\d{4})", t):
        return Periodo.censo(int(m.group(1)))
    if m := re.fullmatch(r"CORTE (\d{4}-\d{2}-\d{2})", t):
        return Periodo.corte(date.fromisoformat(m.group(1)))
    if m := re.fullmatch(r"(\d{4})(?:\.0)?", t):
        return Periodo.anio(int(m.group(1)))
    if m := re.fullmatch(r"(\d{4})-(\d{4})", t):
        a, b = int(m.group(1)), int(m.group(2))
        return Periodo.anio_lectivo(a) if b == a + 1 else None
    if m := re.fullmatch(r"(\d{4})-T([1-4])", t):
        return Periodo.trimestre(int(m.group(1)), int(m.group(2)))
    if m := re.fullmatch(r"(\d{4})-S([12])", t):
        return Periodo.semestre(int(m.group(1)), int(m.group(2)))
    if m := re.fullmatch(r"(\d{4})-(\d{1,2})", t):
        mes = int(m.group(2))
        return Periodo.mes(int(m.group(1)), mes) if 1 <= mes <= 12 else None
    f = a_fecha(pd.Series([str(texto)]), dayfirst=False).iloc[0]
    if pd.notna(f):
        return Periodo.dia(f.date())
    return None


def territorio_desde_texto(texto: object) -> str | None:
    t = str(texto).strip().upper()
    if not t:
        return None
    if t in (T.PROVINCIA, "GALAPAGOS", "GALÁPAGOS"):
        return T.PROVINCIA
    if t in T.ISLAS or t in T.ESTACIONES or t in T.PUERTOS:
        return t
    return T.parroquia_por_codigo(t) or T.canton_por_codigo(t) or T.canton_por_nombre(t) or T.parroquia_por_nombre(t)


@fuente("plantilla_estandar", "Observatorio", "Plantilla estándar de carga", r"PLANTILLA|OBSERVATORIO_CARGA",
        [], periodicidad="Variable",
        descripcion="Archivo con columnas indicador, territorio, periodo, valor (+ numerador, denominador, desag_*).")
def plantilla(ctx: Contexto) -> None:
    res = ctx.res
    df = leer(ctx.ruta, esperadas=["indicador", "territorio", "periodo"]).df
    res.filas_leidas = len(df)
    c_ind = columna(df, "indicador", "codigo indicador", "código")
    c_ter = columna(df, "territorio", "codigo territorio", "dpa")
    c_per = columna(df, "periodo", "período")
    c_val = columna(df, "valor", obligatoria=False)
    c_num = columna(df, "numerador", obligatoria=False)
    c_den = columna(df, "denominador", obligatoria=False)
    c_n = columna(df, "n_casos", "casos", obligatoria=False)
    c_cal = columna(df, "calidad", obligatoria=False)
    c_nota = columna(df, "nota", "observacion", obligatoria=False)
    desags = [c for c in df.columns if norm(c).startswith(("DESAG_", "D_"))]
    num = lambda c: a_numero(df[c]) if c else pd.Series([float("nan")] * len(df), index=df.index)  # noqa: E731
    valores, nums, dens, ns = num(c_val), num(c_num), num(c_den), num(c_n)
    errores: dict[str, list] = {}
    filas = []
    vistos = set()
    for i, f in df.iterrows():
        ind = str(f[c_ind]).strip().upper()
        meta = INDICE.get(ind)
        if not meta:
            errores.setdefault("indicador_desconocido", []).append(ind)
            continue
        terr = territorio_desde_texto(f[c_ter])
        if not terr:
            errores.setdefault("territorio_desconocido", []).append(str(f[c_ter]))
            continue
        per = periodo_desde_texto(f[c_per])
        if not per:
            errores.setdefault("periodo_invalido", []).append(str(f[c_per]))
            continue
        v, nu, de = valores[i], nums[i], dens[i]
        unidad = norm(meta.get("unidad", ""))
        factor = next((k for u, k in FACTORES.items() if unidad.startswith(u)), None)
        if pd.isna(v) and pd.notna(nu) and pd.notna(de) and de and factor:
            v = nu / de * factor
        if pd.isna(v):
            errores.setdefault("valor_vacio", []).append(f"{ind} {terr} {per.etiqueta}")
            continue
        if pd.notna(nu) and pd.notna(de) and de and factor and abs(nu / de * factor - v) > max(0.01 * abs(v), 0.01):
            errores.setdefault("valor_no_cuadra", []).append(f"{ind} {terr} {per.etiqueta}: {v} vs {nu / de * factor:.4g}")
        if unidad == "%" and not (0 <= v <= 100):
            errores.setdefault("porcentaje_fuera_rango", []).append(f"{ind} {terr} {per.etiqueta}: {v}")
            continue
        if meta.get("agregacion") == "suma" and v < 0:
            errores.setdefault("negativo", []).append(f"{ind} {terr} {per.etiqueta}: {v}")
            continue
        desag = {norm(c).split("_", 1)[1].lower(): str(f[c]).strip() for c in desags if str(f[c]).strip()}
        clave = (ind, terr, per, tuple(sorted(desag.items())))
        if clave in vistos:
            errores.setdefault("duplicado", []).append(f"{ind} {terr} {per.etiqueta} {desag}")
            continue
        vistos.add(clave)
        cal = norm(f[c_cal]).lower() if c_cal else ""
        filas.append({"territorio": terr, "periodo": per, "valor": float(v),
                      "numerador": None if pd.isna(nu) else float(nu), "denominador": None if pd.isna(de) else float(de),
                      "n_casos": None if pd.isna(ns[i]) else int(ns[i]), "desag": desag,
                      "calidad": cal if cal in ("buena", "aceptable", "baja") else "buena",
                      "nota": (str(f[c_nota]).strip() or None) if c_nota else None, "_ind": ind})
    mensajes = {
        "indicador_desconocido": ("error", "Códigos de indicador que no existen en el catálogo."),
        "territorio_desconocido": ("error", "Territorios que no se pudieron identificar."),
        "periodo_invalido": ("error", "Periodos con formato no reconocido (use 2024, 2024-03, 2024-T1, 2024-2025…)."),
        "valor_vacio": ("advertencia", "Filas sin valor ni numerador/denominador."),
        "valor_no_cuadra": ("advertencia", "El valor no coincide con numerador/denominador según la unidad."),
        "porcentaje_fuera_rango": ("error", "Porcentajes fuera de 0–100."),
        "negativo": ("error", "Valores negativos en indicadores que se suman."),
        "duplicado": ("error", "Filas repetidas (mismo indicador, territorio, periodo y desagregación)."),
    }
    for regla, ej in errores.items():
        sev, msg = mensajes[regla]
        getattr(res, sev)(regla, msg, len(ej), sorted(set(ej))[:5])
    res.filas_validas = len(filas)
    for ind in sorted({f["_ind"] for f in filas}):
        emitir_tabla(res, [f for f in filas if f["_ind"] == ind], ind)


def generar_plantilla(ruta: str) -> None:
    """Escribe un CSV de ejemplo con el formato esperado."""
    ejemplo = pd.DataFrame([
        {"indicador": "AGU-01", "territorio": "2003", "periodo": "2025-01", "valor": 152340, "numerador": "", "denominador": "",
         "n_casos": "", "desag_uso": "", "calidad": "buena", "nota": "Facturación del GAD Santa Cruz"},
        {"indicador": "AGU-01", "territorio": "2003", "periodo": "2025-01", "valor": 120000, "numerador": "", "denominador": "",
         "n_casos": "", "desag_uso": "Residencial", "calidad": "buena", "nota": ""},
        {"indicador": "ENE-01", "territorio": "ISL-SCR", "periodo": "2025-01", "valor": "", "numerador": 1200, "denominador": 4800,
         "n_casos": "", "desag_uso": "", "calidad": "buena", "nota": "MWh renovables / MWh totales"},
    ])
    ejemplo.to_csv(ruta, index=False, encoding="utf-8-sig")
