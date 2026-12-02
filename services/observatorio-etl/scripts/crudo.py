"""Muestra las primeras filas crudas de una hoja (sin detectar encabezado)."""
import sys
from python_calamine import CalamineWorkbook
ruta, hoja = sys.argv[1], sys.argv[2]
n = int(sys.argv[3]) if len(sys.argv) > 3 else 15
filtro = sys.argv[4] if len(sys.argv) > 4 else None
wb = CalamineWorkbook.from_path(ruta)
filas = wb.get_sheet_by_name(hoja).to_python()
print(f"## {hoja} filas={len(filas)}")
for i, f in enumerate(filas):
    txt = " | ".join(str(c)[:22] for c in f[:16] if str(c) != "")
    if i < n or (filtro and filtro.upper() in txt.upper()):
        print(f"{i:4d}: {txt[:400]}")
