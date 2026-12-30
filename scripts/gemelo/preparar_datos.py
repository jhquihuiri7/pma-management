#!/usr/bin/env python3
"""Gemelo Galápagos: saca los datos del visor 3D original y los deja listos para servir.

Lee el HTML contenedor, separa las cuatro islas, quita titulares, cédulas y rutas
internas, divide cada isla en partes JSON comprimidas y escribe un manifiesto.
No modifica el original ni contiene datos.

  python3 -I scripts/gemelo/preparar_datos.py ORIGINAL.html                     # ensayo: no guarda nada
  python3 -I scripts/gemelo/preparar_datos.py ORIGINAL.html --destino …/GEMELO  # publica

Cada parte es una lista de {"ruta": [...], "valor": ...}. Aplicarlas en el orden del
manifiesto (`base` va primero) reconstruye el objeto ATLAS que espera el visor.
"""
import argparse
import base64
import collections
import copy
import gzip
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
import unicodedata
from concurrent.futures import ProcessPoolExecutor

VERSION = 1  # subir si cambia la limpieza o la división: genera otra revisión
ISLAS = ("santa-cruz", "san-cristobal", "isabela", "floreana")
MAX_PARTE = 6_000_000  # Chrome en incógnito falla con respuestas de más de ~7 MB

COLUMNAS_PERSONALES = re.compile(
    r"titular|propietari|c[eé]dula|^ruc$|posesionari|due[nñ]o|tel[eé]fono|celular|correo|e-?mail", re.I)
INTERNO = {
    "ruta de Windows": re.compile(r"(?<![A-Za-z])[A-Za-z]:[\\/](?!/)"),
    "ruta de red": re.compile(r"\\\\\w|file:/", re.I),
    "ruta de servidor": re.compile(r"/(?:home|Users|mnt|media|srv)/"),
    "correo": re.compile(r"[\w.+-]+@[\w-]+\.\w{2,}"),
    "conexión a base de datos": re.compile(r"\b(?:dbname|host|user|password)=", re.I),
}
# Titulares que son entidades: su nombre puede aparecer también como lugar u obra.
ENTIDADES = [{"UNIVERSIDAD"}, {"MUNICIPIO"}, {"GOBIERNO"}, {"MINISTERIO"}, {"ARMADA"}, {"PARQUE", "NACIONAL"}]


class ErrorDatos(Exception):
    pass


# ── Lectura ────────────────────────────────────────────────────────────────

def leer_islas(ruta):
    """Devuelve la huella del HTML y el bloque comprimido de cada isla."""
    with open(ruta, "rb") as f:
        crudo = f.read()
    bloques = {m[1].decode(): m[2] for m in re.finditer(
        rb'<script type="application/octet-stream" id="datos-([a-z-]+)">([^<]*)</script>', crudo)}
    if set(bloques) != set(ISLAS):
        raise ErrorDatos(f"islas encontradas {sorted(bloques)}; se esperaban {sorted(ISLAS)}")
    return hashlib.sha256(crudo).hexdigest(), bloques


def leer_atlas(bloque):
    html = gzip.decompress(base64.b64decode(bloque)).decode("utf-8")
    marca = "<script>window.ATLAS="
    if html.count(marca) != 1:
        raise ErrorDatos("no hay un único window.ATLAS en la página de la isla")
    return json.JSONDecoder().raw_decode(html, html.index(marca) + len(marca))[0]


# ── Limpieza ───────────────────────────────────────────────────────────────

def limpiar(original):
    atlas = copy.deepcopy(original)
    quitado = {"columnas": [], "qgisLayerXml": 0}
    for i, capa in enumerate(atlas["layers"]):
        if capa.pop("qgisLayerXml", None) is not None:
            quitado["qgisLayerXml"] += 1
        tabla = capa.get("attributes")
        if not tabla:
            continue
        fuera = {j for j, c in enumerate(tabla["columns"]) if COLUMNAS_PERSONALES.search(c)}
        if fuera:
            quitado["columnas"] += [{"capa": i, "columna": tabla["columns"][j]} for j in sorted(fuera)]
            tabla["columns"] = [c for j, c in enumerate(tabla["columns"]) if j not in fuera]
            tabla["rows"] = [[v for j, v in enumerate(f) if j not in fuera] for f in tabla["rows"]]
    return atlas, quitado


