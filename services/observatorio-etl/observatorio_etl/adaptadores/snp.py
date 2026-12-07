"""Paquete de tabulados de la Secretaría Nacional de Planificación (carpeta
PRESIDENCIA): Censo 2022, fichas ENEMDU, fichas MSP/MINEDUC con numerador y
denominador, seguridad, crédito y empleo registrado.

Los tabulados vienen «para imprimir»: títulos, celdas combinadas, totales
intercalados y, a veces, estimadores en escalas distintas entre años. Por eso
cada tabla se lee por posición, se ubica la fila de Galápagos por nombre y,
cuando hay numerador y denominador, el valor se RECALCULA en vez de copiarse.
"""
from __future__ import annotations

import re

import pandas as pd
from python_calamine import CalamineWorkbook

from .. import territorio as T
from ..lectura import columna
from ..periodos import Periodo, anio_desde_texto, mes_desde_texto
from ..resultado import emitir, emitir_tabla, ubicar
from ..texto import a_numero, norm
from . import Contexto, fuente

CENSO = Periodo.censo(2022)


def _num(v) -> float | None:
    if v is None or (isinstance(v, str) and v.strip() == ""):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = a_numero(pd.Series([v])).iloc[0]
    return None if pd.isna(s) else float(s)


def _filas(ruta: str, hoja: str) -> list[list]:
    wb = CalamineWorkbook.from_path(ruta)
    nombres = {norm(h): h for h in wb.sheet_names}
    real = nombres.get(norm(hoja))
    if real is None:
        raise KeyError(hoja)
    return wb.get_sheet_by_name(real).to_python()


def _hoja_existe(ruta: str, hoja: str) -> bool:
    return norm(hoja) in {norm(h) for h in CalamineWorkbook.from_path(ruta).sheet_names}


# ── tablas del censo: [vacío|Índice] provincia | cantón | parroquia/área | ... | números ──
def _censo_galapagos(ruta: str, hoja: str) -> tuple[list[str], list[tuple[str | None, list]]]:
    """Devuelve (encabezados por columna, [(territorio, fila)]) de las filas de Galápagos.

    territorio = '20' para 'Total Galápagos', código de cantón para 'Total <cantón>' y
    código de parroquia para filas de parroquia. Las filas de área (Urbana/Rural) y
    otros cortes quedan con su etiqueta en la fila para que el llamador decida.
    """
    filas = _filas(ruta, hoja)
    ini = next(i for i, f in enumerate(filas) if any(norm(c).startswith(("INDICE", "PROVINCIA", "POVINCIA")) for c in f[:3]))
    datos = next(i for i, f in enumerate(filas) if i > ini and any(norm(c) == "TOTAL NACIONAL" for c in f[:3]))
    ancho = max(len(f) for f in filas[ini:datos + 1])
    enc = [""] * ancho
    for f in filas[ini:datos]:
        previo = ""
        for j in range(ancho):
            c = str(f[j]).strip() if j < len(f) else ""
            if c:
                previo = c
            elif j >= 4:
                c = previo  # celdas combinadas a la derecha
            if c and c not in enc[j]:
                enc[j] = (enc[j] + " | " + c).strip(" |")
    salida = []
    for f in filas[datos:]:
        etiquetas = [str(c).strip() for c in f[:6]]
        if not any(T.es_provincia(e) for e in etiquetas[:2] if e):
            continue
        salida.append((etiquetas, f))
    return enc, salida


def _territorio_de(etiquetas: list[str]) -> str | None:
    """Interpreta las etiquetas de una fila censal de Galápagos."""
    textos = [e for e in etiquetas if e and not _es_numero(e)]
    if len(textos) < 2:
        return None
    # textos[0] = provincia; luego cantón y parroquia (o "Total X").
    canton = textos[1]
    if norm(canton).startswith("TOTAL"):
        return T.PROVINCIA if T.es_provincia(norm(canton)[6:]) else T.canton_por_nombre(norm(canton)[6:])
    c = T.canton_por_nombre(canton)
    if c is None:
        return None
    if len(textos) >= 3:
        tercero = textos[2]
        if norm(tercero).startswith("TOTAL"):
            return c
        p = T.parroquia_por_nombre(tercero, c)
        return p
    return c


