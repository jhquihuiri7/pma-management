"""Catálogo territorial de Galápagos y resolución de lo que escribe cada fuente.

Regla de oro (hallazgo de la revisión de datos): nunca se filtra por nombre de
cantón o parroquia sin antes confirmar la provincia, porque hay homónimos en
el continente (el cantón Alfredo Baquerizo Moreno está en Guayas; hay
parroquias San Cristóbal y Santa Cruz en otras provincias).
"""
from __future__ import annotations

import re
from dataclasses import dataclass

from .texto import a_entero_texto, norm

PAIS = "EC"
PROVINCIA = "20"
NOMBRE_PROVINCIA = "Galápagos"

CANTONES = {
    "2001": "San Cristóbal",
    "2002": "Isabela",
    "2003": "Santa Cruz",
}

PARROQUIAS = {
    "200150": ("2001", "Puerto Baquerizo Moreno"),
    "200151": ("2001", "El Progreso"),
    "200152": ("2001", "Isla Santa María (Floreana)"),
    "200250": ("2002", "Puerto Villamil"),
    "200251": ("2002", "Tomás de Berlanga"),
    "200350": ("2003", "Puerto Ayora"),
    "200351": ("2003", "Bellavista"),
    "200352": ("2003", "Santa Rosa"),
}

# Islas pobladas o con puerto/aeropuerto. Padre = cantón que las administra.
ISLAS = {
    "ISL-SCR": ("2001", "Isla San Cristóbal"),
    "ISL-FLO": ("2001", "Isla Floreana"),
    "ISL-ISA": ("2002", "Isla Isabela"),
    "ISL-SCZ": ("2003", "Isla Santa Cruz"),
    "ISL-BAL": ("2003", "Isla Baltra"),
}

PUERTOS = {
    "PTO-SCZ": ("ISL-SCZ", "Puerto Ayora (Santa Cruz)"),
    "PTO-BAL": ("ISL-BAL", "Baltra"),
}

# Estaciones meteorológicas del INAMHI en Galápagos (código INAMHI → isla,
# nombre, lat, lon, altitud). Tomadas de las series de precipitación y
# temperatura 1960-2018 de datos abiertos. Bahía San Salvador (isla Santiago)
# cuelga de la provincia porque Santiago no tiene parroquia ni puerto poblado.
ESTACIONES = {
    "EST-M0071": ("ISL-BAL", "Seymour Aeropuerto", -0.433333, -90.283333, 16),
    "EST-M0191": ("ISL-SCZ", "Charles Darwin INAMHI", -0.743056, -90.3025, 6),
    "EST-M0192": ("ISL-SCZ", "Bellavista - Isla Santa Cruz", -0.7, -90.366667, 194),
    "EST-M0193": ("ISL-SCR", "El Progreso - Socavón", -0.9, -89.566667, 250),
    "EST-M0194": ("ISL-ISA", "Puerto Villamil - Isla Isabela", -0.961111, -90.95675, 6),
    "EST-M0221": ("ISL-SCR", "San Cristóbal - Galápagos", -0.904056, -89.614306, 6),
    "EST-M0507": ("ISL-SCR", "Pampa Mía - Isla San Cristóbal", -0.85, -89.483333, 400),
    "EST-M0508": ("ISL-SCR", "La Soledad - Isla San Cristóbal", -0.866667, -89.55, 300),
    "EST-M0509": ("ISL-FLO", "La Playa - Isla Floreana", -1.266667, -90.483333, 4),
    "EST-M0510": ("ISL-FLO", "Asilo de la Paz - Isla Floreana", -1.266667, -90.483333, 300),
    "EST-M0511": ("ISL-SCZ", "Santa Rosa - Galápagos", -0.7, -90.366667, 194),
    "EST-M0514": ("ISL-ISA", "Volcán Santo Tomás", -0.85, -91.033333, 360),
    "EST-M0601": ("ISL-BAL", "Charles Darwin INECEL", -0.433333, -90.283333, 6),
    "EST-M0602": ("20", "Bahía San Salvador (isla Santiago)", -0.2, -90.833333, 0),
    "EST-M0908": ("ISL-ISA", "Tomás de Berlanga", -0.833333, -91.083333, 450),
    "EST-M1118": ("ISL-SCR", "San Cristóbal - INOCAR", -0.9, -89.616667, 6),
    "EST-M1119": ("ISL-SCZ", "Santa Cruz - INOCAR", -0.688889, -90.411111, 205),
    "EST-M1122": ("ISL-BAL", "Isla Baltra - INOCAR", -0.466667, -90.25, 0),
}