# ── División ───────────────────────────────────────────────────────────────

def dividir(atlas):
    """Reparte el atlas en partes: [(nombre, uso, [{ruta, valor}])]. `atlas` se consume."""
    partes = []

    def sacar(nombre, uso, rutas):
        trozos = []
        for ruta in rutas:
            nodo = atlas
            for paso in ruta[:-1]:
                nodo = nodo[paso]
            ultimo = ruta[-1]
            if isinstance(nodo, list):
                valor, nodo[ultimo] = nodo[ultimo], None
            elif ultimo in nodo:
                valor = nodo.pop(ultimo)
            else:
                continue
            trozos.append({"ruta": list(ruta), "valor": valor})
        if trozos:
            partes.append((nombre, uso, trozos))

    capas = range(len(atlas["layers"]))
    for i in capas:
        sacar(f"atributos-{i}", "tabla", [("layers", i, "attributes")])
    for i in capas:
        sacar(f"capa-{i}", "capa", [("layers", i, k) for k in ("image", "detail", "fill", "labels")])
    for i in range(len(atlas["geometry"])):
        sacar(f"lineas-{i}", "capa", [("geometry", i)])
    sacar("terreno", "inicio", [("dem",), ("land",)])
    sacar("mallas", "cuencas", [("cuencas", i, "G") for i in range(len(atlas["cuencas"]))])
    sacar("cuencas", "cuencas", [("cuencas",)])
    sacar("clima", "cuencas", [("comunes",)])
    sacar("realista", "realista", [("real", k) for k in ("alb", "par", "mat", "pen", "mar", "edificios")])
    sacar("infraestructura", "infraestructura", [("infra",), ("inunda",)])
    sacar("terreno-fino", "infraestructura", [("fino",)])
    partes.append(("base", "inicio", [{"ruta": [], "valor": atlas}]))
    # `cuencas` crea la lista donde `mallas` escribe: va antes.
    orden = {"base": 0, "terreno": 1, "cuencas": 2}
    return sorted(partes, key=lambda p: orden.get(p[0], 3))


def armar(partes):
    """Inverso de `dividir`. Es lo mismo que tendrá que hacer el visor."""
    atlas = None
    for trozos in partes:
        for t in trozos:
            if not t["ruta"]:
                atlas = t["valor"]
                continue
            nodo = atlas
            for paso in t["ruta"][:-1]:
                nodo = nodo[paso]
            nodo[t["ruta"][-1]] = t["valor"]
    return atlas


# ── Verificación ───────────────────────────────────────────────────────────

def comparar(original, servido):
    """Lo servido es el original menos los campos quitados, y nada más."""
    def igual(a, b, donde):
        if json.dumps(a, sort_keys=True) != json.dumps(b, sort_keys=True):
            raise ErrorDatos(f"{donde} no coincide con el original")

    igual(sorted(original), sorted(servido), "la lista de campos")
    for k in original:
        if k != "layers":
            igual(original[k], servido[k], k)
    if len(original["layers"]) != len(servido["layers"]):
        raise ErrorDatos("cambió el número de capas")
    for i, (a, b) in enumerate(zip(original["layers"], servido["layers"])):
        igual(sorted(set(a) - {"qgisLayerXml"}), sorted(b), f"capa {i}: campos")
        for k in b:
            if k != "attributes":
                igual(a[k], b[k], f"capa {i}: {k}")
        if "attributes" in b:
            ta, tb = a["attributes"], b["attributes"]
            quedan = [c for c in ta["columns"] if not COLUMNAS_PERSONALES.search(c)]
            igual(quedan, tb["columns"], f"capa {i}: columnas")
            igual({k: v for k, v in ta.items() if k not in ("columns", "rows")},
                  {k: v for k, v in tb.items() if k not in ("columns", "rows")}, f"capa {i}: tabla")
            pos = [ta["columns"].index(c) for c in quedan]
            igual([[f[j] for j in pos] for f in ta["rows"]], tb["rows"], f"capa {i}: filas")


def normal(texto):
    sin = unicodedata.normalize("NFKD", texto.upper())
    return "".join(c for c in sin if not unicodedata.combining(c))


