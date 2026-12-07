"""Lectura robusta de CSV, XLSX, XLS y ODS tal como los publican las instituciones.

Problemas reales que resuelve (vistos en la carpeta G. DATOS):
- codificación UTF-8 con BOM o Windows-1252/Latin-1 en el mismo conjunto;
- separadores ';', '|', ',' o tabulador;
- filas de título encima del encabezado (MINEDUC 2023-2024 Fin, INOCAR 2025);
- nombres de columna que cambian de un año a otro (espacios, guiones bajos, tildes);
- archivos cortados en el límite de filas de Excel (1.048.576 o 65.536).
"""
from __future__ import annotations

import csv
import io
import os
import re
import warnings
import zipfile
from dataclasses import dataclass, field
from typing import Iterable, Iterator

import pandas as pd

from .texto import norm_columna

LIMITES_EXCEL = {1_048_575, 1_048_576, 65_535, 65_536}
EXT_EXCEL = {".xlsx", ".xlsm", ".xls", ".ods"}
# Una hoja cuyo XML sin comprimir pasa de este tamaño no cabe en memoria con pandas: la base
# consolidada de defunciones EDG 2020-2024 trae 1,4 GB de XML y la de detenidos del MDI 0,85 GB.
# Esas hojas se leen en flujo (openpyxl en modo solo lectura, memoria constante) y, si el
# adaptador lo indica, solo con las columnas que usa.
LIMITE_HOJA_EN_MEMORIA = 200_000_000


# Avisos de lectura de la carga en curso (filas que el lector tuvo que omitir): el motor los
# vacía antes de cada archivo y los pasa a la carga como advertencias. Cada carga corre en su
# propio proceso, así que la lista no se mezcla entre cargas.
AVISOS: list[str] = []


@dataclass
class Tabla:
    df: pd.DataFrame
    hoja: str | None = None
    fila_encabezado: int = 0
    codificacion: str | None = None
    separador: str | None = None
    avisos: list[str] = field(default_factory=list)
    omitidas: int = 0  # filas con más campos que el encabezado, que el lector salta

    @property
    def filas(self) -> int:
        return len(self.df)

    def cortada_en_limite_excel(self) -> bool:
        # +1 por la fila de encabezado: un archivo de 1.048.576 filas trae 1.048.575 de datos.
        return (self.filas + self.fila_encabezado + 1) in LIMITES_EXCEL or self.filas in LIMITES_EXCEL


def extension(ruta: str) -> str:
    return os.path.splitext(ruta)[1].lower()


def detectar_codificacion(ruta: str, muestra: int = 400_000) -> str:
    with open(ruta, "rb") as f:
        crudo = f.read(muestra)
    if crudo.startswith(b"\xef\xbb\xbf"):
        return "utf-8-sig"
    if crudo.startswith((b"\xff\xfe", b"\xfe\xff")):
        return "utf-16"
    try:
        crudo.decode("utf-8")
        return "utf-8"
    except UnicodeDecodeError as e:
        # Un corte a mitad de un carácter multibyte al final de la muestra no cuenta.
        if e.start >= len(crudo) - 4:
            return "utf-8"
        return "cp1252"


def detectar_separador(ruta: str, codificacion: str) -> str:
    with open(ruta, encoding=codificacion, errors="replace") as f:
        lineas = [f.readline() for _ in range(12)]
    texto = "".join(lineas)
    conteos = {s: sum(l.count(s) for l in lineas if l.strip()) for s in [";", "|", ",", "\t"]}
    candidato = None
    try:
        dialecto = csv.Sniffer().sniff(texto, delimiters=";|,\t")
        if conteos.get(dialecto.delimiter, 0) > 0:
            candidato = dialecto.delimiter
    except csv.Error:
        pass
    candidato = candidato or max(conteos, key=conteos.get)
    if not _ancho_constante(lineas, candidato):
        # Naves 2024 (DIRNEA): un CSV con comas dentro de un CSV con punto y coma. Más comas que
        # puntos y comas, pero solo el punto y coma da el mismo número de columnas en cada fila.
        for otro in sorted(conteos, key=conteos.get, reverse=True):
            if otro != candidato and conteos[otro] and _ancho_constante(lineas, otro):
                return otro
    return candidato


def _ancho_constante(lineas: list[str], sep: str) -> bool:
    try:
        filas = [r for r in csv.reader([l for l in lineas if l.strip()], delimiter=sep)]
    except csv.Error:
        return False
    anchos = {len(r) for r in filas[1:]} if len(filas) > 2 else set()
    return len(anchos) == 1 and anchos.pop() > 1


