"""Correcciones de la auditoría del Observatorio (2026-12), con datos sintéticos."""
from pathlib import Path

import pandas as pd

from observatorio_etl import territorio as T
from observatorio_etl.adaptadores.maritimo import _csv_anidado
from observatorio_etl.catalogo import catalogo_basico
from observatorio_etl.db import origen_de_observacion
from observatorio_etl.lectura import leer
from observatorio_etl.motor import procesar_archivo
from observatorio_etl.periodos import Periodo, a_fecha
from observatorio_etl.resultado import Resultado, emitir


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


def test_supresion_complementaria_entre_cantones():
    # Un cantón con 1 caso se suprime; con el total provincial publicado, otro cantón
    # también, o el suprimido se despeja restando (E-13).
    cat = catalogo_basico()
    assert cat["AUX-HOM"]["sensible"] and cat["AUX-HOM"]["agregacion"] == "suma"
    res = Resultado("prueba")
    a = Periodo.anio(2017)
    filas = [{"_periodo": a, "_canton": "2003"}] + [{"_periodo": a, "_canton": "2001"}] * 6 \
        + [{"_periodo": a, "_canton": "2002"}] * 9
    emitir(res, pd.DataFrame(filas), "AUX-HOM", niveles=["provincia", "canton"])
    res.cerrar(cat)
    assert _valor(res, "AUX-HOM", T.PROVINCIA, a).valor == 16
    assert _valor(res, "AUX-HOM", "2003", a).calidad == "suprimido"
    assert _valor(res, "AUX-HOM", "2001", a).calidad == "suprimido"  # la menor de las demás
    assert _valor(res, "AUX-HOM", "2002", a).valor == 9
    assert any(i.regla == "supresion_complementaria" for i in res.incidencias)


def test_supresion_complementaria_en_desagregacion():
    res = Resultado("prueba")
    a = Periodo.anio(2024)
    filas = [{"_periodo": a, "_canton": "2003", "sexo": "Mujer"}] * 2 \
        + [{"_periodo": a, "_canton": "2003", "sexo": "Hombre"}] * 10
    emitir(res, pd.DataFrame(filas), "AUX-HOM", desags=["sexo"], niveles=["canton"])
    res.cerrar(catalogo_basico())
    assert _valor(res, "AUX-HOM", "2003", a).valor == 12
    assert _valor(res, "AUX-HOM", "2003", a, {"sexo": "Mujer"}).calidad == "suprimido"
    assert _valor(res, "AUX-HOM", "2003", a, {"sexo": "Hombre"}).calidad == "suprimido"


def test_sin_supresion_complementaria_si_la_resta_no_despeja():
    # Defunciones: el total provincial incluye a residentes que fallecieron fuera de las islas, así
    # que total − cantones publicados (24) no revela la celda de Isabela (2) y no se oculta otra.
    res = Resultado("prueba")
    a = Periodo.anio(2023)
    filas = [{"_periodo": a, "_canton": "2002"}] * 2 + [{"_periodo": a, "_canton": "2001"}] * 15 \
        + [{"_periodo": a, "_canton": "2003"}] * 27 + [{"_periodo": a, "_canton": None}] * 22
    emitir(res, pd.DataFrame(filas), "AUX-HOM", niveles=["provincia", "canton"])
    res.cerrar(catalogo_basico())
    assert _valor(res, "AUX-HOM", T.PROVINCIA, a).valor == 66
    assert _valor(res, "AUX-HOM", "2002", a).calidad == "suprimido"
    assert _valor(res, "AUX-HOM", "2001", a).valor == 15
    assert _valor(res, "AUX-HOM", "2003", a).valor == 27


def test_misma_nota_en_supresion_primaria_y_complementaria():
    # Si las notas fueran distintas, el CSV diría cuál de las dos celdas tiene los pocos casos.
    res = Resultado("prueba")
    a = Periodo.anio(2017)
    filas = [{"_periodo": a, "_canton": "2003"}] + [{"_periodo": a, "_canton": "2001"}] * 6
    emitir(res, pd.DataFrame(filas), "AUX-HOM", niveles=["provincia", "canton"])
    res.cerrar(catalogo_basico())
    notas = {_valor(res, "AUX-HOM", t, a).nota for t in ("2001", "2003")}
    assert _valor(res, "AUX-HOM", "2001", a).calidad == "suprimido" and len(notas) == 1


def test_fechas_con_mes_en_letras():
    f = a_fecha(pd.Series(["11-Dic-20", "28-Sept-20", "22-dic-21", "5 ago 2023", "3-Aug-21"]))
    assert f.tolist() == [pd.Timestamp("2020-12-11"), pd.Timestamp("2020-09-28"), pd.Timestamp("2021-12-22"),
                          pd.Timestamp("2023-08-05"), pd.Timestamp("2021-08-03")]