def _es_numero(s: str) -> bool:
    return bool(re.fullmatch(r"-?\d+(\.\d+)?", s.strip()))


def _col(enc: list[str], *palabras: str, desde: int = 0) -> int | None:
    for j, e in enumerate(enc):
        if j >= desde and all(p in norm(e) for p in palabras):
            return j
    return None


# ── fichas con DPA | PROVINCIA | (ESTIMADOR, NUMERADOR, DENOMINADOR) por periodo ──
def _ficha_estimador(ruta: str, hoja: str) -> list[tuple[str, float | None, float | None, float | None]]:
    filas = _filas(ruta, hoja)
    i_enc = next(i for i, f in enumerate(filas) if any(norm(c) == "ESTIMADOR" for c in f))
    enc = [norm(c) for c in filas[i_enc]]
    periodos = []
    previo = ""
    fila_p = filas[i_enc - 1] if i_enc else []
    for j, e in enumerate(enc):
        p = str(fila_p[j]).strip() if j < len(fila_p) else ""
        if p:
            previo = p
        if e == "ESTIMADOR":
            if j > 2 and enc[j - 1] == "" and enc[j - 2] == "":
                break  # bloque basura a la derecha de la tabla
            periodos.append((j, previo))
    fila = next((f for f in filas[i_enc + 1:] if len(f) > 1 and T.es_provincia(f[1]) and norm(f[1]) != ""), None)
    if fila is None:
        return []
    out = []
    for j, etiqueta in periodos:
        est, num, den = _num(fila[j]), _num(fila[j + 1]) if j + 1 < len(fila) else None, _num(fila[j + 2]) if j + 2 < len(fila) else None
        out.append((etiqueta, est, num, den))
    return out


def _periodo_etiqueta(etiqueta: str) -> Periodo | None:
    m = re.search(r"(20\d\d)\s*-\s*(20\d\d)", etiqueta)
    if m:
        return Periodo.anio_lectivo(int(m.group(1)))
    a = anio_desde_texto(etiqueta)
    return Periodo.anio(a) if a else None


def _emitir_estimador(res, ruta, hoja, indicador, factor, desag=None, nota=None) -> int:
    filas = []
    for etiqueta, est, num, den in _ficha_estimador(ruta, hoja):
        p = _periodo_etiqueta(etiqueta)
        if p is None or num is None or not den:
            continue
        v = num / den * factor
        if est is not None:
            # El estimador publicado a veces viene en otra escala (0,75 en lugar de 75 %).
            if not any(abs(est * k - v) <= max(0.02 * abs(v), 0.05) for k in (1, 100, 1 / 100, 1000, 1 / 1000)):
                res.advertencia("estimador_no_cuadra", f"{hoja} {etiqueta}: el estimador publicado ({est:.4g}) no coincide "
                                f"con numerador/denominador ({v:.4g}); se usa el recalculado.", 1)
            elif abs(est - v) > max(0.02 * abs(v), 0.05):
                res.info("escala_corregida", f"{hoja} {etiqueta}: el estimador venía en otra escala ({est:.4g}); se "
                         f"recalculó como {v:.4g}.", 1)
        filas.append({"territorio": T.PROVINCIA, "periodo": p, "valor": v, "numerador": num, "denominador": den,
                      "n_casos": int(round(den)), "desag": desag, "nota": nota})
    return emitir_tabla(res, filas, indicador)


def _copiar_como_total(res, indicador: str, desag: dict, nota: str) -> None:
    """Usa una desagregación como valor principal (p. ej. la vacuna SRP)."""
    from dataclasses import replace
    for v in list(res.valores.values()):
        if v.indicador == indicador and v.desag == {k: str(x) for k, x in desag.items()}:
            nuevo = replace(v, desag={}, nota=nota)
            res.valores[nuevo.clave] = nuevo


