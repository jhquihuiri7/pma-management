// Replaces the Santa Cruz layers of "Rutas y Predios Criticos Enos 2026 Galapagos"
// with the Santa_Cruz_Shapefiles_QGIS.zip delivery (2026-12-01): 7 shapefiles in
// UTM 15S with .qml styles, a QGIS project and a field equivalence table.
// User decisions (2026-12-01):
//   - every current "Santa Cruz · …" layer goes, Cuenca_04_44_8_km2 included (that
//     basin comes unchanged inside the new cuencas layer);
//   - the map stays public with TITULAR and ID_TITULAR in the predios;
//   - each new layer keeps the style and visibility its predecessor has now in the
//     map (same look as the other islands); only the predios take the .qml style,
//     because their data and fields changed.
// "vias_scx" is not loaded: it is the Santa Cruz part of the OSM layer the map
// already has (same geometries and attributes; only "puente" comes as a boolean).
// The predios .qml colors by an expression (CAT_USO where AFECT_INUN is "Si", a
// plain outline otherwise); the Geoportal colors by one field, so the layer gets
// CLASE_MAPA with that result. The source zip keeps the original shapefile.
// Every new layer takes the zIndex of the layer it replaces; the rest keep
// visibility and style and are only renumbered.
//   node santa_cruz_qgis_plan.cjs <work dir> <current_layers.json> <staging dir> <map id>
// <work dir> holds geojson/, logs/ (isabela_prepare.sh) and source/<file>.zip.
const fs = require("fs");
const path = require("path");

const [work, layersJson, staging, mapId] = process.argv.slice(2);
const VECTOR_MAX_FILE_BYTES = 75 * 1024 * 1024;
const SANTA_CRUZ = [-90.65, -0.95, -89.95, -0.35]; // Santa Cruz, Baltra and Santa Fe
const TAG = "ENOS 2026";
const TITLE = "Rutas y Predios Criticos Enos 2026 Galapagos";
const SZ = "Santa Cruz";
const current = JSON.parse(fs.readFileSync(layersJson, "utf8"));
const byName = new Map(current.map((l) => [l.name, l]));
const layer = (name) => {
  const l = byName.get(name);
  if (!l) throw new Error(`no está la capa ${name}`);
  return l;
};

const NOT_AFFECTED = "No afectado";
const qmlFill = (value, color, strokeColor) => ({ value, color, fillOpacity: 0.47, strokeColor, strokeWidth: 1 });
const prediosStyle = {
  ...layer("Santa Cruz · Predios_rurales_criticos_Santa_Cruz").style,
  colorBy: "CLASE_MAPA",
  labels: true,
  labelField: "COD_PREDIO",
  labelStyle: { bold: false, size: 8, color: "#3b3b3b", minZoom: 15, haloColor: "#fffdfa", haloWidth: 3 },
  // predios_rurales_criticos_scx.qml: fill alpha 120/255, outline 0.2 mm.
  categories: [
    qmlFill("Agrícola", "#9bbf63", "#92ad66"),
    qmlFill("Pecuario", "#e3c07a", "#cca65a"),
    qmlFill("Residencial", "#d9876a", "#ca8068"),
    qmlFill("Agropecuario", "#88975a", "#838b69"),
    qmlFill("Forestal", "#638570", "#508262"),
    qmlFill("Conservación", "#9bbfb3", "#83bba8"),
    qmlFill("Servicios", "#aa94ba", "#b192c8"),
    qmlFill("Minería", "#af8a75", "#b7937f"),
    qmlFill("Sin aprovechamiento", "#ddd9d0", "#b6ad9b"),
    // #232323 at 22 % in the .qml; the Geoportal has no outline opacity per class.
    { value: NOT_AFFECTED, label: "No afectado · predio rural", color: "#91522d", fillOpacity: 0, strokeColor: "#cecece", strokeWidth: 1, noLabel: true },
  ],
};

