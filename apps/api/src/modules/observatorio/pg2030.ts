import type { AccessTokenClaims } from "../../auth/jwt.js";
import { getDashboard } from "../pg2030/dashboardModule.js";

/**
 * GOB-06 se calcula en vivo desde el módulo PG2030 del SIGTAR: el avance físico
 * promedio del corte vigente. Se consulta con alcance institucional completo
 * porque solo sale una cifra agregada, ningún detalle por institución.
 */
export async function avancePg2030(user: AccessTokenClaims) {
  const tablero = await getDashboard({ ...user, role: "ADMIN" }, {});
  return {
    indicador: "GOB-06",
    valor: tablero.avanceFisico?.valor ?? null,
    semaforo: tablero.avanceFisico?.semaforo ?? null,
    anio: tablero.anio?.anio ?? null,
    trimestre: tablero.corte?.trimestre ?? null,
    estadoCorte: tablero.corte?.estado ?? null,
  };
}
