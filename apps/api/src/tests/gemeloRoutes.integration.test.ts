import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import Fastify from "fastify";
import { inArray } from "drizzle-orm";
import type { GemeloIslaDisponible } from "@pma/types";
import { signAccessToken } from "../auth/jwt.js";
import { registerErrorHandler } from "../auth/middleware.js";
import { closeDb, getDb } from "../db/client.js";
import { gemeloVersiones } from "../db/schema/gemelo.js";
import { userApps, users } from "../db/schema/shared.js";
import { registrarRevision } from "../modules/gemelo/versiones.js";
import { gemeloRoutes } from "../routes/gemelo/index.js";
import { storageRoutes } from "../routes/storage.js";
import { getStorage } from "../storage/index.js";

// Datos inventados. Necesita la migración 0054 y un STORAGE_ROOT desechable:
// borra gemelo_versiones y la carpeta GEMELO/ al terminar.
const habilitado = Boolean(process.env.DATABASE_URL && process.env.STORAGE_ROOT?.startsWith("/tmp/"));

async function escribir(isla: "santa-cruz" | "floreana", revision: string, contenido: string) {
  const carpeta = getStorage().resolve(`GEMELO/${isla}/${revision}`);
  await fs.mkdir(carpeta, { recursive: true });
  const partes = [];
  for (const nombre of ["base", "capa-0"]) {
    const crudo = JSON.stringify([{ ruta: [], valor: `${nombre} ${contenido}` }]);
    const gz = gzipSync(crudo);
    await fs.writeFile(join(carpeta, `${nombre}.json.gz`), gz);
    partes.push({ nombre, uso: "inicio", archivo: `${nombre}.json.gz`, bytes: gz.length, bytesSinComprimir: crudo.length,
      sha256: createHash("sha256").update(gz).digest("hex") });
  }
  await fs.writeFile(join(carpeta, "secreto.json.gz"), gzipSync("no está en el manifiesto"));
  await fs.writeFile(join(carpeta, "manifiesto.json"), JSON.stringify({
    formato: 1, isla, nombre: isla, revision, crs: "EPSG:32715", bounds: [0, 0, 1000, 1000],
    fuente: { archivo: "inventado.html", sha256: "00" }, quitado: {}, partes,
  }));
}