def personas(original):
    """Nombres e identificaciones de los titulares, tal como están en el original."""
    nombres, ids = set(), set()
    for capa in original["layers"]:
        tabla = capa.get("attributes") or {"columns": [], "rows": []}
        for j, c in enumerate(tabla["columns"]):
            if not COLUMNAS_PERSONALES.search(c):
                continue
            for v in {str(f[j]) for f in tabla["rows"] if f[j]}:
                numeros = re.findall(r"\d{6,13}", v)
                ids.update(numeros)
                if not numeros:
                    nombres.add(frozenset(re.findall(r"[A-Z0-9Ñ]+", normal(v))))
    return {n for n in nombres if len(n) > 1}, ids


def textos(v):
    if isinstance(v, dict):
        for k, x in v.items():
            yield k
            yield from textos(x)
    elif isinstance(v, list):
        for x in v:
            yield from textos(x)
    elif isinstance(v, str):
        # Los bloques base64 son números empaquetados o imágenes, no texto.
        if not v.startswith("data:") and not re.fullmatch(r"[A-Za-z0-9+/=]{200,}", v):
            yield v
    elif isinstance(v, int) and not isinstance(v, bool) and abs(v) >= 100000:
        yield str(v)


def buscar_fugas(servido, nombres, ids):
    """Lista de fugas, sin repetir el dato personal en el mensaje."""
    fugas = collections.Counter()
    por_palabra = collections.defaultdict(set)
    for i, t in enumerate(sorted(set(textos(servido)))):
        for que, patron in INTERNO.items():
            if patron.search(t):
                fugas[que] += 1
        fugas["identificación de titular"] += sum(n in ids for n in re.findall(r"(?<![\d.])\d{6,13}(?!\d)", t))
        for linea, renglon in enumerate(normal(t).split("\n")):
            for p in re.findall(r"[A-Z0-9Ñ]+", renglon):
                por_palabra[p].add((i, linea))
    # Todas las palabras del nombre en un mismo texto, en cualquier orden.
    for n in nombres:
        if set.intersection(*(por_palabra.get(p, set()) for p in n)):
            if not any(e <= n for e in ENTIDADES):
                fugas["nombre de titular"] += 1
    for capa in servido["layers"]:
        for c in (capa.get("attributes") or {}).get("columns", []):
            if COLUMNAS_PERSONALES.search(c):
                fugas["columna personal"] += 1
    return +fugas


# ── Proceso de una isla ────────────────────────────────────────────────────

