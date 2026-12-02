"""Prueba un adaptador sobre un archivo real sin base de datos.

    python scripts/probar.py "/ruta/al/archivo.xlsx" [codigo_fuente]
"""
import sys
import time
from collections import Counter

sys.path.insert(0, __file__.rsplit("/scripts/", 1)[0])
from observatorio_etl.motor import procesar_archivo  # noqa: E402

ruta = sys.argv[1]
fuente = sys.argv[2] if len(sys.argv) > 2 else None
t = time.time()
res = procesar_archivo(ruta, fuente)
print(f"fuente={res.fuente} filas_leidas={res.filas_leidas} validas={res.filas_validas} "
      f"descartadas={res.filas_descartadas} valores={len(res.valores)} t={time.time()-t:.1f}s esquema={res.version_esquema}")
for i in res.incidencias:
    print(f"  [{i.severidad}] {i.regla}: {i.mensaje[:220]} (filas={i.filas}) {str(i.ejemplos)[:200] if i.ejemplos else ''}")
print("  por indicador:", dict(Counter(v.indicador for v in res.valores.values())))
print("  calidad:", dict(Counter(v.calidad for v in res.valores.values())))
tot = [v for v in res.valores.values() if not v.desag]
tot.sort(key=lambda v: (v.indicador, v.territorio, v.periodo.inicio))
vistos = Counter()
for v in tot:
    k = (v.indicador, v.territorio, v.periodo.tipo)
    vistos[k] += 1
    if vistos[k] <= 3 or v.periodo.tipo in ("anio", "censo", "corte", "anio_lectivo"):
        print(f"   {v.indicador} {v.territorio} {v.periodo.etiqueta}: {v.valor} n={v.n_casos} num={v.numerador} den={v.denominador} {v.calidad} {v.nota or ''}"[:200])
