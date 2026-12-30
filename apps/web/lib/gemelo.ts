/**
 * Gemelo Galápagos: llamadas y formato. El backend vive en /gemelo
 * (apps/api/src/routes/gemelo).
 */
import type { GemeloIsla, GemeloIslaDisponible } from "@pma/types";
import { api } from "@/lib/api-client";

export const gemelo = {
  islas: () => api.get<{ islas: GemeloIslaDisponible[] }>("/gemelo/islas"),
};

const unDecimal = new Intl.NumberFormat("es-EC", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const megas = (bytes: number) => `${unDecimal.format(bytes / 1e6)} MB`;

/** La isla del enlace (`?isla=`) si está disponible; si no, Santa Cruz, como en el visor original. */
export function islaInicial(islas: Pick<GemeloIslaDisponible, "isla">[], pedida: string | null): GemeloIsla | null {
  const hay = (isla: string | null) => islas.find((i) => i.isla === isla)?.isla;
  return hay(pedida) ?? hay("santa-cruz") ?? islas[0]?.isla ?? null;
}