def procesar(isla, bloque, revision, fuente, carpeta):
    original = leer_atlas(bloque)
    if original["cfg"]["clave"] != isla:
        raise ErrorDatos(f"{isla}: el atlas dice ser {original['cfg']['clave']}")
    atlas, quitado = limpiar(original)
    lista = []
    os.makedirs(carpeta)
    for nombre, uso, trozos in dividir(atlas):
        crudo = json.dumps(trozos, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        gz = gzip.compress(crudo, 9, mtime=0)
        if len(gz) > MAX_PARTE:
            raise ErrorDatos(f"{isla}/{nombre}: {len(gz)} bytes, más de {MAX_PARTE}")
        archivo = f"{nombre}.json.gz"
        with open(os.path.join(carpeta, archivo), "wb") as f:
            f.write(gz)
        lista.append({"nombre": nombre, "uso": uso, "archivo": archivo, "bytes": len(gz),
                      "bytesSinComprimir": len(crudo), "sha256": hashlib.sha256(gz).hexdigest()})
    manifiesto = {
        "formato": VERSION, "isla": isla, "nombre": original["cfg"]["nombre"], "revision": revision,
        "crs": original["crs"], "bounds": original["bounds"], "fuente": fuente, "quitado": quitado,
        "partes": lista,
    }
    with open(os.path.join(carpeta, "manifiesto.json"), "w", encoding="utf-8") as f:
        json.dump(manifiesto, f, ensure_ascii=False, indent=2)

    # Se verifica lo escrito, no lo que quedó en memoria.
    servido = armar(leer_partes(carpeta))
    comparar(original, servido)
    nombres, ids = personas(original)
    with open(os.path.join(carpeta, "manifiesto.json"), encoding="utf-8") as f:
        fugas = buscar_fugas({**servido, "_manifiesto": json.load(f)}, nombres, ids)
    if fugas:
        raise ErrorDatos(f"{isla}: datos que no deben salir: {dict(fugas)}")
    return {"isla": isla, "partes": len(lista), "bytes": sum(p["bytes"] for p in lista),
            "mayor": max((p["bytes"], p["nombre"]) for p in lista), "quitado": quitado,
            "buscados": (len(nombres), len(ids))}


def leer_partes(carpeta):
    with open(os.path.join(carpeta, "manifiesto.json"), encoding="utf-8") as f:
        manifiesto = json.load(f)
    for p in manifiesto["partes"]:
        with open(os.path.join(carpeta, p["archivo"]), "rb") as f:
            gz = f.read()
        if hashlib.sha256(gz).hexdigest() != p["sha256"]:
            raise ErrorDatos(f"{p['archivo']}: la huella no coincide")
        yield json.loads(gzip.decompress(gz))


# ── Publicación ────────────────────────────────────────────────────────────

def huellas(carpeta):
    r = {}
    for n in sorted(os.listdir(carpeta)):
        with open(os.path.join(carpeta, n), "rb") as f:
            os.posix_fadvise(f.fileno(), 0, 0, os.POSIX_FADV_DONTNEED)  # leer del NAS, no de la caché
            r[n] = hashlib.sha256(f.read()).hexdigest()
    return r


def publicar(origen, destino):
    """Copia una revisión completa. Nunca pisa una existente."""
    if os.path.exists(destino):
        if huellas(origen) == huellas(destino):
            return "ya estaba, idéntica"
        raise ErrorDatos(f"{destino} ya existe con otro contenido; subir VERSION en lugar de pisarla")
    os.makedirs(os.path.dirname(destino), exist_ok=True)
    parcial = tempfile.mkdtemp(prefix=".parcial-", dir=os.path.dirname(destino))
    try:
        for n in os.listdir(origen):
            with open(os.path.join(origen, n), "rb") as a, open(os.path.join(parcial, n), "wb") as b:
                shutil.copyfileobj(a, b)
                b.flush()
                os.fsync(b.fileno())
        if huellas(origen) != huellas(parcial):
            raise ErrorDatos(f"la copia en {destino} no coincide")
        os.rename(parcial, destino)
    except BaseException:
        shutil.rmtree(parcial, ignore_errors=True)
        raise
    return "publicada"


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("original")
    ap.add_argument("--destino", help="carpeta GEMELO del NAS; sin ella solo se comprueba")
    ap.add_argument("--procesos", type=int, default=2)
    a = ap.parse_args(argv)
    if a.destino and "GEO" in os.path.abspath(a.destino).split(os.sep):
        raise ErrorDatos("nunca dentro de GEO/: /storage/GEO entrega cualquier archivo a quien usa el Geoportal")
    if a.destino and not os.path.isdir(a.destino):
        raise ErrorDatos(f"no existe {a.destino} (¿está montado el NAS?)")

    sha, bloques = leer_islas(a.original)
    revision = f"{sha[:8]}-v{VERSION}"
    fuente = {"archivo": os.path.basename(a.original), "sha256": sha}
    with tempfile.TemporaryDirectory(prefix="gemelo-") as tmp, ProcessPoolExecutor(a.procesos) as ex:
        tareas = [ex.submit(procesar, i, bloques[i], revision, fuente, os.path.join(tmp, i)) for i in ISLAS]
        for r in [t.result() for t in tareas]:  # las cuatro bien, o no se publica ninguna
            columnas = ", ".join(c["columna"] for c in r["quitado"]["columnas"]) or "ninguna"
            print(f"{r['isla']:14s} {r['partes']} partes, {r['bytes']/1e6:.1f} MB; mayor {r['mayor'][1]} "
                  f"{r['mayor'][0]/1e6:.1f} MB; columnas quitadas: {columnas}; qgisLayerXml: "
                  f"{r['quitado']['qgisLayerXml']}; sin rastro de {r['buscados'][0]} nombres y {r['buscados'][1]} ids")
        for i in ISLAS if a.destino else ():
            destino = os.path.join(a.destino, i, revision)
            print(f"{destino}: {publicar(os.path.join(tmp, i), destino)}")
    if not a.destino:
        print("Ensayo correcto: no se guardó nada.")


if __name__ == "__main__":
    try:
        main()
    except ErrorDatos as e:
        sys.exit(f"ERROR: {e}")
