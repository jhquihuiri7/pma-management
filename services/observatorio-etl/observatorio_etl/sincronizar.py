"""Catálogo que el ETL mantiene sincronizado en la base al arrancar."""
from __future__ import annotations

from . import territorio as T

# (tipo, código de origen normalizado, territorio, nota)
EQUIVALENCIAS = [
    ("sri_canton", "42001", "2001", "Código de cantón del SRI (vehículos)"),
    ("sri_canton", "42002", "2002", "Código de cantón del SRI (vehículos)"),
    ("sri_canton", "42003", "2003", "Código de cantón del SRI (vehículos)"),
    ("capitania", "CAPBAQ", "ISL-SCR", "Capitanía de Puerto Baquerizo Moreno"),
    ("capitania", "CAPAYO", "ISL-SCZ", "Capitanía de Puerto Ayora"),
    ("capitania", "CAPVIL", "ISL-ISA", "Capitanía de Puerto Villamil"),
    ("capitania", "CAPSEY", "ISL-BAL", "Capitanía de Puerto Seymour (Baltra)"),
    ("dpng_puerto", "BALTRA", "ISL-BAL", "Aeropuerto Seymour (Baltra)"),
    ("dpng_puerto", "SAN CRISTOBAL", "ISL-SCR", "Aeropuerto de San Cristóbal"),
    ("dpng_puerto", "ISABELA", "ISL-ISA", "Aeródromo de Isabela"),
    ("abg_lugar", "BAHIA NAUFRAGIO", "ISL-SCR", "Puerto de San Cristóbal"),
    ("abg_lugar", "BAHIA TIJERETAS", "ISL-SCR", "Fondeadero en San Cristóbal"),
    ("abg_lugar", "BAHIA ACADEMIA", "ISL-SCZ", "Puerto Ayora"),
    ("abg_lugar", "PUERTO SEYMOUR", "ISL-BAL", "Muelle de Baltra"),
    ("inocar_mareografo", "SANTA_CRUZ", "PTO-SCZ", "Mareógrafo de Santa Cruz"),
    ("inocar_mareografo", "BALTRA", "PTO-BAL", "Mareógrafo de Baltra"),
]

# Fuentes que no son un adaptador de archivo.
FUENTES_EXTRA = [
    ("obs_derivados", "Observatorio", "Indicadores derivados", "Tasas y totales calculados por el observatorio a partir "
     "de los valores publicados (natalidad, mortalidad, homicidios por 100.000, visitantes por residente, totales anuales…).",
     None, "Automática", "", ["POB-03", "POB-04", "POB-06", "SAL-03", "SAL-07", "TUR-03", "RIE-02", "SEG-01", "AMB-02"], 900),
    ("sigtar_pg2030", "CGREG", "Seguimiento del Plan Galápagos 2030 (SIGTAR)", "Avance calculado en vivo desde el módulo "
     "PG2030 del SIGTAR.", None, "Continua", "", ["GOB-06"], 901),
]


def sincronizar(cur) -> None:
    """Upsert de territorios, equivalencias, temáticas y fuentes; inserta indicadores nuevos."""
    from .adaptadores import REGISTRO
    from .catalogo import INDICADORES, TEMATICAS
    for f in T.filas_territorio():
        cur.execute("""INSERT INTO obs_territorios (codigo, nivel, nombre, padre, dpa, lat, lon, orden)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
            ON CONFLICT (codigo) DO UPDATE SET nivel=EXCLUDED.nivel, nombre=EXCLUDED.nombre, padre=EXCLUDED.padre,
              dpa=EXCLUDED.dpa, lat=EXCLUDED.lat, lon=EXCLUDED.lon, orden=EXCLUDED.orden""",
                    (f["codigo"], f["nivel"], f["nombre"], f["padre"], f["dpa"], f.get("lat"), f.get("lon"), f["orden"]))
    for t, o, d, n in EQUIVALENCIAS:
        cur.execute("""INSERT INTO obs_equivalencias (tipo, codigo_origen, territorio_codigo, nota) VALUES (%s,%s,%s,%s)
            ON CONFLICT (tipo, codigo_origen) DO UPDATE SET territorio_codigo=EXCLUDED.territorio_codigo, nota=EXCLUDED.nota""",
                    (t, o, d, n))
    for i, (c, e, n, d) in enumerate(TEMATICAS):
        cur.execute("""INSERT INTO obs_tematicas (codigo, eje, nombre, descripcion, orden) VALUES (%s,%s,%s,%s,%s)
            ON CONFLICT (codigo) DO UPDATE SET eje=EXCLUDED.eje, nombre=EXCLUDED.nombre, descripcion=EXCLUDED.descripcion,
              orden=EXCLUDED.orden""", (c, e, n, d, i))
    filas = [(f.codigo, f.institucion, f.nombre, f.descripcion, f.url, f.periodicidad, f.patron, f.indicadores, f.orden)
             for f in REGISTRO.values()] + FUENTES_EXTRA
    for f in filas:
        cur.execute("""INSERT INTO obs_fuentes (codigo, institucion, nombre, descripcion, url, periodicidad, patron_archivo,
              indicadores, orden) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
            ON CONFLICT (codigo) DO UPDATE SET institucion=EXCLUDED.institucion, nombre=EXCLUDED.nombre,
              descripcion=EXCLUDED.descripcion, url=EXCLUDED.url, periodicidad=EXCLUDED.periodicidad,
              patron_archivo=EXCLUDED.patron_archivo, indicadores=EXCLUDED.indicadores, orden=EXCLUDED.orden""", f)
    for i, ind in enumerate(INDICADORES):
        cur.execute("""INSERT INTO obs_indicadores (codigo, tematica_codigo, nombre, definicion, formula, unidad, decimales,
              sentido, agregacion, periodicidad, nivel_minimo, fuente_texto, ods, fase, tipo, sensible, notas_calidad, orden)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (codigo) DO NOTHING""",
                    (ind["codigo"], ind["tematica"], ind["nombre"], ind.get("definicion", ""), ind.get("formula", ""),
                     ind["unidad"], ind.get("decimales", 0), ind.get("sentido", "neutro"), ind.get("agregacion", "suma"),
                     ind["periodicidad"], ind["nivel"], ind.get("fuente", ""), ind.get("ods", []), ind["fase"],
                     ind.get("tipo", "principal"), ind.get("sensible", False), ind.get("notas", ""), i))
        for p in ind.get("pg", []):
            cur.execute("""INSERT INTO obs_indicador_pg2030 (indicador_codigo, politica_codigo)
                SELECT %s, %s WHERE EXISTS (SELECT 1 FROM pg2030_politicas WHERE codigo=%s) ON CONFLICT DO NOTHING""",
                        (ind["codigo"], p, p))
