/**
 * Ciclo de vida de las cargas del observatorio. El archivo original se guarda en
 * el NAS (observatorio/cargas/<id>/<nombre>) y nunca se modifica; el servicio
 * Python lo toma de la cola (estado 'pendiente'), lo valida y escribe valores e
 * incidencias. Publicar, rechazar y retirar son decisiones de un administrador.
 */
import { createHash, randomUUID } from "node:crypto";
import { PassThrough } from "node:stream";
import type { MultipartFile } from "@fastify/multipart";
import type { AccessTokenClaims } from "../../auth/jwt.js";
import { getPool } from "../../db/client.js";
import { BadRequest, Conflict, HttpError, NotFound } from "../../lib/errors.js";
import { getStorage, StorageUploadTooLargeError } from "../../storage/index.js";

export const MAX_CARGA_BYTES = 800 * 1024 * 1024;
const EXTENSIONES = new Set([".csv", ".txt", ".xlsx", ".xls", ".xlsm", ".ods"]);

export type EstadoCarga = "pendiente" | "procesando" | "validada" | "con_errores" | "publicada" | "rechazada" | "retirada";

const fechaIso = (v: unknown) => (v instanceof Date ? v.toISOString() : v === null || v === undefined ? null : String(v));

function filaACarga(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    fuente: (r.fuente_codigo as string | null) ?? null,
    fuenteNombre: (r.fuente_nombre as string | null) ?? null,
    institucion: (r.institucion as string | null) ?? null,
    archivoNombre: String(r.archivo_nombre),
    bytes: Number(r.bytes ?? 0),
    estado: r.estado as EstadoCarga,
    versionEsquema: (r.version_esquema as string | null) ?? null,
    periodoDesde: r.periodo_desde ? fechaIso(r.periodo_desde)!.slice(0, 10) : null,
    periodoHasta: r.periodo_hasta ? fechaIso(r.periodo_hasta)!.slice(0, 10) : null,
    filasLeidas: r.filas_leidas === null ? null : Number(r.filas_leidas),
    filasValidas: r.filas_validas === null ? null : Number(r.filas_validas),
    filasDescartadas: r.filas_descartadas === null ? null : Number(r.filas_descartadas),
    valores: r.valores === null ? null : Number(r.valores),
    errores: Number(r.errores ?? 0),
    advertencias: Number(r.advertencias ?? 0),
    resumen: (r.resumen as Record<string, unknown>) ?? {},
    error: (r.error as string | null) ?? null,
    intentos: Number(r.intentos ?? 0),
    procesadaEn: fechaIso(r.procesada_en),
    subidaPor: String(r.subida_por_nombre ?? ""),
    publicadaPor: (r.publicada_por_nombre as string | null) ?? null,
    publicadaEn: fechaIso(r.publicada_en),
    retiradaEn: fechaIso(r.retirada_en),
    observacion: (r.observacion as string | null) ?? null,
    creadaEn: fechaIso(r.creada_en)!,
  };
}
export type Carga = ReturnType<typeof filaACarga>;

const SQL_CARGAS = `
  SELECT c.*, f.nombre AS fuente_nombre, f.institucion,
         (SELECT count(*) FROM obs_incidencias i WHERE i.carga_id = c.id AND i.severidad = 'error')::int AS errores,
         (SELECT count(*) FROM obs_incidencias i WHERE i.carga_id = c.id AND i.severidad = 'advertencia')::int AS advertencias
  FROM obs_cargas c LEFT JOIN obs_fuentes f ON f.codigo = c.fuente_codigo`;

export async function listarCargas(f: { estado?: string; fuente?: string; limite?: number; incluirDerivados?: boolean }) {
  const cond: string[] = [];
  const params: unknown[] = [];
  if (f.estado) { params.push(f.estado); cond.push(`c.estado = $${params.length}`); }
  if (f.fuente) { params.push(f.fuente); cond.push(`c.fuente_codigo = $${params.length}`); }
  if (!f.incluirDerivados) cond.push(`c.fuente_codigo IS DISTINCT FROM 'obs_derivados'`);
  params.push(Math.min(f.limite ?? 200, 500));
  const { rows } = await getPool().query(
    `${SQL_CARGAS} ${cond.length ? `WHERE ${cond.join(" AND ")}` : ""} ORDER BY c.creada_en DESC LIMIT $${params.length}`,
    params,
  );
  return rows.map(filaACarga);
}

