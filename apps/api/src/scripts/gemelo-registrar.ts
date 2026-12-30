import "dotenv/config";
import { eq } from "drizzle-orm";
import { closeDb, getDb } from "../db/client.js";
import { users } from "../db/schema/shared.js";
import { GEMELO_ISLAS, islaSchema, revisionSchema } from "../modules/gemelo/manifiesto.js";
import { registrarRevision } from "../modules/gemelo/versiones.js";

/**
 * Registra y activa una revisión de datos del gemelo que ya está en el NAS.
 * Con una revisión anterior, vuelve atrás.
 *
 *   docker exec pma-api node dist/apps/api/src/scripts/gemelo-registrar.js 351c66c6-v1 [--por correo] [isla…]
 */
async function main() {
  const args = process.argv.slice(2);
  const i = args.indexOf("--por");
  const correo = i >= 0 ? args.splice(i, 2)[1] : undefined;
  if (i >= 0 && !correo) throw new Error("--por necesita un correo");
  const revision = revisionSchema.parse(args.shift());
  const islas = args.length ? args.map((a) => islaSchema.parse(a)) : [...GEMELO_ISLAS];

  let autor: string | null = null;
  if (correo) {
    const [u] = await getDb().select({ id: users.id }).from(users).where(eq(users.email, correo.toLowerCase()));
    if (!u) throw new Error(`No hay un usuario con el correo ${correo}`);
    autor = u.id;
  }
  for (const isla of islas) {
    const r = await registrarRevision(isla, revision, autor);
    console.log(`${isla}: ${r.nueva ? "registrada" : "ya estaba registrada"} y activa (${r.partes} partes; antes: ${r.anterior ?? "ninguna"})`);
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(closeDb);