def _limpiar_columnas(cols: Iterable[object]) -> list[str]:
    vistos: dict[str, int] = {}
    salida = []
    for i, c in enumerate(cols):
        nombre = str(c).strip() if c is not None and str(c).strip() not in {"", "nan", "None"} else f"col{i}"
        nombre = nombre.replace("\n", " ").replace("﻿", "")
        if nombre in vistos:
            vistos[nombre] += 1
            nombre = f"{nombre}.{vistos[nombre]}"
        else:
            vistos[nombre] = 0
        salida.append(nombre)
    return salida


def _fila_encabezado(crudo: pd.DataFrame, esperadas: list[str] | None, max_filas: int = 30) -> int:
    """La primera fila que contiene las columnas esperadas; si no se dan, la primera
    fila con al menos 60 % de celdas llenas y mayoría de texto."""
    limite = min(max_filas, len(crudo))
    if esperadas:
        claves = [norm_columna(e) for e in esperadas]
        mejor, puntos = 0, -1
        for i in range(limite):
            fila = {norm_columna(v) for v in crudo.iloc[i].tolist() if v is not None}
            p = sum(1 for k in claves if k in fila)
            if p > puntos:
                mejor, puntos = i, p
            if p == len(claves):
                return i
        if puntos > 0:
            return mejor
    ancho = crudo.shape[1]
    for i in range(limite):
        valores = [v for v in crudo.iloc[i].tolist() if v is not None and str(v).strip() not in {"", "nan"}]
        textos = [v for v in valores if not _parece_numero(v)]
        if len(valores) >= max(2, 0.6 * ancho) and len(textos) >= 0.6 * len(valores):
            return i
    return 0


def _parece_numero(v: object) -> bool:
    try:
        float(str(v).replace(",", "."))
        return True
    except ValueError:
        return False


def leer_csv(ruta: str, esperadas: list[str] | None = None, usecols=None, nrows: int | None = None) -> Tabla:
    cod = detectar_codificacion(ruta)
    sep = detectar_separador(ruta, cod)
    try:
        tabla = _leer_csv_con(ruta, cod, sep, esperadas, usecols, nrows)
        if not tabla.omitidas:
            return tabla
        # Filas con más campos que el encabezado: el separador de las primeras líneas puede no
        # ser el del archivo. Si otro lee todas las filas, se usa ese.
        for otro in (";", "|", "\t", ","):
            if otro == sep:
                continue
            try:
                alt = _leer_csv_con(ruta, cod, otro, esperadas, usecols, nrows)
            except (pd.errors.ParserError, csv.Error, ValueError):
                continue
            if not alt.omitidas and alt.df.shape[1] > 1 and len(alt.df) >= len(tabla.df):
                alt.avisos.append(f"Separador «{sep}» descartado al leer el archivo: se usó «{otro}».")
                return alt
        n = f"{tabla.omitidas:,}".replace(",", ".")
        aviso = (f"Se omitieron {n} filas con más campos que el encabezado (separador «{sep}»): "
                 "revise el archivo; los totales pueden quedar cortos.")
        tabla.avisos.append(aviso)
        AVISOS.append(aviso)
        return tabla
    except (pd.errors.ParserError, csv.Error):
        # El separador de las primeras líneas no sirve para todo el archivo (naves 2024: las comillas
        # de un CSV con comas metido en uno con punto y coma aparecen más abajo). Se prueban los demás.
        for otro in (";", "|", "\t", ","):
            if otro == sep:
                continue
            try:
                tabla = _leer_csv_con(ruta, cod, otro, esperadas, usecols, nrows)
            except (pd.errors.ParserError, csv.Error, ValueError):
                continue
            if tabla.df.shape[1] > 1:
                tabla.avisos.append(f"Separador «{sep}» descartado al leer el archivo: se usó «{otro}».")
                return tabla
        raise


def _leer_csv_con(ruta: str, cod: str, sep: str, esperadas, usecols, nrows) -> Tabla:
    crudo = pd.read_csv(ruta, sep=sep, encoding=cod, encoding_errors="replace", dtype=str, header=None,
                        nrows=40, keep_default_na=False, on_bad_lines="skip", engine="python")
    fila = _fila_encabezado(crudo, esperadas)
    with warnings.catch_warnings(record=True) as avisos:
        warnings.simplefilter("always", pd.errors.ParserWarning)
        df = pd.read_csv(ruta, sep=sep, encoding=cod, encoding_errors="replace", dtype=str, skiprows=fila,
                         keep_default_na=False, on_bad_lines="warn", low_memory=False, usecols=usecols, nrows=nrows)
    omitidas = sum(len(re.findall(r"Skipping line \d+", str(a.message))) for a in avisos
                   if issubclass(a.category, pd.errors.ParserWarning))
    df.columns = _limpiar_columnas(df.columns)
    df = df.loc[:, [c for c in df.columns if not (c.startswith("col") and (df[c] == "").all())]]
    return Tabla(df=df, fila_encabezado=fila, codificacion=cod, separador=sep, omitidas=omitidas)


