# Plan de carga de «Cartografía Galápagos_07_12_2026.zip» en el mapa vacío
# «Rutas y Predios Criticos Enos 2026 Galapagos» (2026-12-07).
# Sigue el proyecto QGIS de la entrega: mismo orden, misma visibilidad, mismos
# datos (los geopackages «Fuentes QGIS» donde el proyecto los usa: los shapefiles
# exportados perdieron 282 polígonos de predios en San Cristóbal y 21 en Floreana,
# y recortan los nombres de campo) y su simbología traducida al Geoportal.
#   python3 -I cartografia_build_plan.py <work> <delivery dir> <qgs> <qgz> <staging>
import sys, os, re, json, math, zipfile, glob, xml.etree.ElementTree as ET

work, delivery, qgs, qgz, staging = sys.argv[1:6]
TAG = "ENOS 2026"
TITLE = "Rutas y Predios Criticos Enos 2026 Galapagos"
MAX_BYTES = 75 * 1024 * 1024
MM = 3.6  # px por mm, la misma escala de las traducciones anteriores del mapa

jobs = json.load(open(os.path.join(work, "jobs.json")))
root = ET.parse(qgs).getroot()
maplayers = {m.findtext("id"): m for m in root.iter("maplayer")}

ISLANDS = {
    "San Cristóbal": ([-89.70, -0.98, -89.20, -0.65], "San Cristobal"),
    "Santa Cruz": ([-90.65, -0.95, -89.95, -0.35], "Santa Cruz"),
    "Isabela": ([-91.70, -1.10, -90.70, 0.20], "Isabela"),
    "Floreana": ([-90.56, -1.40, -90.30, -1.17], "Floreana"),
}
NULLS_OK = {"floreana_rios_orden_de_strahler_1_2_3": 18, "isabela_curvas_de_nivel_10_m": 10,
            "san_cristobal_predios_rurales_criticos_san_cristobal": 282, "floreana_predios_rurales_criticos_floreana": 21,
            "san_cristobal_rios_orden_de_strahler_1_2_3": 1}

def is_empty(c):
    if not c: return True
    if isinstance(c[0], (int, float)): return False
    return all(is_empty(x) for x in c)

# ── utilidades de estilo ────────────────────────────────────────────────────
def rgba(s):
    p = [x for x in re.split(r"[ ,]+", s or "") if x]
    if len(p) < 3 or not all(re.fullmatch(r"-?\d+(\.\d+)?", x) for x in p[:4]):
        return None, 1.0
    r, g, b = (int(float(v)) for v in p[:3])
    a = int(float(p[3])) / 255 if len(p) > 3 else 1.0
    return "#%02x%02x%02x" % (r, g, b), round(a, 3)

def opts(sl):
    d = {}
    o = sl.find("Option")
    if o is not None:
        for x in o.findall("Option"):
            if x.get("name"): d[x.get("name")] = x.get("value")
    for x in sl.findall("prop"): d[x.get("k")] = x.get("v")
    return d

def px(value, unit, minimum=1):
    v = float(value or 0)
    if unit in (None, "", "MM"): v *= MM
    elif unit == "Point": v *= 4 / 3
    elif unit == "Pixel": pass
    else: raise ValueError(f"unidad no prevista: {unit}")
    return max(minimum, int(round(v)))

def pxw(value, unit):
    """Grosores de línea y borde: al medio píxel, mínimo 0,5 (las curvas intermedias miden 0,12 mm)."""
    v = float(value or 0)
    if unit in (None, "", "MM"): v *= MM
    elif unit == "Point": v *= 4 / 3
    elif unit != "Pixel": raise ValueError(f"unidad no prevista: {unit}")
    w = max(0.5, round(v * 2) / 2)
    return int(w) if w == int(w) else w

def num(x):
    return str(int(x)) if x == int(x) else str(x)

def dash_for(style, width, d):
    if d.get("use_custom_dash") == "1":
        return " ".join(str(px(x, d.get("customdash_unit") or "MM")) for x in d.get("customdash", "").split(";") if x)
    if style == "dash": return f"{num(4 * width)} {num(2 * width)}"
    if style == "dot": return f"{num(width)} {num(2 * width)}"
    if style in ("dash dot", "dash dot dot"): return f"{num(4 * width)} {num(2 * width)} {num(width)} {num(2 * width)}"
    return None