# ── fichas ENEMDU: Desagregación | Detalle | años ──
def _ficha_enemdu(ruta: str, hoja: str) -> dict[int, float]:
    filas = _filas(ruta, hoja)
    i_enc = next(i for i, f in enumerate(filas) if any(norm(c) == "DESAGREGACION" for c in f[:2]))
    enc = filas[i_enc]
    anios = {j: anio_desde_texto(c) for j, c in enumerate(enc) if anio_desde_texto(c)}
    fila = next((f for f in filas[i_enc + 1:] if len(f) > 1 and norm(f[0]).startswith("PROVINCIA") and T.es_provincia(f[1])), None)
    if fila is None:
        return {}
    return {a: _num(fila[j]) for j, a in anios.items() if j < len(fila) and _num(fila[j]) is not None}


def _emitir_enemdu(res, ruta, hoja, indicador, desag=None) -> dict[int, float]:
    valores = _ficha_enemdu(ruta, hoja)
    escala = 100 if valores and max(valores.values()) <= 1 else 1
    filas = [{"territorio": T.PROVINCIA, "periodo": Periodo.anio(a), "valor": v * escala, "desag": desag,
              "calidad": "aceptable",
              "nota": "ENEMDU acumulada: estimación provincial con muestra pequeña en Galápagos; úsese como referencia."}
             for a, v in sorted(valores.items())]
    emitir_tabla(res, filas, indicador)
    return {a: v * escala for a, v in valores.items()}


# ── tablas provincia × años (femicidios, homicidios) ──
def _provincia_anios(ruta: str, hoja: str) -> tuple[dict[int, float | None], int]:
    filas = _filas(ruta, hoja)
    i_enc = next(i for i, f in enumerate(filas) if any(norm(c) == "PROVINCIA" for c in f[:3]))
    enc = filas[i_enc]
    anios = {j: anio_desde_texto(c) for j, c in enumerate(enc) if anio_desde_texto(c)}
    fila = next((f for f in filas[i_enc + 1:] if any(T.es_provincia(c) for c in f[:3] if str(c).strip())), None)
    if fila is None:
        return {}, 0
    vacios = 0
    out = {}
    for j, a in anios.items():
        v = _num(fila[j]) if j < len(fila) else None
        if v is None:
            vacios += 1
            v = 0.0
        out[a] = v
    return out, vacios


# ══════════════════════════ adaptadores ══════════════════════════

@fuente("snp_censo_poblacion", "SNP / INEC", "Censo 2022 — estructura poblacional (tabulados SNP)",
        r"CENSO_ESTRUCTURA_POBLACIONAL", ["POB-01"], periodicidad="Censal")
def censo_poblacion(ctx: Contexto) -> None:
    res = ctx.res
    enc, filas = _censo_galapagos(ctx.ruta, "1.2")
    res.filas_leidas = len(filas)
    c_tot = _col(enc, "NUMERO TOTAL")
    c_h = _col(enc, "HOMBRES")
    c_m = _col(enc, "MUJERES")
    out = []
    for etiquetas, f in filas:
        terr = _territorio_de(etiquetas)
        if terr is None:
            res.advertencia("territorio_censo", f"Fila de Galápagos no reconocida: {etiquetas[:4]}", 1)
            continue
        tot = _num(f[c_tot])
        out.append({"territorio": terr, "periodo": CENSO, "valor": tot})
        for sexo, c in (("Hombre", c_h), ("Mujer", c_m)):
            if c is not None and _num(f[c]) is not None:
                out.append({"territorio": terr, "periodo": CENSO, "valor": _num(f[c]), "desag": {"sexo": sexo}})
    res.filas_validas = len(filas)
    emitir_tabla(res, out, "POB-01", nota="Población censada (Censo de Población y Vivienda 2022).")
    _control_suma(res, out, "POB-01")


def _control_suma(res, filas, indicador):
    """Los cantones deben sumar la provincia y las parroquias su cantón."""
    tot = {f["territorio"]: f["valor"] for f in filas if not f.get("desag")}
    if T.PROVINCIA in tot:
        s = sum(tot.get(c, 0) for c in T.CANTONES)
        if abs(s - tot[T.PROVINCIA]) > 0.5:
            res.advertencia("suma_cantones", f"{indicador}: los cantones suman {s:,.0f} y la provincia {tot[T.PROVINCIA]:,.0f}.", 1)
    for c in T.CANTONES:
        hijos = [p for p, (padre, _) in T.PARROQUIAS.items() if padre == c]
        if c in tot and all(h in tot for h in hijos):
            s = sum(tot[h] for h in hijos)
            if abs(s - tot[c]) > 0.5:
                res.advertencia("suma_parroquias", f"{indicador}: las parroquias de {c} suman {s:,.0f} y el cantón {tot[c]:,.0f}.", 1)


