import { z } from "zod";

export const GEMELO_ISLAS = ["santa-cruz", "san-cristobal", "isabela", "floreana"] as const;

/** Huella del original y versión del script que lo limpió: `351c66c6-v1`. */
export const revisionSchema = z.string().regex(/^[0-9a-f]{8}-v\d{1,4}$/, "Revisión inválida");
export const islaSchema = z.enum(GEMELO_ISLAS);
export const parteSchema = z.string().regex(/^[a-z]+(-[a-z0-9]+)*$/, "Parte inválida").max(60);

/** Lo que escribe scripts/gemelo/preparar_datos.py junto a las partes. */
export const manifiestoSchema = z.object({
  formato: z.literal(1),
  isla: islaSchema,
  nombre: z.string().min(1),
  revision: revisionSchema,
  crs: z.string().regex(/^EPSG:\d+$/),
  bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  fuente: z.object({ archivo: z.string(), sha256: z.string() }),
  quitado: z.unknown(),
  partes: z.array(z.object({
    nombre: parteSchema,
    uso: z.string(),
    archivo: z.string(),
    bytes: z.number().int().positive(),
    bytesSinComprimir: z.number().int().positive(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })).min(1),
}).superRefine((m, ctx) => {
  if (m.partes[0]?.nombre !== "base") ctx.addIssue({ code: "custom", message: "La primera parte debe ser «base»" });
  if (new Set(m.partes.map((p) => p.nombre)).size !== m.partes.length) {
    ctx.addIssue({ code: "custom", message: "Hay partes repetidas" });
  }
  for (const p of m.partes) {
    if (p.archivo !== `${p.nombre}.json.gz`) ctx.addIssue({ code: "custom", message: `Archivo inesperado: ${p.archivo}` });
  }
});

export type GemeloManifiesto = z.infer<typeof manifiestoSchema>;

/**
 * Raíz propia del NAS, nunca GEO/: `/storage/GEO/…` entrega cualquier archivo a
 * quien usa el Geoportal, y a `/storage/GEMELO/…` responde 404.
 */
export function carpetaRevision(isla: string, revision: string): string {
  return `GEMELO/${isla}/${revision}`;
}