export async function getCarga(id: string) {
  const pool = getPool();
  const { rows } = await pool.query(`${SQL_CARGAS} WHERE c.id = $1`, [id]);
  if (!rows[0]) throw NotFound("Carga no encontrada");
  const [incidencias, porIndicador, muestra] = await Promise.all([
    pool.query(`SELECT severidad, regla, mensaje, filas, ejemplos FROM obs_incidencias WHERE carga_id = $1
                ORDER BY CASE severidad WHEN 'error' THEN 0 WHEN 'advertencia' THEN 1 ELSE 2 END, id`, [id]),
    pool.query(`SELECT v.indicador_codigo AS indicador, i.nombre, count(*)::int AS valores,
                       count(*) FILTER (WHERE v.calidad = 'suprimido')::int AS suprimidos,
                       count(*) FILTER (WHERE v.calidad = 'baja')::int AS baja,
                       min(v.periodo_inicio) AS desde, max(v.periodo_fin) AS hasta
                FROM obs_valores v JOIN obs_indicadores i ON i.codigo = v.indicador_codigo
                WHERE v.carga_id = $1 GROUP BY v.indicador_codigo, i.nombre, i.orden ORDER BY i.orden`, [id]),
    pool.query(`SELECT v.indicador_codigo, v.territorio_codigo, v.periodo_tipo, v.periodo_inicio, v.periodo_fin,
                       v.periodo_etiqueta, v.desagregacion, v.clave, v.valor, v.numerador, v.denominador, v.n_casos,
                       v.calidad, v.nota, v.carga_id, NULL AS fuente_codigo
                FROM obs_valores v WHERE v.carga_id = $1 AND v.clave = ''
                ORDER BY v.indicador_codigo, v.territorio_codigo, v.periodo_inicio DESC LIMIT 300`, [id]),
  ]);
  return {
    carga: filaACarga(rows[0]),
    incidencias: incidencias.rows.map((r) => ({ ...r, filas: Number(r.filas) })),
    indicadores: porIndicador.rows.map((r) => ({
      indicador: r.indicador, nombre: r.nombre, valores: r.valores, suprimidos: r.suprimidos, baja: r.baja,
      desde: fechaIso(r.desde)?.slice(0, 10), hasta: fechaIso(r.hasta)?.slice(0, 10),
    })),
    muestra: muestra.rows.map((r) => ({
      indicador: r.indicador_codigo, territorio: r.territorio_codigo, etiqueta: r.periodo_etiqueta,
      valor: r.valor === null ? null : Number(r.valor), calidad: r.calidad, nota: r.nota,
    })),
  };
}

function extension(nombre: string): string {
  const i = nombre.lastIndexOf(".");
  return i < 0 ? "" : nombre.slice(i).toLowerCase();
}

function nombreSeguro(nombre: string): string {
  const base = nombre.split(/[\\/]/).pop() ?? "archivo";
  return base.replace(/[^\p{L}\p{N}._ -]+/gu, "_").slice(0, 180) || "archivo";
}

/** Guarda el archivo en el NAS calculando su SHA-256 en el mismo paso y lo encola. */
export async function crearCarga(user: AccessTokenClaims, parte: MultipartFile, fuente: string | null, observacion: string | null) {
  const nombre = nombreSeguro(parte.filename ?? "archivo");
  if (!EXTENSIONES.has(extension(nombre))) {
    parte.file.resume();
    throw BadRequest("Formato no admitido. Suba un CSV, Excel (.xlsx, .xls) u OpenDocument (.ods).");
  }
  const pool = getPool();
  if (fuente) {
    const { rowCount } = await pool.query(`SELECT 1 FROM obs_fuentes WHERE codigo = $1 AND codigo NOT IN ('obs_derivados', 'sigtar_pg2030')`, [fuente]);
    if (!rowCount) { parte.file.resume(); throw BadRequest("Fuente desconocida."); }
  }
  const id = randomUUID();
  const ruta = `observatorio/cargas/${id}/${nombre}`;
  const storage = getStorage();
  const hash = createHash("sha256");
  const tubo = new PassThrough();
  parte.file.on("data", (b: Buffer) => hash.update(b));
  parte.file.pipe(tubo);
  let bytes: number;
  try {
    bytes = await storage.uploadStream(ruta, tubo, { maxBytes: MAX_CARGA_BYTES });
    if ((parte.file as unknown as { truncated?: boolean }).truncated) throw new StorageUploadTooLargeError(MAX_CARGA_BYTES);
  } catch (error) {
    await storage.deleteDir(`observatorio/cargas/${id}`).catch(() => undefined);
    if (error instanceof StorageUploadTooLargeError) throw new HttpError(413, "El archivo supera los 800 MB.");
    throw error;
  }
  if (bytes === 0) {
    await storage.deleteDir(`observatorio/cargas/${id}`).catch(() => undefined);
    throw BadRequest("El archivo está vacío.");
  }
  const sha = hash.digest("hex");
  const { rows: previas } = await pool.query(
    `SELECT id, estado, archivo_nombre FROM obs_cargas WHERE sha256 = $1 AND estado NOT IN ('rechazada') LIMIT 1`, [sha]);
  if (previas[0]) {
    await storage.deleteDir(`observatorio/cargas/${id}`).catch(() => undefined);
    throw Conflict(`Este archivo ya se cargó (${previas[0].archivo_nombre}, estado: ${previas[0].estado}).`);
  }
  await pool.query(
    `INSERT INTO obs_cargas (id, fuente_codigo, archivo_nombre, archivo_ruta, sha256, bytes, estado, subida_por, subida_por_nombre, observacion)
     VALUES ($1, $2, $3, $4, $5, $6, 'pendiente', $7, $8, $9)`,
    [id, fuente, nombre, ruta, sha, bytes, user.sub, user.name ?? user.email, observacion],
  );
  return (await getCarga(id)).carga;
}