NOMBRES_CANTON = {norm(v): k for k, v in CANTONES.items()}

# Variantes de nombre de parroquia vistas en INEC, SRI, MINEDUC, ECU 911 y ABG.
_PARROQUIA_VARIANTES = {
    "PUERTO BAQUERIZO MORENO": "200150",
    "PTO BAQUERIZO MORENO": "200150",
    "PTO. BAQUERIZO MORENO": "200150",
    "EL PROGRESO": "200151",
    "ISLA SANTA MARIA (FLOREANA)": "200152",
    "ISLA SANTA MARIA FLOREANA": "200152",
    "SANTA MARIA (FLOREANA)": "200152",
    "SANTA MARIA": "200152",
    "FLOREANA": "200152",
    "ISLA SANTA MARIA": "200152",
    "PUERTO VILLAMIL": "200250",
    "TOMAS DE BERLANGA": "200251",
    "TOMAS DE BERLANGA (SANTO TOMAS)": "200251",
    "SANTO TOMAS": "200251",
    "PUERTO AYORA": "200350",
    "BELLAVISTA": "200351",
    "BELLA VISTA": "200351",
    "SANTA ROSA": "200352",
    "SANTA ROSA (INCLUYE LA ISLA BALTRA)": "200352",
}
# Las cabeceras a veces llegan con el nombre del cantón (SRI, ECU 911).
_CABECERA_POR_CANTON = {"2001": "200150", "2002": "200250", "2003": "200350"}


def es_provincia(valor: object) -> bool:
    """¿El valor (nombre o código) es la provincia de Galápagos?"""
    codigo = a_entero_texto(valor)
    if codigo:
        return codigo.zfill(2) == PROVINCIA
    n = norm(valor)
    return n in {"GALAPAGOS", "PROVINCIA DE GALAPAGOS", "GALAPAGOS (INSULAR)", "REGION INSULAR"} or n.startswith("GALAPAGOS")


def _quitar_sufijo(n: str) -> str:
    # INEC: "PUERTO AYORA, CABECERA CANTONAL"; "SANTA CRUZ (CABECERA CANTONAL)".
    n = re.split(r",| - ", n)[0].strip()
    n = re.sub(r"\((CABECERA|URBANA|RURAL)[^)]*\)", "", n).strip()
    return n


def canton_por_nombre(valor: object) -> str | None:
    n = _quitar_sufijo(norm(valor))
    return NOMBRES_CANTON.get(n)


def canton_por_codigo(valor: object) -> str | None:
    codigo = a_entero_texto(valor)
    if not codigo:
        return None
    if len(codigo) <= 2:
        return None
    codigo = codigo.zfill(4)
    return codigo if codigo in CANTONES else None


def parroquia_por_codigo(valor: object) -> str | None:
    codigo = a_entero_texto(valor)
    if not codigo:
        return None
    codigo = codigo.zfill(6)
    return codigo if codigo in PARROQUIAS else None


def parroquia_por_nombre(valor: object, canton: str | None = None) -> str | None:
    n = _quitar_sufijo(norm(valor))
    if not n:
        return None
    codigo = _PARROQUIA_VARIANTES.get(n)
    if codigo and (canton is None or PARROQUIAS[codigo][0] == canton):
        return codigo
    # La parroquia urbana con el nombre del cantón es su cabecera.
    if canton and NOMBRES_CANTON.get(n) == canton:
        return _CABECERA_POR_CANTON[canton]
    # Nombres largos ("ISLA SANTA MARIA (FLOREANA) (CAB. EN PUERTO VELASCO IBARRA)"):
    # se buscan palabras que solo existen en una parroquia de Galápagos.
    for palabra, codigo in _PALABRAS_UNICAS:
        if palabra in n and (canton is None or PARROQUIAS[codigo][0] == canton):
            return codigo
    return None


_PALABRAS_UNICAS = [("FLOREANA", "200152"), ("VELASCO IBARRA", "200152"), ("BERLANGA", "200251"),
                    ("VILLAMIL", "200250"), ("AYORA", "200350"), ("BAQUERIZO", "200150"), ("BALTRA", "200352")]


@dataclass(frozen=True)
class Ubicacion:
    """Resultado de resolver una fila. `estado`: ok | fuera | incoherente | sin_dato."""

    estado: str
    canton: str | None = None
    parroquia: str | None = None


