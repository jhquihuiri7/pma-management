/**
 * Gemelo Galápagos: llamadas y formato. El backend vive en /gemelo
 * (apps/api/src/routes/gemelo).
 */
import type { GemeloIslaDisponible } from "@pma/types";
import { api } from "@/lib/api-client";

export const gemelo = {
  islas: () => api.get<{ islas: GemeloIslaDisponible[] }>("/gemelo/islas"),
};

const unDecimal = new Intl.NumberFormat("es-EC", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fecha = new Intl.DateTimeFormat("es-EC", { dateStyle: "medium", timeZone: "Pacific/Galapagos" });

export const megas = (bytes: number) => `${unDecimal.format(bytes / 1e6)} MB`;
export const fechaCorta = (iso: string) => fecha.format(new Date(iso));

/** «EPSG:32716» → «UTM 16S». San Cristóbal no comparte zona con las demás. */
export function zonaUtm(crs: string): string {
  const zona = /^EPSG:327(\d{2})$/.exec(crs)?.[1];
  return zona ? `UTM ${zona}S` : crs;
}

/** Tamaño del área que cubren los datos, en kilómetros. */
export function extension([oeste, sur, este, norte]: GemeloIslaDisponible["bounds"]): string {
  return `${Math.round((este - oeste) / 1000)} × ${Math.round((norte - sur) / 1000)} km`;
}