def leer_csv_por_partes(ruta: str, columnas: list[str] | None = None, tamano: int = 300_000) -> tuple[Iterator[pd.DataFrame], str, str]:
    """Para archivos de cientos de MB (recaudación SRI, ECU 911, bonos MIES)."""
    cod = detectar_codificacion(ruta)
    sep = detectar_separador(ruta, cod)
    lector = pd.read_csv(ruta, sep=sep, encoding=cod, encoding_errors="replace", dtype=str, keep_default_na=False,
                         chunksize=tamano, on_bad_lines="warn", low_memory=False, usecols=columnas)
    return lector, cod, sep


def hojas(ruta: str) -> list[str]:
    return pd.ExcelFile(ruta, engine="calamine").sheet_names


def hoja_mas_grande(ruta: str) -> int:
    """Tamaño en bytes del XML sin comprimir de la hoja más grande de un .xlsx (0 si no aplica)."""
    if extension(ruta) not in {".xlsx", ".xlsm"}:
        return 0
    try:
        with zipfile.ZipFile(ruta) as z:
            return max((i.file_size for i in z.infolist()
                        if i.filename.startswith("xl/worksheets/") and i.filename.endswith(".xml")), default=0)
    except (zipfile.BadZipFile, OSError):
        return 0


def _vacia(fila) -> bool:
    return all(v is None or (isinstance(v, str) and not v.strip()) for v in fila)


def _leer_excel_en_flujo(ruta: str, hoja: str | int | None, esperadas: list[str] | None,
                         columnas_usadas: list[str] | None, nrows: int | None) -> Tabla:
    import openpyxl

    wb = openpyxl.load_workbook(ruta, read_only=True, data_only=True)
    try:
        ws = wb[hoja] if isinstance(hoja, str) else wb.worksheets[hoja or 0]
        filas = ws.iter_rows(values_only=True)
        primeras: list[list] = []
        for fila in filas:
            if not _vacia(fila):
                primeras.append(list(fila))
            if len(primeras) >= 30:
                break
        ancho = max((len(f) for f in primeras), default=0)
        muestra = pd.DataFrame([f + [None] * (ancho - len(f)) for f in primeras], dtype=object)
        enc = _fila_encabezado(muestra.astype(str).where(muestra.notna(), None), esperadas) if len(muestra) else 0
        nombres = _limpiar_columnas(muestra.iloc[enc].tolist()) if len(muestra) else []
        if columnas_usadas:
            claves = [norm_columna(c) for c in columnas_usadas]
            indices = [i for i, n in enumerate(nombres)
                       if any(k and (norm_columna(n) == k or norm_columna(n).startswith(k)) for k in claves)]
        else:
            indices = list(range(len(nombres)))

        def convertir(f) -> list[str]:
            return [_celda_a_texto(f[i]) if i < len(f) else "" for i in indices]

        datos = [convertir(f) for f in primeras[enc + 1:]]
        for fila in filas:
            if nrows is not None and len(datos) >= nrows:
                break
            if not _vacia(fila):
                datos.append(convertir(fila))
        df = pd.DataFrame(datos, columns=[nombres[i] for i in indices], dtype=object)
        if nrows is not None:
            df = df.head(nrows)
    finally:
        wb.close()
    avisos = [f"Hoja leída en flujo por su tamaño; se conservaron {len(indices)} de {len(nombres)} columnas."]
    return Tabla(df=df, hoja=hoja if isinstance(hoja, str) else None, fila_encabezado=enc, avisos=avisos)


def leer_excel(ruta: str, hoja: str | int | None = 0, esperadas: list[str] | None = None,
               crudo: bool = False, nrows: int | None = None, columnas_usadas: list[str] | None = None) -> Tabla:
    """Lee una hoja de Excel como texto. `columnas_usadas` (nombres o prefijos, como en
    `columna`) solo se aplica a las hojas que no caben en memoria: deben estar todas las que el
    adaptador busca después, o fallará solo con los archivos grandes."""
    if not crudo and hoja_mas_grande(ruta) > LIMITE_HOJA_EN_MEMORIA:
        return _leer_excel_en_flujo(ruta, hoja, esperadas, columnas_usadas, nrows)
    try:
        datos = pd.read_excel(ruta, sheet_name=hoja, header=None, dtype=object, engine="calamine", nrows=nrows)
    except Exception:
        motor = "odf" if extension(ruta) == ".ods" else ("xlrd" if extension(ruta) == ".xls" else "openpyxl")
        datos = pd.read_excel(ruta, sheet_name=hoja, header=None, dtype=object, engine=motor, nrows=nrows)
    nombre_hoja = hoja if isinstance(hoja, str) else None
    datos = datos.dropna(how="all").dropna(axis=1, how="all").reset_index(drop=True)
    if crudo:
        return Tabla(df=datos, hoja=nombre_hoja)
    # Solo las primeras filas buscan el encabezado: convertir la hoja entera a texto para eso
    # duplicaba la memoria de los archivos grandes.
    cabeza = datos.head(30)
    fila = _fila_encabezado(cabeza.astype(str).where(cabeza.notna(), None), esperadas)
    df = datos.iloc[fila + 1:].copy()
    df.columns = _limpiar_columnas(datos.iloc[fila].tolist())
    df = df.reset_index(drop=True)
    # Todo como texto (fechas de Excel quedan en ISO); los adaptadores convierten.
    for c in df.columns:
        serie = df[c]
        if pd.api.types.is_datetime64_any_dtype(serie):
            df[c] = serie.dt.strftime("%Y-%m-%d")
        else:
            df[c] = serie.map(_celda_a_texto)
    return Tabla(df=df, hoja=nombre_hoja, fila_encabezado=fila)