def resolver(provincia: object = None, canton: object = None, parroquia: object = None,
             exigir_provincia: bool = True) -> Ubicacion:
    """Resuelve provincia/cantón/parroquia (nombres o códigos) a códigos DPA.

    - fuera: la fila es de otra provincia (se descarta en silencio, contada).
    - incoherente: dice Galápagos pero el cantón no es de Galápagos (se descarta
      y se informa: el SRI publica filas así).
    - sin_dato: no trae territorio legible.
    """
    if exigir_provincia:
        if provincia is None or norm(provincia) == "":
            # Sin provincia solo vale un código de cantón/parroquia DPA completo.
            c = canton_por_codigo(canton)
            p = parroquia_por_codigo(parroquia)
            if p:
                return Ubicacion("ok", PARROQUIAS[p][0], p)
            if c:
                return Ubicacion("ok", c, None)
            return Ubicacion("sin_dato")
        if not es_provincia(provincia):
            return Ubicacion("fuera")
    c = canton_por_codigo(canton) or canton_por_nombre(canton)
    p = parroquia_por_codigo(parroquia)
    if p is None and parroquia is not None:
        p = parroquia_por_nombre(parroquia, c)
    if p and c and PARROQUIAS[p][0] != c:
        return Ubicacion("incoherente", c, None)
    if p and not c:
        c = PARROQUIAS[p][0]
    if c is None:
        if canton is not None and norm(canton) != "":
            return Ubicacion("incoherente")
        return Ubicacion("ok", None, None)
    return Ubicacion("ok", c, p)


def filas_territorio() -> list[dict]:
    """Semilla de obs_territorios (la usa scripts/generar_semilla.py)."""
    filas = [
        {"codigo": PAIS, "nivel": "pais", "nombre": "Ecuador", "padre": None, "dpa": False, "orden": 0},
        {"codigo": PROVINCIA, "nivel": "provincia", "nombre": NOMBRE_PROVINCIA, "padre": PAIS, "dpa": True, "orden": 1},
    ]
    for i, (c, nombre) in enumerate(CANTONES.items()):
        filas.append({"codigo": c, "nivel": "canton", "nombre": nombre, "padre": PROVINCIA, "dpa": True, "orden": 10 + i})
    for i, (p, (c, nombre)) in enumerate(PARROQUIAS.items()):
        filas.append({"codigo": p, "nivel": "parroquia", "nombre": nombre, "padre": c, "dpa": True, "orden": 20 + i})
    for i, (k, (c, nombre)) in enumerate(ISLAS.items()):
        filas.append({"codigo": k, "nivel": "isla", "nombre": nombre, "padre": c, "dpa": False, "orden": 40 + i})
    for i, (k, (isla, nombre)) in enumerate(PUERTOS.items()):
        filas.append({"codigo": k, "nivel": "puerto", "nombre": nombre, "padre": isla, "dpa": False, "orden": 50 + i})
    for i, (k, (padre, nombre, lat, lon, _alt)) in enumerate(ESTACIONES.items()):
        filas.append({"codigo": k, "nivel": "estacion", "nombre": nombre, "padre": padre, "dpa": False,
                      "lat": lat, "lon": lon, "orden": 60 + i})
    return filas


def componer_dpa(provincia: object, canton: object, parroquia: object = None) -> tuple[str | None, str | None]:
    """Algunas fuentes (ABG) parten el código DPA en tres columnas: 20 | 3 | 50.

    Devuelve (cantón, parroquia) como códigos completos (2003, 200350) solo si
    son de Galápagos. Acepta también el código ya completo en la columna de
    cantón (2003) o de parroquia (200350).
    """
    p = a_entero_texto(provincia)
    c = a_entero_texto(canton)
    q = a_entero_texto(parroquia) if parroquia is not None else ""
    if q and len(q) >= 5 and parroquia_por_codigo(q):
        cod = parroquia_por_codigo(q)
        return PARROQUIAS[cod][0], cod
    if c and len(c) >= 3:
        canton_cod = canton_por_codigo(c)
    elif p and c and p.zfill(2) == PROVINCIA:
        canton_cod = canton_por_codigo(PROVINCIA + c.zfill(2))
    else:
        canton_cod = None
    if canton_cod is None:
        return None, None
    parr = parroquia_por_codigo(canton_cod + q.zfill(2)) if q else None
    return canton_cod, parr
