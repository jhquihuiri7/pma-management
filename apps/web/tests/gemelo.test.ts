import assert from "node:assert/strict";
import test from "node:test";
import { extension, megas, zonaUtm } from "../lib/gemelo";
import { isProtectedPath } from "../lib/route-access";

test("cada isla muestra su propia zona UTM y su tamaño", () => {
  assert.equal(zonaUtm("EPSG:32715"), "UTM 15S");
  assert.equal(zonaUtm("EPSG:32716"), "UTM 16S");
  assert.equal(zonaUtm("EPSG:4326"), "EPSG:4326");
  assert.equal(extension([100000, 200000, 173500, 264000]), "74 × 64 km");
  assert.equal(megas(11_430_000), "11,4 MB");
});

test("el módulo exige sesión", () => {
  assert.equal(isProtectedPath("/gemelo"), true);
});
