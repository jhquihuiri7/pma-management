"""Adaptadores contra archivos pequeños sintéticos con los mismos encabezados que las bases reales."""
from pathlib import Path

from observatorio_etl.motor import procesar_archivo


def _csv(tmp_path: Path, nombre: str, texto: str, sep: str = ";") -> str:
    p = tmp_path / nombre
    p.write_text(texto.replace(";", sep), encoding="utf-8")
    return str(p)


def test_sri_ventas_filtra_homonimos_y_suma(tmp_path):
    ruta = _csv(tmp_path, "sri_ventas_2023.csv",
                "AÑO;MES;CODIGO_SECTOR_N1;PROVINCIA;CANTON;VENTAS_NETAS_TARIFA_12;VENTAS_NETAS_TARIFA_0;EXPORTACIONES;TOTAL_VENTAS\n"
                + "".join(f"2023;{m};I;GALAPAGOS;SANTA CRUZ;100,5;50;0;150,5\n" for m in range(1, 13))
                + "2023;1;G;EL ORO;SANTA CRUZ;999;0;0;999\n", sep="|")
    res = procesar_archivo(ruta)
    assert res.fuente == "sri_ventas"
    anual = [v for v in res.valores.values() if v.indicador == "ECO-01" and v.territorio == "2003" and v.periodo.tipo == "anio" and not v.desag]
    assert anual[0].valor == 150.5 * 12


def test_ecu911_por_parroquia(tmp_path):
    filas = "Fecha;provincia;Canton;Cod_Parroquia;Parroquia;Servicio;Subtipo\n"
    filas += "1/2/2026;GALAPAGOS;SANTA CRUZ;200350;PUERTO AYORA;Seguridad Ciudadana;Robo\n" * 30
    filas += "2/2/2026;MANABI;MANTA;130850;MANTA;Seguridad Ciudadana;Robo\n"
    res = procesar_archivo(_csv(tmp_path, "incidentes_febrero_2026.csv", filas))
    par = [v for v in res.valores.values() if v.indicador == "RIE-01" and v.territorio == "200350" and not v.desag]
    assert par[0].valor == 30


def test_plantilla_valida_y_rechaza(tmp_path):
    ruta = _csv(tmp_path, "plantilla_observatorio.csv",
                "indicador,territorio,periodo,valor,numerador,denominador\n"
                "AGU-01,2003,2025-01,100,,\n"
                "ENE-01,ISL-SCR,2025-01,,25,100\n"
                "XXX-99,2003,2025,1,,\n"
                "VIV-01,2003,Censo 2022,140,,\n", sep=",")
    res = procesar_archivo(ruta, "plantilla_estandar")
    reglas = {i.regla for i in res.incidencias}
    assert "indicador_desconocido" in reglas and "porcentaje_fuera_rango" in reglas
    ene = [v for v in res.valores.values() if v.indicador == "ENE-01"][0]
    assert ene.valor == 25.0
