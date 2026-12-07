"""Periodos de referencia de un valor. Todo valor tiene tipo, inicio, fin y etiqueta."""
from __future__ import annotations

import calendar
import re
from dataclasses import dataclass
from datetime import date, datetime

import pandas as pd

from .texto import norm

MESES = {
    "ENERO": 1, "FEBRERO": 2, "MARZO": 3, "ABRIL": 4, "MAYO": 5, "JUNIO": 6, "JULIO": 7,
    "AGOSTO": 8, "SEPTIEMBRE": 9, "SETIEMBRE": 9, "OCTUBRE": 10, "NOVIEMBRE": 11, "DICIEMBRE": 12,
    "ENE": 1, "FEB": 2, "MAR": 3, "ABR": 4, "MAY": 5, "JUN": 6, "JUL": 7, "AGO": 8, "SEP": 9,
    "SET": 9, "OCT": 10, "NOV": 11, "DIC": 12,
}
NOMBRE_MES = ["", "ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]


@dataclass(frozen=True, order=True)
class Periodo:
    inicio: date
    fin: date
    tipo: str
    etiqueta: str

    @staticmethod
    def mes(anio: int, mes: int) -> "Periodo":
        ultimo = calendar.monthrange(anio, mes)[1]
        return Periodo(date(anio, mes, 1), date(anio, mes, ultimo), "mes", f"{NOMBRE_MES[mes]} {anio}")

    @staticmethod
    def anio(anio: int) -> "Periodo":
        return Periodo(date(anio, 1, 1), date(anio, 12, 31), "anio", str(anio))

    @staticmethod
    def trimestre(anio: int, t: int) -> "Periodo":
        ini = date(anio, 3 * (t - 1) + 1, 1)
        fin_mes = 3 * t
        return Periodo(ini, date(anio, fin_mes, calendar.monthrange(anio, fin_mes)[1]), "trimestre", f"T{t} {anio}")

    @staticmethod
    def semestre(anio: int, s: int) -> "Periodo":
        return (Periodo(date(anio, 1, 1), date(anio, 6, 30), "semestre", f"S1 {anio}") if s == 1
                else Periodo(date(anio, 7, 1), date(anio, 12, 31), "semestre", f"S2 {anio}"))

    @staticmethod
    def anio_lectivo(anio_inicio: int) -> "Periodo":
        # Convención del observatorio: el año lectivo del régimen Costa-Galápagos
        # se ordena de abril a marzo. La etiqueta es la oficial del MINEDUC.
        return Periodo(date(anio_inicio, 4, 1), date(anio_inicio + 1, 3, 31), "anio_lectivo",
                       f"{anio_inicio}-{anio_inicio + 1}")

    @staticmethod
    def censo(anio: int) -> "Periodo":
        return Periodo(date(anio, 1, 1), date(anio, 12, 31), "censo", f"Censo {anio}")

    @staticmethod
    def dia(d: date) -> "Periodo":
        return Periodo(d, d, "dia", d.isoformat())

    @staticmethod
    def corte(d: date) -> "Periodo":
        return Periodo(d, d, "corte", f"Corte {d.isoformat()}")

    @property
    def anio_inicio(self) -> int:
        return self.inicio.year


def mes_desde_texto(valor: object) -> int | None:
    """'01 Enero', '12 Diciembre', 'Abril', '4', 'abr-25' → número de mes."""
    t = norm(valor)
    if not t:
        return None
    m = re.match(r"^(\d{1,2})\b", t)
    if m and 1 <= int(m.group(1)) <= 12:
        return int(m.group(1))
    for palabra in re.findall(r"[A-Z]+", t):
        if palabra in MESES:
            return MESES[palabra]
    return None


MESES_INGLES = {"JAN": 1, "APR": 4, "AUG": 8, "DEC": 12, "SEPT": 9, "JANUARY": 1, "FEBRUARY": 2, "MARCH": 3,
                "APRIL": 4, "JUNE": 6, "JULY": 7, "AUGUST": 8, "SEPTEMBER": 9, "OCTOBER": 10, "NOVEMBER": 11,
                "DECEMBER": 12}


def _mes_abreviado(texto: str) -> int | None:
    """'Dic' → 12, 'Sept' → 9, 'ago' → 8, 'Aug' → 8, 'Diciembre' → 12."""
    t = norm(texto).replace(".", "")
    if t in MESES:
        return MESES[t]
    if t in MESES_INGLES:
        return MESES_INGLES[t]
    return MESES.get(t[:3]) or MESES_INGLES.get(t[:3])


def anio_desde_texto(valor: object) -> int | None:
    m = re.search(r"(19|20)\d{2}", str(valor))
    return int(m.group(0)) if m else None


def a_fecha(serie: pd.Series, dayfirst: bool = True, minimo: date = date(1900, 1, 1),
            maximo: date | None = None) -> pd.Series:
    """Convierte texto de fecha en cualquiera de los formatos vistos a datetime64.

    ISO (2025-01-02, 2025-01-02 00:00:00), d/m/aaaa, aaaa/mm/dd y seriales de
    Excel. Se descompone en año/mes/día antes de construir la fecha, de modo que
    años imposibles (p. ej. 3025 por error de digitación) no rompen la
    conversión. Fechas fuera de [minimo, maximo] o inexistentes (31/02) quedan
    como NaT: el adaptador las cuenta como incidencia ('fecha fuera de rango').
    """
    maximo = maximo or date(datetime.now().year + 1, 12, 31)
    s = serie.astype("string").str.strip()
    y = pd.Series(pd.NA, index=s.index, dtype="Float64")
    m = y.copy()
    d = y.copy()

    def poner(mask, yy, mm, dd):
        y[mask] = pd.to_numeric(yy[mask], errors="coerce")
        m[mask] = pd.to_numeric(mm[mask], errors="coerce")
        d[mask] = pd.to_numeric(dd[mask], errors="coerce")

    ymd = s.str.extract(r"^(\d{4})[-/](\d{1,2})[-/](\d{1,2})")
    mk = ymd[0].notna()
    if mk.any():
        poner(mk, ymd[0], ymd[1], ymd[2])
    dmy = s.str.extract(r"^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})(?:\D|$)")
    mk2 = dmy[0].notna() & ~mk
    if mk2.any():
        anio = pd.to_numeric(dmy[2], errors="coerce")
        anio = anio.where(anio >= 100, anio + 2000)
        if dayfirst:
            poner(mk2, anio.astype("string"), dmy[1], dmy[0])
        else:
            poner(mk2, anio.astype("string"), dmy[0], dmy[1])
    # «11-Dic-20», «28-Sept-20», «22-dic-21», «5 ago 2023»: el mes en letras (español o
    # inglés). El SRI publicó así los vehículos de 2020 a 2023.
    dtx = s.str.extract(r"^(\d{1,2})[-/ \.]+([A-Za-zÁÉÍÓÚáéíóú]{3,10})\.?[-/ \.]+(\d{2,4})(?:\D|$)")
    mk3 = dtx[0].notna() & ~mk & ~mk2
    if mk3.any():
        mes_txt = dtx[1].map(lambda t: _mes_abreviado(t) if isinstance(t, str) else None)
        anio = pd.to_numeric(dtx[2], errors="coerce")
        anio = anio.where(anio >= 100, anio + 2000)
        poner(mk3, anio.astype("string"), mes_txt.astype("string"), dtx[0])
    salida = pd.Series(pd.NaT, index=s.index, dtype="datetime64[ns]")
    ok = y.notna() & m.notna() & d.notna() & (y >= minimo.year) & (y <= maximo.year) \
        & m.between(1, 12) & d.between(1, 31)
    if ok.any():
        partes = pd.DataFrame({"year": y[ok].astype(int), "month": m[ok].astype(int), "day": d[ok].astype(int)})
        salida[ok] = pd.to_datetime(partes, errors="coerce")
    serial = s.str.fullmatch(r"\d{5}(\.\d+)?", na=False)
    if serial.any():
        num = pd.to_numeric(s[serial], errors="coerce")
        num = num.where((num > 1) & (num < 2958465))
        salida[serial] = pd.to_datetime(num, unit="D", origin="1899-12-30", errors="coerce")
    fuera = (salida < pd.Timestamp(minimo)) | (salida > pd.Timestamp(maximo))
    salida[fuera] = pd.NaT
    return salida
