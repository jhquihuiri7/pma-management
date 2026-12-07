"""Registro de adaptadores: uno por fuente/base.

Cada adaptador declara cómo reconocer sus archivos (patrón sobre la ruta
normalizada) y una función procesar(ctx) que llena ctx.res. Para sumar una
fuente nueva basta con escribir un módulo aquí e importarlo abajo.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date
from typing import Callable

from ..resultado import Resultado
from ..texto import norm


@dataclass
class Contexto:
    ruta: str
    nombre: str
    res: Resultado
    fecha_corte: date | None = None
    opciones: dict = field(default_factory=dict)


@dataclass
class Fuente:
    codigo: str
    institucion: str
    nombre: str
    patron: str
    indicadores: list[str]
    procesar: Callable[[Contexto], None]
    periodicidad: str = ""
    descripcion: str = ""
    url: str | None = None
    orden: int = 0

    def coincide(self, ruta_normalizada: str) -> bool:
        return re.search(self.patron, ruta_normalizada) is not None


REGISTRO: dict[str, Fuente] = {}


def fuente(codigo: str, institucion: str, nombre: str, patron: str, indicadores: list[str], *,
           periodicidad: str = "", descripcion: str = "", url: str | None = None):
    def decorar(func: Callable[[Contexto], None]):
        if codigo in REGISTRO:
            raise ValueError(f"Fuente duplicada: {codigo}")
        REGISTRO[codigo] = Fuente(codigo, institucion, nombre, patron, indicadores, func, periodicidad,
                                  descripcion, url, orden=len(REGISTRO))
        return func
    return decorar


def ruta_normalizada(ruta: str) -> str:
    return norm(ruta.replace("\\", "/"))


# Diccionarios de datos, metadatos y planes de mejora que acompañan a los conjuntos
# de datos abiertos: no son datos y nunca se procesan.
NO_DATOS = re.compile(r"([-_]DD[-_.]|[-_]MD[-_.]|[-_]PM\.(XLSX?|ODS|CSV)$|[-_]DICC|DICCIONARIO|METADATO|_METADATA|MANIFEST|DOWNLOADER\.LOG|\.JSON$|\.LOG$|"
                      r"_PM_[^/]*\.ODS$|\.ODS$|\.URL\.TXT$|\.PDF$|\.DOCX?$|FICHA.METODOLOGICA)")


def es_documentacion(ruta: str) -> bool:
    return NO_DATOS.search(ruta_normalizada(ruta)) is not None


def detectar(ruta: str) -> Fuente | None:
    """La primera fuente cuyo patrón coincide con la ruta (carpeta + nombre)."""
    if es_documentacion(ruta):
        return None
    r = ruta_normalizada(ruta)
    for f in REGISTRO.values():
        if f.coincide(r):
            return f
    return None


# Importar los módulos registra sus fuentes (el orden decide la detección).
from . import (  # noqa: E402,F401
    cgreg, dpng, turismo, sri, mineduc, inec, riesgos, abg, social, clima, maritimo, gobierno, snp, economia,
    ambiente, gad, energia, plantilla,
)