def symbol_spec(sym, geometry):
    """Un <symbol> de QGIS → SymbolSpec del Geoportal (+ alpha del símbolo)."""
    layers = [sl for sl in sym.findall("layer") if sl.get("enabled", "1") != "0"]
    alpha = float(sym.get("alpha", 1))
    spec = {}
    if geometry == "Polygon":
        fill = next((sl for sl in layers if sl.get("class") == "SimpleFill"), None)
        line = next((sl for sl in layers if sl.get("class") == "SimpleLine"), None)
        if fill is not None:
            d = opts(fill)
            c, a = rgba(d.get("color"))
            spec["color"] = c
            spec["fillOpacity"] = round(a * alpha, 3) if d.get("style", "solid") != "no" else 0
            if d.get("outline_style") == "no":
                spec["strokeColor"] = None
            else:
                oc, oa = rgba(d.get("outline_color"))
                spec["strokeColor"] = oc
                w = pxw(d.get("outline_width"), d.get("outline_width_unit"))
                spec["strokeWidth"] = w
                dd = dash_for(d.get("outline_style"), w, {})
                if dd: spec["dash"] = dd
                if oa < 1: spec["_strokeAlpha"] = oa
        if line is not None:
            d = opts(line)
            lc, la = rgba(d.get("line_color"))
            w = pxw(d.get("line_width"), d.get("line_width_unit"))
            spec.update({"strokeColor": lc, "strokeWidth": w})
            dd = dash_for(d.get("line_style"), w, d)
            if dd: spec["dash"] = dd
        if "color" not in spec and line is not None:
            spec.update({"color": spec["strokeColor"], "fillOpacity": 0})
    elif geometry == "LineString":
        lines = [opts(sl) for sl in layers if sl.get("class") == "SimpleLine"]
        main = lines[-1]
        c, a = rgba(main.get("line_color"))
        w = pxw(main.get("line_width"), main.get("line_width_unit"))
        spec.update({"color": c, "strokeWidth": w})
        dd = dash_for(main.get("line_style"), w, main)
        if dd: spec["dash"] = dd
        if len(lines) > 1:
            cc, ca = rgba(lines[0].get("line_color"))
            spec.update({"casingColor": cc, "casingWidth": pxw(lines[0].get("line_width"), lines[0].get("line_width_unit"))})
    else:  # Point
        markers = [opts(sl) for sl in layers if sl.get("class") == "SimpleMarker"]
        main = markers[-1]
        c, a = rgba(main.get("color"))
        spec.update({"color": c, "fillOpacity": round(a * alpha, 3), "marker": main.get("name", "circle"),
                     "size": px(main.get("size"), main.get("size_unit"))})
        if main.get("outline_style") != "no":
            oc, oa = rgba(main.get("outline_color"))
            spec.update({"strokeColor": oc, "strokeWidth": pxw(main.get("outline_width"), main.get("outline_width_unit"))})
        else:
            spec["strokeColor"] = None
        if len(markers) > 1:
            h = markers[0]
            hc, ha = rgba(h.get("color"))
            spec.update({"haloColor": hc, "haloOpacity": round(ha, 2), "haloSize": px(h.get("size"), h.get("size_unit"))})
        if spec["marker"] not in ("circle", "square", "triangle", "diamond"):
            raise ValueError(f"marcador no previsto: {spec['marker']}")
    return spec

def label_style(ts, rendering):
    c, _ = rgba(ts.get("textColor"))
    size_pt = float(ts.get("fontSize", 8))
    if ts.get("fontSizeUnit") not in (None, "Point"): raise ValueError("tamaño de etiqueta en unidad no prevista")
    out = {"color": c, "size": int(round(size_pt * 4 / 3)),
           "bold": int(ts.get("fontWeight", 50)) >= 63 or ts.get("fontBold") == "1"}
    b = ts.find("text-buffer")
    if b is not None and b.get("bufferDraw") == "1":
        out["haloColor"] = rgba(b.get("bufferColor"))[0]
        out["haloWidth"] = px(b.get("bufferSize"), b.get("bufferSizeUnits") or "MM", 2)
    else:
        out["haloColor"] = None
        out["haloWidth"] = 0
    out["minZoom"] = None
    if rendering is not None and rendering.get("scaleVisibility") == "1" and float(rendering.get("scaleMax") or 0) > 0:
        out["minZoom"] = int(round(math.log2(559082264 / float(rendering.get("scaleMax")))))
    return out

