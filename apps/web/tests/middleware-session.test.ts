import assert from "node:assert/strict";
import test from "node:test";

import { NextRequest } from "next/server";

import middleware from "../middleware";
import { isProtectedPath } from "../lib/route-access";

const ORIGIN = "https://sigtar.example";

function run(path: string, cookies: Record<string, string> = {}) {
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");
  const res = middleware(new NextRequest(`${ORIGIN}${path}`, {
    headers: cookie ? { cookie } : {},
  }));
  const location = res.headers.get("location");
  return location ? new URL(location).pathname + new URL(location).search : "next";
}

test("con solo la cookie de renovación (acceso vencido a los 15 min) la página protegida carga", () => {
  // Antes: rebote a /login aunque la sesión de 7 días seguía viva.
  assert.equal(run("/pg2030/metas", { pma_refresh: "r" }), "next");
  assert.equal(run("/pma/dashboard", { pma_access: "a", pma_refresh: "r" }), "next");
  assert.equal(run("/", { pma_refresh: "r" }), "/select-app");
});

test("sin cookies de sesión, lo protegido va al login y lo público no", () => {
  assert.equal(run("/pg2030/metas"), "/login?next=%2Fpg2030%2Fmetas");
  assert.equal(run("/geo/dashboard"), "next");
  assert.equal(run("/riesgos"), "next");
  assert.equal(run("/riesgos/admin"), "/login?next=%2Friesgos%2Fadmin");
});

test("las páginas de acceso siempre se muestran, aunque haya una cookie (quizá ya inválida)", () => {
  // Una cookie muerta ya no convierte «¿Olvidaste tu contraseña?» en un rebote.
  for (const path of ["/login", "/forgot-password", "/reset-password", "/set-password"]) {
    assert.equal(run(path, { pma_access: "a" }), "next", path);
    assert.equal(run(path, { pma_refresh: "r" }), "next", path);
    assert.equal(run(path), "next", path);
  }
});

test("isProtectedPath coincide con el middleware", () => {
  for (const path of ["/pma/dashboard", "/select-app", "/admin/users", "/riesgos/admin", "/coe-reporte/tablero", "/plan-familiar/resultados", "/"]) {
    assert.equal(isProtectedPath(path), true, path);
  }
  for (const path of ["/login", "/set-password", "/geo", "/geo/maps/x", "/simat", "/protocolo-limpieza/mapa", "/riesgos", "/coe-reporte/reporte", "/plan-familiar"]) {
    assert.equal(isProtectedPath(path), false, path);
  }
});
