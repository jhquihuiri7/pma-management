"""Ejecuta un adaptador sobre un archivo y devuelve el Resultado validado."""
from __future__ import annotations

import os
import traceback
from datetime import date

from .adaptadores import REGISTRO, Contexto, detectar, es_documentacion
from .catalogo import catalogo_basico
from .lectura import ColumnaFaltante
from .resultado import Resultado


class FuenteNoReconocida(Exception):
    pass


def procesar_archivo(ruta: str, fuente: str | None = None, catalogo: dict | None = None,
                     nombre: str | None = None, fecha_corte: date | None = None,
                     origen: str | None = None) -> Resultado:
    """`origen`: la ruta original del archivo (carpeta incluida) cuando se conoce, para los
    adaptadores que sacan el año de la carpeta (p. ej. «…Registro Social- 2024/hogares_rs18.csv»)."""
    nombre = nombre or os.path.basename(ruta)
    f = REGISTRO.get(fuente) if fuente else detectar(nombre if fuente is None else ruta)
    if f is None and fuente is None:
        f = detectar(ruta)
    if f is None and _parece_plantilla(ruta):
        f = REGISTRO["plantilla_estandar"]
    if f is None:
        raise FuenteNoReconocida(f"No hay un adaptador para {nombre!r}. Elija la fuente al subirlo o use la plantilla estándar.")
    res = Resultado(f.codigo)
    if es_documentacion(nombre):
        # Diccionarios (-dd), metadatos (-md, _pm), enlaces .url.txt, PDF…: acompañan a los datos
        # pero no son la base. Quedan rechazados con la razón, no «con errores».
        res.no_aplica("El archivo es documentación del conjunto de datos (diccionario, metadatos, enlace o "
                      "documento), no la base: no se carga.")
        res.cerrar(catalogo or catalogo_basico())
        return res
    corte = fecha_corte or date.fromtimestamp(os.path.getmtime(ruta))
    ctx = Contexto(ruta=ruta, nombre=nombre, res=res, fecha_corte=corte, opciones={"origen": origen} if origen else {})
    from . import lectura
    lectura.AVISOS.clear()
    try:
        f.procesar(ctx)
    except ColumnaFaltante as e:
        if es_ficha_metadatos(e.disponibles):
            res.no_aplica("El archivo es una ficha de metadatos o un diccionario de datos que acompaña al conjunto de "
                          "datos, no la base: no se carga.")
        else:
            res.error("estructura", str(e))
    except Exception as e:  # el error queda en la carga, no tumba el worker
        res.error("excepcion", f"{type(e).__name__}: {e}", ejemplos=[traceback.format_exc()[-1500:]])
    for aviso in dict.fromkeys(lectura.AVISOS):
        res.advertencia("filas_omitidas", aviso)
    lectura.AVISOS.clear()
    res.cerrar(catalogo or catalogo_basico())
    return res


def _parece_plantilla(ruta: str) -> bool:
    """Un archivo sin nombre reconocible que trae las columnas de la plantilla estándar.
    Solo mira el encabezado: leer entero un archivo desconocido podía agotar la memoria."""
    from .lectura import columnas
    from .texto import norm
    try:
        cols = {norm(c) for c in columnas(ruta, esperadas=["indicador", "territorio", "periodo"])}
    except Exception:  # noqa: BLE001
        return False
    return {"INDICADOR", "TERRITORIO", "PERIODO"} <= cols


def es_ficha_metadatos(columnas: list) -> bool:
    """Fichas «_pm» y diccionarios que acompañan a los datos abiertos: dos columnas clave–valor
    que empiezan con «Institución», o «Campo / Nombre del campo», o una sola columna «PK»."""
    from .texto import norm
    cols = [norm(c) for c in columnas]
    if not cols:
        return False
    if cols[0] == "INSTITUCION" and len(cols) <= 3:
        return True
    if {"CAMPO", "NOMBRE DEL CAMPO"} <= set(cols) or cols == ["PK"]:
        return True
    return cols[:3] == ["CODIGO", "NOMBRE", "DESCRIPCION"]