@fuente("snp_censo_migracion", "SNP / INEC", "Censo 2022 — migración (tabulados SNP)", r"CENSO_MIGRACION", ["POB-02"],
        periodicidad="Censal")
def censo_migracion(ctx: Contexto) -> None:
    res = ctx.res
    filas = _filas(ctx.ruta, "5")
    i_enc = next(i for i, f in enumerate(filas) if any(norm(c).startswith("PROVINCIA DE NACIMIENTO") for c in f))
    enc = [norm(c) for c in filas[i_enc + 1]]
    c_gal = next(j for j, e in enumerate(enc) if T.es_provincia(e))
    c_ext = next(j for j, e in enumerate(enc) if e.startswith("EXTRANJER"))
    c_tot = next(j for j, c in enumerate(filas[i_enc]) if norm(c).startswith("NUMERO"))
    out = []
    for f in filas[i_enc + 2:]:
        if not (len(f) > 2 and T.es_provincia(f[1])):
            continue
        corte = norm(f[2])
        sexo = {"HOMBRES": "Hombre", "MUJERES": "Mujer"}.get(corte)
        total, nac_gal, ext = _num(f[c_tot]), _num(f[c_gal]), _num(f[c_ext]) or 0
        if not total:
            continue
        fuera = total - (nac_gal or 0)
        desag = {"sexo": sexo} if sexo else None
        out.append({"territorio": T.PROVINCIA, "periodo": CENSO, "valor": fuera / total * 100, "numerador": fuera,
                    "denominador": total, "n_casos": int(total), "desag": desag})
        if not sexo:
            otra = fuera - ext
            out.append({"territorio": T.PROVINCIA, "periodo": CENSO, "valor": otra / total * 100, "numerador": otra,
                        "denominador": total, "n_casos": int(total), "desag": {"lugar_nacimiento": "Otra provincia"}})
            out.append({"territorio": T.PROVINCIA, "periodo": CENSO, "valor": ext / total * 100, "numerador": ext,
                        "denominador": total, "n_casos": int(total), "desag": {"lugar_nacimiento": "Otro país"}})
    res.filas_leidas = res.filas_validas = len(out)
    res.info("solo_provincial", "El censo publica el lugar de nacimiento por provincia solo a escala provincial: POB-02 "
             "no se calcula por cantón (la tabla cantonal distingue «esta ciudad» y no «Galápagos»).")
    emitir_tabla(res, out, "POB-02", nota="Residentes habituales nacidos en otra provincia o en otro país.")


@fuente("snp_censo_servicios", "SNP / INEC", "Censo 2022 — servicios básicos de la vivienda (tabulados SNP)",
        r"SERVICIOS_PUBLICOS", ["VIV-01", "VIV-02", "VIV-03"], periodicidad="Censal")
def censo_servicios(ctx: Contexto) -> None:
    res = ctx.res
    enc, filas = _censo_galapagos(ctx.ruta, "1.2")
    enc2, filas2 = _censo_galapagos(ctx.ruta, "2.2")
    c_den = _col(enc2, "NUMERO TOTAL")
    # Denominador: total de viviendas particulares ocupadas (fila «Total <territorio>» de la tabla 2.2).
    den = {}
    for etiquetas, f in filas2:
        if not any(norm(e).startswith("TOTAL") for e in etiquetas[3:5] if e) and not norm(etiquetas[3]).startswith("TOTAL"):
            continue
        terr = _territorio_de(etiquetas[:4])
        if terr and terr not in den:
            den[terr] = _num(f[c_den])
    mapa = {"VIV-01": _col(enc, "AGUA POR RED PUBLICA"), "VIV-02": _col(enc, "ALCANTARILLAD"),
            "VIV-03": _col(enc, "RECOLECCION DE BASURA")}
    res.filas_leidas = len(filas)
    for ind, c in mapa.items():
        if c is None:
            res.error("estructura", f"No se encontró la columna de {ind} en la tabla 1.2.")
            continue
        out = []
        for etiquetas, f in filas:
            terr = _territorio_de(etiquetas)
            n = _num(f[c])
            d = den.get(terr)
            if terr is None or n is None or not d:
                continue
            if n > d:
                res.advertencia("numerador_mayor", f"{ind} {terr}: el numerador supera al total de viviendas.", 1)
                continue
            out.append({"territorio": terr, "periodo": CENSO, "valor": n / d * 100, "numerador": n, "denominador": d,
                        "n_casos": int(d)})
        emitir_tabla(res, out, ind, nota="Viviendas particulares ocupadas con personas presentes (Censo 2022).")
    res.filas_validas = len(filas)