async function transicion(id: string, desde: EstadoCarga[], sql: string, params: unknown[], mensaje: string) {
  const pool = getPool();
  const { rows } = await pool.query(`SELECT estado FROM obs_cargas WHERE id = $1`, [id]);
  if (!rows[0]) throw NotFound("Carga no encontrada");
  if (!desde.includes(rows[0].estado)) throw Conflict(mensaje);
  await pool.query(sql, [id, ...params]);
  return (await getCarga(id)).carga;
}

export async function publicarCarga(id: string, user: AccessTokenClaims) {
  const { rows } = await getPool().query(
    `SELECT count(*)::int AS n FROM obs_incidencias WHERE carga_id = $1 AND severidad = 'error'`, [id]);
  if (rows[0]?.n > 0) throw Conflict("La carga tiene errores: corríjalos en el archivo y vuelva a subirlo.");
  return transicion(id, ["validada"],
    `UPDATE obs_cargas SET estado = 'publicada', publicada_en = now(), publicada_por = $2, publicada_por_nombre = $3 WHERE id = $1`,
    [user.sub, user.name ?? user.email], "Solo se puede publicar una carga validada.");
}

export async function rechazarCarga(id: string, motivo: string) {
  return transicion(id, ["validada", "con_errores", "pendiente"],
    `UPDATE obs_cargas SET estado = 'rechazada', observacion = $2 WHERE id = $1`, [motivo],
    "Solo se puede rechazar una carga que no está publicada.");
}

export async function retirarCarga(id: string, motivo: string) {
  return transicion(id, ["publicada"],
    `UPDATE obs_cargas SET estado = 'retirada', retirada_en = now(), observacion = $2 WHERE id = $1`, [motivo],
    "Solo se puede retirar una carga publicada.");
}

export async function reprocesarCarga(id: string) {
  return transicion(id, ["validada", "con_errores"],
    `UPDATE obs_cargas SET estado = 'pendiente', intentos = 0, error = NULL WHERE id = $1`, [],
    "Solo se reprocesa una carga validada o con errores (por ejemplo, después de mejorar el adaptador).");
}

export async function getArchivoCarga(id: string) {
  const { rows } = await getPool().query(`SELECT archivo_nombre, archivo_ruta FROM obs_cargas WHERE id = $1`, [id]);
  if (!rows[0] || !rows[0].archivo_ruta) throw NotFound("Archivo no encontrado");
  return { nombre: String(rows[0].archivo_nombre), ruta: String(rows[0].archivo_ruta) };
}

/** Estado de cada fuente: última carga, última publicación y valores vigentes. */
export async function getFuentes() {
  const { rows } = await getPool().query(`
    SELECT f.*, ult.estado AS ultimo_estado, ult.creada_en AS ultima_carga, pub.publicada_en AS ultima_publicacion,
           pub.periodo_hasta, (SELECT count(*) FROM obs_cargas c WHERE c.fuente_codigo = f.codigo)::int AS cargas
    FROM obs_fuentes f
    LEFT JOIN LATERAL (SELECT estado, creada_en FROM obs_cargas c WHERE c.fuente_codigo = f.codigo ORDER BY creada_en DESC LIMIT 1) ult ON true
    LEFT JOIN LATERAL (SELECT publicada_en, periodo_hasta FROM obs_cargas c WHERE c.fuente_codigo = f.codigo AND estado = 'publicada'
                       ORDER BY publicada_en DESC LIMIT 1) pub ON true
    ORDER BY f.orden`);
  return rows.map((r) => ({
    codigo: r.codigo, institucion: r.institucion, nombre: r.nombre, descripcion: r.descripcion, url: r.url,
    periodicidad: r.periodicidad, indicadores: r.indicadores as string[], activa: r.activa, cargas: r.cargas,
    ultimoEstado: r.ultimo_estado ?? null, ultimaCarga: fechaIso(r.ultima_carga), ultimaPublicacion: fechaIso(r.ultima_publicacion),
    datosHasta: r.periodo_hasta ? fechaIso(r.periodo_hasta)!.slice(0, 10) : null,
  }));
}
