"""Línea de comandos del ETL del Observatorio Territorial de Galápagos.

    python -m observatorio_etl worker                 # procesa la cola (servicio docker)
    python -m observatorio_etl probar ARCHIVO [--fuente X]   # sin base de datos
    python -m observatorio_etl detectar CARPETA        # qué adaptador lee cada archivo
    python -m observatorio_etl cargar-carpeta CARPETA [--publicar]
    python -m observatorio_etl derivados
    python -m observatorio_etl sincronizar
    python -m observatorio_etl plantilla SALIDA.csv
"""
from __future__ import annotations

import argparse
import hashlib
import logging
import os
import shutil
import signal
import sys
import time
import uuid

from .adaptadores import REGISTRO, detectar, es_documentacion
from .motor import FuenteNoReconocida, procesar_archivo

log = logging.getLogger("observatorio_etl")
SALIR = False


def _storage_root() -> str:
    return os.environ.get("STORAGE_ROOT", "/data/storage")


def _ruta_absoluta(rel: str) -> str:
    return rel if os.path.isabs(rel) else os.path.join(_storage_root(), rel)


def _sha256(ruta: str) -> str:
    h = hashlib.sha256()
    with open(ruta, "rb") as f:
        for bloque in iter(lambda: f.read(1 << 20), b""):
            h.update(bloque)
    return h.hexdigest()


def procesar_carga(cx, carga: dict) -> str:
    from . import db
    ruta = _ruta_absoluta(carga["ruta"])
    if not os.path.exists(ruta):
        db.marcar_error(cx, carga["id"], f"No se encontró el archivo en el almacenamiento: {carga['ruta']}")
        return "con_errores"
    try:
        res = procesar_archivo(ruta, carga["fuente"], nombre=carga["nombre"],
                               fecha_corte=carga["creada_en"].date() if carga.get("creada_en") else None)
    except FuenteNoReconocida as e:
        db.marcar_error(cx, carga["id"], str(e))
        return "con_errores"
    db.revisar_contra_publicado(cx, carga["id"], res)
    return db.guardar_resultado(cx, carga["id"], res)


def cmd_worker(args) -> None:
    from . import db, derivados
    from .sincronizar import sincronizar

    def parar(*_):
        global SALIR
        SALIR = True
    signal.signal(signal.SIGTERM, parar)
    signal.signal(signal.SIGINT, parar)
    with db.conectar() as cx:
        with cx.cursor() as cur:
            sincronizar(cur)
        cx.commit()
        log.info("Catálogo sincronizado. Esperando cargas…")
        while not SALIR:
            try:
                carga = db.tomar_carga(cx)
                if carga:
                    t = time.time()
                    estado = procesar_carga(cx, carga)
                    log.info("Carga %s (%s) → %s en %.1fs", carga["id"], carga["nombre"], estado, time.time() - t)
                    continue
                if derivados.pendientes(cx):
                    r = derivados.ejecutar(cx)
                    log.info("Derivados: %s", r)
            except Exception:  # noqa: BLE001 — el worker no debe morir por una carga
                log.exception("Error en el ciclo del worker")
                cx.rollback()
            for _ in range(args.intervalo):
                if SALIR:
                    break
                time.sleep(1)


def cmd_probar(args) -> None:
    from collections import Counter
    res = procesar_archivo(args.archivo, args.fuente)
    print(f"fuente={res.fuente} leídas={res.filas_leidas} válidas={res.filas_validas} "
          f"descartadas={res.filas_descartadas} valores={len(res.valores)}")
    for i in res.incidencias:
        print(f"  [{i.severidad}] {i.regla}: {i.mensaje} (filas={i.filas})")
    print("  por indicador:", dict(Counter(v.indicador for v in res.valores.values())))


def _archivos(carpeta: str):
    for raiz, _, nombres in os.walk(carpeta):
        for n in sorted(nombres):
            yield os.path.join(raiz, n)


def cmd_detectar(args) -> None:
    for ruta in _archivos(args.carpeta):
        rel = os.path.relpath(ruta, args.carpeta)
        if es_documentacion(rel):
            continue
        f = detectar(rel)
        print(f"{f.codigo if f else '-':<24} {rel}")


