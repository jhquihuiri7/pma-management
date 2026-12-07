"""Indicadores derivados: se recalculan desde los valores publicados.

Cada corrida crea una carga de la fuente «obs_derivados» ya publicada y retira la
anterior, así que el historial queda trazable y una tasa nunca se mezcla con un
denominador viejo.

Reglas:
- Población del año: POB-01 del año (proyección cargada con la plantilla) o, si
  no existe, el censo 2022 para años a ±2 del censo, con calidad 'aceptable'.
  Fuera de esa ventana la tasa no se calcula.
- Solo se usan totales anuales completos (los adaptadores no emiten años parciales).
- Totales anuales de indicadores mensuales que se suman: solo si están
  publicados los 12 meses y ninguna fuente publicó ya el total anual.
"""
from __future__ import annotations

import hashlib
import json
import re
from collections import defaultdict
from datetime import date

import pandas as pd

from . import territorio as T
from .periodos import Periodo
from .resultado import Resultado

FUENTE = "obs_derivados"
CENSO = 2022
VENTANA_CENSO = 2

TASAS = [
    # (indicador, numerador, factor, niveles, nota)
    ("POB-03", "AUX-NAC", 1000, ("provincia", "canton"), "Nacidos vivos de madres residentes por cada mil habitantes."),
    ("POB-04", "AUX-DEF", 1000, ("provincia", "canton"), "Defunciones de residentes por cada mil habitantes."),
    ("SAL-03", "AUX-CAM", 1000, ("provincia", "canton"), "Camas hospitalarias disponibles por cada mil habitantes."),
    ("SAL-07", "AUX-PRS", 10000, ("provincia", "canton"), "Médicos y enfermeras por cada 10.000 habitantes."),
    ("SEG-01", "AUX-HOM", 100000, ("provincia", "canton"), "Homicidios intencionales por cada 100.000 habitantes."),
]
TOTAL_DESDE_DESAG = {"GOB-04": "organismo", "ECO-09": "tipo_unidad"}
# Saldos (stocks): cuántos hay en una fecha, no cuántos ocurrieron. Sumar los 12 meses
# multiplica el valor por 12 (ECO-03 2023 daba 108.608 contribuyentes en vez de 9.342):
# el valor anual de un saldo es el del cierre del año.
SALDOS = {"ECO-03", "INC-02", "INC-04", "SAL-06"}


def _vigentes(cur, indicadores) -> pd.DataFrame:
    cur.execute("""SELECT indicador_codigo, territorio_codigo, periodo_tipo, periodo_inicio, periodo_fin, periodo_etiqueta,
                          desagregacion, clave, valor, numerador, denominador, n_casos, calidad, nota, fuente_codigo
                   FROM obs_valores_vigentes WHERE indicador_codigo = ANY(%s) AND fuente_codigo <> %s""",
                (list(indicadores), FUENTE))
    cols = ["ind", "terr", "tipo", "ini", "fin", "etq", "desag", "clave", "valor", "num", "den", "n", "calidad", "nota", "fuente"]
    df = pd.DataFrame(cur.fetchall(), columns=cols)
    for c in ("valor", "num", "den"):
        df[c] = pd.to_numeric(df[c], errors="coerce")
    return df


def _poblacion(v: pd.DataFrame) -> dict:
    """{(territorio, año): (población, calidad, nota)}"""
    pob = v[(v["ind"] == "POB-01") & (v["clave"] == "") & v["valor"].notna()]
    salida = {}
    censo = {r.terr: r.valor for r in pob[pob["tipo"] == "censo"].itertuples()}
    anual = {(r.terr, r.ini.year): r.valor for r in pob[pob["tipo"] == "anio"].itertuples()}
    for (t, a), val in anual.items():
        salida[(t, a)] = (val, "buena", None)
    for t, val in censo.items():
        for a in range(CENSO - VENTANA_CENSO, CENSO + VENTANA_CENSO + 1):
            if (t, a) not in salida:
                salida[(t, a)] = (val, "buena" if a == CENSO else "aceptable",
                                  None if a == CENSO else "Denominador: población del censo 2022 (no hay proyección cargada para el año).")
    return salida


