import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authenticate, requireApp } from "../../auth/middleware.js";
import { Forbidden, NotFound } from "../../lib/errors.js";
import { canUserAccessPlan, getPlanById } from "../../modules/pma/plansModule.js";
import { cargarDatosReporteria } from "../../modules/pma/reporteria/datos.js";
import { generarReporteria } from "../../modules/pma/reporteria/libro.js";
import { construirModelo } from "../../modules/pma/reporteria/modelo.js";

const querySchema = z.object({ planId: z.string().uuid().optional() }).strict();

export async function pmaReporteriaRoutes(app: FastifyInstance) {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireApp("pma"));

  /** The whole module as one workbook, or a single plan with `planId`. */
  app.get("/", async (req, reply) => {
    const { planId } = querySchema.parse(req.query);
    const user = req.user!;
    if (planId && !(await canUserAccessPlan(planId, user))) throw Forbidden("No tienes acceso a este plan");
    const plan = planId ? await getPlanById(planId) : null;
    if (planId && !plan) throw NotFound("Plan not found");

    const ahora = new Date();
    const datos = await cargarDatosReporteria(user, planId);
    if (datos.planes.length === 0) throw NotFound("No tienes planes con información para descargar");
    const libro = generarReporteria(construirModelo(datos, ahora), datos, {
      generadoPor: datos.nombres.get(user.sub) ?? user.email,
      ahora,
      alcance: plan ? plan.title : user.role === "ADMIN" ? "Todos los planes" : "Planes asignados",
    });
    return reply
      .header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition", 'attachment; filename="reporteria-pma.xlsx"')
      .header("Cache-Control", "private, no-store")
      .send(libro);
  });
}