@fuente("snp_vivienda", "SNP / INEC", "Vivienda: hacinamiento y déficit (ENEMDU) y materiales (Censo 2022)",
        r"PRESIDENCIA/VIVIENDA|(^|/)VIVIENDA\.XLSX", ["VIV-04", "VIV-05", "VIV-06"], periodicidad="Anual / censal")
def vivienda(ctx: Contexto) -> None:
    res = ctx.res
    _emitir_enemdu(res, ctx.ruta, "Hacinamiento_ENEMDU_Acum", "VIV-04")
    cuali = _emitir_enemdu(res, ctx.ruta, "Deficit_hab_cuali_ENEMDU_acum", "VIV-05", {"tipo": "Cualitativo"})
    cuanti = _emitir_enemdu(res, ctx.ruta, "Deficit_hab_cuanti_ENEMDU_acumq", "VIV-05", {"tipo": "Cuantitativo"})
    filas = [{"territorio": T.PROVINCIA, "periodo": Periodo.anio(a), "valor": cuali[a] + cuanti[a], "calidad": "aceptable",
              "nota": "Déficit total = cualitativo + cuantitativo (categorías excluyentes del INEC). ENEMDU con muestra pequeña."}
             for a in sorted(set(cuali) & set(cuanti))]
    emitir_tabla(res, filas, "VIV-05")
    # VIV-06: viviendas por material predominante de las paredes exteriores (tabla 5.1, cantonal).
    enc, filas_c = _censo_galapagos(ctx.ruta, "5.1")
    c_tot = _col(enc, "NUMERO TOTAL")
    totales, out = {}, []
    for etiquetas, f in filas_c:
        prov, cant, area, material = (etiquetas + [""] * 5)[1:5]
        if norm(area).startswith(("URBANA", "RURAL")):
            continue  # solo el total por territorio, sin corte por área
        terr = T.PROVINCIA if norm(cant).startswith("TOTAL") else T.canton_por_nombre(cant)
        if terr is None:
            continue
        n = _num(f[c_tot])
        if norm(material).startswith("TOTAL"):
            totales[terr] = n
        elif n is not None:
            out.append((terr, material.strip(), n))
    # La tabla no abre la provincia por material sin el corte urbano/rural: se suma desde los cantones.
    if T.PROVINCIA in totales:
        out = [o for o in out if o[0] != T.PROVINCIA]
        por_material: dict[str, float] = {}
        for terr, material, n in out:
            if terr in T.CANTONES:
                por_material[material] = por_material.get(material, 0) + n
        suma_cant = sum(totales.get(c, 0) for c in T.CANTONES)
        if abs(suma_cant - totales[T.PROVINCIA]) > 0.5:
            res.advertencia("suma_cantones", "VIV-06: los cantones no suman el total provincial de viviendas.", 1)
        out += [(T.PROVINCIA, m, n) for m, n in por_material.items()]
    filas_v = []
    for terr, material, n in out:
        d = totales.get(terr)
        if d:
            filas_v.append({"territorio": terr, "periodo": CENSO, "valor": n / d * 100, "numerador": n, "denominador": d,
                            "n_casos": int(d), "desag": {"material_paredes": material}})
    for terr, d in totales.items():
        buenos = sum(n for t, m, n in out if t == terr and norm(m) in ("HORMIGON", "LADRILLO O BLOQUE"))
        filas_v.append({"territorio": terr, "periodo": CENSO, "valor": buenos / d * 100, "numerador": buenos,
                        "denominador": d, "n_casos": int(d),
                        "nota": "Valor principal: viviendas con paredes de hormigón, ladrillo o bloque."})
    emitir_tabla(res, filas_v, "VIV-06")
    res.filas_leidas = res.filas_validas = len(filas_c)


