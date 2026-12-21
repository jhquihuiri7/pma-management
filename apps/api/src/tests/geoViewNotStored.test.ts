import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { registerErrorHandler } from "../auth/middleware.js";
import { geoRoutes } from "../routes/geo/index.js";

// How a saved map looks (pan/zoom, visibility, style, order, raster opacity)
// lasts only until the page is reloaded. A tab opened before that change still
// sends these writes: it must be told to reload, and the map must not change.
test("la vista de un mapa no se guarda desde la pantalla", async () => {
  const app = Fastify();
  registerErrorHandler(app);
  await app.register(cookie);
  await app.register(geoRoutes, { prefix: "/geo" });
  const mapId = randomUUID();
  const layerId = randomUUID();
  try {
    const writes: Array<[string, Record<string, unknown>]> = [
      [`/geo/maps/${mapId}/viewport`, { center: [-0.9, -89.6], zoom: 12 }],
      [`/geo/maps/${mapId}/layers/${layerId}`, { name: "Capa", style: {}, visible: false, zIndex: 3 }],
      [`/geo/maps/${mapId}/raster-layers/${layerId}`, { name: "Orto", opacity: 0.5, visible: false, zIndex: 1 }],
    ];
    for (const [url, payload] of writes) {
      const response = await app.inject({ method: "PATCH", url, payload });
      assert.equal(response.statusCode, 410, url);
      assert.match(response.body, /Recarga la página/, url);
    }
  } finally {
    await app.close();
  }
});
