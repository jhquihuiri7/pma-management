import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { GemeloIsla, GemeloIslaDisponible } from "@pma/types";
import { getDb } from "../../db/client.js";
import { gemeloVersiones } from "../../db/schema/gemelo.js";
import { NotFound } from "../../lib/errors.js";
import { getStorage } from "../../storage/index.js";
import { carpetaRevision, GEMELO_ISLAS, manifiestoSchema } from "./manifiesto.js";

/** La revisión activa de cada isla, siempre en el mismo orden. */
export async function listarIslas(): Promise<GemeloIslaDisponible[]> {
  const filas = await getDb().select().from(gemeloVersiones).where(eq(gemeloVersiones.activa, true));
  return filas
    .map(({ manifiesto: m, isla, revision, registradaEn }) => ({
      isla: isla as GemeloIsla,
      nombre: m.nombre,
      revision,
      crs: m.crs,
      bounds: m.bounds,
      bytes: m.partes.reduce((suma, p) => suma + p.bytes, 0),
      registradaEn: registradaEn.toISOString(),
      partes: m.partes.map(({ nombre, uso, bytes, sha256 }) => ({ nombre, uso, bytes, sha256 })),
    }))
    .sort((a, b) => GEMELO_ISLAS.indexOf(a.isla) - GEMELO_ISLAS.indexOf(b.isla));
}

/**
 * Archivo de una parte. Vale cualquier revisión registrada, no solo la activa:
 * una pestaña abierta antes de un cambio termina de cargar la suya.
 */
export async function ubicarParte(isla: string, revision: string, nombre: string) {
  const [fila] = await getDb()
    .select({ manifiesto: gemeloVersiones.manifiesto })
    .from(gemeloVersiones)
    .where(and(eq(gemeloVersiones.isla, isla), eq(gemeloVersiones.revision, revision)));
  const parte = fila?.manifiesto.partes.find((p) => p.nombre === nombre);
  if (!parte) throw NotFound("Datos no encontrados");
  return { storagePath: `${carpetaRevision(isla, revision)}/${parte.archivo}`, sha256: parte.sha256 };
}

/**
 * Registra y activa una revisión que ya está en el NAS, después de comprobar la
 * huella de cada archivo. Repetirla solo la vuelve a activar (así se retrocede).
 */
export async function registrarRevision(isla: GemeloIsla, revision: string, registradaPor: string | null) {
  const carpeta = carpetaRevision(isla, revision);
  const storage = getStorage();
  const manifiesto = manifiestoSchema.parse(JSON.parse((await storage.download(`${carpeta}/manifiesto.json`)).toString("utf8")));
  if (manifiesto.isla !== isla || manifiesto.revision !== revision) {
    throw new Error(`${carpeta}: el manifiesto es de ${manifiesto.isla}/${manifiesto.revision}`);
  }
  for (const p of manifiesto.partes) {
    const huella = createHash("sha256").update(await storage.download(`${carpeta}/${p.archivo}`)).digest("hex");
    if (huella !== p.sha256) throw new Error(`${carpeta}/${p.archivo}: la huella no coincide con el manifiesto`);
  }

  return getDb().transaction(async (tx) => {
    const previas = await tx.select().from(gemeloVersiones).where(eq(gemeloVersiones.isla, isla)).for("update");
    const misma = previas.find((v) => v.revision === revision);
    if (misma && huellas(misma.manifiesto) !== huellas(manifiesto)) {
      throw new Error(`${carpeta}: ya está registrada con otros archivos; los datos nuevos necesitan otra revisión`);
    }
    await tx.update(gemeloVersiones).set({ activa: false })
      .where(and(eq(gemeloVersiones.isla, isla), eq(gemeloVersiones.activa, true)));
    if (misma) {
      await tx.update(gemeloVersiones).set({ activa: true }).where(eq(gemeloVersiones.id, misma.id));
    } else {
      await tx.insert(gemeloVersiones).values({ isla, revision, manifiesto, activa: true, registradaPor });
    }
    return { nueva: !misma, anterior: previas.find((v) => v.activa)?.revision ?? null, partes: manifiesto.partes.length };
  });
}

function huellas(m: { partes: Array<{ nombre: string; sha256: string }> }): string {
  return m.partes.map((p) => `${p.nombre}:${p.sha256}`).join("\n");
}