test("Gemelo: solo con el módulo, solo lo registrado y una revisión activa por isla", { skip: !habilitado }, async (t) => {
  const db = getDb();
  const app = Fastify();
  registerErrorHandler(app);
  await app.register(gemeloRoutes, { prefix: "/gemelo" });
  await app.register(storageRoutes, { prefix: "/storage" });
  const lector = randomUUID(), ajeno = randomUUID(), admin = randomUUID();
  const V1 = "aaaaaaaa-v1", V2 = "bbbbbbbb-v1";
  const token = (id: string, role: "ADMIN" | "VIEWER", apps: Array<"gemelo" | "geo">) =>
    signAccessToken({ sub: id, adminId: id, email: `${id}@example.invalid`, name: "gemelo", role, apps });

  try {
    await db.delete(gemeloVersiones);
    await db.insert(users).values([
      { id: lector, email: `${lector}@example.invalid`, name: "Lector", role: "VIEWER" },
      { id: ajeno, email: `${ajeno}@example.invalid`, name: "Solo Geoportal", role: "VIEWER" },
      { id: admin, email: `${admin}@example.invalid`, name: "Administración", role: "ADMIN" },
    ]);
    await db.insert(userApps).values([{ userId: lector, appKey: "gemelo" }, { userId: ajeno, appKey: "geo" }]);
    const jwt = { lector: await token(lector, "VIEWER", ["gemelo"]), ajeno: await token(ajeno, "VIEWER", ["geo"]), admin: await token(admin, "ADMIN", []) };
    const pedir = (url: string, quien?: keyof typeof jwt, headers: Record<string, string> = {}) =>
      app.inject({ method: "GET", url, headers: { ...headers, ...(quien ? { authorization: `Bearer ${jwt[quien]}` } : {}) } });
    const islas = async () => (await pedir("/gemelo/islas", "lector")).json().islas as GemeloIslaDisponible[];
    const dato = `/gemelo/datos/floreana/${V1}/base`;

    await escribir("floreana", V1, "uno");
    await escribir("floreana", V2, "dos");
    await escribir("santa-cruz", V1, "uno");

    await t.test("sin registrar no hay islas ni datos, aunque los archivos existan", async () => {
      assert.deepEqual(await islas(), []);
      assert.equal((await pedir(dato, "lector")).statusCode, 404);
    });

    await t.test("registrar publica las islas en orden fijo y guarda quién lo hizo", async () => {
      await registrarRevision("floreana", V1, admin);
      await registrarRevision("santa-cruz", V1, null);
      const lista = await islas();
      assert.deepEqual(lista.map((i) => i.isla), ["santa-cruz", "floreana"]);
      assert.equal(lista[1].partes[0].nombre, "base");
      assert.equal(lista[1].bytes, lista[1].partes.reduce((s, p) => s + p.bytes, 0));
      assert.equal(JSON.stringify(lista).includes("inventado.html"), false);
      const filas = await db.select().from(gemeloVersiones);
      assert.equal(filas.find((f) => f.isla === "floreana")?.registradaPor, admin);
    });

    await t.test("exige sesión y el módulo; un administrador entra", async () => {
      for (const url of ["/gemelo/islas", dato]) {
        assert.equal((await pedir(url)).statusCode, 401);
        assert.equal((await pedir(url, "ajeno")).statusCode, 403);
        assert.equal((await pedir(url, "admin")).statusCode, 200);
      }
    });

    await t.test("entrega la parte comprimida, con caché privada permanente", async () => {
      const r = await pedir(dato, "lector");
      assert.equal(r.headers["content-encoding"], "gzip");
      assert.equal(r.headers["cache-control"], "private, max-age=31536000, immutable");
      assert.equal(JSON.parse(gunzipSync(r.rawPayload).toString())[0].valor, "base uno");
      assert.equal((await pedir(dato, "lector", { "if-none-match": String(r.headers.etag) })).statusCode, 304);
    });

    await t.test("no entrega nada fuera del manifiesto", async () => {
      for (const parte of ["secreto", "manifiesto"]) {
        assert.equal((await pedir(`/gemelo/datos/floreana/${V1}/${parte}`, "lector")).statusCode, 404, parte);
      }
      for (const url of [`/gemelo/datos/floreana/${V1}/..%2F..%2F_fuente`, `/gemelo/datos/otra/${V1}/base`, "/gemelo/datos/floreana/..%2F_fuente/base"]) {
        assert.equal((await pedir(url, "lector")).statusCode, 400, url);
      }
      assert.equal((await pedir(`/storage/GEMELO/floreana/${V1}/base.json.gz`, "admin")).statusCode, 404);
    });

    await t.test("otra revisión reemplaza a la activa; la anterior se sigue sirviendo y se puede volver", async () => {
      assert.equal((await registrarRevision("floreana", V2, null)).anterior, V1);
      assert.equal((await islas())[1].revision, V2);
      assert.equal((await pedir(dato, "lector")).statusCode, 200);
      assert.equal((await registrarRevision("floreana", V1, null)).nueva, false);
      assert.equal((await islas())[1].revision, V1);
      assert.equal((await db.select().from(gemeloVersiones)).length, 3);
    });

    await t.test("no registra archivos dañados ni una revisión con otro contenido", async () => {
      await escribir("floreana", V1, "cambiado");
      await assert.rejects(registrarRevision("floreana", V1, null), /otra revisión/);
      await fs.writeFile(getStorage().resolve(`GEMELO/floreana/${V2}/base.json.gz`), "dañado");
      await assert.rejects(registrarRevision("floreana", V2, null), /huella/);
      assert.equal((await islas())[1].revision, V1);
    });
  } finally {
    await db.delete(gemeloVersiones);
    await db.delete(users).where(inArray(users.id, [lector, ajeno, admin]));
    await fs.rm(dirname(getStorage().resolve("GEMELO/x")), { recursive: true, force: true });
    await app.close();
    await closeDb();
  }
});
