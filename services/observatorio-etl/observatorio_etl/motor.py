"""Ejecuta un adaptador sobre un archivo y devuelve el Resultado validado."""
from __future__ import annotations

import os
import traceback
from datetime import date

from .adaptadores import REGISTRO, Contexto, detectar
from .catalogo import catalogo_basico
from .lectura import ColumnaFaltante
from .resultado import Resultado


class FuenteNoReconocida(Exception):
    pass


def procesar_archivo(ruta: str, fuente: str | None = None, catalogo: dict | None = None,
                     nombre: str | None = None, fecha_corte: date | None = None) -> Resultado:
    nombre = nombre or os.path.basename(ruta)
    f = REGISTRO.get(fuente) if fuente else detectar(nombre if fuente is None else ruta)
    if f is None and fuente is None:
        f = detectar(ruta)
    if f is None and _parece_plantilla(ruta):
        f = REGISTRO["plantilla_estandar"]
    if f is None:
        raise FuenteNoReconocida(f"No hay un adaptador para {nombre!r}. Elija la fuente al subirlo o use la plantilla estándar.")
    res = Resultado(f.codigo)
    corte = fecha_corte or date.fromtimestamp(os.path.getmtime(ruta))
    ctx = Contexto(ruta=ruta, nombre=nombre, res=res, fecha_corte=corte)
    try:
        f.procesar(ctx)
    except ColumnaFaltante as e:
        res.error("estructura", str(e))
    except Exception as e:  # el error queda en la carga, no tumba el worker
        res.error("excepcion", f"{type(e).__name__}: {e}", ejemplos=[traceback.format_exc()[-1500:]])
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
