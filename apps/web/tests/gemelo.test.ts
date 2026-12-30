import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { islaInicial, megas } from "../lib/gemelo";
import { isProtectedPath } from "../lib/route-access";

test("abre la isla del enlace o Santa Cruz", () => {
  const islas = [{ isla: "santa-cruz" }, { isla: "floreana" }] as const;
  assert.equal(islaInicial([...islas], "floreana"), "floreana");
  assert.equal(islaInicial([...islas], "isabela"), "santa-cruz");
  assert.equal(islaInicial([islas[1]], null), "floreana");
  assert.equal(islaInicial([], "floreana"), null);
  assert.equal(megas(11_430_000), "11,4 MB");
});

test("lo que se sirve sin sesión no trae datos de las islas", () => {
  const raiz = new URL("../public/gemelo-visor/", import.meta.url);
  const archivos = readdirSync(raiz, { recursive: true, withFileTypes: true }).filter((a) => a.isFile());
  assert.ok(archivos.length > 15);
  for (const a of archivos) {
    const texto = readFileSync(join(a.parentPath ?? a.path, a.name), "utf8");
    assert.doesNotMatch(texto, /TITULAR|qgisLayerXml|window\.ATLAS=/, a.name);
  }
});

test("el módulo exige sesión", () => {
  assert.equal(isProtectedPath("/gemelo"), true);
});
