"""Indicadores que no tenían datos en el portal (2026-12): siniestros y emergencias marítimas
del ECU 911, personal de salud del RAS, agua y residuos de los GAD municipales, energía de ARCONEL. Datos sintéticos."""
from pathlib import Path

from observatorio_etl import territorio as T
from observatorio_etl.motor import procesar_archivo
from observatorio_etl.periodos import Periodo


def _csv(tmp_path: Path, nombre: str, texto: str) -> str:
    p = tmp_path / nombre
    p.write_text(texto, encoding="utf-8")
    return str(p)


def _valor(res, indicador, territorio, periodo, desag=None):
    for v in res.valores.values():
        if v.indicador == indicador and v.territorio == territorio and v.periodo == periodo \
                and (v.desag or {}) == (desag or {}):
            return v
    return None


def test_ecu911_siniestros_y_emergencias_maritimas(tmp_path):
    cab = "Fecha;provincia;Canton;Cod_Parroquia;Parroquia;Servicio;Subtipo\n"
    sc = "GALAPAGOS;SAN CRISTOBAL;200150;PUERTO BAQUERIZO MORENO"
    filas = (f"3/8/2022;{sc};Tránsito y Movilidad;Accidente de tránsito con heridos\n" * 2
             + f"4/8/2022;{sc};Gestión Sanitaria;Atropello /Arrollamiento\n"
             + f"5/8/2022;{sc};Tránsito y Movilidad;Vehículo mal estacionado\n"          # no es siniestro
             + f"6/8/2022;{sc};Servicio Militar;Espacios acuáticos\n" * 3
             + f"7/8/2022;{sc};Servicio Militar;Otros control de embarcaciones marítimas\n"  # control: no cuenta
             + f"8/8/2022;{sc};Servicio Militar;Búsqueda, rescate y/o recuperación de personas en espacios acuáticos\n"
             + "9/9/2022;PICHINCHA;QUITO;170150;QUITO;Tránsito y Movilidad;Choque con heridos\n")  # septiembre: 0 en Galápagos
    res = procesar_archivo(_csv(tmp_path, "incidentes_agosto_2022.csv", cab + filas))
    ago, sep = Periodo.mes(2022, 8), Periodo.mes(2022, 9)
    assert _valor(res, "SEG-05", T.PROVINCIA, ago).valor == 3
    assert _valor(res, "SEG-05", T.PROVINCIA, ago, {"gravedad": "Con heridos"}).valor == 2
    assert _valor(res, "SEG-05", T.PROVINCIA, sep).valor == 0
    assert _valor(res, "SEG-06", T.PROVINCIA, ago).valor == 4
    assert _valor(res, "SEG-06", T.PROVINCIA, ago).calidad == "aceptable"


def test_ras_medicos_y_enfermeras_por_canton(tmp_path):
    cab = "secuencial,prov_ubi,cant_ubi,parr_ubi,sector,k1,k2,k211,k216,k999\n"
    filas = ("1,Galápagos,San Cristobal,Puerto Baquerizo Moreno,Público,10,10,6,1,5\n"
             "2,Galápagos,Santa Cruz,Puerto Ayora,Público,7.5,7.5,4,0,5\n"
             "3,Pichincha,Quito,Quito,Público,500,500,300,10,5\n")
    res = procesar_archivo(_csv(tmp_path, "ras_2020.csv", cab + filas))
    assert res.fuente == "inec_ras"
    a = Periodo.anio(2020)
    assert _valor(res, "AUX-PRS", "2001", a).valor == 17
    assert _valor(res, "AUX-PRS", T.PROVINCIA, a).valor == 28.5
    assert _valor(res, "AUX-PRS", T.PROVINCIA, a, {"profesion": "Médicos"}).valor == 17.5


