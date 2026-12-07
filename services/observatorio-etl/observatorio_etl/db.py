"""Acceso a Postgres (psycopg 3): cola de cargas, guardado de resultados y revisión
contra lo ya publicado."""
from __future__ import annotations

import json
import os
import re
from contextlib import contextmanager
from datetime import datetime, timezone

import psycopg
from psycopg.types.json import Jsonb

from .resultado import Resultado, clave_desagregacion

UMBRAL_REVISION = 0.10   # cambio respecto al valor publicado que se informa como revisión
UMBRAL_SALTO = 3.0       # salto interanual (×3 o ÷3) que se marca como atípico


def url() -> str:
    u = os.environ.get("DATABASE_URL")
    if not u:
        raise SystemExit("Falta DATABASE_URL")
    return u


@contextmanager
def conectar():
    with psycopg.connect(url(), autocommit=False) as cx:
        yield cx


MAX_INTENTOS = 3
AGOTADA = ("El procesamiento se interrumpió {n} veces sin terminar (el servicio se reinició o se quedó sin memoria "
           "antes de poder anotarlo). Un administrador puede reprocesarla o rechazarla y subir el archivo filtrado.")


def origen_de_observacion(observacion: str | None) -> str | None:
    """La ruta original (carpeta y nombre) de las cargas masivas: «Carga inicial desde <ruta>»."""
    m = re.match(r"^(?:Carga inicial desde|Origen:)\s+(.+?)(?:\s+—\s.*)?$", (observacion or "").strip())
    return m.group(1).strip() if m else None


def tomar_carga(cx) -> dict | None:
    """Toma la carga pendiente más antigua (o una 'procesando' abandonada hace más de 30 min)."""
    with cx.cursor() as cur:
        # Una carga abandonada que ya gastó sus intentos no vuelve a la cola ni se queda en
        # 'procesando' para siempre: pasa a 'con_errores', donde el administrador la ve y
        # puede reprocesarla (vuelve a 0 intentos) o rechazarla.
        cur.execute("""UPDATE obs_cargas SET estado='con_errores', error=%s, procesada_en=now(), bloqueada_en=NULL
                       WHERE estado='procesando' AND bloqueada_en < now() - interval '30 minutes' AND intentos >= %s""",
                    (AGOTADA.format(n=MAX_INTENTOS), MAX_INTENTOS))
        cur.execute("""
            SELECT id, fuente_codigo, archivo_nombre, archivo_ruta, creada_en, observacion FROM obs_cargas
            WHERE (estado = 'pendiente' OR (estado = 'procesando' AND bloqueada_en < now() - interval '30 minutes'))
              AND intentos < %s
            ORDER BY creada_en FOR UPDATE SKIP LOCKED LIMIT 1""", (MAX_INTENTOS,))
        fila = cur.fetchone()
        if not fila:
            cx.commit()
            return None
        cur.execute("UPDATE obs_cargas SET estado='procesando', bloqueada_en=now(), intentos=intentos+1 WHERE id=%s", (fila[0],))
        cx.commit()
        return {"id": fila[0], "fuente": fila[1], "nombre": fila[2], "ruta": fila[3], "creada_en": fila[4],
                "origen": origen_de_observacion(fila[5])}


def marcar_error(cx, carga_id, mensaje: str) -> None:
    # Solo si sigue en proceso: no pisa un resultado ya guardado ni una decisión del administrador.
    with cx.cursor() as cur:
        cur.execute("""UPDATE obs_cargas SET estado='con_errores', error=%s, procesada_en=now(), bloqueada_en=NULL
                       WHERE id=%s AND estado='procesando'""", (mensaje[:4000], carga_id))
    cx.commit()


def devolver_a_cola(cx, carga_id) -> None:
    """El worker se apagó a mitad de una carga: vuelve a 'pendiente' sin contar el intento."""
    with cx.cursor() as cur:
        cur.execute("""UPDATE obs_cargas SET estado='pendiente', bloqueada_en=NULL, intentos=GREATEST(intentos - 1, 0)
                       WHERE id=%s AND estado='procesando'""", (carga_id,))
    cx.commit()


def estado_carga(cx, carga_id) -> str:
    with cx.cursor() as cur:
        cur.execute("SELECT estado FROM obs_cargas WHERE id=%s", (carga_id,))
        fila = cur.fetchone()
    cx.commit()
    return fila[0] if fila else "desconocido"


