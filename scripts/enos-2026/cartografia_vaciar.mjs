// Runs INSIDE pma-api: deletes from a map the layers listed in a JSON file
// ([{ "id": "...", "name": "..." }]), checking that each id still carries that
// name, with the same deleteLayer the web editor uses (the worker then removes
// each layer folder from the NAS). Used to empty the ENOS 2026 map before
// reloading it with cartografia_* + load.mjs (2026-12-07 and 2026-12-09).
// Back up first: pg_dump of the geo_* tables and a copy of GEO/maps/<map id>.
//   node cartografia_vaciar.mjs <map id> <actor user id> <list.json>
import { readFile, writeFile } from "node:fs/promises";
import { listLayers, deleteLayer } from "/app/dist/apps/api/src/modules/geo/layersModule.js";
import { closeDb } from "/app/dist/apps/api/src/db/client.js";

const [mapId, actorId, listPath] = process.argv.slice(2);
const wanted = JSON.parse(await readFile(listPath, "utf8"));
const report = [];
try {
  const stored = new Map((await listLayers(mapId)).map((l) => [l.id, l]));
  for (const w of wanted) {
    const row = stored.get(w.id);
    if (!row) { report.push({ ...w, status: "absent" }); console.log(`ausente | ${w.name}`); continue; }
    if (row.name !== w.name) throw new Error(`la capa ${w.id} se llama «${row.name}», no «${w.name}»`);
    await deleteLayer(mapId, w.id, actorId);
    report.push({ ...w, status: "deleted" });
    console.log(`borrada | ${w.name}`);
  }
  console.log(`quedan: ${(await listLayers(mapId)).length}`);
} finally {
  await writeFile(`${listPath}.report.json`, JSON.stringify(report, null, 1));
  await closeDb();
}