def test_gad_residuos_estima_el_anio_y_no_inventa_ceros(tmp_path):
    cab = "CantonId;NombreCanton;Provin;rgnatu;Pob;MR4522;MR4523;MR453\n"
    filas = ("2001;SAN CRISTOBAL;20;4;100;6;10;16\n"
             "2002;ISABELA;20;4;100;0;0;2\n"          # declara el total sin separarlo
             "2003;SANTA CRUZ;20;4;100;3,5;6,5;10\n"
             "1701;QUITO;17;2;100;900;900;1800\n")
    res = procesar_archivo(_csv(tmp_path, "INEC_GADM_RESIDUOS_2023.csv", cab + filas))
    assert res.fuente == "inec_gad_residuos"
    a = Periodo.anio(2023)
    assert _valor(res, "RES-01", "2001", a).valor == 16 * 365
    assert _valor(res, "RES-01", T.PROVINCIA, a).valor == 28 * 365
    assert _valor(res, "RES-01", "2002", a, {"tipo": "Orgánicos"}) is None
    assert _valor(res, "RES-01", "2002", a, {"tipo": "Sin clasificar"}).valor == 2 * 365
    assert _valor(res, "RES-01", T.PROVINCIA, a, {"tipo": "Orgánicos"}).valor == 9.5 * 365
    assert _valor(res, "RES-01", T.PROVINCIA, a).calidad == "aceptable"


def test_gad_residuos_sin_provincia_si_falta_un_canton(tmp_path):
    cab = "CantonId;NombreCanton;Provin;MR4522;MR4523;MR453\n"
    filas = "2001;SAN CRISTOBAL;20;6;10;16\n2002;ISABELA;20;;;\n2003;SANTA CRUZ;20;3;7;10\n"
    res = procesar_archivo(_csv(tmp_path, "INEC_GADM_RESIDUOS_2020.csv", cab + filas))
    a = Periodo.anio(2020)
    assert _valor(res, "RES-01", "2003", a).valor == 10 * 366
    assert _valor(res, "RES-01", T.PROVINCIA, a) is None


def test_gad_agua_suma_lo_facturado_y_aparta_lo_inverosimil(tmp_path):
    cab = "IDCANTON;NOM_CANTON;Nacional;Prov;regiont;MA541;MA543;MA544;MA545\n"
    filas = ("2001;SAN CRISTOBAL;1;20;4;30;40000;30;\n"        # 30 m³/mes: el consumo de un usuario
             "2002;ISABELA;1;20;4;20;12000;12000;\n"           # estimado = medido: cifra copiada
             "2003;SANTA CRUZ;1;20;4;12;30000;5000;1000\n"
             "1701;QUITO;1;17;2;20;9000000;0;0\n")
    res = procesar_archivo(_csv(tmp_path, "INEC_GADM_AGUA_2023.csv", cab + filas))
    assert res.fuente == "inec_gad_agua"
    a = Periodo.anio(2023)
    assert _valor(res, "AGU-01", "2001", a).valor == 40000 * 12
    assert _valor(res, "AGU-01", "2002", a).valor == 12000 * 12
    assert _valor(res, "AGU-01", "2003", a).valor == 36000 * 12
    assert _valor(res, "AGU-01", T.PROVINCIA, a).valor == 88000 * 12
    assert any(i.regla == "volumen_dudoso" for i in res.incidencias)


def test_gad_agua_fuentes_con_autorizacion_de_caudal(tmp_path):
    cab = "IDCANTON;NOM_CANTON;Nacional;Prov;regiont;MA541;MA543;MA3131;MA31341;MA31342\n"
    filas = ("2001;SAN CRISTOBAL;1;20;4;30;40000;2;;2\n"
             "2002;ISABELA;1;20;4;20;12000;3;1;2\n"
             "2003;SANTA CRUZ;1;20;4;12;30000;1;1;\n")
    res = procesar_archivo(_csv(tmp_path, "INEC_GADM_AGUA_2024.csv", cab + filas))
    a = Periodo.anio(2024)
    assert _valor(res, "AGU-02", "2001", a).valor == 0            # vacío en «sí» con fuentes declaradas = 0
    assert _valor(res, "AGU-02", "2002", a).valor == 1
    assert _valor(res, "AGU-02", T.PROVINCIA, a).valor == 2
    sin = {"estado": "Sin autorización de caudal (no suma al total)"}
    assert _valor(res, "AGU-02", T.PROVINCIA, a, sin).valor == 4
    assert _valor(res, "AGU-02", "2003", a, sin) is None


def test_gad_agua_sin_la_pregunta_de_autorizacion_no_publica_agu02(tmp_path):
    cab = "IDCANTON;NOM_CANTON;Nacional;Prov;regiont;MA541;MA543\n2001;SAN CRISTOBAL;1;20;4;30;40000\n"
    res = procesar_archivo(_csv(tmp_path, "INEC_GADM_AGUA_2020.csv", cab))
    assert not [v for v in res.valores.values() if v.indicador == "AGU-02"]
    assert any(i.regla == "sin_autorizaciones" for i in res.incidencias)


