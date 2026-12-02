"""Muestra columnas y primeras filas de un archivo con el lector del ETL."""
import sys
sys.path.insert(0, __file__.rsplit("/scripts/", 1)[0])
from observatorio_etl.lectura import hojas, leer  # noqa: E402

ruta = sys.argv[1]
n = int(sys.argv[2]) if len(sys.argv) > 2 else 3
if ruta.lower().endswith((".xls", ".xlsx", ".ods")):
    hs = hojas(ruta)
    print("HOJAS:", hs)
else:
    hs = [None]
for h in hs[:6]:
    try:
        t = leer(ruta, hoja=h) if h is not None else leer(ruta)
    except Exception as e:
        print("ERR", h, e); continue
    df = t.df
    print(f"== {h} filas={len(df)} cols={len(df.columns)}")
    print("   ", [c[:40] for c in df.columns[:40]])
    for _, r in df.head(n).iterrows():
        print("   ", {k[:25]: str(v)[:40] for k, v in list(r.items())[:30]})
