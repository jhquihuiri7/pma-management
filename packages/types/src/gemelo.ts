// Gemelo Galápagos (app_key `gemelo`): datos del visor 3D de lluvia e inundación.
// Los prepara scripts/gemelo/preparar_datos.py; la API solo entrega lo registrado.

export type GemeloIsla = "santa-cruz" | "san-cristobal" | "isabela" | "floreana";

export interface GemeloParte {
  nombre: string;
  /** Cuándo hace falta: inicio, cuencas, capa, tabla, realista o infraestructura. */
  uso: string;
  bytes: number;
  sha256: string;
}

export interface GemeloIslaDisponible {
  isla: GemeloIsla;
  nombre: string;
  revision: string;
  crs: string;
  /** Oeste, sur, este, norte, en metros del `crs` de la isla. */
  bounds: [number, number, number, number];
  bytes: number;
  registradaEn: string;
  /** En el orden en que hay que aplicarlas: `base` va primero. */
  partes: GemeloParte[];
}