def _celda_a_texto(v: object) -> str:
    if v is None:
        return ""
    if isinstance(v, float):
        if v != v:
            return ""
        return str(int(v)) if v.is_integer() else repr(v)
    if hasattr(v, "strftime"):
        try:
            if getattr(v, "hour", 0) or getattr(v, "minute", 0):
                return v.strftime("%Y-%m-%d %H:%M:%S")
            return v.strftime("%Y-%m-%d")
        except ValueError:
            return str(v)
    return str(v)


def leer(ruta: str, hoja: str | int | None = 0, esperadas: list[str] | None = None,
         columnas_usadas: list[str] | None = None) -> Tabla:
    if extension(ruta) in EXT_EXCEL:
        return leer_excel(ruta, hoja=hoja, esperadas=esperadas, columnas_usadas=columnas_usadas)
    return leer_csv(ruta, esperadas=esperadas)


def leer_hoja_con(ruta: str, esperadas: list[str | tuple[str, ...]]) -> Tabla | None:
    """La primera hoja que trae todas las columnas esperadas (una tupla = cualquiera de esos
    nombres). En los libros de Excel la primera hoja suele ser de metadatos o una lista auxiliar;
    en un CSV se lee el archivo."""
    grupos = [(e,) if isinstance(e, str) else tuple(e) for e in esperadas]
    planas = [n for g in grupos for n in g]

    def completa(t: Tabla) -> bool:
        return all(columna(t.df, *g, obligatoria=False) for g in grupos)

    if extension(ruta) not in EXT_EXCEL:
        t = leer_csv(ruta, esperadas=planas)
        return t if completa(t) else None
    for h in hojas(ruta):
        try:
            t = leer_excel(ruta, hoja=h, esperadas=planas)
        except Exception:  # noqa: BLE001 — hojas de tabla dinámica o gráficos que no se pueden leer
            continue
        if completa(t):
            return t
    return None


def columnas(ruta: str, esperadas: list[str] | None = None, filas: int = 40) -> list[str]:
    """Los nombres de columna leyendo solo las primeras filas, no el archivo entero
    (para reconocer el formato de un archivo de cientos de MB sin cargarlo en memoria)."""
    if extension(ruta) in EXT_EXCEL:
        return list(leer_excel(ruta, esperadas=esperadas, nrows=filas).df.columns)
    return list(leer_csv(ruta, esperadas=esperadas, nrows=filas).df.columns)


def columna(df: pd.DataFrame, *candidatas: str, obligatoria: bool = True) -> str | None:
    """Encuentra una columna por nombre aunque cambien tildes, espacios o mayúsculas.
    Acepta prefijos: 'ESTUDIANTESFEMENINO' encuentra 'Estudiantes_Femenino'."""
    mapa = {norm_columna(c): c for c in df.columns}
    for cand in candidatas:
        k = norm_columna(cand)
        if k in mapa:
            return mapa[k]
    for cand in candidatas:
        k = norm_columna(cand)
        for clave, original in mapa.items():
            if k and clave.startswith(k):
                return original
    if obligatoria:
        raise ColumnaFaltante(candidatas, list(df.columns))
    return None


class ColumnaFaltante(Exception):
    def __init__(self, candidatas, disponibles):
        self.candidatas = candidatas
        self.disponibles = disponibles
        super().__init__(f"No se encontró la columna {candidatas[0]!r} (ni sus variantes). "
                         f"Columnas del archivo: {', '.join(map(str, disponibles[:40]))}")


def contar_lineas(ruta: str) -> int:
    with open(ruta, "rb") as f:
        return sum(buf.count(b"\n") for buf in iter(lambda: f.read(1 << 20), b""))


def leer_texto(ruta: str, n: int = 4000) -> str:
    cod = detectar_codificacion(ruta)
    with io.open(ruta, encoding=cod, errors="replace") as f:
        return f.read(n)