BASE = {"ramp": "earth", "palette": "categorical", "classes": 5, "classification": "quantile", "size": 6, "color": "#3f7c5f"}

def km2(v):
    return f"{float(v):.1f}".replace(".", ",") + " km²"

# ── capa por capa ───────────────────────────────────────────────────────────
def kind_of(key):
    for k in ("vias_criticas", "cuenca_04_44_8", "rios_orden", "vias_cuenca", "vias_", "microcuencas", "cuencas", "curvas", "predio", "reserva"):
        if k in key: return k
    raise ValueError(key)

def clean_name(island, qname):
    n = qname.replace("_", " ")
    n = re.sub(r"\s*\((San Cristóbal|Santa Cruz|Isabela|Floreana)\)\s*$", "", n).strip()
    n = n.replace("Predio rural crítico", "Predios rurales críticos")
    return f"{island} · {n}" if island else n

def delivery_shapefile(island, kind):
    if not island or kind in ("cuenca_04_44_8", "vias_cuenca"): return None
    folder = os.path.join(delivery, ISLANDS[island][1])
    pats = {"vias_criticas": "vias_criticas_*.shp", "rios_orden": "Hidrologia/rios_orden_de_strahler_*.shp",
            "cuencas": "Hidrologia/cuencas_hidrograficas.shp", "microcuencas": "Hidrologia/microcuencas.shp",
            "curvas": "Hidrologia/curvas_de_nivel_10_m.shp", "predio": "predio*_rural*_critico*.shp", "vias_": "Hidrologia/vias_*.shp"}
    found = glob.glob(os.path.join(folder, pats[kind]))
    if kind == "rios_orden" and "cuenca_04" in kind: return None
    if len(found) != 1: raise ValueError(f"{island} {kind}: {found}")
    return found[0]

def shapefile_set(shp):
    base = shp[:-4]
    return sorted(p for p in glob.glob(glob.escape(base) + ".*") if os.path.splitext(p)[1].lower() in (".shp", ".shx", ".dbf", ".prj", ".cpg", ".qml", ".sbn", ".sbx", ".sld"))

def inspect(fc, area):
    types, nulls, outside = set(), 0, 0
    bbox = [math.inf, math.inf, -math.inf, -math.inf]
    def visit(c):
        nonlocal outside
        if isinstance(c[0], (int, float)):
            bbox[0] = min(bbox[0], c[0]); bbox[1] = min(bbox[1], c[1]); bbox[2] = max(bbox[2], c[0]); bbox[3] = max(bbox[3], c[1])
            if area and not (area[0] <= c[0] <= area[2] and area[1] <= c[1] <= area[3]): outside += 1
            return
        for x in c: visit(x)
    for f in fc["features"]:
        if not f["geometry"]: nulls += 1; continue
        types.add(f["geometry"]["type"].replace("Multi", "")); visit(f["geometry"]["coordinates"])
    return sorted(types), [round(x, 6) for x in bbox], nulls, outside

os.makedirs(os.path.join(staging, "data"), exist_ok=True)
os.makedirs(os.path.join(staging, "source"), exist_ok=True)