def test_gad_rechaza_el_nombre_con_el_anio_de_publicacion(tmp_path):
    cab = "IDCANTON;NOM_CANTON;Nacional;Prov;regiont;MA541;MA543\n2001;SAN CRISTOBAL;1;20;4;30;40000\n"
    res = procesar_archivo(_csv(tmp_path, "2_BDD_DATOS_ABIERTOS_EIAEGADMAGUA_2023_12_CSV.csv", cab))
    assert res.fuente == "inec_gad_agua"
    assert res.tiene_errores and not res.valores


def test_arconel_porcentaje_renovable_por_isla(tmp_path):
    cab = "Mes;Id Mes;Empresa;Central;Tipo Central;Tipo Energia;Sistema;Energia Bruta (MWh)\n"
    filas = ("Ene;1;CELEC-Termopichincha;Santa Cruz;Térmica;No Renovable;No Inc.;90\n"
             "Ene;1;E.E. Galápagos;Santa Cruz Solar Puerto Ayora;Solar;Renovable;No Inc.;6\n"
             "Ene;1;E.E. Galápagos;Baltra Eólico;Eólica;Renovable;No Inc.;4\n"          # Baltra va con Santa Cruz
             "Ene;1;CELEC-Termopichincha;San Cristóbal;Térmica;No Renovable;No Inc.;30\n"
             "Ene;1;E.E. Galápagos;San Cristóbal Eólico;Eólica;Renovable;No Inc.;10\n"
             "Ene;1;CELEC-Termopichincha;Santa Rosa;Térmica;No Renovable;S.N.I;5000\n"   # continente
             "Ene;1;CELEC-Termopichincha;Puná Nueva;Térmica;No Renovable;No Inc.;700\n")  # no es de Galápagos
    res = procesar_archivo(_csv(tmp_path, "ARCONEL_EnergiaProducida_2025.csv", cab + filas))
    assert res.fuente == "arconel_generacion"
    ene = Periodo.mes(2025, 1)
    assert _valor(res, "ENE-01", "ISL-SCZ", ene).valor == 10
    assert _valor(res, "ENE-01", "ISL-SCR", ene).valor == 25
    assert round(_valor(res, "ENE-01", T.PROVINCIA, ene).valor, 6) == round(20 / 140 * 100, 6)
    assert _valor(res, "ENE-01", T.PROVINCIA, ene, {"tecnologia": "Eólica"}).valor == 10     # 14 de 140 MWh
    assert _valor(res, "ENE-01", T.PROVINCIA, Periodo.anio(2025)) is None      # un solo mes: sin total anual


def test_arconel_consumo_por_cliente(tmp_path):
    cab = "Anio;Mes;Empresa;Grupo Consumo;Provincia;Canton;Parroquia;Numero Clientes;Energia Facturada (kWh)\n"
    filas = ("2025;Ene;E.E. Galápagos;Residencial;GALAPAGOS;SANTA CRUZ;PUERTO AYORA;100;20000\n"
             "2025;Ene;E.E. Galápagos;Comercial;GALAPAGOS;SANTA CRUZ;PUERTO AYORA;20;16000\n"
             "2025;Ene;E.E. Galápagos;Alumbrado Público;GALAPAGOS;SANTA CRUZ;PUERTO AYORA;1;4000\n"
             "2025;Ene;E.E. Quito;Residencial;PICHINCHA;QUITO;CHILLOGALLO;1000;150000\n")
    res = procesar_archivo(_csv(tmp_path, "ARCONEL_FacturacionClientesRegulados_2025.csv", cab + filas))
    assert res.fuente == "arconel_facturacion"
    ene = Periodo.mes(2025, 1)
    assert round(_valor(res, "ENE-02", "2003", ene).valor, 6) == round(40000 / 121, 6)
    assert _valor(res, "ENE-02", T.PROVINCIA, ene, {"grupo": "Residencial"}).valor == 200
    assert not any((v.desag or {}).get("grupo", "").startswith("Alumbrado") for v in res.valores.values())