@fuente("snp_salud", "SNP / MSP / INEC", "Fichas de salud (SNP)", r"PRESIDENCIA/SALUD|(^|/)SALUD\.XLSX",
        ["SAL-01", "SAL-02", "SAL-04"], periodicidad="Anual")
def salud(ctx: Contexto) -> None:
    res = ctx.res
    n = _emitir_estimador(res, ctx.ruta, "Mortalidad_Neonatal", "SAL-01", 1000)
    n += _emitir_estimador(res, ctx.ruta, "Nacimient_Mujeres_adolescentes", "SAL-04", 1000)
    for hoja, vacuna in (("Cobert_vacunac_SRP", "SRP"), ("Cobert_vacunac_neumococo", "Neumococo"),
                         ("Cobert_vacunac_rotavirus", "Rotavirus")):
        if _hoja_existe(ctx.ruta, hoja):
            n += _emitir_estimador(res, ctx.ruta, hoja, "SAL-02", 100, desag={"vacuna": vacuna})
            if vacuna == "SRP":
                _copiar_como_total(res, "SAL-02", {"vacuna": "SRP"},
                                   "Valor principal: cobertura de SRP (sarampión, rubéola, parotiditis).")
    res.filas_leidas = res.filas_validas = n


@fuente("snp_educacion", "SNP / MINEDUC", "Fichas de educación (SNP)", r"11_EDUCACION", ["EDU-04"], periodicidad="Anual")
def educacion(ctx: Contexto) -> None:
    res = ctx.res
    n = _emitir_estimador(res, ctx.ruta, "TB_matrícula_EGB", "EDU-04", 100, desag={"nivel": "Educación General Básica"})
    _copiar_como_total(res, "EDU-04", {"nivel": "Educación General Básica"}, "Valor principal: Educación General Básica.")
    n += _emitir_estimador(res, ctx.ruta, "TB_matrícula_Bachillerato", "EDU-04", 100, desag={"nivel": "Bachillerato"})
    res.filas_leidas = res.filas_validas = n


@fuente("snp_femicidios", "SNP / Grupo de fortalecimiento estadístico", "Número de femicidios por provincia",
        r"(^|/)FEMICIDIOS", ["SEG-04"], periodicidad="Anual")
def femicidios(ctx: Contexto) -> None:
    res = ctx.res
    valores, vacios = _provincia_anios(ctx.ruta, "Femicidios")
    if vacios:
        res.info("vacio_es_cero", f"{vacios} años sin dato para Galápagos se interpretan como 0 casos.", vacios)
    emitir_tabla(res, [{"territorio": T.PROVINCIA, "periodo": Periodo.anio(a), "valor": v} for a, v in sorted(valores.items())],
                 "SEG-04")
    res.filas_leidas = res.filas_validas = len(valores)


@fuente("snp_homicidios", "SNP / Ministerio del Interior", "Homicidios intencionales por provincia (serie anual)",
        r"(^|/)HOMICIDIOS_INTENCIONALES\.XLSX", ["AUX-HOM"], periodicidad="Anual")
def homicidios_anual(ctx: Contexto) -> None:
    res = ctx.res
    valores, vacios = _provincia_anios(ctx.ruta, "Homicidios_intencionales")
    if vacios:
        res.info("vacio_es_cero", f"{vacios} años sin dato para Galápagos: la tabla deja en blanco los años sin homicidios; "
                 "se registran como 0.", vacios)
    emitir_tabla(res, [{"territorio": T.PROVINCIA, "periodo": Periodo.anio(a), "valor": v} for a, v in sorted(valores.items())],
                 "AUX-HOM")
    res.filas_leidas = res.filas_validas = len(valores)


@fuente("snp_credito", "SNP / Superintendencia de Bancos", "Volumen de crédito del sistema financiero (paquete SNP)",
        r"VOLUMEN_CREDITO", ["ECO-05"], periodicidad="Mensual")
