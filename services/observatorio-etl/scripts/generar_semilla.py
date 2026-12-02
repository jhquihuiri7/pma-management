"""Genera apps/api/src/db/migrations/0051_observatorio_catalogo.sql desde el código
del ETL (territorios, equivalencias, temáticas, indicadores, fuentes).

    python scripts/generar_semilla.py > ../../apps/api/src/db/migrations/0051_observatorio_catalogo.sql

El ETL vuelve a sincronizar territorios, temáticas y fuentes al arrancar; los
indicadores solo se insertan si no existen (sus fichas se editan desde la web).
"""
import sys

sys.path.insert(0, __file__.rsplit("/scripts/", 1)[0])
from observatorio_etl import territorio as T  # noqa: E402
from observatorio_etl.adaptadores import REGISTRO  # noqa: E402
from observatorio_etl.catalogo import INDICADORES, TEMATICAS  # noqa: E402
from observatorio_etl.sincronizar import EQUIVALENCIAS, FUENTES_EXTRA  # noqa: E402


def q(v):
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return repr(v)
    if isinstance(v, list):
        return "ARRAY[" + ", ".join(q(x) for x in v) + "]::text[]" if v else "'{}'::text[]"
    return "'" + str(v).replace("'", "''") + "'"


out = ["-- Catálogo inicial del Observatorio Territorial de Galápagos.",
       "-- Generado por services/observatorio-etl/scripts/generar_semilla.py: no editar a mano.",
       "-- Es idempotente: ON CONFLICT actualiza territorios, temáticas y fuentes, y deja",
       "-- intactas las fichas de indicadores que un administrador ya haya editado."]


def bloque(sql):
    out.append(sql.strip() + "\n--> statement-breakpoint")


filas = T.filas_territorio()
vals = ",\n".join(f"  ({q(f['codigo'])}, {q(f['nivel'])}, {q(f['nombre'])}, {q(f['padre'])}, {q(f['dpa'])}, "
                  f"{q(f.get('lat'))}, {q(f.get('lon'))}, {q(f['orden'])})" for f in filas)
bloque(f'''INSERT INTO "obs_territorios" ("codigo", "nivel", "nombre", "padre", "dpa", "lat", "lon", "orden") VALUES
{vals}
ON CONFLICT ("codigo") DO UPDATE SET "nivel" = EXCLUDED."nivel", "nombre" = EXCLUDED."nombre", "padre" = EXCLUDED."padre",
  "dpa" = EXCLUDED."dpa", "lat" = EXCLUDED."lat", "lon" = EXCLUDED."lon", "orden" = EXCLUDED."orden";''')

vals = ",\n".join(f"  ({q(t)}, {q(o)}, {q(d)}, {q(n)})" for t, o, d, n in EQUIVALENCIAS)
bloque(f'''INSERT INTO "obs_equivalencias" ("tipo", "codigo_origen", "territorio_codigo", "nota") VALUES
{vals}
ON CONFLICT ("tipo", "codigo_origen") DO UPDATE SET "territorio_codigo" = EXCLUDED."territorio_codigo", "nota" = EXCLUDED."nota";''')

vals = ",\n".join(f"  ({q(c)}, {q(e)}, {q(n)}, {q(d)}, {i})" for i, (c, e, n, d) in enumerate(TEMATICAS))
bloque(f'''INSERT INTO "obs_tematicas" ("codigo", "eje", "nombre", "descripcion", "orden") VALUES
{vals}
ON CONFLICT ("codigo") DO UPDATE SET "eje" = EXCLUDED."eje", "nombre" = EXCLUDED."nombre",
  "descripcion" = EXCLUDED."descripcion", "orden" = EXCLUDED."orden";''')

fuentes = [(f.codigo, f.institucion, f.nombre, f.descripcion, f.url, f.periodicidad, f.patron, f.indicadores, f.orden)
           for f in REGISTRO.values()] + FUENTES_EXTRA
vals = ",\n".join(f"  ({', '.join(q(x) for x in f)})" for f in fuentes)
bloque(f'''INSERT INTO "obs_fuentes" ("codigo", "institucion", "nombre", "descripcion", "url", "periodicidad", "patron_archivo",
  "indicadores", "orden") VALUES
{vals}
ON CONFLICT ("codigo") DO UPDATE SET "institucion" = EXCLUDED."institucion", "nombre" = EXCLUDED."nombre",
  "descripcion" = EXCLUDED."descripcion", "url" = EXCLUDED."url", "periodicidad" = EXCLUDED."periodicidad",
  "patron_archivo" = EXCLUDED."patron_archivo", "indicadores" = EXCLUDED."indicadores", "orden" = EXCLUDED."orden";''')

cols = ["codigo", "tematica_codigo", "nombre", "definicion", "formula", "unidad", "decimales", "sentido", "agregacion",
        "periodicidad", "nivel_minimo", "fuente_texto", "ods", "fase", "tipo", "sensible", "notas_calidad", "orden"]
vals = []
for i, ind in enumerate(INDICADORES):
    vals.append("  (" + ", ".join(q(x) for x in [
        ind["codigo"], ind["tematica"], ind["nombre"], ind.get("definicion", ""), ind.get("formula", ""), ind["unidad"],
        ind.get("decimales", 0), ind.get("sentido", "neutro"), ind.get("agregacion", "suma"), ind["periodicidad"],
        ind["nivel"], ind.get("fuente", ""), ind.get("ods", []), ind["fase"], ind.get("tipo", "principal"),
        ind.get("sensible", False), ind.get("notas", ""), i]) + ")")
bloque(f'''INSERT INTO "obs_indicadores" ({", ".join(f'"{c}"' for c in cols)}) VALUES
{",{}".format(chr(10)).join(vals)}
ON CONFLICT ("codigo") DO NOTHING;''')

pares = [(i["codigo"], p) for i in INDICADORES for p in i.get("pg", [])]
vals = ",\n".join(f"  ({q(a)}, {q(b)})" for a, b in pares)
bloque(f'''-- Solo se vinculan las políticas que existan en el catálogo del Plan Galápagos 2030.
INSERT INTO "obs_indicador_pg2030" ("indicador_codigo", "politica_codigo")
SELECT v.indicador, v.politica FROM (VALUES
{vals}
) AS v(indicador, politica)
WHERE EXISTS (SELECT 1 FROM "pg2030_politicas" p WHERE p."codigo" = v.politica)
ON CONFLICT DO NOTHING;''')
out[-1] = out[-1].replace("\n--> statement-breakpoint", "")
print("\n".join(out))
