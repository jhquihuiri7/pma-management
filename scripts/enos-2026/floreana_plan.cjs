// Adds the Floreana_Shapefiles.zip delivery (2026-11-30) to "Rutas y Predios
// Criticos Enos 2026 Galapagos". Same file names and fields as the San Cristóbal
// delivery, UTM 15S, with .qml styles. Each Floreana layer takes the style its
// counterpart has now in the map, plus the classes the Floreana .qml adds
// (predios "Conservación", vías "Sendero o vereda"); visibility follows Santa Cruz,
// as with Isabela.
// "vias" here is not the OSM network already in the map: it comes from IGM DGN
// sheets and carries San Cristóbal (1005) and Floreana (75). Only Floreana is
// loaded (user decision 2026-11-30); the layer keeps the whole original shapefile
// as its source.
// "rios_strahler" has 18 first-order records without geometry in the original;
// they stay in the table, as with San Cristóbal.
// Every Floreana layer goes right above its Isabela counterpart; existing layers
// keep visibility and style and are only renumbered.
//   node floreana_plan.cjs <work dir> <current_layers.json> <staging dir> <map id>
const fs = require("fs");
const path = require("path");

const [work, layersJson, staging, mapId] = process.argv.slice(2);
const VECTOR_MAX_FILE_BYTES = 75 * 1024 * 1024;
const FLOREANA = [-90.56, -1.40, -90.30, -1.17];
const TAG = "ENOS 2026";
const TITLE = "Rutas y Predios Criticos Enos 2026 Galapagos";
const FL = "Floreana";
const current = JSON.parse(fs.readFileSync(layersJson, "utf8"));
const byName = new Map(current.map((l) => [l.name, l]));
const layer = (name) => {
  const l = byName.get(name);
  if (!l) throw new Error(`no está la capa ${name}`);
  return l;
};
const withCategories = (style, extra) => ({ ...style, categories: [...style.categories, ...extra] });
const like = (styleFrom, visibleFrom, extra = []) => {
  const s = layer(styleFrom).style;
  return { style: extra.length ? withCategories(s, extra) : s, visible: layer(visibleFrom).visible };
};
const vias = layer("Vías (San Cristóbal, Santa Cruz e Isabela)").style;
const peatonal = vias.categories.find((c) => c.value === "Calle peatonal");

// file -> { style, visible, allowNull?, keep? }
const FROM = {
  cuencas_hidrograficas: like("San Cristóbal · cuencas_hidrograficas", "Santa Cruz · Cuencas_hidrograficas"),
  microcuencas: like("San Cristóbal · microcuencas", "Santa Cruz · Microcuencas"),
  predios_rurales_criticos: like("San Cristóbal · predios_rurales_criticos", "Santa Cruz · Predios_rurales_criticos_Santa_Cruz", [
    { value: "Conservación", color: "#32804a", fillOpacity: 1, strokeColor: "#5f7f2e", strokeWidth: 1 },
  ]),
  curvas_nivel_10m: like("Santa Cruz · Curvas_de_nivel_10_m", "Santa Cruz · Curvas_de_nivel_10_m"),
  rios_strahler: { ...like("Santa Cruz · Rios_orden_de_Strahler_1_2_3", "Santa Cruz · Rios_orden_de_Strahler_1_2_3"), allowNull: 18 },
  vias: {
    style: withCategories(vias, [{ ...peatonal, value: "Sendero o vereda" }]),
    visible: layer("Vías (San Cristóbal, Santa Cruz e Isabela)").visible,
    keep: (f) => f.properties.isla === FL,
  },
  vias_criticas: like("Santa Cruz · Vias_criticas_Santa_Cruz", "Santa Cruz · Vias_criticas_Santa_Cruz"),
};

function inspect(fc, area) {
  const types = new Set();
  const bbox = [Infinity, Infinity, -Infinity, -Infinity];
  let nulls = 0, outside = 0;
  const visit = (c) => {
    if (typeof c[0] === "number") {
      bbox[0] = Math.min(bbox[0], c[0]); bbox[1] = Math.min(bbox[1], c[1]);
      bbox[2] = Math.max(bbox[2], c[0]); bbox[3] = Math.max(bbox[3], c[1]);
      if (c[0] < area[0] || c[0] > area[2] || c[1] < area[1] || c[1] > area[3]) outside++;
      return;
    }
    c.forEach(visit);
  };
  for (const f of fc.features) {
    if (!f.geometry) { nulls++; continue; }
    types.add(f.geometry.type.replace(/^Multi/, ""));
    visit(f.geometry.coordinates);
  }
  return { types: [...types], bbox, nulls, outside };
}

