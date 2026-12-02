import { z } from "zod";
import type { AccessTokenClaims } from "../../auth/jwt.js";
import { getPool } from "../../db/client.js";
import { getIndicador } from "./consultas.js";

const texto = (max: number) => z.string().trim().max(max);

/** Lo que un administrador puede ajustar de la ficha. La fórmula de cálculo vive en el ETL. */
export const fichaPatchSchema = z.object({
  nombre: texto(200).min(3).optional(),
  definicion: texto(4000).optional(),
  formula: texto(1000).optional(),
  notasCalidad: texto(4000).optional(),
  responsable: texto(200).optional(),
  sentido: z.enum(["ascendente", "descendente", "neutro"]).optional(),
  metaValor: z.number().finite().nullable().optional(),
  metaAnio: z.number().int().min(2020).max(2050).nullable().optional(),
}).refine((v) => Object.keys(v).length > 0, "No hay cambios");

const COLUMNAS: Record<string, string> = {
  nombre: "nombre", definicion: "definicion", formula: "formula", notasCalidad: "notas_calidad",
  responsable: "responsable", sentido: "sentido", metaValor: "meta_valor", metaAnio: "meta_anio",
};

export async function actualizarFicha(codigo: string, cambios: z.infer<typeof fichaPatchSchema>, user: AccessTokenClaims) {
  await getIndicador(codigo);
  const sets: string[] = [];
  const params: unknown[] = [codigo];
  for (const [k, v] of Object.entries(cambios)) {
    if (v === undefined) continue;
    params.push(v);
    sets.push(`${COLUMNAS[k]} = $${params.length}`);
  }
  params.push(user.sub);
  sets.push(`actualizado_por = $${params.length}`, "actualizado_en = now()");
  await getPool().query(`UPDATE obs_indicadores SET ${sets.join(", ")} WHERE codigo = $1`, params);
  return getIndicador(codigo);
}
