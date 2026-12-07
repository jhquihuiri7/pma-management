"""Pruebas de las piezas comunes del ETL (no necesitan base de datos ni archivos reales)."""
from datetime import date

import pandas as pd

from observatorio_etl import territorio as T
from observatorio_etl.adaptadores import detectar, es_documentacion
from observatorio_etl.adaptadores.plantilla import periodo_desde_texto, territorio_desde_texto
from observatorio_etl.catalogo import catalogo_basico
from observatorio_etl.periodos import Periodo, a_fecha
from observatorio_etl.resultado import Resultado, colas_atipicas, emitir, emitir_razon, meses_parciales
from observatorio_etl.texto import a_numero, norm


def test_numeros_de_cualquier_fuente():
    s = a_numero(pd.Series(["51067,9000", "1.234.567,89", "1,234,567.89", "$ 5.603.521,60", "12%", "", "-", "abc"]))
    assert s.tolist()[:5] == [51067.9, 1234567.89, 1234567.89, 5603521.6, 12.0]
    assert s[5:].isna().all()


def test_fechas_imposibles_no_rompen():
    f = a_fecha(pd.Series(["2025-03-06", "3025-03-06 00:00:00", "06/03/2025", "31/02/2024", "45000", "5-7-24"]))
    assert f[0] == pd.Timestamp("2025-03-06")
    assert pd.isna(f[1]) and pd.isna(f[3])
    assert f[2] == pd.Timestamp("2025-03-06")
    assert f[4] == pd.Timestamp("2023-03-15")


def test_homonimos_fuera_de_galapagos():
    # Santa Cruz y San Cristóbal existen en otras provincias: sin provincia 20 no son Galápagos.
    assert T.resolver("EL ORO", "SANTA CRUZ").estado == "fuera"
    assert T.resolver(None, "SANTA CRUZ").estado == "sin_dato"
    assert T.resolver("GALAPAGOS", "GUAYAQUIL").estado == "incoherente"
    assert T.resolver("20", "2003").canton == "2003"
    assert T.resolver("GALÁPAGOS", "SANTA CRUZ", "BELLA VISTA").parroquia == "200351"
    assert T.resolver("GALAPAGOS", None, "ISLA SANTA MARIA (FLOREANA) (CAB. EN PUERTO VELASCO IBARRA)").parroquia == "200152"
    assert T.componer_dpa("20", "3", "50") == ("2003", "200350")
    assert T.componer_dpa("20", "03", "52") == ("2003", "200352")


def test_periodos():
    assert Periodo.anio_lectivo(2024).etiqueta == "2024-2025"
    assert periodo_desde_texto("2024-T2") == Periodo.trimestre(2024, 2)
    assert periodo_desde_texto("Censo 2022") == Periodo.censo(2022)
    assert periodo_desde_texto("2024-03") == Periodo.mes(2024, 3)
    assert periodo_desde_texto("2024-2025") == Periodo.anio_lectivo(2024)
    assert territorio_desde_texto("Puerto Ayora") == "200350"
    assert territorio_desde_texto("ISL-SCZ") == "ISL-SCZ"


def _df_mensual(meses, n=30):
    filas = []
    for anio, mes in meses:
        filas += [{"_periodo": Periodo.mes(anio, mes), "_canton": "2003", "_parroquia": "200350", "x": "a"}] * n
    return pd.DataFrame(filas)


def test_total_anual_solo_con_doce_meses():
    res = Resultado("prueba")
    emitir(res, _df_mensual([(2024, m) for m in range(1, 13)] + [(2025, 1), (2025, 2)]), "TUR-02", anual=True)
    anuales = {v.periodo.etiqueta for v in res.valores.values() if v.periodo.tipo == "anio"}
    assert anuales == {"2024"}  # 2025 incompleto: no se emite (no pisa el dato verdadero al versionar)


def test_supresion_y_pocos_casos():
    res = Resultado("prueba")
    df = pd.DataFrame([{"_periodo": Periodo.anio(2024), "_canton": "2002", "sexo": "Mujer"}] * 3)
    emitir(res, df, "SEG-02", desags=["sexo"])
    base = pd.DataFrame([{"_periodo": Periodo.anio(2024), "_canton": "2003", "n": 1, "d": 1}] * 10)
    emitir_razon(res, base, "POB-05", "n", "d", niveles=["canton"])
    res.cerrar(catalogo_basico())
    canton = [v for v in res.valores.values() if v.indicador == "SEG-02" and v.territorio == "2002"]
    assert all(v.calidad == "suprimido" and v.valor is None for v in canton)
    prov = [v for v in res.valores.values() if v.indicador == "SEG-02" and v.territorio == "20" and not v.desag]
    assert prov[0].valor == 3  # el total provincial sin desagregar no se suprime
    razon = [v for v in res.valores.values() if v.indicador == "POB-05"][0]
    assert razon.calidad == "baja" and razon.n_casos == 10


def test_celda_suprimida_no_deja_ninguna_cifra():
    # POB-05 es sensible: 2 casos (el denominador, sin columna de casos) en un cantón
    # se suprimen y no debe quedar ni el número de casos ni el denominador.
    res = Resultado("prueba")
    base = pd.DataFrame([{"_periodo": Periodo.anio(2024), "_canton": "2001", "n": 1, "d": 1}] * 2)
    emitir_razon(res, base, "POB-05", "n", "d", niveles=["canton"])
    res.cerrar(catalogo_basico())
    v = [v for v in res.valores.values() if v.indicador == "POB-05" and v.territorio == "2001"][0]
    assert v.calidad == "suprimido"
    assert (v.valor, v.numerador, v.denominador, v.n_casos) == (None, None, None, None)


def test_meses_parciales_y_colas():
    f = pd.Series(pd.to_datetime(["2025-01-01", "2025-03-10", "2025-05-20"]))
    p = meses_parciales(f)
    assert Periodo.mes(2025, 5) in p and Periodo.mes(2025, 1) not in p
    fechas = pd.Series(pd.to_datetime(["2024-01-15"] * 500 + ["2024-02-15"] * 500 + ["2024-03-15"] * 500
                                      + ["2024-04-15"] * 500 + ["2026-01-12"] * 2))
    assert colas_atipicas(fechas).sum() == 2


def test_deteccion_y_documentacion():
    assert detectar("SRI/sri_ventas_2024.csv").codigo == "sri_ventas"
    assert detectar("CGREG/REGISTRO_TCT_2024_2025.xlsx").codigo == "cgreg_tct"
    assert detectar("EDUCACION/2_MINEDUC_RegistrosAdministrativos_2024-2025Inicio.csv").codigo == "mineduc_inicio"
    assert detectar("SRI/SRI_Diccionario_Recaudacion.xlsx") is None
    assert es_documentacion("x/abg_vacunacionperros_dd_2025febrero.ods")
    assert es_documentacion("SRI/SRI_Recaudacion_PM.xlsx")  # ficha de metadatos
    assert not es_documentacion("MDI/mdi_detenidosaprehendidos_pm_2019_2025.xlsx")  # «_pm_» con datos
    assert detectar("PRESIDENCIA/vivienda.xlsx").codigo == "snp_vivienda"
    assert norm("  Galápagos  ") == "GALAPAGOS"
