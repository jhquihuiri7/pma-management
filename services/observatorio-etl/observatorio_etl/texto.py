"""Normalización de texto y números tal como llegan en los archivos públicos."""
from __future__ import annotations

import math
import re
import unicodedata

import pandas as pd

_ESPACIOS = re.compile(r"\s+")


def norm(valor: object) -> str:
    """MAYÚSCULAS sin tildes, sin espacios dobles ni en los extremos. None → ''."""
    if valor is None:
        return ""
    if isinstance(valor, float) and math.isnan(valor):
        return ""
    texto = unicodedata.normalize("NFKD", str(valor))
    texto = "".join(c for c in texto if not unicodedata.combining(c))
    # Ñ se descompone en N + tilde; ya quedó como N. Comillas tipográficas fuera.
    texto = texto.replace(" ", " ").replace("﻿", "")
    return _ESPACIOS.sub(" ", texto).strip().upper()


def norm_columna(nombre: object) -> str:
    """Clave de columna: sin tildes, sin espacios, guiones ni signos. 'Año Lectivo' → 'ANOLECTIVO'."""
    return re.sub(r"[^A-Z0-9]", "", norm(nombre))


def a_numero(serie: pd.Series) -> pd.Series:
    """Convierte texto numérico de cualquier fuente a float.

    Acepta coma decimal ('51067,9000'), punto decimal, separadores de miles
    ('1.234.567,89' y '1,234,567.89'), signos de moneda y porcentaje. Lo que no
    se puede leer queda como NaN (el adaptador decide si es una incidencia).
    """
    if serie.dtype.kind in "if":
        return serie.astype(float)
    s = serie.astype("string").str.strip()
    s = s.str.replace(r"[\$%\s ]", "", regex=True)
    s = s.replace({"": pd.NA, "-": pd.NA, "S/D": pd.NA, "N/A": pd.NA, "NA": pd.NA, "ND": pd.NA})
    tiene_coma = s.str.contains(",", regex=False, na=False)
    tiene_punto = s.str.contains(".", regex=False, na=False)
    # Ambos: el último separador es el decimal.
    ambos = tiene_coma & tiene_punto
    ultimo_coma = s.str.rfind(",") > s.str.rfind(".")
    s = s.where(~(ambos & ultimo_coma), s.str.replace(".", "", regex=False).str.replace(",", ".", regex=False))
    s = s.where(~(ambos & ~ultimo_coma), s.str.replace(",", "", regex=False))
    # Solo coma: decimal si hay una sola coma; de miles si hay varias (1,234,567).
    solo_coma = tiene_coma & ~tiene_punto
    varias = s.str.count(",") > 1
    s = s.where(~(solo_coma & varias), s.str.replace(",", "", regex=False))
    s = s.where(~(solo_coma & ~varias), s.str.replace(",", ".", regex=False))
    return pd.to_numeric(s, errors="coerce").astype(float)


def a_entero_texto(valor: object) -> str:
    """'20.0' → '20'; '2003' → '2003'; '' si no es un número entero."""
    t = str(valor).strip() if valor is not None else ""
    if not t or t.upper() in {"NAN", "NONE"}:
        return ""
    if re.fullmatch(r"\d+(\.0+)?", t):
        return t.split(".")[0]
    return ""