def calcular(cur) -> Resultado:
    res = Resultado(FUENTE)
    necesarios = {"POB-01", "AUX-NAC", "AUX-DEF", "AUX-MAT", "AUX-DIV", "AUX-CAM", "AUX-PRS", "AUX-HOM", "TUR-01",
                  "RIE-01", "AMB-01", "AUX-SUP", *TOTAL_DESDE_DESAG}
    cur.execute("SELECT codigo, agregacion, periodicidad FROM obs_indicadores")
    meta = {c: (a, p) for c, a, p in cur.fetchall()}
    mensuales_suma = [c for c, (a, p) in meta.items() if a == "suma" and p.lower().startswith("mensual")]
    trimestrales = [c for c, (a, p) in meta.items() if a == "suma" and p.lower().startswith("trimestral")]
    v = _vigentes(cur, necesarios | set(mensuales_suma) | set(trimestrales) | SALDOS)
    pob = _poblacion(v)
    nivel = {T.PROVINCIA: "provincia", **{c: "canton" for c in T.CANTONES}, **{p: "parroquia" for p in T.PARROQUIAS}}

    # 1. Tasas por habitante (solo totales anuales).
    for ind, num, factor, niveles, nota in TASAS:
        base = v[(v["ind"] == num) & (v["tipo"] == "anio") & (v["clave"] == "") & v["valor"].notna()]
        for r in base.itertuples():
            if nivel.get(r.terr) not in niveles:
                continue
            p = pob.get((r.terr, r.ini.year))
            if not p or not p[0]:
                continue
            cal = "aceptable" if "aceptable" in (p[1], r.calidad) else "buena"
            res.agregar(ind, r.terr, Periodo.anio(r.ini.year), r.valor / p[0] * factor, numerador=r.valor,
                        denominador=p[0], n_casos=int(r.valor), calidad=cal, nota=" ".join(x for x in (nota, p[2]) if x))

    # 2. Nupcialidad y divorcio (POB-06): valor principal = nupcialidad.
    for aux, etiqueta in (("AUX-MAT", "Nupcialidad"), ("AUX-DIV", "Divorcio")):
        base = v[(v["ind"] == aux) & (v["tipo"] == "anio") & (v["clave"] == "") & v["valor"].notna()]
        for r in base.itertuples():
            p = pob.get((r.terr, r.ini.year))
            if not p or nivel.get(r.terr) not in ("provincia", "canton"):
                continue
            tasa = r.valor / p[0] * 1000
            cal = "aceptable" if p[1] == "aceptable" else "buena"
            res.agregar("POB-06", r.terr, Periodo.anio(r.ini.year), tasa, numerador=r.valor, denominador=p[0],
                        n_casos=int(r.valor), desag={"tasa": etiqueta}, calidad=cal, nota=p[2])
            if aux == "AUX-MAT":
                res.agregar("POB-06", r.terr, Periodo.anio(r.ini.year), tasa, numerador=r.valor, denominador=p[0],
                            n_casos=int(r.valor), calidad=cal,
                            nota="Valor principal: matrimonios por cada mil habitantes." + (f" {p[2]}" if p[2] else ""))

    # 3. Visitantes por residente (TUR-03).
    base = v[(v["ind"] == "TUR-01") & (v["tipo"] == "anio") & (v["terr"] == T.PROVINCIA) & (v["clave"] == "")]
    for r in base.itertuples():
        p = pob.get((T.PROVINCIA, r.ini.year))
        if p:
            res.agregar("TUR-03", T.PROVINCIA, Periodo.anio(r.ini.year), r.valor / p[0], numerador=r.valor, denominador=p[0],
                        calidad="aceptable" if p[1] == "aceptable" else "buena", nota=p[2])

    # 4. Incidentes ECU 911 por mil habitantes (RIE-02), mensual.
    base = v[(v["ind"] == "RIE-01") & (v["tipo"] == "mes") & (v["clave"] == "") & v["valor"].notna()]
    for r in base.itertuples():
        if nivel.get(r.terr) not in ("provincia", "canton"):
            continue
        p = pob.get((r.terr, r.ini.year))
        if p:
            cal = "aceptable" if "aceptable" in (p[1], r.calidad) else "buena"
            res.agregar("RIE-02", r.terr, Periodo.mes(r.ini.year, r.ini.month), r.valor / p[0] * 1000, numerador=r.valor,
                        denominador=p[0], n_casos=int(r.valor), calidad=cal, nota=p[2])

    # 5. Proporción del territorio bajo conservación (AMB-02): superficie DPA del año o la más cercana.
    sup = v[(v["ind"] == "AUX-SUP") & (v["clave"] == "") & v["valor"].notna()]
    por_terr = defaultdict(dict)
    for r in sup.itertuples():
        por_terr[r.terr][r.ini.year] = r.valor
    cons = v[(v["ind"] == "AMB-01") & (v["clave"] == "") & v["valor"].notna()]
    for r in cons.itertuples():
        anios = por_terr.get(r.terr)
        if not anios:
            continue
        a = min(anios, key=lambda x: abs(x - r.ini.year))
        d = anios[a]
        pct = r.valor / d * 100
        nota = None if a == r.ini.year else f"Superficie del territorio según la cartografía DPA {a}."
        cal = "buena" if pct <= 100.5 else "baja"
        if pct > 100.5:
            nota = (nota or "") + " La superficie protegida supera a la del territorio: revise la cartografía de origen."
        res.agregar("AMB-02", r.terr, Periodo.anio(r.ini.year), min(pct, 100.0), numerador=r.valor, denominador=d,
                    calidad=cal, nota=nota)

    # 6. Totales a partir de partes publicadas en archivos distintos (consejos + juntas, mipymes + artesanos).
    for ind, dim in TOTAL_DESDE_DESAG.items():
        partes = v[(v["ind"] == ind) & v["clave"].str.fullmatch(rf"{dim}=[^|]+") & v["valor"].notna()]
        for (terr, tipo, ini, fin, etq), g in partes.groupby(["terr", "tipo", "ini", "fin", "etq"]):
            ya = v[(v["ind"] == ind) & (v["terr"] == terr) & (v["tipo"] == tipo) & (v["ini"] == ini) & (v["clave"] == "")]
            if len(ya):
                continue
            per = Periodo(ini, fin, tipo, etq)
            res.agregar(ind, terr, per, float(g["valor"].sum()), calidad="buena",
                        nota="Suma de: " + ", ".join(sorted(x.split("=", 1)[1] for x in g["clave"])) + ".")

    # 7. Totales anuales de series mensuales (12 meses publicados, sin total de la fuente).
    #    Los saldos no se suman: su valor anual es el de diciembre (7b).
    anuales = v[(v["tipo"] == "anio")][["ind", "terr", "ini", "clave"]]
    existentes = {(r.ind, r.terr, r.ini.year, r.clave) for r in anuales.itertuples()}
    m = v[(v["ind"].isin(mensuales_suma)) & ~v["ind"].isin(SALDOS) & (v["tipo"] == "mes") & v["valor"].notna()].copy()
    if len(m):
        m["anio"] = m["ini"].map(lambda d: d.year)
        for (ind, terr, anio, clave), g in m.groupby(["ind", "terr", "anio", "clave"]):
            if (ind, terr, anio, clave) in existentes or g["ini"].nunique() != 12:
                continue
            desag = g["desag"].iloc[0] or {}
            res.agregar(ind, terr, Periodo.anio(int(anio)), float(g["valor"].sum()), desag=desag,
                        calidad="aceptable" if (g["calidad"] == "aceptable").any() else "buena",
                        nota="Suma de los 12 meses publicados (cargados en archivos distintos).")

    # 7b. Saldos: el valor anual es el del último periodo del año (diciembre o el 4.º trimestre).
    s = v[v["ind"].isin(SALDOS) & v["tipo"].isin(["mes", "trimestre"]) & v["valor"].notna()].copy()
    if len(s):
        s["anio"] = s["fin"].map(lambda d: d.year)
        cierre = s[s["fin"].map(lambda d: d.month == 12 and d.day == 31)]
        for r in cierre.itertuples():
            if (r.ind, r.terr, r.anio, r.clave) in existentes:
                continue
            etiqueta = "diciembre" if r.tipo == "mes" else "el cuarto trimestre"
            res.agregar(r.ind, r.terr, Periodo.anio(int(r.anio)), float(r.valor), desag=r.desag or {},
                        calidad=r.calidad if r.calidad in ("buena", "aceptable", "baja") else "buena",
                        nota=f"Saldo al cierre del año (valor de {etiqueta}); no es una suma de meses.")

    # 8. Totales anuales de series trimestrales que se suman (4 trimestres publicados).
    trimestrales_suma = [c for c, (a, p) in meta.items() if a == "suma" and p.lower().startswith("trimestral")
                         and c not in SALDOS]
    t = v[v["ind"].isin(trimestrales_suma) & (v["tipo"] == "trimestre") & v["valor"].notna()].copy()
    if len(t):
        t["anio"] = t["ini"].map(lambda d: d.year)
        partes_anuales: dict = defaultdict(list)   # (ind, terr, año) → [(valor, calidad)] de las partes de TOTAL_DESDE_DESAG
        for (ind, terr, anio, clave), g in t.groupby(["ind", "terr", "anio", "clave"]):
            if (ind, terr, anio, clave) in existentes or g["ini"].nunique() != 4:
                continue
            cal = "aceptable" if (g["calidad"] == "aceptable").any() else "buena"
            res.agregar(ind, terr, Periodo.anio(int(anio)), float(g["valor"].sum()), desag=g["desag"].iloc[0] or {},
                        calidad=cal, nota="Suma de los 4 trimestres publicados.")
            dim = TOTAL_DESDE_DESAG.get(ind)
            if dim and re.fullmatch(rf"{dim}=[^|]+", clave):
                partes_anuales[(ind, terr, anio)].append((float(g["valor"].sum()), cal))
        # El total anual de una serie que solo se publica por partes (mipymes + artesanos):
        # la suma de las partes anuales de arriba (el paso 6 solo ve lo ya publicado).
        for (ind, terr, anio), partes in partes_anuales.items():
            dim = TOTAL_DESDE_DESAG[ind]
            todas = t[(t["ind"] == ind) & (t["terr"] == terr) & (t["anio"] == anio)
                      & t["clave"].str.fullmatch(rf"{dim}=[^|]+")]["clave"].nunique()
            if (ind, terr, anio, "") in existentes or len(partes) != todas:
                continue  # alguna parte no tiene los 4 trimestres: el total quedaría corto
            res.agregar(ind, terr, Periodo.anio(int(anio)), sum(x for x, _ in partes),
                        calidad="aceptable" if any(c == "aceptable" for _, c in partes) else "buena",
                        nota=f"Suma de los 4 trimestres publicados de: {TOTAL_DESDE_DESAG[ind]} ({len(partes)} partes).")
    res.filas_leidas = res.filas_validas = len(v)
    return res


