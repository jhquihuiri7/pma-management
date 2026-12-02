import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authenticate, requireApp, requireRole } from "../../auth/middleware.js";
import { getPool } from "../../db/client.js";
import { BadRequest } from "../../lib/errors.js";
import { getStorage } from "../../storage/index.js";
import {
  crearCarga,
  getArchivoCarga,
  getCarga,
  getFuentes,
  listarCargas,
  MAX_CARGA_BYTES,
  publicarCarga,
  rechazarCarga,
  reprocesarCarga,
  retirarCarga,
} from "../../modules/observatorio/cargas.js";
import {
  getCatalogo,
  getCorte,
  getDisponibilidad,
  getIndicador,
  getPanel,
  getValores,
  type PeriodoTipo,
} from "../../modules/observatorio/consultas.js";
import { actualizarFicha, fichaPatchSchema } from "../../modules/observatorio/ficha.js";
import { csvValores, PLANTILLA_CSV } from "../../modules/observatorio/descargas.js";
import { avancePg2030 } from "../../modules/observatorio/pg2030.js";

const PERIODOS = ["dia", "mes", "trimestre", "semestre", "anio", "anio_lectivo", "censo", "corte"] as const;
const codigoParams = z.object({ codigo: z.string().regex(/^[A-Z]{3}-[A-Z0-9]{2,3}$/, "Código de indicador inválido") });
const idParams = z.object({ id: z.string().uuid() });
const territorioCodigo = z.string().regex(/^(EC|\d{2,6}|ISL-[A-Z]{3}|EST-M\d{4}|PTO-[A-Z]{3})$/, "Territorio inválido");
const fechaIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const valoresQuery = z.object({
  territorios: z.string().optional().transform((s) => (s ? s.split(",").map((x) => x.trim()).filter(Boolean) : undefined))
    .pipe(z.array(territorioCodigo).max(60).optional()),
  periodoTipo: z.enum(PERIODOS).optional(),
  // "" o ausente = solo totales; "*" = todas las desagregaciones; "sexo=Mujer" = una celda.
  clave: z.string().max(300).optional(),
  desde: fechaIso.optional(),
  hasta: fechaIso.optional(),
});

const motivoBody = z.object({ motivo: z.string().trim().min(3, "Indique el motivo").max(1000) });

/**
 * Observatorio Territorial de Galápagos (app_key «observatorio»).
 *
 * Lectura para cualquier usuario con acceso al módulo; subir archivos también.
 * Publicar, rechazar, retirar y editar fichas es de administradores: una cifra
 * publicada la ve toda la institución.
 */
