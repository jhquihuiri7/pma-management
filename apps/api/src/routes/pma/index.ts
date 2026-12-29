import type { FastifyInstance } from "fastify";
import { pmaPlansRoutes } from "./plans.js";
import { pmaPlanItemsRoutes } from "./planItems.js";
import { pmaEvidencesRoutes, uploadPmaEvidence } from "./evidences.js";
import { pmaFindingsRoutes } from "./findings.js";
import { pmaPeriodComplianceRoutes } from "./periodCompliance.js";
import { pmaNotificationsRoutes } from "./notifications.js";
import { pmaPendingNotificationsRoutes } from "./pendingNotifications.js";
import { pmaActionPlanRoutes } from "./actionPlan.js";
import { pmaFormatsRoutes } from "./formats.js";
import { pmaUsersRoutes } from "./users.js";
import { pmaDownloadRoutes } from "./download.js";
import { pmaReporteriaRoutes } from "./reporteria.js";
import { authenticate, requireApp, requireRole } from "../../auth/middleware.js";

export async function pmaRoutes(app: FastifyInstance) {
  app.post("/upload", {
    preHandler: [authenticate, requireApp("pma"), requireRole("ADMIN", "REPORTER", "VIEWER")],
  }, uploadPmaEvidence);
  await app.register(pmaPlansRoutes, { prefix: "/plans" });
  await app.register(pmaPlanItemsRoutes, { prefix: "/plans/:planId/items" });
  await app.register(pmaPeriodComplianceRoutes, { prefix: "/plans/:planId/period-compliance" });
  await app.register(pmaPendingNotificationsRoutes, { prefix: "/plans/:planId/pending-notifications" });
  await app.register(pmaActionPlanRoutes, { prefix: "/plans/:planId/action-plan" });
  await app.register(pmaEvidencesRoutes, { prefix: "/evidences" });
  await app.register(pmaFindingsRoutes, { prefix: "/findings" });
  await app.register(pmaNotificationsRoutes, { prefix: "/notifications" });
  await app.register(pmaFormatsRoutes, { prefix: "/formats" });
  await app.register(pmaUsersRoutes, { prefix: "/users" });
  await app.register(pmaDownloadRoutes, { prefix: "/download" });
  await app.register(pmaReporteriaRoutes, { prefix: "/reporteria" });
}