def ejecutar(cx) -> dict:
    """Recalcula y publica los derivados. Devuelve un resumen."""
    from .db import guardar_resultado
    with cx.cursor() as cur:
        res = calcular(cur)
        from .catalogo import catalogo_basico
        res.cerrar(catalogo_basico())
        res.incidencias = [i for i in res.incidencias if i.regla != "sin_valores"]
        firma = hashlib.sha256(json.dumps(sorted((str(k), v.valor) for k, v in res.valores.items()),
                                          default=str).encode()).hexdigest()
        cur.execute("""SELECT id, sha256 FROM obs_cargas WHERE fuente_codigo=%s AND estado='publicada'
                       ORDER BY publicada_en DESC LIMIT 1""", (FUENTE,))
        previa = cur.fetchone()
        if previa and previa[1] == firma:
            cur.execute("UPDATE obs_cargas SET procesada_en = now() WHERE id = %s", (previa[0],))
            cx.commit()
            return {"cambios": False, "valores": len(res.valores)}
        cur.execute("""INSERT INTO obs_cargas (fuente_codigo, archivo_nombre, archivo_ruta, sha256, bytes, estado,
                         subida_por_nombre) VALUES (%s, %s, '', %s, 0, 'procesando', 'Observatorio') RETURNING id""",
                    (FUENTE, f"derivados-{date.today().isoformat()}", firma))
        carga = cur.fetchone()[0]
    cx.commit()
    guardar_resultado(cx, carga, res, FUENTE)
    with cx.cursor() as cur:
        cur.execute("""UPDATE obs_cargas SET estado='retirada', retirada_en=now(), observacion='Reemplazada por un recálculo de derivados'
                       WHERE fuente_codigo=%s AND estado='publicada'""", (FUENTE,))
        cur.execute("""UPDATE obs_cargas SET estado='publicada', publicada_en=now(), publicada_por_nombre='Observatorio (automático)'
                       WHERE id=%s""", (carga,))
    cx.commit()
    return {"cambios": True, "valores": len(res.valores), "carga": str(carga)}


def pendientes(cx) -> bool:
    """¿Hay publicaciones o retiros posteriores al último cálculo de derivados?"""
    with cx.cursor() as cur:
        cur.execute("""SELECT
              (SELECT max(GREATEST(publicada_en, retirada_en)) FROM obs_cargas
                 WHERE fuente_codigo IS DISTINCT FROM %s AND estado IN ('publicada', 'retirada')),
              (SELECT max(GREATEST(publicada_en, procesada_en)) FROM obs_cargas WHERE fuente_codigo = %s AND estado = 'publicada')""",
                    (FUENTE, FUENTE))
        ultima_fuente, ultimo_derivado = cur.fetchone()
    cx.commit()
    return ultima_fuente is not None and (ultimo_derivado is None or ultima_fuente > ultimo_derivado)
