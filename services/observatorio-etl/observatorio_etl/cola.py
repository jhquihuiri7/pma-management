"""Procesa una carga de la cola en un proceso aparte.

Leer un archivo de cientos de MB con pandas puede pasar el límite de memoria del
contenedor (mem_limit). Si se lee dentro del worker, el kernel mata al worker
entero, la carga queda en 'procesando' y nadie dice por qué. En un proceso hijo,
el kernel mata solo al hijo (el que usa la memoria), el worker sigue vivo y deja
en la carga un error que el administrador entiende. De paso, toda la memoria de
pandas se devuelve al terminar cada archivo.
"""
from __future__ import annotations

import logging
import multiprocessing
import os
import signal

log = logging.getLogger("observatorio_etl")

# El proceso hijo que está leyendo un archivo (para detenerlo si el worker se apaga).
_activo: multiprocessing.process.BaseProcess | None = None


def storage_root() -> str:
    return os.environ.get("STORAGE_ROOT", "/data/storage")


def ruta_absoluta(rel: str) -> str:
    return rel if os.path.isabs(rel) else os.path.join(storage_root(), rel)


def procesar_carga(cx, carga: dict) -> str:
    from . import db
    from .motor import FuenteNoReconocida, procesar_archivo
    ruta = ruta_absoluta(carga["ruta"])
    if not os.path.exists(ruta):
        db.marcar_error(cx, carga["id"], f"No se encontró el archivo en el almacenamiento: {carga['ruta']}")
        return "con_errores"
    try:
        res = procesar_archivo(ruta, carga["fuente"], nombre=carga["nombre"],
                               fecha_corte=carga["creada_en"].date() if carga.get("creada_en") else None,
                               origen=carga.get("origen"))
    except FuenteNoReconocida as e:
        db.marcar_error(cx, carga["id"], str(e))
        return "con_errores"
    db.revisar_contra_publicado(cx, carga["id"], res)
    return db.guardar_resultado(cx, carga["id"], res)


def _en_proceso_hijo(carga: dict) -> None:
    """Cuerpo del proceso hijo: su propia conexión y, ante cualquier excepción
    (un valor que no cabe en numeric(24,6), un fallo al cerrar el resultado…),
    la carga queda 'con_errores' con el motivo en vez de quedarse en 'procesando'."""
    logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(message)s")
    from . import db
    with db.conectar() as cx:
        try:
            procesar_carga(cx, carga)
        except Exception as e:  # noqa: BLE001 — se anota en la carga
            log.exception("Error al procesar la carga %s", carga["id"])
            cx.rollback()
            db.marcar_error(cx, carga["id"], f"Error interno al procesar el archivo ({type(e).__name__}: {e}). "
                            "Revise el archivo o avise al equipo técnico.")


def limite_memoria() -> str:
    """El mem_limit del contenedor, legible ("3,0 GB"), o "" si no hay límite."""
    for ruta in ("/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"):
        try:
            with open(ruta) as f:
                bruto = f.read().strip()
        except OSError:
            continue
        if bruto.isdigit() and int(bruto) < 1 << 60:
            return f"{int(bruto) / 1024 ** 3:.1f} GB".replace(".", ",")
    return ""


def mensaje_salida(exitcode: int | None) -> str:
    """Por qué terminó mal el proceso hijo, en palabras del usuario."""
    if exitcode == -signal.SIGKILL:
        limite = limite_memoria()
        return ("El archivo necesitó más memoria de la disponible"
                + (f" ({limite})" if limite else "")
                + " y el proceso se detuvo. Suba el archivo filtrado a Galápagos o dividido en partes más pequeñas.")
    return f"El proceso que lee el archivo terminó de forma inesperada (código {exitcode}). Avise al equipo técnico."


def procesar_aislado(cx, carga: dict) -> str:
    """Procesa la carga en un proceso hijo y devuelve su estado final."""
    global _activo
    from . import db
    # spawn y no fork: el hijo no debe heredar la conexión de Postgres del worker.
    p = multiprocessing.get_context("spawn").Process(target=_en_proceso_hijo, args=(carga,),
                                                    name=f"carga-{carga['id']}")
    p.start()
    _activo = p
    try:
        p.join()
    finally:
        _activo = None
    if p.exitcode == -signal.SIGTERM:
        # El worker se está apagando (despliegue, reinicio): vuelve a la cola sin gastar un intento.
        db.devolver_a_cola(cx, carga["id"])
        return "pendiente"
    if p.exitcode != 0:
        mensaje = mensaje_salida(p.exitcode)
        log.error("Carga %s (%s): %s", carga["id"], carga["nombre"], mensaje)
        db.marcar_error(cx, carga["id"], mensaje)
    return db.estado_carga(cx, carga["id"])


def detener_activo() -> None:
    """Llamado desde el manejador de SIGTERM del worker."""
    p = _activo
    if p is not None and p.is_alive():
        p.terminate()
