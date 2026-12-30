import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authenticate, requireApp } from "../../auth/middleware.js";
import { sendStorageFile } from "../../modules/geo/fileDelivery.js";
import { islaSchema, parteSchema, revisionSchema } from "../../modules/gemelo/manifiesto.js";
import { listarIslas, ubicarParte } from "../../modules/gemelo/versiones.js";

const parteParams = z.object({ isla: islaSchema, revision: revisionSchema, parte: parteSchema });

/**
 * Gemelo Galápagos (app_key «gemelo»). Todo exige sesión y el módulo: los datos
 * no traen titulares, pero sí la clave catastral de cada predio.
 */
export async function gemeloRoutes(app: FastifyInstance) {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireApp("gemelo"));

  app.get("/islas", async () => ({ islas: await listarIslas() }));

  app.get("/datos/:isla/:revision/:parte", async (req, reply) => {
    const { isla, revision, parte } = parteParams.parse(req.params);
    const { storagePath, sha256 } = await ubicarParte(isla, revision, parte);
    return sendStorageFile(req, reply, {
      storagePath,
      contentType: "application/json; charset=utf-8",
      contentEncoding: "gzip",
      // Una revisión no cambia nunca: corregir los datos crea otra dirección.
      cacheControl: "private, max-age=31536000, immutable",
      etag: `"${sha256}"`,
      ranges: false,
    });
  });
}