def test_matrimonios_por_residencia_del_contrayente(tmp_path):
    cab = "prov_insc;cant_insc;parr_insc;anio_insc;sexo_1;prov_hab1;cant_hab1;parr_hab1\n"
    filas = ("20;2003;200350;2023;Hombre;20;2003;200350\n" * 10        # residentes inscritos en las islas
             + "20;2003;200350;2023;Hombre;17;1701;170150\n" * 5       # pareja de Quito que se casa en las islas
             + "09;0901;090150;2023;Hombre;20;2001;200150\n" * 6       # residentes que se casan en Guayaquil
             + "20;2003;200350;2023;Mujer;20;2003;200350\n" * 2)       # sin contrayente hombre
    res = procesar_archivo(_csv(tmp_path, "EMA_2023.csv", cab + filas))
    assert res.fuente == "inec_ema"
    a = Periodo.anio(2023)
    assert _valor(res, "AUX-MAT", "2003", a).valor == 10
    assert _valor(res, "AUX-MAT", "2001", a).valor == 6
    assert _valor(res, "AUX-MAT", T.PROVINCIA, a).valor == 16
    assert "residencia habitual" in _valor(res, "AUX-MAT", T.PROVINCIA, a).nota


def test_comites_anio_sin_casos_en_galapagos_es_cero(tmp_path):
    cab = "PROVINCIA;CANTON;PARROQUIA;AÑO;PROCESO;PRINCIPAL AMENAZA\n"
    filas = ("GALAPAGOS;SANTA CRUZ;PUERTO AYORA;2022;Conformado;Tsunami\n" * 6
             + "PICHINCHA;QUITO;QUITO;2023;Conformado;Sismo\n" * 3)
    res = procesar_archivo(_csv(tmp_path, "COMITES_COMUNITARIOS_2022_2023.csv", cab + filas))
    assert _valor(res, "RIE-03", T.PROVINCIA, Periodo.anio(2022)).valor == 6
    for t in [T.PROVINCIA, *T.CANTONES]:
        assert _valor(res, "RIE-03", t, Periodo.anio(2023)).valor == 0


def test_csv_con_separador_engannoso(tmp_path):
    # Las primeras filas valen con «,» y con «;»: si el olfateo elige mal, se reintenta con otro.
    texto = "h1;h2,h3\n" + "a;b,c\n" * 15 + "d;e,f,g\n"
    df = leer(_csv(tmp_path, "naves.csv", texto)).df
    assert len(df) == 16 and len(df.columns) == 2


def test_filas_omitidas_quedan_como_advertencia(tmp_path):
    # Una fila con un campo de más no puede leerse con ningún separador: se avisa en la carga.
    cab = "Fecha;provincia;Canton;Cod_Parroquia;Parroquia;Servicio;Subtipo\n"
    filas = "1/2/2026;GALAPAGOS;SANTA CRUZ;200350;PUERTO AYORA;Seguridad Ciudadana;Robo\n" * 30
    filas += "1/2/2026;GALAPAGOS;SANTA CRUZ;200350;PUERTO AYORA;Seguridad Ciudadana;Robo;extra\n"
    res = procesar_archivo(_csv(tmp_path, "incidentes_febrero_2026.csv", cab + filas))
    assert [i for i in res.incidencias if i.regla == "filas_omitidas"]


def test_csv_anidado_en_una_columna():
    res = Resultado("prueba")
    df = pd.DataFrame({"Provincia,Dirección Regional,Capitanía de puerto": ['GALAPAGOS,"Insular, Norte",Puerto Ayora'],
                       "Fecha de corte": ["30/06/2024"]})
    df = _csv_anidado(res, df)
    assert list(df.columns) == ["Provincia", "Dirección Regional", "Capitanía de puerto", "Fecha de corte"]
    assert df.iloc[0].tolist() == ["GALAPAGOS", "Insular, Norte", "Puerto Ayora", "30/06/2024"]


def test_documentacion_queda_rechazada_y_no_con_errores(tmp_path):
    ruta = _csv(tmp_path, "mintel-kpi-dd.csv", "campo;descripcion\nc_anio;Año\n")
    res = procesar_archivo(ruta, "mintel_ciudades")
    assert "no_aplica" in res.meta and not res.valores
    assert not [i for i in res.incidencias if i.severidad == "error"]


def test_origen_de_la_observacion():
    assert origen_de_observacion("Carga inicial desde a b/c.csv") == "a b/c.csv"
    assert origen_de_observacion("Origen: a b/c.csv — Reprocesada con el ETL corregido; reemplaza la carga x.") == "a b/c.csv"
    assert origen_de_observacion("Subida desde la web") is None
