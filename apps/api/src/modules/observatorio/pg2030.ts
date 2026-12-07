import type { AccessTokenClaims } from "../../auth/jwt.js";
import { getDashboard, type DashboardFiltros } from "../pg2030/dashboardModule.js";

/**
 * GOB-06 se calcula en vivo desde el módulo PG2030 del SIGTAR: el avance físico
 * promedio del corte vigente. Se consulta con alcance institucional completo
 * porque solo sale una cifra agregada, ningún detalle por institución.
 *
 * Si el corte vigente todavía no tiene avance reportado (recién abierto), se muestra el
 * último corte anterior que sí lo tiene, para que la tarjeta no quede vacía.
 */
export async function avancePg2030(user: AccessTokenClaims) {
  const alcance = { ...user, role: "ADMIN" as const };
  let tablero = await getDashboard(alcance, {});
  let anio = tablero.anio?.anio ?? null;
  let trimestre: number | null = tablero.corte?.trimestre ?? null;
  for (let paso = 0; paso < 8 && tablero.avanceFisico?.valor == null && anio && trimestre; paso++) {
    [anio, trimestre] = trimestre > 1 ? [anio, trimestre - 1] : [anio - 1, 4];
    const anterior = await getDashboard(alcance, { anio, trimestre: trimestre as DashboardFiltros["trimestre"] });
    if (!anterior.anio) break; // no hay años más antiguos en el módulo
    tablero = anterior;
  }
  return {
    indicador: "GOB-06",
    valor: tablero.avanceFisico?.valor ?? null,
    semaforo: tablero.avanceFisico?.semaforo ?? null,
    anio: tablero.anio?.anio ?? null,
    trimestre: tablero.corte?.trimestre ?? null,
    estadoCorte: tablero.corte?.estado ?? null,
  };
}