vector_jobs = [j for j in jobs if "key" in j and j["key"] != "santa_cruz_aguacatal"]
layers, notes = [], []
for order, j in enumerate(vector_jobs):
    key, ml = j["key"], maplayers[j["id"]]
    island = j["path"][1] if len(j["path"]) > 1 else None
    kind = kind_of(key)
    errors = []
    fc = json.load(open(os.path.join(work, "out/p/geojson", f"{key}.geojson")))
    info = open(os.path.join(work, "out/p/logs", f"{key}.ogrinfo")).read()
    gdal_count = int(re.search(r"Feature Count: (\d+)", info).group(1))
    if len(fc["features"]) != gdal_count: errors.append(f"registros: GDAL {gdal_count}, convertidos {len(fc['features'])}")

    # datos
    feats = fc["features"]
    for f in feats:
        if f["geometry"] and is_empty(f["geometry"]["coordinates"]):
            f["geometry"] = None  # geometría vacía en el original: queda en la tabla, como en las cargas anteriores
        p = f["properties"]
        if "fid_qgis" in p:
            f["properties"] = p = {"FID": p.pop("fid_qgis"), **p}
    dropped = 0
    if kind == "vias_" and island:
        keep = [f for f in feats if f["properties"].get("isla") == island]
        gone = [f for f in feats if f["properties"].get("isla") != island]
        if any(f["geometry"] for f in gone): errors.append("se quitarían registros de otra isla con geometría")
        if any(not f["geometry"] for f in keep): errors.append("registros de la isla sin geometría")
        dropped = len(gone); feats = keep
        if dropped: notes.append(f"{island} · vías: quedan {len(keep)} de {gdal_count} (los otros {dropped} son de otras islas y vienen sin geometría)")
    if kind == "predio":
        for f in feats:
            p = f["properties"]
            if p["AFECTADO_INUNDACION"] not in ("Si", "No"): errors.append(f"AFECTADO_INUNDACION inesperado: {p['AFECTADO_INUNDACION']}")
            p["CLASE_MAPA"] = "No afectado" if p["AFECTADO_INUNDACION"] == "No" else p["CATEGORIA_USO"]
    if kind == "cuencas":
        for f in feats:
            p = f["properties"]
            p["ETIQUETA"] = km2(p["area_km2"]) if p["tipo"] == "Cuenca" else None
    if kind == "cuenca_04_44_8":
        for f in feats:
            p = f["properties"]
            p["ETIQUETA"] = f"{p['nombre']} ({km2(p['area_km2'])})"
    fc = {"type": "FeatureCollection", "features": feats}

    types, bbox, nulls, outside = inspect(fc, ISLANDS[island][0] if island else None)
    geometry = types[0] if len(types) == 1 else None
    if len(types) != 1: errors.append(f"geometrías: {types}")
    if nulls != NULLS_OK.get(key, 0): errors.append(f"{nulls} registro(s) sin geometría")
    if outside: errors.append(f"{outside} vértice(s) fuera de {island}")

    # estilo
    r = ml.find("renderer-v2")
    syms = {s.get("name"): s for s in r.find("symbols")}
    style = dict(BASE)
    lo = ml.findtext("layerOpacity")
    style["opacity"] = float(lo) if lo else 1.0
    rtype = r.get("type")
    cats, other = [], None
    if rtype == "singleSymbol":
        spec = symbol_spec(syms["0"], geometry)
        alpha = float(syms["0"].get("alpha", 1))
        if geometry == "Polygon" and alpha < 1:
            spec["fillOpacity"] = round(spec.get("fillOpacity", 1) / alpha, 3) if spec.get("fillOpacity") else 0
            style["opacity"] = round(style["opacity"] * alpha, 3)
        spec.pop("_strokeAlpha", None)
        style.update({"mode": "single", "colorBy": None, "color": spec.get("strokeColor") if not spec.get("fillOpacity") else spec.get("color"),
                      "strokeWidth": spec.get("strokeWidth", 1), "symbol": {k: v for k, v in spec.items() if k != "color"}})
    elif rtype == "categorizedSymbol":
        style.update({"mode": "category", "colorBy": r.get("attr")})
        for c in r.find("categories"):
            if c.get("render") == "false": continue
            spec = symbol_spec(syms[c.get("symbol")], geometry)
            spec.pop("_strokeAlpha", None)
            if c.get("value") in ("", "NULL") or c.get("type") == "NULL":
                other = {"label": c.get("label"), **spec}
                continue
            cat = {"value": c.get("value"), **spec}
            if c.get("label") and c.get("label") != c.get("value"): cat["label"] = c.get("label")
            cats.append(cat)
    elif rtype == "RuleRenderer":
        field = "CLASE_MAPA" if kind == "predio" else "tipo"
        style.update({"mode": "category", "colorBy": field})
        for ru in r.find("rules").findall("rule"):
            flt = ru.get("filter") or ""
            m = re.search(r"END\s*=\s*'([^']+)'", flt) if kind == "predio" else re.search(r"\"tipo\"\s*=\s*'([^']+)'", flt)
            if not m: errors.append(f"regla no prevista: {ru.get('filter')}"); continue
            value = m.group(1)
            if value == "__NO_AFECTADO__": value = "No afectado"
            spec = symbol_spec(syms[ru.get("symbol")], geometry)
            sa = spec.pop("_strokeAlpha", None)
            if sa is not None and spec.get("strokeColor"):
                # contorno con transparencia (el Geoportal no la tiene por clase): mezclado sobre blanco
                h = spec["strokeColor"]; rgb = [int(h[i:i + 2], 16) for i in (1, 3, 5)]
                spec["strokeColor"] = "#%02x%02x%02x" % tuple(int(round(255 - (255 - v) * sa)) for v in rgb)
            cat = {"value": value, **spec}
            label = ru.get("label")
            if value == "No afectado": label = "No afectado · predio rural"
            if label and label != value: cat["label"] = label
            cats.append(cat)
    else:
        errors.append(f"renderizador no previsto: {rtype}")
    # Desajustes entre el estilo del proyecto y los datos (en QGIS esos objetos no se dibujarían):
    present = {str(f["properties"].get(style.get("colorBy"))) for f in feats} if style.get("colorBy") else set()
    if kind in ("cuencas", "cuenca_04_44_8"):
        # Santa Cruz e Isabela usan la plantilla de San Cristóbal («menores a 2 km²») y sus datos dicen «menores a 10 km²»
        for c in cats:
            mm = re.fullmatch(r"Áreas con cuencas menores a (\d+) km²", c["value"])
            if mm and c["value"] not in present:
                real = [v for v in present if re.fullmatch(r"Áreas con cuencas menores a \d+ km²", v)]
                if len(real) == 1:
                    n = re.search(r"(\d+) km²", real[0]).group(1)
                    notes.append(f"{island} · cuencas: la clase «{c['value']}» del proyecto pasa a «{real[0]}», el valor de los datos")
                    c["value"], c["label"] = real[0], f"Drenaje costero menor (< {n} km²)"
    if kind == "vias_criticas" and "Río de cuarto orden" in present and not any(c["value"] == "Río de cuarto orden" for c in cats):
        # el proyecto no trae clase de 4.º orden: sigue la progresión de las otras tres (como en el mapa anterior)
        third = next(c for c in cats if c["value"] == "Río de tercer orden")
        cats.append({**third, "value": "Río de cuarto orden", "label": "Cruce con río de 4.º orden", "color": "#4a0610",
                     "size": third["size"] + 3, "haloSize": third["haloSize"] + 3})
        notes.append(f"{island} · vías críticas: se agrega la clase de 4.º orden que el proyecto no trae")
    if cats: style["categories"] = cats
    if other: style["otherSymbol"] = other
    if style["mode"] == "category":
        style["strokeWidth"] = max([c.get("strokeWidth", 1) for c in cats] or [1])

    # etiquetas
    style["labels"], style["labelField"] = False, None
    lab = ml.find("labeling")
    if ml.get("labelsEnabled") == "1" and lab is not None:
        if lab.get("type") == "rule-based":
            rules = [ru for ru in lab.iter("rule") if ru.get("active") != "0"]
            if len(rules) != 1: errors.append("etiquetas por reglas no previstas")
            ru = rules[0]
            ts = ru.find("settings/text-style")
            field = ts.get("fieldName")
            only = re.search(r"\"tipo\"\s*=\s*'([^']+)'", ru.get("filter") or "")
            ls = label_style(ts, ru.find("settings/rendering"))
            if ls["minZoom"] is None: ls["minZoom"] = 14  # 15 000 curvas: sin tope serían ilegibles
            style.update({"labels": True, "labelField": field, "labelStyle": ls})
            for c in style.get("categories", []):
                if only and c["value"] != only.group(1): c["noLabel"] = True
        else:
            ts = lab.find(".//text-style")
            expr = ts.get("fieldName")
            ls = label_style(ts, lab.find(".//rendering"))
            if ts.get("isExpression") != "1": field = expr
            elif kind in ("cuencas", "cuenca_04_44_8"): field = "ETIQUETA"
            elif kind == "vias_": field = "nombre" if "trim(\"nombre\")" in expr else "tipo_via"
            elif kind == "predio": field = "FID"
            else: errors.append(f"expresión de etiqueta no prevista: {expr}"); field = None
            style.update({"labels": bool(field), "labelField": field, "labelStyle": ls})
            if kind == "vias_" and ts.get("isExpression") == "1":
                main = re.search(r"IN \(([^)]*)\)", expr).group(1)
                main = re.findall(r"'([^']+)'", main)
                for c in style.get("categories", []):
                    if c["value"] not in main: c["noLabel"] = True
                if style.get("otherSymbol"): style["otherSymbol"]["noLabel"] = True
            if kind == "predio":
                for c in style["categories"]:
                    if c["value"] == "No afectado": c["noLabel"] = True
    if style.get("otherSymbol") and "noLabel" in style["otherSymbol"]:
        style["otherSymbol"].pop("noLabel")  # OtherSymbol no tiene noLabel

    # comprobaciones de estilo
    fields = set().union(*(f["properties"].keys() for f in feats)) if feats else set()
    for fld in (style.get("colorBy"), style.get("labelField")):
        if fld and fld not in fields: errors.append(f"no existe el campo {fld}")
    if style.get("categories") and not style.get("otherSymbol"):
        known = {c["value"] for c in style["categories"]}
        missing = sorted({str(f["properties"].get(style["colorBy"])) for f in feats} - known)
        if missing: errors.append(f"valores sin categoría: {missing}")
    if len(style.get("categories") or []) > 200: errors.append("más de 200 categorías")

    text = json.dumps(fc, ensure_ascii=False, separators=(",", ":"))
    size = len(text.encode("utf-8"))
    if size > MAX_BYTES: errors.append("el GeoJSON supera 75 MB")
    data_rel, source_rel = f"data/{key}.geojson", f"source/{key}.zip"
    with open(os.path.join(staging, data_rel), "w", encoding="utf-8") as out:
        out.write(text)

    # zip de origen: la capa tal como la usa el proyecto + el shapefile de la entrega con su .qml + el proyecto QGIS
    members = []
    src = os.path.join(delivery, j["file"])
    if j["file"].endswith(".shp"):
        members += [(p, os.path.basename(p)) for p in shapefile_set(src)]
    else:
        members.append((os.path.join(work, "out/p/gpkg", f"{key}.gpkg"), f"{j['layer']}.gpkg"))
        shp = delivery_shapefile(island, kind) if "cuenca_04" not in key and "c04" not in (j["layer"] or "") else None
        if shp: members += [(p, "shapefile_entrega/" + os.path.basename(p)) for p in shapefile_set(shp)]
    members.append((qgz, os.path.basename(qgz)))
    with zipfile.ZipFile(os.path.join(staging, source_rel), "w", zipfile.ZIP_DEFLATED) as z:
        for p, arc in members:
            if not os.path.exists(p): errors.append(f"falta {p}")
            else: z.write(p, arc)

    layers.append({
        "role": "thematic", "name": clean_name(island, j["qgisName"]), "key": key, "qgisName": j["qgisName"],
        "datasource": j["datasource"], "geometry": geometry, "featureCount": len(feats), "indexCount": gdal_count,
        "dropped": dropped, "nullGeometries": nulls, "sourceCrs": j["crs"], "bbox": bbox, "dataRel": data_rel,
        "sourceRel": source_rel, "sourceFiles": [a for _, a in members], "sizeBytes": size, "style": style,
        "visible": j["visible"], "order": order, "ok": not errors, "errors": errors,
    })

