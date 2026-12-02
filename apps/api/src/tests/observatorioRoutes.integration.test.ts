import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import multipart from "@fastify/multipart";
import { inArray } from "drizzle-orm";
import { signAccessToken } from "../auth/jwt.js";
import { registerErrorHandler } from "../auth/middleware.js";
import { closeDb, getDb, getPool } from "../db/client.js";
import { userApps, users } from "../db/schema/shared.js";
import { observatorioRoutes } from "../routes/observatorio/index.js";

// Datos ficticios. Requiere las migraciones 0050/0051 (catálogo del observatorio).

function multipartBody(campos: Record<string, string>, archivo: { nombre: string; contenido: string }) {
  const limite = `----obs${randomUUID()}`;
  const partes = Object.entries(campos).map(([k, v]) =>
    `--${limite}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`);
  partes.push(`--${limite}\r\nContent-Disposition: form-data; name="archivo"; filename="${archivo.nombre}"\r\n` +
    `Content-Type: text/csv\r\n\r\n${archivo.contenido}\r\n--${limite}--\r\n`);
  return { payload: partes.join(""), headers: { "content-type": `multipart/form-data; boundary=${limite}` } };
}

test("Observatorio: acceso por módulo, carga de archivos y publicación solo por administradores",
  { skip: !process.env.DATABASE_URL },
  async (t) => {
    const db = getDb();
    const app = Fastify();
    registerErrorHandler(app);
    await app.register(multipart, { limits: { fileSize: 10 * 1024 * 1024 } });
    await app.register(observatorioRoutes, { prefix: "/observatorio" });

    const adminId = randomUUID();
    const lectorId = randomUUID();
    const ajenoId = randomUUID();
    const cargas: string[] = [];
    const token = (id: string, role: "ADMIN" | "VIEWER" | "REPORTER", apps: Array<"observatorio" | "pma">) =>
      signAccessToken({ sub: id, adminId: id, email: `${id}@example.invalid`, name: `obs ${role}`, role, apps });
    const auth = (jwt: string) => ({ authorization: `Bearer ${jwt}` });

    try {
      await db.insert(users).values([
        { id: adminId, email: `${adminId}@example.invalid`, name: "Administración observatorio", role: "ADMIN" },
        { id: lectorId, email: `${lectorId}@example.invalid`, name: "Lector observatorio", role: "VIEWER" },
        { id: ajenoId, email: `${ajenoId}@example.invalid`, name: "Solo PMA", role: "REPORTER" },
      ]);
      await db.insert(userApps).values([{ userId: lectorId, appKey: "observatorio" }, { userId: ajenoId, appKey: "pma" }]);
      const adminJwt = await token(adminId, "ADMIN", []);
      const lectorJwt = await token(lectorId, "VIEWER", ["observatorio"]);
      const ajenoJwt = await token(ajenoId, "REPORTER", ["pma"]);

      await t.test("sin el módulo no se ve nada", async () => {
        const r = await app.inject({ method: "GET", url: "/observatorio/catalogo", headers: auth(ajenoJwt) });
        assert.equal(r.statusCode, 403);
      });

      await t.test("el catálogo trae los tres ejes, las temáticas y los territorios de Galápagos", async () => {
        const r = await app.inject({ method: "GET", url: "/observatorio/catalogo", headers: auth(lectorJwt) });
        assert.equal(r.statusCode, 200);
        const c = r.json();
        assert.equal(c.ejes.length, 3);
        assert.ok(c.tematicas.length >= 15);
        assert.ok(c.indicadores.some((i: { codigo: string }) => i.codigo === "POB-01"));
        assert.ok(c.territorios.some((x: { codigo: string }) => x.codigo === "200352"));
      });

      await t.test("el panel responde para un cantón y valida el código de territorio", async () => {
        const ok = await app.inject({ method: "GET", url: "/observatorio/panel?territorio=2003", headers: auth(lectorJwt) });
        assert.equal(ok.statusCode, 200);
        const malo = await app.inject({ method: "GET", url: "/observatorio/panel?territorio=x;drop", headers: auth(lectorJwt) });
        assert.equal(malo.statusCode, 400);
      });

      let cargaId = "";
      await t.test("un lector sube un archivo; queda en cola y no se acepta dos veces", async () => {
        const contenido = `indicador,territorio,periodo,valor\nAGU-01,2003,2025-01,${Date.now() % 100000}\n`;
        const cuerpo = multipartBody({ fuente: "plantilla_estandar" }, { nombre: "plantilla_prueba.csv", contenido });
        const r = await app.inject({ method: "POST", url: "/observatorio/cargas", headers: { ...auth(lectorJwt), ...cuerpo.headers }, payload: cuerpo.payload });
        assert.equal(r.statusCode, 201, r.body);
        cargaId = r.json().carga.id;
        cargas.push(cargaId);
        assert.equal(r.json().carga.estado, "pendiente");
        // El original puede traer microdatos sin suprimir: solo lo baja un administrador.
        const lectorArchivo = await app.inject({ method: "GET", url: `/observatorio/cargas/${cargaId}/archivo`, headers: auth(lectorJwt) });
        assert.equal(lectorArchivo.statusCode, 403);
        const adminArchivo = await app.inject({ method: "GET", url: `/observatorio/cargas/${cargaId}/archivo`, headers: auth(adminJwt) });
        assert.equal(adminArchivo.statusCode, 200);
        assert.equal(adminArchivo.body, contenido);
        const otra = multipartBody({}, { nombre: "copia.csv", contenido });
        const dup = await app.inject({ method: "POST", url: "/observatorio/cargas", headers: { ...auth(lectorJwt), ...otra.headers }, payload: otra.payload });
        assert.equal(dup.statusCode, 409);
        const exe = multipartBody({}, { nombre: "virus.exe", contenido: "MZ" });
        const mala = await app.inject({ method: "POST", url: "/observatorio/cargas", headers: { ...auth(lectorJwt), ...exe.headers }, payload: exe.payload });
        assert.equal(mala.statusCode, 400);
      });

      await t.test("publicar es de administradores y solo desde 'validada'", async () => {
        const lector = await app.inject({ method: "POST", url: `/observatorio/cargas/${cargaId}/publicar`, headers: auth(lectorJwt) });
        assert.equal(lector.statusCode, 403);
        const enCola = await app.inject({ method: "POST", url: `/observatorio/cargas/${cargaId}/publicar`, headers: auth(adminJwt) });
        assert.equal(enCola.statusCode, 409);
        // Simula lo que hace el ETL: valores y estado 'validada'.
        await getPool().query(
          `INSERT INTO obs_valores (carga_id, indicador_codigo, territorio_codigo, periodo_tipo, periodo_inicio, periodo_fin, periodo_etiqueta, valor)
           VALUES ($1, 'AGU-01', '2003', 'mes', '1999-01-01', '1999-01-31', 'ene 1999', 123)`, [cargaId]);
        await getPool().query(`UPDATE obs_cargas SET estado = 'validada' WHERE id = $1`, [cargaId]);
        const ok = await app.inject({ method: "POST", url: `/observatorio/cargas/${cargaId}/publicar`, headers: auth(adminJwt) });
        assert.equal(ok.statusCode, 200, ok.body);
        const v = await app.inject({ method: "GET", url: "/observatorio/indicadores/AGU-01/valores?territorios=2003&periodoTipo=mes&desde=1999-01-01&hasta=1999-12-31", headers: auth(lectorJwt) });
        assert.equal(v.json().valores[0].valor, 123);
      });

      await t.test("una celda suprimida no sale con ninguna cifra, ni en la API ni en el CSV", async () => {
        // Una fila suprimida guardada con el número de casos y el denominador (como lo
        // hacía el ETL antes): la API no debe dejarlos ver.
        await getPool().query(
          `INSERT INTO obs_valores (carga_id, indicador_codigo, territorio_codigo, periodo_tipo, periodo_inicio, periodo_fin,
                                   periodo_etiqueta, valor, numerador, denominador, n_casos, calidad)
           VALUES ($1, 'AGU-01', '2003', 'mes', '1998-01-01', '1998-01-31', 'ene 1998', NULL, NULL, 50, 3, 'suprimido')`, [cargaId]);
        const r = await app.inject({ method: "GET", url: "/observatorio/indicadores/AGU-01/valores?territorios=2003&periodoTipo=mes&desde=1998-01-01&hasta=1998-12-31", headers: auth(lectorJwt) });
        const [v] = r.json().valores;
        assert.equal(v.calidad, "suprimido");
        assert.deepEqual([v.valor, v.numerador, v.denominador, v.nCasos], [null, null, null, null]);
        const csv = await app.inject({ method: "GET", url: "/observatorio/indicadores/AGU-01/descarga?formato=csv", headers: auth(lectorJwt) });
        assert.equal(csv.statusCode, 200);
        const campos = (linea: string) => linea.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map((c) => c.replace(/,$/, ""));
        const [enc, ...filas] = csv.body.replace(/^\uFEFF/, "").trim().split("\r\n").map(campos);
        const fila = filas.find((f) => f.includes("1998-01-01"))!;
        for (const col of ["valor", "numerador", "denominador", "n_casos"]) assert.equal(fila[enc.indexOf(col)], "", col);
        assert.equal(fila[enc.indexOf("calidad")], "suprimido");
      });

      await t.test("retirar exige motivo y deja de mostrar el valor", async () => {
        const sin = await app.inject({ method: "POST", url: `/observatorio/cargas/${cargaId}/retirar`, headers: auth(adminJwt), payload: {} });
        assert.equal(sin.statusCode, 400);
        const ok = await app.inject({ method: "POST", url: `/observatorio/cargas/${cargaId}/retirar`, headers: auth(adminJwt), payload: { motivo: "Prueba automática" } });
        assert.equal(ok.statusCode, 200);
        const v = await app.inject({ method: "GET", url: "/observatorio/indicadores/AGU-01/valores?territorios=2003&periodoTipo=mes&desde=1999-01-01&hasta=1999-12-31", headers: auth(lectorJwt) });
        assert.equal(v.json().valores.length, 0);
      });

      await t.test("la ficha solo la edita un administrador", async () => {
        const lector = await app.inject({ method: "PATCH", url: "/observatorio/indicadores/AGU-01", headers: auth(lectorJwt), payload: { responsable: "x" } });
        assert.equal(lector.statusCode, 403);
        const r = await app.inject({ method: "GET", url: "/observatorio/indicadores/AGU-01", headers: auth(lectorJwt) });
        assert.equal(r.statusCode, 200);
      });
    } finally {
      if (cargas.length) await getPool().query(`DELETE FROM obs_cargas WHERE id = ANY($1)`, [cargas]);
      await db.delete(users).where(inArray(users.id, [adminId, lectorId, ajenoId]));
      await app.close();
      await closeDb();
    }
  });
