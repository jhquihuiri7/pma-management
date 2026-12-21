// Runs INSIDE pma-api (module path /app/dist): puts back the default view of
// the ENOS 2026 map as the given plan loaded it (style, visibility and order of
// every layer that is still in the map, plus the map's center and zoom).
// Layers missing from the map are left to load.mjs. Each layer is matched by
// map id + name; nothing is deleted.
//   node vista_restore.mjs <plan.json> <map id> <actor id> <lat> <lng> <zoom> [--check]
// --check writes nothing and reports what differs from the plan.
import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { getMapById, updateMap } from "/app/dist/apps/api/src/modules/geo/mapsModule.js";
import { listLayers, updateLayer } from "/app/dist/apps/api/src/modules/geo/layersModule.js";
import { closeDb } from "/app/dist/apps/api/src/db/client.js";

const [planPath, mapId, actorId, lat, lng, zoomArg, flag] = process.argv.slice(2);
const check = flag === "--check";
const center = [Number(lat), Number(lng)];
const zoom = Number(zoomArg);
if (!Number.isFinite(center[0]) || !Number.isFinite(center[1]) || !Number.isInteger(zoom)) {
  throw new Error("centro o zoom inválidos");
}
const plan = JSON.parse(await readFile(planPath, "utf8"));
if (plan.maps.length !== 1) throw new Error("se esperaba un solo mapa en el plan");
const planned = plan.maps[0];

let differences = 0;
try {
  const map = await getMapById(mapId);
  if (map.title !== planned.title) throw new Error(`el mapa ${mapId} es «${map.title}», no «${planned.title}»`);
  const stored = new Map((await listLayers(mapId)).map((l) => [l.name, l]));
  for (const l of planned.layers) {
    const row = stored.get(l.name);
    if (!row) { console.log(`falta      | ${l.name}`); differences += 1; continue; }
    const diff = [];
    if (!isDeepStrictEqual(row.style, l.style)) diff.push("estilo");
    if (row.visible !== l.visible) diff.push(`visible ${row.visible}→${l.visible}`);
    if (row.zIndex !== l.zIndex) diff.push(`zIndex ${row.zIndex}→${l.zIndex}`);
    if (diff.length === 0) { console.log(`igual      | ${l.name}`); continue; }
    differences += 1;
    if (check) { console.log(`distinto   | ${l.name} | ${diff.join(", ")}`); continue; }
    await updateLayer(mapId, row.id, actorId, { style: l.style, visible: l.visible, zIndex: l.zIndex });
    console.log(`restaurado | ${l.name} | ${diff.join(", ")}`);
  }
  const extra = [...stored.keys()].filter((name) => !planned.layers.some((l) => l.name === name));
  for (const name of extra) console.log(`fuera del plan (no se toca) | ${name}`);
  const sameView = map.center[0] === center[0] && map.center[1] === center[1] && map.zoom === zoom;
  if (!sameView) {
    differences += 1;
    if (check) console.log(`vista distinta | ${map.center.join(", ")} z${map.zoom} → ${center.join(", ")} z${zoom}`);
    else {
      await updateMap(mapId, actorId, { center, zoom });
      console.log(`vista restaurada | ${center.join(", ")} z${zoom}`);
    }
  } else console.log(`vista igual | ${center.join(", ")} z${zoom}`);
  console.log(check ? `${differences} diferencia(s) con el plan` : `${differences} cambio(s) aplicados`);
} finally {
  await closeDb();
}