// new file -> { replaces, style, visible, transform? }
const keep = (name) => ({ replaces: name, style: layer(name).style, visible: layer(name).visible });
const FROM = {
  cuencas_scx: keep("Santa Cruz · Cuencas_hidrograficas"),
  microcuencas_scx: keep("Santa Cruz · Microcuencas"),
  predios_rurales_criticos_scx: {
    replaces: "Santa Cruz · Predios_rurales_criticos_Santa_Cruz",
    style: prediosStyle,
    visible: layer("Santa Cruz · Predios_rurales_criticos_Santa_Cruz").visible,
    transform: (p) => {
      if (p.AFECT_INUN !== "Si" && p.AFECT_INUN !== "No") throw new Error(`AFECT_INUN inesperado: ${p.AFECT_INUN}`);
      return { ...p, CLASE_MAPA: p.AFECT_INUN === "No" ? NOT_AFFECTED : p.CAT_USO };
    },
  },
  curvas_nivel_10m_scx: keep("Santa Cruz · Curvas_de_nivel_10_m"),
  rios_strahler_scx: keep("Santa Cruz · Rios_orden_de_Strahler_1_2_3"),
  vias_criticas_scx: keep("Santa Cruz · Vias_criticas_Santa_Cruz"),
};
const REMOVED_ONLY = ["Santa Cruz · Cuenca_04_44_8_km2"];
const newName = (file) => `${SZ} · ${file.replace(/_scx$/, "")}`;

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
  const fc = from.transform
    ? { ...full, features: full.features.map((f) => ({ ...f, properties: from.transform(f.properties) })) }
    : full;
  const info = inspect(fc, SANTA_CRUZ);
  if (info.nulls) errors.push(`${info.nulls} registro(s) sin geometría`);
  if (info.outside) errors.push(`${info.outside} vértice(s) fuera de Santa Cruz`);
  if (info.types.length !== 1) errors.push(`geometrías mezcladas: ${info.types.join(", ")}`);
  if (info.types[0] !== layer(from.replaces).geometry) errors.push(`geometría ${info.types[0]}, la capa anterior era ${layer(from.replaces).geometry}`);
  const text = JSON.stringify(fc);
  if (Buffer.byteLength(text) > VECTOR_MAX_FILE_BYTES) errors.push("el GeoJSON supera 75 MB");
  const fields = Object.keys(fc.features[0]?.properties ?? {});
  for (const f of [style.colorBy, style.labelField]) if (f && !fields.includes(f)) errors.push(`no existe el campo ${f}`);
  if (style.categories) {
    const known = new Set(style.categories.map((c) => String(c.value)));
    const missing = [...new Set(fc.features.map((f) => String(f.properties[style.colorBy])))].filter((v) => !known.has(v));
    if (missing.length) errors.push(`valores sin categoría: ${missing.join(", ")}`);
  }
  const dataRel = `data/sz_${file}.geojson`, sourceRel = `source/sz_${file}.zip`;
  fs.writeFileSync(path.join(staging, dataRel), text);
  fs.copyFileSync(path.join(work, "source", `${file}.zip`), path.join(staging, sourceRel));
  return {
    role: "thematic", name: newName(file), replaces: from.replaces, geometry: info.types[0], featureCount: fc.features.length,
    indexCount: gdalCount, sourceCrs: epsg ? `EPSG:${epsg}` : null, bbox: info.bbox, nullGeometries: info.nulls,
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

const replacedBy = new Map(Object.entries(FROM).map(([file, f]) => [f.replaces, file]));
const removed = [];
const ordered = [];
for (const l of [...current].sort((a, b) => a.zIndex - b.zIndex)) {
  if (replacedBy.has(l.name)) {
    ordered.push(prepare(replacedBy.get(l.name)));
    removed.push({ id: l.id, name: l.name });
  } else if (REMOVED_ONLY.includes(l.name)) {
    removed.push({ id: l.id, name: l.name });
  } else {
    if (l.name.startsWith(`${SZ} ·`)) throw new Error(`capa de Santa Cruz sin decidir: ${l.name}`);
    ordered.push(existing(l.name));
  }
}
if (ordered.filter((l) => l.role === "thematic").length !== Object.keys(FROM).length) throw new Error("faltan capas de Santa Cruz en el orden");
if (removed.length !== Object.keys(FROM).length + REMOVED_ONLY.length) throw new Error("faltan capas por quitar");
ordered.forEach((l, zIndex) => { l.zIndex = zIndex; });

const predios = JSON.parse(fs.readFileSync(path.join(staging, "data/sz_predios_rurales_criticos_scx.geojson"), "utf8")).features;
const affected = predios.filter((f) => f.properties.AFECT_INUN === "Si").length;

const DESCRIPTION = [
  "Rutas y predios rurales críticos ante el evento El Niño (ENOS) 2026 en San Cristóbal, Santa Cruz, Isabela y Floreana, por su relación con la red de drenaje.",
  "Predios rurales críticos (111 en San Cristóbal, 81 en Isabela, 9 en Floreana): atraviesan un cauce; LONG_RIO_M es el largo de río dentro del predio. Color por «RECLASS».",
  `En Santa Cruz, los ${predios.length} predios rurales de la entrega, ${affected} afectados por inundación (AFECT_INUN «Si»; LONG_RIO es el largo de río dentro del predio): color por uso (CAT_USO) en los afectados y solo contorno en los demás, según CLASE_MAPA (la regla del proyecto QGIS).`,
  "Vías críticas (49 en San Cristóbal, 127 en Santa Cruz, 52 en Isabela, 28 en Floreana): cruces de la red vial con ríos, por orden del río (RIO_CLASE).",
  "Hidrología de cada isla: cuencas, microcuencas, ríos por orden de Strahler (hasta el 4.º orden en Isabela) y curvas de nivel cada 10 m.",
  "Red vial de OpenStreetMap al 31-oct-2026 de San Cristóbal, Santa Cruz e Isabela (una sola capa: viene igual en las entregas de las tres islas). En Floreana, red vial del IGM (planos DGN): la entrega trae también San Cristóbal, que queda en el shapefile de origen de la capa.",
  "Santa Cruz se actualizó el 1-dic-2026 con la entrega «Santa_Cruz_Shapefiles_QGIS».",
  "Cada capa guarda como fuente el shapefile original (con sus estilos .sld/.qml en San Cristóbal, Santa Cruz y Floreana; en Santa Cruz, además, el proyecto QGIS y la equivalencia de campos; la entrega de Isabela no trae estilos y usa los de Santa Cruz). Capas base 1:50.000 de la BDG Galápagos.",
].join(" ");

const map = { title: TITLE, tags: [TAG, "Galápagos", "Predios rurales"], layers: ordered, rasters: [], description: DESCRIPTION, remove: removed };
fs.writeFileSync(path.join(staging, "plan.json"), JSON.stringify({ tag: TAG, maps: [map] }, null, 1));
for (const l of ordered) console.log(`${l.ok ? "OK " : "ERR"} ${l.zIndex} ${l.role} ${l.name}: ${l.featureCount}${l.geometry ? " " + l.geometry : ""}${l.visible ? "" : " (oculta)"}${l.sourceCrs ? " " + l.sourceCrs : ""}${l.replaces ? ` ← ${l.replaces}` : ""}${l.errors.length ? " — " + l.errors.join("; ") : ""}`);
for (const r of removed) console.log(`QUITAR ${r.name} (${r.id})`);
console.log(`predios: ${predios.length}, afectados ${affected}`);
