"""Proceso aislado de cada carga y lectura solo del encabezado (sin base de datos)."""
import signal

import pandas as pd
import pytest

from observatorio_etl.cola import mensaje_salida
from observatorio_etl.lectura import columnas, leer_csv
from observatorio_etl.motor import _parece_plantilla


def test_mensajes_de_salida_del_proceso_hijo():
    # SIGKILL es lo que manda el kernel cuando el contenedor pasa su mem_limit.
    assert "más memoria" in mensaje_salida(-signal.SIGKILL)
    assert "código 1" in mensaje_salida(1)


def test_columnas_lee_solo_el_encabezado_de_un_csv(tmp_path):
    ruta = tmp_path / "grande.csv"
    with open(ruta, "w", encoding="utf-8") as f:
        f.write("indicador;territorio;periodo;valor\n")
        f.writelines(f"AGU-01;2003;2025-01;{i}\n" for i in range(200))
        # Una comilla sin cerrar en la fila 201: leer el archivo entero falla; mirar
        # el encabezado no debe llegar hasta ahí.
        f.write('AGU-01;2003;"2025-02;1\n')
        f.writelines(f"AGU-01;2003;2025-03;{i}\n" for i in range(50))
    with pytest.raises(Exception):
        leer_csv(str(ruta))
    assert columnas(str(ruta), esperadas=["indicador", "territorio", "periodo"]) == \
        ["indicador", "territorio", "periodo", "valor"]


def test_columnas_de_un_excel_con_titulo(tmp_path):
    ruta = tmp_path / "plantilla.xlsx"
    filas = [["Observatorio", None, None], [None, None, None], ["INDICADOR", "TERRITORIO", "PERIODO"]]
    filas += [["AGU-01", "2003", f"2025-{m:02d}"] for m in range(1, 13)]
    pd.DataFrame(filas).to_excel(ruta, header=False, index=False)
    assert columnas(str(ruta), esperadas=["indicador", "territorio", "periodo"]) == ["INDICADOR", "TERRITORIO", "PERIODO"]


def test_parece_plantilla_mira_el_encabezado(tmp_path):
    si = tmp_path / "datos_gad.csv"
    si.write_text("indicador,territorio,periodo,valor\nAGU-01,2003,2025-01,10\n", encoding="utf-8")
    no = tmp_path / "otro.csv"
    no.write_text("fecha,monto\n2025-01-01,10\n", encoding="utf-8")
    assert _parece_plantilla(str(si))
    assert not _parece_plantilla(str(no))
