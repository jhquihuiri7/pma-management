#!/usr/bin/env python3
"""Gemelo Galápagos: separa el código del visor 3D original, sin cambiarlo.

  python3 -I scripts/gemelo/extraer_visor.py ORIGINAL.html

Escribe apps/web/public/gemelo-visor/: una página por isla y sus estilos y
programas en archivos aparte, con los mismos bytes del original. Lo único que se
sustituye es `window.ATLAS=…`: los datos los pide cargar.js a la API, con sesión.
Lo que está en public/ se sirve sin sesión; ahí va código, nunca datos.
"""
import base64
import gzip
import hashlib
import json
import os
import re
import sys

ISLAS = ("santa-cruz", "san-cristobal", "isabela", "floreana")
DESTINO = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../apps/web/public/gemelo-visor")
# En el orden en que aparecen. La pareja del atlas no se escribe.
PROGRAMAS = ("three", "orbita", "sombreado", None, "figuras", "nucleo", "clima", "visor")
MARCA = "<script>window.ATLAS="
PRIVADO = re.compile(r"TITULAR|qgisLayerXml|[\w.+-]+@[\w-]+\.(?:com|ec|org|net)\b|/(?:home|Users|mnt)/|(?<![A-Za-z])[A-Z]:\\\w")


def pagina_sin_datos(bloque):
    html = gzip.decompress(base64.b64decode(bloque)).decode("utf-8")
    if html.count(MARCA) != 1:
        sys.exit("ERROR: no hay un único window.ATLAS")
    inicio = html.index(MARCA) + len(MARCA)
    _, fin = json.JSONDecoder().raw_decode(html, inicio)
    return html[:inicio] + html[fin:]


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    with open(sys.argv[1], "rb") as f:
        crudo = f.read()
    archivos, paginas = {}, {}
    for isla in ISLAS:
        m = re.search(rb'<script type="application/octet-stream" id="datos-' + isla.encode() + rb'">([^<]*)</script>', crudo)
        html = pagina_sin_datos(m[1])
        grupo = "santa-cruz" if isla == "santa-cruz" else "otras"
        lista, estilos = [], 0

        def guardar(nombre, texto):
            """Si el archivo es igual en todas las islas queda en comun/."""
            clave = (nombre, hashlib.sha256(texto.encode()).hexdigest())
            archivos.setdefault(clave, {"texto": texto, "grupos": set()})["grupos"].add(grupo)
            return clave

        def estilo(m):
            nonlocal estilos
            estilos += 1
            # El segundo estilo solo existe en Santa Cruz (infraestructura e inundación).
            nombre = ("base", "infraestructura", "paneles")[estilos - 1 if isla == "santa-cruz" else (estilos - 1) * 2]
            return f"@@{'|'.join(guardar(nombre + '.css', m[1]))}@@"

        html = re.sub(r"<style>(.*?)</style>", estilo, html, flags=re.S)
        programas = re.findall(r"<script>(.*?)</script>", html, re.S)
        if len(programas) != len(PROGRAMAS) or estilos != (3 if isla == "santa-cruz" else 2):
            sys.exit(f"ERROR: {isla} no tiene la forma esperada")
        for nombre, texto in zip(PROGRAMAS, programas):
            if nombre:
                lista.append(guardar(nombre + ".js", texto))
        html = re.sub(r"<script>.*?</script>\n?", "", html, flags=re.S)
        paginas[isla] = (html, lista)

    def ruta(clave):
        grupos = archivos[clave]["grupos"]
        return f"{'comun' if len(grupos) == 2 else next(iter(grupos))}/{clave[0]}"

    salida = {ruta(c): a["texto"] for c, a in archivos.items()}
    if len(salida) != len(archivos):
        sys.exit("ERROR: dos archivos distintos con el mismo nombre")
    for isla, (html, lista) in paginas.items():
        html = re.sub(r"@@(.*?)\|(.*?)@@", lambda m: f'<link rel="stylesheet" href="{ruta((m[1], m[2]))}">', html)
        cargador = f'<script src="cargar.js" data-isla="{isla}" data-programas="{" ".join(map(ruta, lista))}"></script>\n'
        salida[f"{isla}.html"] = html.replace("</body>", cargador + "</body>")
    for nombre, texto in salida.items():
        hallado = PRIVADO.search(texto)
        if hallado:
            sys.exit(f"ERROR: {nombre} contiene «{hallado[0]}»; no se escribió nada")
    for nombre, texto in salida.items():
        destino = os.path.join(DESTINO, nombre)
        os.makedirs(os.path.dirname(destino), exist_ok=True)
        with open(destino, "w", encoding="utf-8", newline="") as f:
            f.write(texto)
        print(f"{len(texto.encode()):>8}  {nombre}")


if __name__ == "__main__":
    main()
