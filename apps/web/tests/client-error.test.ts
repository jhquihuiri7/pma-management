import assert from "node:assert/strict";
import test from "node:test";

import { NextRequest } from "next/server";

import { POST } from "../app/api/client-error/route";
import { AUTO_RELOAD_COOLDOWN_MS, claimAutoReload, pageBuildId } from "../lib/client-error";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

test("recarga sola una vez y, si vuelve a fallar enseguida, no entra en bucle", () => {
  const storage = memoryStorage();
  const t0 = 1_000_000;
  assert.equal(claimAutoReload(storage, t0), true);
  assert.equal(claimAutoReload(storage, t0 + 5_000), false);
  assert.equal(claimAutoReload(storage, t0 + AUTO_RELOAD_COOLDOWN_MS + 1), true);
});

test("sin sessionStorage (o si falla) nunca recarga sola", () => {
  assert.equal(claimAutoReload(null, 1), false);
  const broken = {
    getItem: () => { throw new Error("denied"); },
    setItem: () => { throw new Error("denied"); },
  };
  assert.equal(claimAutoReload(broken, 1), false);
});

test("lee el buildId de la carga inicial de la página (self.__next_f)", () => {
  // Forma real del payload en línea de Next 14.2 (fila 0 con las props del router).
  const payload = [
    [0],
    [1, '1:HL["/_next/static/css/a.css","style"]\n'],
    [1, '0:["$","$L2",null,{"buildId":"352zRAjPFyOSz1GpJh9xF","assetPrefix":"","initialCanonicalUrl":"/login"}]\n'],
  ];
  assert.equal(pageBuildId(payload), "352zRAjPFyOSz1GpJh9xF");
  assert.equal(pageBuildId([]), undefined);
  assert.equal(pageBuildId(undefined), undefined);
});

function report(body: string, ip: string, headers: Record<string, string> = {}) {
  return POST(new NextRequest("https://sigtar.example/api/client-error", {
    method: "POST",
    body,
    headers: { "content-type": "application/json", "x-real-ip": ip, ...headers },
  }));
}

async function captureConsoleError<T>(fn: () => Promise<T>): Promise<{ result: T; lines: string[] }> {
  const original = console.error;
  const lines: string[] = [];
  console.error = (...args: unknown[]) => void lines.push(args.map(String).join(" "));
  try {
    return { result: await fn(), lines };
  } finally {
    console.error = original;
  }
}

test("el endpoint deja una línea JSON en el log y responde 204", async () => {
  const { result, lines } = await captureConsoleError(() =>
    report(JSON.stringify({ boundary: "page", message: "boom", path: "/pg2030/metas" }), "10.9.9.1"));
  assert.equal(result.status, 204);
  assert.equal(lines.length, 1);
  const line = JSON.parse(lines[0]);
  assert.equal(line.msg, "client-error");
  assert.equal(line.ip, "10.9.9.1");
  assert.deepEqual(line.report, { boundary: "page", message: "boom", path: "/pg2030/metas" });
  // Sin "build" en el reporte no se puede saber si la pestaña era vieja.
  assert.equal(line.staleTab, null);
});

test("marca staleTab cuando la pestaña viene de otro despliegue", async () => {
  const { lines } = await captureConsoleError(() =>
    report(JSON.stringify({ boundary: "page", build: "build-de-antes" }), "10.9.9.5"));
  const line = JSON.parse(lines[0]);
  // Con BUILD_ID legible (como en el contenedor) compara; sin él, no opina.
  assert.equal(line.staleTab, line.serverBuild ? true : null);
});

test("rechaza cuerpos grandes sin leerlos enteros y limita reportes por IP", async () => {
  const big = "x".repeat(9_000);
  const { result: tooBig, lines } = await captureConsoleError(() => report(big, "10.9.9.2"));
  assert.equal(tooBig.status, 413);
  assert.equal(lines.length, 0);
  const declared = await report("{}", "10.9.9.3", { "content-length": "100000" });
  assert.equal(declared.status, 413);

  const { result: statuses } = await captureConsoleError(async () => {
    const out: number[] = [];
    for (let i = 0; i < 21; i += 1) out.push((await report("{}", "10.9.9.4")).status);
    return out;
  });
  assert.deepEqual(statuses.slice(0, 20), Array(20).fill(204));
  assert.equal(statuses[20], 429);
});
