"""Pruebas con datos inventados: python3 -m unittest discover -s scripts/gemelo"""
import base64
import copy
import gzip
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import preparar_datos as p  # noqa: E402

NOMBRE, CEDULA = "ZUTANO PÉREZ MENGANA INVENTADA", "0000000123"


def atlas(isla="floreana"):
    capa = {"name": "Predios", "image": "data:image/png;base64,AAAA", "labels": {"1400": [[1.5, 2, "7"]]},
            "qgisLayerXml": "<maplayer>C:/Users/alguien/x.gpkg</maplayer>",
            "attributes": {"source": "predios.shp", "columns": ["FID", "CLAVE", "TITULAR", "ID_TITULAR", "USO"],
                           "rows": [[1, "2001000000001", NOMBRE, CEDULA, "AGRÍCOLA"], [2, None, None, None, None]]}}
    return {"tree": {}, "bounds": [0, 0, 1, 1], "crs": "EPSG:32715", "layers": [capa, {"name": "Relieve", "image": "x"}],
            "dem": {"heights": "AA"}, "land": "x", "geometry": [{"groups": []}],
            "cuencas": [{"basin": {"code": "C01"}, "G": "AA", "T": "BB"}], "puntos": [], "comunes": {"eventos": []},
            "real": {"alb": "x", "par": None, "umbral": 92}, "cfg": {"clave": isla, "nombre": isla}}


def html(cambio=lambda a: None):
    partes = []
    for i in p.ISLAS:
        a = atlas(i)
        cambio(a)
        pagina = f"<script>window.ATLAS={json.dumps(a)};</script>".encode()
        partes.append(f'<script type="application/octet-stream" id="datos-{i}">'
                      f"{base64.b64encode(gzip.compress(pagina, mtime=0)).decode()}</script>")
    return "".join(partes)


class Datos(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.dir = t.name
        self.nas = os.path.join(t.name, "GEMELO")
        os.mkdir(self.nas)

    def correr(self, cambio=lambda a: None, destino=True):
        ruta = os.path.join(self.dir, "o.html")
        with open(ruta, "w") as f:
            f.write(html(cambio))
        p.main([ruta] + (["--destino", self.nas] if destino else []))

    def fugas(self, cambio):
        a = atlas()
        limpio, _ = p.limpiar(a)
        cambio(limpio)
        return p.buscar_fugas(limpio, *p.personas(a))

    def test_publica_y_reconstruye(self):
        self.correr()
        rev = os.path.join(self.nas, "floreana", os.listdir(os.path.join(self.nas, "floreana"))[0])
        servido = p.armar(p.leer_partes(rev))
        self.assertEqual(servido["layers"][0]["attributes"]["columns"], ["FID", "CLAVE", "USO"])
        self.assertEqual(servido["layers"][0]["attributes"]["rows"], [[1, "2001000000001", "AGRÍCOLA"], [2, None, None]])
        self.assertNotIn("qgisLayerXml", servido["layers"][0])
        self.assertEqual(servido["cuencas"], atlas()["cuencas"])
        for n in os.listdir(rev):
            with open(os.path.join(rev, n), "rb") as f:
                b = f.read()
            self.assertNotIn(b"ZUTANO", gzip.decompress(b) if n.endswith("gz") else b)
        self.correr()  # repetir no falla ni duplica
        self.assertEqual(len(os.listdir(os.path.join(self.nas, "floreana"))), 1)

    def test_no_pisa_una_revision_distinta(self):
        self.correr()
        d = os.path.join(self.nas, "isabela")
        rev = os.path.join(d, os.listdir(d)[0])
        with open(os.path.join(rev, "base.json.gz"), "ab") as f:
            f.write(b"x")
        with self.assertRaisesRegex(p.ErrorDatos, "ya existe"):
            self.correr()

    def test_ensayo_no_guarda(self):
        self.correr(destino=False)
        self.assertEqual(os.listdir(self.nas), [])

    def test_una_fuga_impide_publicar_todo(self):
        def cambio(a):
            if a["cfg"]["clave"] == "floreana":
                a["real"]["nota"] = f"casa de {NOMBRE}"
        with self.assertRaisesRegex(p.ErrorDatos, "nombre de titular"):
            self.correr(cambio)
        self.assertEqual(os.listdir(self.nas), [])

    def test_detecta(self):
        poner = lambda v: lambda a: a["real"].update(nota=v)
        self.assertFalse(self.fugas(lambda a: None))
        for v in (NOMBRE, "Mengana Inventada, Zutano Perez", f"id {CEDULA}", "x C:\\datos\\y", "\\\\servidor\\z",
                  "/home/alguien/y", "alguien@ejemplo.com", "host=10.0.0.1"):
            with self.subTest(v):
                self.assertTrue(self.fugas(poner(v)))
        self.assertTrue(self.fugas(lambda a: a["layers"][0]["attributes"]["columns"].append("PROPIETARIO")))
        self.assertFalse(self.fugas(poner("Zutano y otra calle")))

    def test_comparar_detecta_perdidas(self):
        limpio, _ = p.limpiar(atlas())
        p.comparar(atlas(), limpio)
        for cambio in (lambda a: a["cuencas"][0].update(T="CC"), lambda a: a["layers"][0]["attributes"]["rows"].pop(),
                       lambda a: a["layers"][0].pop("labels"), lambda a: a.pop("puntos")):
            a = copy.deepcopy(limpio)
            cambio(a)
            with self.assertRaises(p.ErrorDatos):
                p.comparar(atlas(), a)

    def test_nunca_en_geo(self):
        geo = os.path.join(self.dir, "GEO", "gemelo")
        os.makedirs(geo)
        with self.assertRaisesRegex(p.ErrorDatos, "GEO"):
            p.main(["x.html", "--destino", geo])


if __name__ == "__main__":
    unittest.main()