function prepare(file) {
  const full = JSON.parse(fs.readFileSync(path.join(work, "geojson", `${file}.geojson`), "utf8"));
  const ogrinfo = fs.readFileSync(path.join(work, "logs", `${file}.ogrinfo`), "utf8");
  const gdalCount = Number(/Feature Count: (\d+)/.exec(ogrinfo)?.[1]);
  const epsg = /ID\["EPSG",(\d+)\]\]\s*$/m.exec(ogrinfo)?.[1];
  const from = FROM[file];
  const style = from.style;
  const errors = [];
  if (full.features.length !== gdalCount) errors.push(`registros: GDAL ${gdalCount}, convertidos ${full.features.length}`);
  const fc = from.keep ? { ...full, features: full.features.filter(from.keep) } : full;
  const info = inspect(fc, FLOREANA);
  if (info.nulls !== (from.allowNull ?? 0)) errors.push(`${info.nulls} registro(s) sin geometría`);
  if (info.outside) errors.push(`${info.outside} vértice(s) fuera de Floreana`);
  if (info.types.length !== 1) errors.push(`geometrías mezcladas: ${info.types.join(", ")}`);
  const text = JSON.stringify(fc);
  if (Buffer.byteLength(text) > VECTOR_MAX_FILE_BYTES) errors.push("el GeoJSON supera 75 MB");
  const fields = Object.keys(fc.features[0]?.properties ?? {});
  for (const f of [style.colorBy, style.labelField]) if (f && !fields.includes(f)) errors.push(`no existe el campo ${f}`);
  if (style.categories) {
    const known = new Set(style.categories.map((c) => String(c.value)));
    const missing = [...new Set(fc.features.map((f) => String(f.properties[style.colorBy])))].filter((v) => !known.has(v));
    if (missing.length) errors.push(`valores sin categoría: ${missing.join(", ")}`);
  }
  const dataRel = `data/fl_${file}.geojson`, sourceRel = `source/fl_${file}.zip`;
  fs.writeFileSync(path.join(staging, dataRel), text);
  fs.copyFileSync(path.join(work, "source", `${file}.zip`), path.join(staging, sourceRel));
  return {
    role: "thematic", name: `${FL} · ${file}`, geometry: info.types[0], featureCount: fc.features.length, indexCount: gdalCount,
    sourceCrs: epsg ? `EPSG:${epsg}` : null, bbox: info.bbox, nullGeometries: info.nulls,
    dataRel, sourceRel, sizeBytes: Buffer.byteLength(text), style, visible: from.visible,
    ok: errors.length === 0, errors,
  };
}

const existing = (name) => {
  const l = layer(name);
  return { role: "exists", name, baseMapId: mapId, baseLayerId: l.id, featureCount: l.featureCount, visible: l.visible, ok: true, errors: [] };
};

fs.mkdirSync(path.join(staging, "data"), { recursive: true });
fs.mkdirSync(path.join(staging, "source"), { recursive: true });

const AFTER = {
  "Isabela · Cuencas_hidrograficas": "cuencas_hidrograficas",
  "Isabela · Microcuencas": "microcuencas",
  "Isabela · Predios_rurales_criticos_Isabela": "predios_rurales_criticos",
  "Isabela · Curvas_de_nivel_10_m": "curvas_nivel_10m",
  "Isabela · Rios_orden_de_Strahler_1_a_5": "rios_strahler",
  "Vías (San Cristóbal, Santa Cruz e Isabela)": "vias",
  "Isabela · Vias_criticas_Isabela": "vias_criticas",
};
const ordered = [];
for (const l of [...current].sort((a, b) => a.zIndex - b.zIndex)) {
  ordered.push(existing(l.name));
  if (AFTER[l.name]) ordered.push(prepare(AFTER[l.name]));
}
if (ordered.filter((l) => l.role === "thematic").length !== Object.keys(FROM).length) throw new Error("faltan capas de Floreana en el orden");
ordered.forEach((l, zIndex) => { l.zIndex = zIndex; });

const DESCRIPTION = [
  "Rutas y predios rurales críticos ante el evento El Niño (ENOS) 2026 en San Cristóbal, Santa Cruz, Isabela y Floreana, por su relación con la red de drenaje.",
  "Predios rurales críticos (111 en San Cristóbal, 217 en Santa Cruz, 81 en Isabela, 9 en Floreana): atraviesan un cauce; LONG_RIO_M es el largo de río dentro del predio. Color por «RECLASS».",
  "Vías críticas (49 en San Cristóbal, 127 en Santa Cruz, 52 en Isabela, 28 en Floreana): cruces de la red vial con ríos, por orden del río (RIO_CLASE).",
  "Hidrología de cada isla: cuencas, microcuencas, ríos por orden de Strahler (hasta el 4.º orden en Isabela) y curvas de nivel cada 10 m. En Santa Cruz, además, la cuenca 04 (44,8 km²).",
  "Red vial de OpenStreetMap al 31-oct-2026 de San Cristóbal, Santa Cruz e Isabela (una sola capa: viene igual en las tres entregas). En Floreana, red vial del IGM (planos DGN): la entrega trae también San Cristóbal, que queda en el shapefile de origen de la capa.",
  "Cada capa guarda como fuente el shapefile original (con sus estilos .sld/.qml en San Cristóbal, Santa Cruz y Floreana; la entrega de Isabela no los trae y usa los de Santa Cruz). Capas base 1:50.000 de la BDG Galápagos.",
].join(" ");

const map = { title: TITLE, tags: [TAG, "Galápagos", "Predios rurales"], layers: ordered, rasters: [], description: DESCRIPTION };
fs.writeFileSync(path.join(staging, "plan.json"), JSON.stringify({ tag: TAG, maps: [map] }, null, 1));
for (const l of ordered) console.log(`${l.ok ? "OK " : "ERR"} ${l.zIndex} ${l.role} ${l.name}: ${l.featureCount}${l.geometry ? " " + l.geometry : ""}${l.visible ? "" : " (oculta)"}${l.sourceCrs ? " " + l.sourceCrs : ""}${l.nullGeometries ? ` (${l.nullGeometries} sin geometría)` : ""}${l.errors.length ? " — " + l.errors.join("; ") : ""}`);
