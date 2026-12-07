"""Línea de comandos del ETL del Observatorio Territorial de Galápagos.

    python -m observatorio_etl worker                 # procesa la cola (servicio docker)
    python -m observatorio_etl probar ARCHIVO [--fuente X]   # sin base de datos
    python -m observatorio_etl detectar CARPETA        # qué adaptador lee cada archivo
    python -m observatorio_etl cargar-carpeta CARPETA [--publicar]
    python -m observatorio_etl derivados
    python -m observatorio_etl reprocesar [--fuente X …] [--carga ID …] [--renombrar ID=NOMBRE …] [--publicar] [--simular]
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
from .cola import detener_activo, procesar_aislado, ruta_absoluta
from .motor import procesar_archivo

log = logging.getLogger("observatorio_etl")
SALIR = False


def _sha256(ruta: str) -> str:
    h = hashlib.sha256()
    with open(ruta, "rb") as f:
        for bloque in iter(lambda: f.read(1 << 20), b""):
            h.update(bloque)
    return h.hexdigest()


def cmd_worker(args) -> None:
    from . import db, derivados
    from .sincronizar import sincronizar

    def parar(*_):
        global SALIR
        SALIR = True
        detener_activo()  # la carga en curso vuelve a la cola sin gastar un intento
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
                    estado = procesar_aislado(cx, carga)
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
            destino = ruta_absoluta(destino_rel)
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
            estado = procesar_aislado(cx, {"id": carga_id, "fuente": fuente.codigo, "nombre": os.path.basename(ruta),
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


MOTIVO_REPROCESO = "Reprocesada con el ETL corregido (auditoría 2026-12)"


def cmd_reprocesar(args) -> None:
    """Vuelve a procesar con el ETL actual las cargas publicadas y con errores (o las indicadas).

    Cada archivo se procesa en una carga nueva que apunta al mismo archivo del almacenamiento, en
    el orden en que se publicaron las originales (así se conserva qué carga gana a cuál). Con
    --publicar, la nueva se publica si quedó validada y la original se retira (publicada) o se
    rechaza (con errores). Si la nueva queda con errores, una original publicada se mantiene; si
    queda rechazada (documentación, otra base), la original publicada se retira. Al final se
    recalculan los derivados. --simular solo lista lo que haría."""
    from . import db, derivados
    from .sincronizar import sincronizar
    cond, params = ["c.estado = ANY(%s)", "c.fuente_codigo <> 'obs_derivados'"], [args.estados.split(",")]
    if args.fuente:
        cond.append("c.fuente_codigo = ANY(%s)")
        params.append(args.fuente)
    if args.carga:
        cond.append("c.id::text = ANY(%s)")
        params.append(args.carga)
    # --renombrar ID=NOMBRE: el nombre con que se procesa el archivo de esa carga, cuando el
    # original no trae el periodo (p. ej. «hogares_rs18.csv» de una carpeta sin año, que en
    # datosabiertos.gob.ec es el conjunto «urs_hogares_2026»). Queda anotado en la observación.
    renombres = dict(r.split("=", 1) for r in (args.renombrar or []))
    resumen = {"procesadas": 0, "publicadas": 0, "con_errores": 0, "rechazadas": 0, "retiradas": 0, "se_mantienen": 0}
    with db.conectar() as cx:
        with cx.cursor() as cur:
            sincronizar(cur)
            cx.commit()
            cur.execute(f"""SELECT c.id, c.fuente_codigo, c.archivo_nombre, c.archivo_ruta, c.sha256, c.bytes, c.estado,
                                   c.subida_por, c.subida_por_nombre, c.observacion, c.creada_en
                            FROM obs_cargas c WHERE {' AND '.join(cond)}
                            ORDER BY coalesce(c.publicada_en, c.creada_en), c.creada_en, c.id""", params)
            originales = cur.fetchall()
        log.info("%d cargas a reprocesar", len(originales))
        for (vid, fuente, nombre, ruta, sha, nbytes, estado_previo, subida_por, subida_nombre, obs, creada_original) in originales:
            if args.simular:
                print(f"{estado_previo:<12} {fuente:<22} {nombre}")
                continue
            origen = db.origen_de_observacion(obs)
            obs_nueva = (f"Origen: {origen} — " if origen else "") + f"{MOTIVO_REPROCESO}; reemplaza la carga {vid}."
            if str(vid) in renombres:
                obs_nueva += f" Nombre corregido: «{nombre}» → «{renombres[str(vid)]}»."
                nombre = renombres[str(vid)]
            with cx.cursor() as cur:
                # bloqueada_en + 1 intento: si este proceso muere a mitad, el worker la retoma a los 30 min.
                cur.execute("""INSERT INTO obs_cargas (fuente_codigo, archivo_nombre, archivo_ruta, sha256, bytes, estado,
                                 subida_por, subida_por_nombre, observacion, bloqueada_en, intentos)
                               VALUES (%s,%s,%s,%s,%s,'procesando',%s,%s,%s,now(),1) RETURNING id""",
                            (fuente, nombre, ruta, sha, nbytes, subida_por, subida_nombre, obs_nueva))
                nid = cur.fetchone()[0]
            cx.commit()
            t = time.time()
            # La fecha de corte de las fuentes sin fecha propia (catastros, naves…) es la de la
            # subida ORIGINAL del archivo, no la de hoy.
            estado = procesar_aislado(cx, {"id": nid, "fuente": fuente, "nombre": nombre, "ruta": ruta,
                                          "creada_en": creada_original, "origen": origen})
            resumen["procesadas"] += 1
            nota_vieja = f"{MOTIVO_REPROCESO}: reemplazada por la carga {nid}."
            with cx.cursor() as cur:
                if estado == "validada" and args.publicar:
                    db.publicar(cx, nid, nombre=args.usuario)
                    resumen["publicadas"] += 1
                    if estado_previo == "publicada":
                        cur.execute("""UPDATE obs_cargas SET estado='retirada', retirada_en=now(), observacion=%s
                                       WHERE id=%s AND estado='publicada'""", (nota_vieja, vid))
                        resumen["retiradas"] += 1
                    else:
                        cur.execute("UPDATE obs_cargas SET estado='rechazada', observacion=%s WHERE id=%s",
                                    (nota_vieja, vid))
                elif estado == "rechazada":
                    resumen["rechazadas"] += 1
                    if estado_previo == "publicada":
                        cur.execute("""UPDATE obs_cargas SET estado='retirada', retirada_en=now(), observacion=%s
                                       WHERE id=%s AND estado='publicada'""",
                                    (f"{nota_vieja} El archivo no es la base de datos de la fuente.", vid))
                        resumen["retiradas"] += 1
                    else:
                        cur.execute("UPDATE obs_cargas SET estado='rechazada', observacion=%s WHERE id=%s",
                                    (nota_vieja, vid))
                elif estado == "con_errores":
                    resumen["con_errores"] += 1
                    if estado_previo == "publicada":
                        resumen["se_mantienen"] += 1  # se conserva lo publicado hasta revisar el error
                    else:
                        cur.execute("UPDATE obs_cargas SET estado='rechazada', observacion=%s WHERE id=%s",
                                    (nota_vieja, vid))
            cx.commit()
            log.info("%-22s %-11s → %-11s %5.1fs  %s", fuente, estado_previo, estado, time.time() - t, nombre)
        if args.publicar and not args.simular:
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
    rp = sub.add_parser("reprocesar")
    rp.add_argument("--fuente", action="append", help="Código de fuente (se puede repetir)")
    rp.add_argument("--carga", action="append", help="Id de carga (se puede repetir)")
    rp.add_argument("--renombrar", action="append", help="ID=NOMBRE: procesa esa carga con otro nombre de archivo")
    rp.add_argument("--estados", default="publicada,con_errores")
    rp.add_argument("--publicar", action="store_true")
    rp.add_argument("--simular", action="store_true")
    rp.add_argument("--usuario", default="ETL (reproceso auditoría 2026-12)")
    rp.set_defaults(f=cmd_reprocesar)
    sub.add_parser("sincronizar").set_defaults(f=cmd_sincronizar)
    pl = sub.add_parser("plantilla")
    pl.add_argument("salida")
    pl.set_defaults(f=cmd_plantilla)
    args = p.parse_args(argv)
    args.f(args)


if __name__ == "__main__":
    main(sys.argv[1:])
