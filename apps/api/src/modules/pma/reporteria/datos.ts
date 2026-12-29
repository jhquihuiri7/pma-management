import { asc, desc, inArray } from "drizzle-orm";
import { getDb } from "../../../db/client.js";
import {
  pmaActionPlanActivations,
  pmaFindings,
  pmaItemAssignments,
  pmaPendingNotificationLog,
  pmaPeriodCompliance,
  pmaPlanItems,
  pmaPlans,
} from "../../../db/schema/pma.js";
import { users } from "../../../db/schema/shared.js";
import { getEvidencesForUser } from "../evidencesModule.js";
import { getPlansByAdmin, getPlansForReporter, getPlansForViewer } from "../plansModule.js";

type Usuario = { sub: string; role: "ADMIN" | "REPORTER" | "VIEWER" };

export type DatosReporteria = {
  planes: (typeof pmaPlans.$inferSelect)[];
  items: (typeof pmaPlanItems.$inferSelect)[];
  asignaciones: (typeof pmaItemAssignments.$inferSelect)[];
  evaluaciones: (typeof pmaPeriodCompliance.$inferSelect)[];
  evidencias: Awaited<ReturnType<typeof getEvidencesForUser>>;
  /** Null when the role may not read them (REPORTER), as in their own routes. */
  hallazgos: (typeof pmaFindings.$inferSelect)[] | null;
  planAccion: (typeof pmaActionPlanActivations.$inferSelect)[] | null;
  avisos: (typeof pmaPendingNotificationLog.$inferSelect)[] | null;
  nombres: Map<string, string>;
};

/**
 * Everything the report may contain for this user, and nothing the screens
 * would not show them: the plans of their own list, a REPORTER's own items and
 * uploads, and the evidences `getEvidencesForUser` allows.
 */
export async function cargarDatosReporteria(user: Usuario, planId?: string): Promise<DatosReporteria> {
  const db = getDb();
  const visibles = user.role === "ADMIN"
    ? await getPlansByAdmin()
    : user.role === "VIEWER"
      ? await getPlansForViewer(user.sub)
      : await getPlansForReporter(user.sub);
  const ids = visibles.map((p) => p.id).filter((id) => !planId || id === planId);
  const esReportero = user.role === "REPORTER";
  if (ids.length === 0) {
    return {
      planes: [], items: [], asignaciones: [], evaluaciones: [], evidencias: [],
      hallazgos: esReportero ? null : [], planAccion: esReportero ? null : [], avisos: esReportero ? null : [],
      nombres: new Map(),
    };
  }

  const [planes, todosItems, todasEvidencias, personas] = await Promise.all([
    db.select().from(pmaPlans).where(inArray(pmaPlans.id, ids)),
    db.select().from(pmaPlanItems).where(inArray(pmaPlanItems.planId, ids)).orderBy(asc(pmaPlanItems.createdAt)),
    getEvidencesForUser(user),
    db.select({ id: users.id, name: users.name }).from(users),
  ]);
  const idsItems = todosItems.map((i) => i.id);
  const [asignaciones, evaluaciones] = idsItems.length === 0 ? [[], []] : await Promise.all([
    db.select().from(pmaItemAssignments).where(inArray(pmaItemAssignments.planItemId, idsItems)),
    db.select().from(pmaPeriodCompliance).where(inArray(pmaPeriodCompliance.planItemId, idsItems)),
  ]);
  const [hallazgos, planAccion, avisos] = esReportero ? [null, null, null] : await Promise.all([
    db.select().from(pmaFindings).where(inArray(pmaFindings.planId, ids)).orderBy(desc(pmaFindings.createdAt)),
    db.select().from(pmaActionPlanActivations).where(inArray(pmaActionPlanActivations.planId, ids)).orderBy(desc(pmaActionPlanActivations.createdAt)),
    db.select().from(pmaPendingNotificationLog).where(inArray(pmaPendingNotificationLog.planId, ids)).orderBy(desc(pmaPendingNotificationLog.createdAt)),
  ]);

  const mios = new Set(asignaciones.filter((a) => a.userId === user.sub).map((a) => a.planItemId));
  const items = esReportero ? todosItems.filter((i) => mios.has(i.id)) : todosItems;
  const permitidos = new Set(items.map((i) => i.id));
  const planesIds = new Set(ids);
  return {
    planes,
    items,
    asignaciones: asignaciones.filter((a) => permitidos.has(a.planItemId)),
    evaluaciones: evaluaciones.filter((e) => permitidos.has(e.planItemId)),
    // A reporter keeps their own uploads even on an item reassigned since.
    evidencias: todasEvidencias.filter((e) => planesIds.has(e.planId)),
    hallazgos,
    planAccion,
    avisos,
    nombres: new Map(personas.map((p) => [p.id, p.name])),
  };
}