def revisar_contra_publicado(cx, carga_id, res: Resultado) -> None:
    """Compara los totales nuevos con lo vigente: revisiones de cifras ya publicadas y saltos atípicos."""
    totales = [v for v in res.valores.values() if not v.desag and v.valor is not None]
    if not totales:
        return
    indicadores = sorted({v.indicador for v in totales})
    with cx.cursor() as cur:
        cur.execute("""SELECT indicador_codigo, territorio_codigo, periodo_tipo, periodo_inicio, periodo_fin, valor
                       FROM obs_valores_vigentes WHERE clave = '' AND indicador_codigo = ANY(%s) AND carga_id <> %s""",
                    (indicadores, carga_id))
        vigentes = {(r[0], r[1], r[2], r[3], r[4]): float(r[5]) for r in cur.fetchall() if r[5] is not None}
    revisiones, saltos = [], []
    for v in totales:
        k = (v.indicador, v.territorio, v.periodo.tipo, v.periodo.inicio, v.periodo.fin)
        if k in vigentes:
            antes = vigentes[k]
            if antes and abs(v.valor - antes) / abs(antes) > UMBRAL_REVISION:
                revisiones.append([v.indicador, v.territorio, v.periodo.etiqueta, round(antes, 2), round(v.valor, 2)])
        if v.periodo.tipo in ("anio", "mes"):
            try:
                previo = v.periodo.inicio.replace(year=v.periodo.inicio.year - 1)
            except ValueError:
                continue
            kp = next((kk for kk in vigentes if kk[:3] == k[:3] and kk[3] == previo), None)
            base = vigentes.get(kp) if kp else None
            if base is None:
                otro = next((x for x in totales if x.indicador == v.indicador and x.territorio == v.territorio
                             and x.periodo.tipo == v.periodo.tipo and x.periodo.inicio == previo), None)
                base = otro.valor if otro else None
            if base and v.valor and base > 0 and v.valor > 0 and (v.valor / base > UMBRAL_SALTO or base / v.valor > UMBRAL_SALTO) \
                    and max(v.valor, base) >= 20:
                saltos.append([v.indicador, v.territorio, v.periodo.etiqueta, round(base, 2), round(v.valor, 2)])
    if revisiones:
        res.advertencia("revision_publicado", f"{len(revisiones)} valores cambian más de {UMBRAL_REVISION:.0%} respecto a lo "
                        "ya publicado: al publicar esta carga reemplazan a los anteriores. Confirme que es una corrección "
                        "de la fuente.", len(revisiones), revisiones[:5])
    if saltos:
        res.advertencia("salto_atipico", f"{len(saltos)} valores se multiplican o dividen por más de {UMBRAL_SALTO:g} respecto "
                        "al mismo periodo del año anterior: revise que no sea un error de la fuente o del archivo.",
                        len(saltos), saltos[:5])


def guardar_resultado(cx, carga_id, res: Resultado, fuente: str | None = None) -> str:
    desde, hasta = res.periodo_cubierto()
    estado = "con_errores" if res.tiene_errores else "validada"
    no_aplica = res.meta.get("no_aplica")
    if no_aplica and not res.valores and not res.tiene_errores:
        estado = "rechazada"  # ficha de metadatos, ICO provincial…: no hay nada que publicar
    with cx.cursor() as cur:
        cur.execute("DELETE FROM obs_valores WHERE carga_id=%s", (carga_id,))
        cur.execute("DELETE FROM obs_incidencias WHERE carga_id=%s", (carga_id,))
        with cur.copy("""COPY obs_valores (carga_id, indicador_codigo, territorio_codigo, periodo_tipo, periodo_inicio,
                         periodo_fin, periodo_etiqueta, desagregacion, clave, valor, numerador, denominador, n_casos,
                         calidad, nota) FROM STDIN""") as copy:
            for v in res.valores.values():
                copy.write_row((carga_id, v.indicador, v.territorio, v.periodo.tipo, v.periodo.inicio, v.periodo.fin,
                                v.periodo.etiqueta, json.dumps(v.desag, ensure_ascii=False), clave_desagregacion(v.desag),
                                v.valor, v.numerador, v.denominador, v.n_casos, v.calidad, v.nota))
        for i in res.incidencias:
            cur.execute("""INSERT INTO obs_incidencias (carga_id, severidad, regla, mensaje, filas, ejemplos)
                           VALUES (%s,%s,%s,%s,%s,%s)""",
                        (carga_id, i.severidad, i.regla, i.mensaje, i.filas, Jsonb(_jsonable(i.ejemplos))))
        cur.execute("""UPDATE obs_cargas SET estado=%s, fuente_codigo=COALESCE(%s, fuente_codigo), version_esquema=%s,
                         periodo_desde=%s, periodo_hasta=%s, filas_leidas=%s, filas_validas=%s, filas_descartadas=%s,
                         valores=%s, resumen=%s, error=NULL, procesada_en=now(), bloqueada_en=NULL,
                         observacion=CASE WHEN %s::text IS NULL THEN observacion ELSE %s::text END WHERE id=%s""",
                    (estado, fuente or res.fuente, res.version_esquema, desde, hasta, res.filas_leidas, res.filas_validas,
                     res.filas_descartadas, len(res.valores), Jsonb(_jsonable(res.resumen())),
                     no_aplica if estado == "rechazada" else None, no_aplica if estado == "rechazada" else None, carga_id))
    cx.commit()
    return estado


def publicar(cx, carga_id, usuario: str | None = None, nombre: str = "ETL (carga inicial)") -> None:
    with cx.cursor() as cur:
        cur.execute("""UPDATE obs_cargas SET estado='publicada', publicada_en=now(), publicada_por=%s,
                         publicada_por_nombre=%s WHERE id=%s AND estado='validada'""", (usuario, nombre, carga_id))
    cx.commit()


def _jsonable(x):
    return json.loads(json.dumps(x, ensure_ascii=False, default=str))


def ahora() -> datetime:
    return datetime.now(timezone.utc)