def credito(ctx: Contexto) -> None:
    res = ctx.res
    filas = _filas(ctx.ruta, "Volumen de Crédito")
    i_enc = next(i for i, f in enumerate(filas) if any(norm(c) == "MONTO OTORGADO" for c in f))
    df = pd.DataFrame(filas[i_enc + 1:], columns=[str(c) for c in filas[i_enc]])
    res.filas_leidas = len(df)
    df = ubicar(res, df, columna(df, "PROVINCIA"), columna(df, "CANTON"))
    f = pd.to_datetime(df[columna(df, "FECHA")].astype(str).str[:10], errors="coerce")
    df = df[f.notna()].copy()
    df["_periodo"] = [Periodo.mes(d.year, d.month) for d in f[f.notna()]]
    df["monto"] = pd.to_numeric(df[columna(df, "MONTO OTORGADO")], errors="coerce")
    df = df[df["monto"].notna()].copy()
    df["subsistema"] = df[columna(df, "SUBSISTEMA")].map(lambda v: norm(v).capitalize() or None)
    df["tipo_credito"] = df[columna(df, "TIPO DE CREDITO")].map(lambda v: norm(v).capitalize() or None)
    res.filas_validas = len(df)
    emitir(res, df, "ECO-05", valor="monto", desags=["subsistema", "tipo_credito"], niveles=["provincia", "canton"],
           anual=True, nota="Monto otorgado por las entidades controladas por la Superintendencia de Bancos.")


@fuente("snp_credito_agro", "SNP / MAG", "Crédito agropecuario (paquete SNP)", r"CREDITO_AGROPECUARIO", ["ECO-08"],
        periodicidad="Mensual")
def credito_agro(ctx: Contexto) -> None:
    res = ctx.res
    filas = _filas(ctx.ruta, "Crédito y operaciones productiv")
    i_enc = next(i for i, f in enumerate(filas) if any(norm(c) == "PROVINCIA" for c in f) and any(norm(c) == "ANO" or norm(c) == "AÑO" for c in f))
    df = pd.DataFrame(filas[i_enc + 1:], columns=[str(c) for c in filas[i_enc]])
    res.filas_leidas = len(df)
    df = ubicar(res, df, columna(df, "Provincia"), columna(df, "Cantón", "Canton"))
    anio = df[columna(df, "Año")].map(anio_desde_texto)
    mes = df[columna(df, "Mes")].map(mes_desde_texto)
    ok = anio.notna() & mes.notna()
    df = df[ok].copy()
    df["_periodo"] = [Periodo.mes(int(a), int(m)) for a, m in zip(anio[ok], mes[ok])]
    df["monto"] = a_numero(df[next(c for c in df.columns if norm(c).startswith("VALOR"))])
    df["sector"] = df[columna(df, "Sector")].map(lambda v: norm(v).capitalize() or None)
    res.filas_validas = len(df)
    if df.empty:
        res.info("sin_casos", "El paquete no registra crédito agropecuario en Galápagos.")
        return
    emitir(res, df, "ECO-08", valor="monto", desags=["sector"], niveles=["provincia", "canton"], anual=True)


@fuente("snp_reem", "SNP / INEC", "Registro Estadístico de Empresas — plazas de empleo registrado", r"ESTADISTICAS-DE-EMPRESAS",
        ["ECO-07"], periodicidad="Anual")
def reem(ctx: Contexto) -> None:
    res = ctx.res
    filas = _filas(ctx.ruta, "1.3.8.")
    titulo = " ".join(str(c) for f in filas[:3] for c in f)
    anio = anio_desde_texto(" ".join(str(c) for c in CalamineWorkbook.from_path(ctx.ruta).get_sheet_by_name("Índice").to_python()[0])) or 2022
    fila = next((f for f in filas if T.es_provincia(f[0])), None)
    if fila is None:
        res.error("sin_galapagos", "La tabla de plazas por provincia no trae Galápagos.")
        return
    v = _num(fila[1])
    out = [{"territorio": T.PROVINCIA, "periodo": Periodo.anio(anio), "valor": v,
            "nota": "Plazas de empleo registrado (promedio anual) — universo REEM."}]
    res.filas_leidas = res.filas_validas = 1
    emitir_tabla(res, out, "ECO-07")
    res.meta["titulo"] = titulo[:200]