def cmd_cargar_carpeta(args) -> None:
    """Carga inicial: registra cada archivo reconocido como una carga, lo procesa y,
    con --publicar, publica las que no tengan errores."""
    from . import db, derivados
    from .sincronizar import sincronizar
    resumen = {"nuevas": 0, "repetidas": 0, "publicadas": 0, "con_errores": 0, "sin_adaptador": 0}
    with db.conectar() as cx:
        with cx.cursor() as cur:
            sincronizar(cur)
        cx.commit()
        for ruta in _archivos(args.carpeta):
            rel = os.path.relpath(ruta, args.carpeta)
            if es_documentacion(rel):
                continue
            fuente = detectar(rel)
            if fuente is None:
                resumen["sin_adaptador"] += 1
                continue
            sha = _sha256(ruta)
            with cx.cursor() as cur:
                cur.execute("SELECT id, estado FROM obs_cargas WHERE sha256=%s AND estado <> 'rechazada' LIMIT 1", (sha,))
                previa = cur.fetchone()
            if previa:
                resumen["repetidas"] += 1
                log.info("Ya cargado (%s): %s", previa[1], rel)
                continue
            carga_id = str(uuid.uuid4())
            destino_rel = f"observatorio/cargas/{carga_id}/{os.path.basename(ruta)}"
            destino = _ruta_absoluta(destino_rel)
            os.makedirs(os.path.dirname(destino), exist_ok=True)
            shutil.copy2(ruta, destino)
            with cx.cursor() as cur:
                cur.execute("""INSERT INTO obs_cargas (id, fuente_codigo, archivo_nombre, archivo_ruta, sha256, bytes, estado,
                                 subida_por_nombre, observacion) VALUES (%s,%s,%s,%s,%s,%s,'procesando',%s,%s)
                               RETURNING creada_en""",
                            (carga_id, fuente.codigo, os.path.basename(ruta), destino_rel, sha, os.path.getsize(ruta),
                             args.usuario, f"Carga inicial desde {rel}"))
                creada = cur.fetchone()[0]
            cx.commit()
            t = time.time()
            estado = procesar_carga(cx, {"id": carga_id, "fuente": fuente.codigo, "nombre": os.path.basename(ruta),
                                         "ruta": destino_rel, "creada_en": creada})
            resumen["nuevas"] += 1
            if estado == "validada" and args.publicar:
                db.publicar(cx, carga_id, nombre=args.usuario)
                resumen["publicadas"] += 1
            elif estado == "con_errores":
                resumen["con_errores"] += 1
            log.info("%-22s %-11s %5.1fs  %s", fuente.codigo, estado, time.time() - t, rel)
        if args.publicar:
            log.info("Derivados: %s", derivados.ejecutar(cx))
    print(resumen)


def cmd_derivados(args) -> None:
    from . import db, derivados
    with db.conectar() as cx:
        print(derivados.ejecutar(cx))


def cmd_sincronizar(args) -> None:
    from . import db
    from .sincronizar import sincronizar
    with db.conectar() as cx:
        with cx.cursor() as cur:
            sincronizar(cur)
        cx.commit()
    print("Catálogo sincronizado.")


def cmd_plantilla(args) -> None:
    from .adaptadores.plantilla import generar_plantilla
    generar_plantilla(args.salida)
    print(f"Plantilla escrita en {args.salida}")


def main(argv=None) -> None:
    logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(message)s")
    p = argparse.ArgumentParser(prog="observatorio_etl")
    sub = p.add_subparsers(dest="cmd", required=True)
    w = sub.add_parser("worker")
    w.add_argument("--intervalo", type=int, default=int(os.environ.get("OBS_INTERVALO", "10")))
    w.set_defaults(f=cmd_worker)
    pr = sub.add_parser("probar")
    pr.add_argument("archivo")
    pr.add_argument("--fuente", choices=sorted(REGISTRO))
    pr.set_defaults(f=cmd_probar)
    d = sub.add_parser("detectar")
    d.add_argument("carpeta")
    d.set_defaults(f=cmd_detectar)
    c = sub.add_parser("cargar-carpeta")
    c.add_argument("carpeta")
    c.add_argument("--publicar", action="store_true")
    c.add_argument("--usuario", default="ETL (carga inicial)")
    c.set_defaults(f=cmd_cargar_carpeta)
    sub.add_parser("derivados").set_defaults(f=cmd_derivados)
    sub.add_parser("sincronizar").set_defaults(f=cmd_sincronizar)
    pl = sub.add_parser("plantilla")
    pl.add_argument("salida")
    pl.set_defaults(f=cmd_plantilla)
    args = p.parse_args(argv)
    args.f(args)


if __name__ == "__main__":
    main(sys.argv[1:])
