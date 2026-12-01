// Runs INSIDE pma-api after load.mjs for a plan whose map carries `remove`
// (santa_cruz_qgis_plan.cjs): deletes the replaced layers, checking id and name,
// and sets the map description. Nothing is deleted unless every layer of the plan
// loaded. Run with the module path of the deployed image (see load.mjs).
//   node replace_finish.mjs <staging root> <actor user id>
import { readFile, writeFile } from "node:fs/promises";
import { updateMap } from "/app/apps/api/dist/apps/api/src/modules/geo/mapsModule.js";
import { listLayers, deleteLayer } from "/app/apps/api/dist/apps/api/src/modules/geo/layersModule.js";
import { closeDb } from "/app/apps/api/dist/apps/api/src/db/client.js";

const [root, actorId] = process.argv.slice(2);
const plan = JSON.parse(await readFile(`${root}/plan.json`, "utf8"));
const results = JSON.parse(await readFile(`${root}/results.json`, "utf8"));
const report = [];
try {
  for (const m of plan.maps) {
    const res = results.find((r) => r.title === m.title);
    if (!res) throw new Error(`no hay resultados de carga para ${m.title}`);
    const failed = res.layers.filter((l) => l.status === "failed");
    if (failed.length || res.layers.length !== m.layers.length) {
      throw new Error(`no se quita nada: falló la carga de ${failed.map((l) => l.name).join(", ") || "alguna capa"}`);
    }
    const stored = new Map((await listLayers(res.mapId)).map((l) => [l.id, l]));
    for (const r of m.remove ?? []) {
      const row = stored.get(r.id);
      if (!row) { report.push({ ...r, status: "absent" }); continue; }
      if (row.name !== r.name) throw new Error(`la capa ${r.id} se llama «${row.name}», no «${r.name}»`);
      await deleteLayer(res.mapId, r.id, actorId);
      report.push({ ...r, status: "deleted" });
      console.log(`${m.title} | quitada | ${r.name}`);
    }
    if (m.description) {
      await updateMap(res.mapId, actorId, { description: m.description });
      console.log(`${m.title} | descripción actualizada`);
    }
  }
} finally {
  await writeFile(`${root}/removed.json`, JSON.stringify(report, null, 1));
  await closeDb();
}