@fuente("snp_precios", "SNP / MAG (SIPA)", "Precios mensuales del sector agrícola (paquete SNP)", r"PRECIOS_SECTOR_AGRICOLA",
        ["ECO-10"], periodicidad="Mensual", url="http://sipa.agricultura.gob.ec/index.php/sipa-estadisticas/estadisticas-economicas")
def precios(ctx: Contexto) -> None:
    """Hojas «Histórico …»: una fila por año, mes, provincia, cantón y producto, con el precio
    por presentación y por kilogramo. Galápagos aparece en pocas hojas (lácteos, pollo) y pocos
    meses: se publican los productos con precio por kilogramo."""
    res = ctx.res
    wb = CalamineWorkbook.from_path(ctx.ruta)
    partes = []
    for hoja in wb.sheet_names:
        if not norm(hoja).startswith("HISTORICO"):
            continue
        filas = wb.get_sheet_by_name(hoja).to_python()
        i_enc = next((i for i, f in enumerate(filas[:30]) if {"ANO", "MES", "PRODUCTO"} <= {norm(c) for c in f}), None)
        if i_enc is None:
            continue
        enc = [str(c) for c in filas[i_enc]]
        c_kg = next((c for c in enc if "KG" in norm(c)), None)
        if c_kg is None or not {"PROVINCIA", "CANTON"} <= {norm(c) for c in enc}:
            continue  # precios nacionales (ponderados) o sin precio por kilogramo
        df = pd.DataFrame(filas[i_enc + 1:], columns=enc)
        res.filas_leidas += len(df)
        df = df[df[columna(df, "Provincia")].map(lambda v: T.es_provincia(v))]
        if df.empty:
            continue
        df = ubicar(res, df, columna(df, "Provincia"), columna(df, "Cantón", "Canton"))
        df["usd_kg"] = a_numero(df[c_kg].astype(str))
        c_tipo = columna(df, "Tipo", obligatoria=False)
        compra = df[c_tipo].map(lambda v: norm(v) == "COMPRA") if c_tipo else pd.Series(False, index=df.index)
        df["producto"] = [f"{str(p).strip()} (precio de compra)" if c else str(p).strip()
                          for p, c in zip(df[columna(df, "Producto")], compra)]
        anio = df[columna(df, "Año")].map(anio_desde_texto)
        mes = df[columna(df, "Mes")].map(mes_desde_texto)
        ok = anio.notna() & mes.notna() & df["usd_kg"].notna() & df["_canton"].notna()
        df = df[ok].copy()
        df["_periodo"] = [Periodo.mes(int(a), int(m)) for a, m in zip(anio[ok], mes[ok])]
        partes.append(df[["_periodo", "_canton", "producto", "usd_kg"]])
    if not partes:
        res.info("sin_casos", "El paquete no trae precios por kilogramo de Galápagos.")
        return
    df = pd.concat(partes, ignore_index=True)
    res.filas_validas = len(df)
    nota = "Precio promedio por kilogramo que levanta el MAG (SIPA) en el cantón."
    canton = df.groupby(["_periodo", "_canton", "producto"], as_index=False)["usd_kg"].mean()
    filas = [{"territorio": f["_canton"], "periodo": f["_periodo"], "valor": round(float(f["usd_kg"]), 4),
              "desag": {"producto": f["producto"]}} for _, f in canton.iterrows()]
    prov = canton.groupby(["_periodo", "producto"], as_index=False).agg(usd_kg=("usd_kg", "mean"), n=("_canton", "nunique"))
    filas += [{"territorio": T.PROVINCIA, "periodo": f["_periodo"], "valor": round(float(f["usd_kg"]), 4),
               "desag": {"producto": f["producto"]},
               "nota": f"Promedio simple de los {int(f['n'])} cantones con precio levantado." if f["n"] > 1 else
                       "Un solo cantón con precio levantado."} for _, f in prov.iterrows()]
    emitir_tabla(res, filas, "ECO-10", nota=nota)