# orden: el de arriba en el proyecto queda encima
for i, l in enumerate(reversed(layers)): l["zIndex"] = i
names = [l["name"] for l in layers]
if len(set(names)) != len(names): raise SystemExit(f"nombres repetidos: {names}")

skipped = [{"qgisName": j["qgisName"], "type": j["type"], "provider": j["provider"], "datasource": j["datasource"], "visible": j["visible"]}
           for j in jobs if j.get("key") in (None, "santa_cruz_aguacatal")]
plan = {"tag": TAG, "maps": [{"title": TITLE, "tags": [TAG, "Galápagos", "Predios rurales"], "layers": layers, "rasters": []}],
        "skipped": skipped, "notes": notes}
json.dump(plan, open(os.path.join(staging, "plan.json"), "w"), ensure_ascii=False, indent=1)
for l in sorted(layers, key=lambda x: -x["zIndex"]):
    print(f"{'OK ' if l['ok'] else 'ERR'} z{l['zIndex']:>2} {'vis' if l['visible'] else '---'} {l['name']} | {l['featureCount']} {l['geometry']} | {l['sizeBytes']/1e6:.1f} MB"
          + (f" | {l['nullGeometries']} sin geom." if l['nullGeometries'] else "") + (" — " + "; ".join(l["errors"]) if l["errors"] else ""))
print("NO SE CARGAN:")
for s in skipped: print("  ", s["qgisName"], "|", s["type"], s["provider"], "|", s["datasource"][:90])
for n in notes: print("NOTA:", n)