export async function observatorioRoutes(app: FastifyInstance) {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireApp("observatorio"));

  app.get("/me", async (req) => ({ rol: req.user!.role, administra: req.user!.role === "ADMIN" }));

  app.get("/catalogo", async () => getCatalogo());

  app.get("/panel", async (req) => {
    const { territorio } = z.object({ territorio: territorioCodigo.default("20") }).parse(req.query);
    const [tarjetas, pg2030] = await Promise.all([getPanel(territorio), avancePg2030(req.user!).catch(() => null)]);
    return { territorio, tarjetas, pg2030 };
  });

  app.get("/indicadores/:codigo", async (req) => {
    const { codigo } = codigoParams.parse(req.params);
    const [indicador, disponibilidad] = await Promise.all([getIndicador(codigo), getDisponibilidad(codigo)]);
    const { rows: fuentes } = await getPool().query(
      `SELECT DISTINCT f.codigo, f.institucion, f.nombre, f.url, f.periodicidad
       FROM obs_fuentes f WHERE $1 = ANY(f.indicadores) ORDER BY f.institucion, f.nombre`, [codigo]);
    const pg2030 = codigo === "GOB-06" ? await avancePg2030(req.user!).catch(() => null) : null;
    return { indicador, disponibilidad, fuentes, pg2030 };
  });

  app.get("/indicadores/:codigo/valores", async (req) => {
    const { codigo } = codigoParams.parse(req.params);
    const q = valoresQuery.parse(req.query);
    const valores = await getValores(codigo, {
      territorios: q.territorios,
      periodoTipo: q.periodoTipo as PeriodoTipo | undefined,
      clave: q.clave === "*" ? null : (q.clave ?? ""),
      desde: q.desde,
      hasta: q.hasta,
    });
    return { valores };
  });

  app.get("/indicadores/:codigo/corte", async (req) => {
    const { codigo } = codigoParams.parse(req.params);
    const q = z.object({ periodoTipo: z.enum(PERIODOS), inicio: fechaIso, clave: z.string().max(300).default("") }).parse(req.query);
    return { valores: await getCorte(codigo, q.periodoTipo, q.inicio, q.clave) };
  });

  app.get("/indicadores/:codigo/descarga", async (req, reply) => {
    const { codigo } = codigoParams.parse(req.params);
    const { formato } = z.object({ formato: z.enum(["excel", "csv"]).default("excel") }).parse(req.query);
    const indicador = await getIndicador(codigo);
    const valores = await getValores(codigo, { clave: null });
    const contenido = csvValores(indicador, valores, formato);
    return reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="${codigo}_${new Date().toISOString().slice(0, 10)}.csv"`)
      .send(contenido);
  });

  app.patch("/indicadores/:codigo", { preHandler: requireRole("ADMIN") }, async (req) => {
    const { codigo } = codigoParams.parse(req.params);
    const cambios = fichaPatchSchema.parse(req.body);
    return { indicador: await actualizarFicha(codigo, cambios, req.user!) };
  });

  app.get("/fuentes", async () => ({ fuentes: await getFuentes() }));

  app.get("/plantilla", async (_req, reply) =>
    reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", 'attachment; filename="plantilla_observatorio.csv"')
      .send(PLANTILLA_CSV));

  // ── cargas ──
  app.get("/cargas", async (req) => {
    const q = z.object({
      estado: z.enum(["pendiente", "procesando", "validada", "con_errores", "publicada", "rechazada", "retirada"]).optional(),
      fuente: z.string().max(60).optional(),
      derivados: z.enum(["0", "1"]).optional(),
    }).parse(req.query);
    return { cargas: await listarCargas({ estado: q.estado, fuente: q.fuente, incluirDerivados: q.derivados === "1" }) };
  });

  app.get("/cargas/:id", async (req) => {
    const { id } = idParams.parse(req.params);
    return getCarga(id);
  });

  // El original puede traer microdatos de personas (MIES, ECU 911, INEC) antes
  // de suprimir las celdas pequeñas, y también los archivos rechazados: solo ADMIN.
  app.get("/cargas/:id/archivo", { preHandler: requireRole("ADMIN") }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const archivo = await getArchivoCarga(id);
    const stream = await getStorage().stream(archivo.ruta);
    return reply
      .header("Content-Type", "application/octet-stream")
      .header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(archivo.nombre)}`)
      .send(stream);
  });

  app.post("/cargas", { bodyLimit: MAX_CARGA_BYTES }, async (req, reply) => {
    if (!req.isMultipart()) throw BadRequest("Envíe el archivo como multipart/form-data.");
    const campos: Record<string, string> = {};
    let creada = null;
    for await (const parte of req.parts({ limits: { fileSize: MAX_CARGA_BYTES, files: 1, fields: 3, fieldSize: 2_000 } })) {
      if (parte.type === "field") {
        if (!["fuente", "observacion"].includes(parte.fieldname)) throw BadRequest(`Campo no permitido: ${parte.fieldname}`);
        campos[parte.fieldname] = String(parte.value ?? "").trim();
        continue;
      }
      if (parte.fieldname !== "archivo" || creada) {
        parte.file.resume();
        throw BadRequest("Suba un solo archivo en el campo «archivo».");
      }
      creada = await crearCarga(req.user!, parte, campos.fuente || null, campos.observacion || null);
    }
    if (!creada) throw BadRequest("Adjunte el archivo.");
    return reply.code(201).send({ carga: creada });
  });

  app.post("/cargas/:id/publicar", { preHandler: requireRole("ADMIN") }, async (req) => {
    const { id } = idParams.parse(req.params);
    return { carga: await publicarCarga(id, req.user!) };
  });

  app.post("/cargas/:id/rechazar", { preHandler: requireRole("ADMIN") }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { motivo } = motivoBody.parse(req.body);
    return { carga: await rechazarCarga(id, motivo) };
  });

  app.post("/cargas/:id/retirar", { preHandler: requireRole("ADMIN") }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { motivo } = motivoBody.parse(req.body);
    return { carga: await retirarCarga(id, motivo) };
  });

  app.post("/cargas/:id/reprocesar", { preHandler: requireRole("ADMIN") }, async (req) => {
    const { id } = idParams.parse(req.params);
    return { carga: await reprocesarCarga(id) };
  });
}
