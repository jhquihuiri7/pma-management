// SIMAT-GAL: parsers (with fixtures captured from the live sources on
// 2026-11-17), rolling rain windows and the rain risk scale (with the sea
// raising one level). Pure functions only: no database, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SimatCriterio, SimatEstacion, SimatNivelMar, SimatSerieLluvia } from "@pma/types";
import { parseTablaInocar } from "../modules/simat/conectores/inocar.js";
import { parseTablaIoc } from "../modules/simat/conectores/ioc.js";
import { parseMetar } from "../modules/simat/conectores/metar.js";
import { parseCsvFcd } from "../modules/simat/conectores/fcd.js";
import { instanteInamhi } from "../modules/simat/conectores/inamhiInventario.js";
import { construirSerie, type LecturaLluvia } from "../modules/simat/ventanas.js";
import { construirCriterio, evaluar, puertoCoincideIsla } from "../modules/simat/riesgo.js";
import { evaluarMarea, monitoreoPuerto } from "../modules/simat/marea.js";
import { fechaGalapagos, instanteGalapagos, islaDeCoordenada } from "../modules/simat/geografia.js";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "simat");
const leer = (nombre: string, encoding: BufferEncoding = "utf-8") => readFileSync(join(fixtures, nombre), encoding);

// ── Parsers ──────────────────────────────────────────────────────────────────

test("INOCAR: reads 3 days × 4 tides with date, time, height and phase", () => {
  const mareas = parseTablaInocar(leer("inocar-santa-cruz.html", "latin1"));
  assert.equal(mareas.length, 12);
  assert.deepEqual(mareas[0], { fecha: "2026-11-16", hora: "00:53", valor: 0.64, fase: "Bajamar" });
  assert.deepEqual(mareas[1], { fecha: "2026-11-16", hora: "06:45", valor: 1.39, fase: "Pleamar" });
  assert.equal(mareas[11].fecha, "2026-11-18");
});

test("IOC: reads the ras(m) column in UTC and drops readings after the clock", () => {
  const html = leer("ioc-santa-cruz.html");
  const todas = parseTablaIoc(html, new Date("2026-11-18T00:00:00Z"));
  assert.equal(todas.length, 6);
  assert.equal(todas[0].instante.toISOString(), "2026-11-17T03:06:00.000Z");
  assert.equal(todas[0].valor, 2.406);
  // Rows whose battery/switch cells are blank still count (same column count).
  assert.equal(todas[1].valor, 2.401);
  const antes = parseTablaIoc(html, new Date("2026-11-17T04:00:00Z"));
  assert.equal(antes.length, 3);
  assert.throws(() => parseTablaIoc("<table><tr><td>x</td></tr></table>", new Date()), /RAS/);
});

test("METAR: temperature, wind (kt → km/h), QNH and the day/time in UTC", () => {
  const ahora = new Date("2026-11-17T15:56:00Z");
  const l = parseMetar("SEST 171500Z 17008KT 9999 FEW016 BKN100 29/26 Q1010 RMK A2984", ahora)!;
  assert.equal(l.instante.toISOString(), "2026-11-17T15:00:00.000Z");
  assert.equal(l.tempC, 29);
  assert.equal(l.vientoDir, 170);
  assert.equal(l.vientoKmh, 14.8);
  assert.equal(l.presionHpa, 1010);
  // A report from the 31st read on the 1st belongs to the previous month.
  const rollover = parseMetar("SEST 312300Z VRB02KT M01/M03 Q1012", new Date("2026-11-01T00:30:00Z"))!;
  assert.equal(rollover.instante.toISOString(), "2026-10-31T23:00:00.000Z");
  assert.equal(rollover.vientoDir, null);
  assert.equal(rollover.tempC, -1);
});

test("FCD: daily precipitation, skipping blanks; schema change is an error", () => {
  const csv = [
    "observation_date,min_air_temp,max_air_temp,mean_air_temp,sea_temp,humidity,precipitation,sunshine_hours,clouds",
    "2026-06-01,21.0,31.7,26.3,26.3,93,0.00,5.7,5",
    "2026-06-02,21.5,31.1,26.2,26.5,93,1.40,0.7,6",
    "2026-06-03,21.7,31.3,26.1,26.3,95,,4.7,6",
  ].join("\n");
  const filas = parseCsvFcd(csv);
  assert.equal(filas.length, 2);
  assert.equal(filas[1].mm, 1.4);
  assert.equal(filas[1].fecha.toISOString(), "2026-06-02T00:00:00.000Z");
  assert.throws(() => parseCsvFcd("fecha,lluvia\n2026-06-01,1"), /esquema/);
});

test("INAMHI: a wall clock mislabeled -05:00 that lands in the future is read as UTC", () => {
  const ahora = Date.parse("2026-11-17T15:56:00Z");
  assert.equal(new Date(instanteInamhi("2026-11-17T15:00:00-05:00", ahora)).toISOString(), "2026-11-17T15:00:00.000Z");
  // A label that is plausible as written is kept as written.
  assert.equal(new Date(instanteInamhi("2026-11-17T09:00:00-05:00", ahora)).toISOString(), "2026-11-17T14:00:00.000Z");
});

test("Galápagos time and island classification", () => {
  assert.equal(instanteGalapagos("2026-11-17T09:36:02.000").toISOString(), "2026-11-17T15:36:02.000Z");
  assert.equal(fechaGalapagos(new Date("2026-11-18T05:00:00Z")), "2026-11-17");
  assert.equal(islaDeCoordenada(-0.489962, -90.2808), "Santa Cruz"); // IERSE Militar (Baltra side)
  assert.equal(islaDeCoordenada(-0.904058, -89.614308), "San Cristóbal");
  assert.equal(islaDeCoordenada(-0.961111, -90.95675), "Isabela");
  assert.equal(islaDeCoordenada(-1.266667, -90.483333), "Floreana");
});

// ── Rain windows ─────────────────────────────────────────────────────────────

function lecturas(fin: string, cada: number, valores: number[], fuente = "IERSE"): LecturaLluvia[] {
  const t = Date.parse(fin);
  return valores.map((valor, i) => ({
    instante: new Date(t - i * cada * 60_000),
    valor,
    calidad: "válido" as const,
    fuente,
  }));
}

test("windows add readings inside them and report mm/h", () => {
  // 12 readings every 5 min ending at 15:55: 1 mm each in the last 30 min.
  const serie = construirSerie("X", lecturas("2026-11-17T15:55:00Z", 5, [1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0]), 5);
  const v30 = serie.windows.find((w) => w.minutes === 30)!;
  assert.equal(v30.total, 6);
  assert.equal(v30.intensity, 12);
  const v60 = serie.windows.find((w) => w.minutes === 60)!;
  assert.equal(v60.total, 6);
  assert.equal(v60.intensity, 6);
  assert.equal(serie.latest?.time, "2026-11-17T15:55:00.000Z");
});

test("a window with gaps is incomplete instead of understating the rain", () => {
  // Only 7 of the 12 expected readings in the last hour.
  const serie = construirSerie("X", lecturas("2026-11-17T15:55:00Z", 5, [2, 2, 2, 2, 2, 2, 2]), 5);
  const v60 = serie.windows.find((w) => w.minutes === 60)!;
  assert.equal(v60.total, null);
  assert.equal(v60.reason, "Serie incompleta");
  assert.equal(serie.windows.find((w) => w.minutes === 30)!.total, 12);
});

test("mixed sources or an invalid reading void the window; coarse stations skip short windows", () => {
  const mezcla = [...lecturas("2026-11-17T15:55:00Z", 5, [1, 1, 1]), ...lecturas("2026-11-17T15:40:00Z", 5, [1, 1, 1], "OTRA")];
  assert.equal(construirSerie("X", mezcla, 5).windows.find((w) => w.minutes === 30)!.total, null);
  const invalida = lecturas("2026-11-17T15:55:00Z", 5, [1, 1, 1, 1, 1, 1]);
  invalida[2] = { ...invalida[2], calidad: "sospechoso" };
  assert.equal(construirSerie("X", invalida, 5).windows.find((w) => w.minutes === 30)!.total, null);
  const horaria = construirSerie("X", lecturas("2026-11-17T15:00:00Z", 60, [1]), 60);
  assert.equal(horaria.windows.find((w) => w.minutes === 30)!.reason, "Resolución insuficiente");
});

// ── Risk scale ───────────────────────────────────────────────────────────────

const ESTACION: SimatEstacion = {
  id: "IERSE-n_glps06", fuente: "IERSE", codigo: "n_glps06", nombre: "Militar", isla: "Santa Cruz",
  lat: -0.49, lon: -90.28, altitud: null, pasoMin: 5, propietario: "IERSE", estado: "Operativo",
  activa: true, variables: ["precipitacion"], ultimoDato: [], actualizadoEn: "2026-11-17T15:55:00Z",
};

const CRITERIO: SimatCriterio = {
  id: "c1", estacion: ESTACION.id, estacionRespaldo: null, isla: "Santa Cruz", puerto: "Isla Santa Cruz", datum: "MLWS",
  sector: "Malecón", respaldo: "Estudio de drenaje", ventanaMin: 60, vigenciaMin: 60, desfaseMin: 30,
  lluvia: { vigilancia: 5, preparacion: 15, respuesta: 25 }, inundacion: null, marM: 2, estadoValidacion: "validado",
  alertasPublicas: false, activo: true, actualizadoPor: "técnico", actualizadoEn: "2026-11-17T15:00:00Z",
};

function lluvia(intensidad: number, fin = "2026-11-17T15:55:00Z", total2h?: number | null): SimatSerieLluvia {
  const dosHoras = total2h === undefined ? [] : [{
    minutes: 120, total: total2h, intensity: total2h == null ? null : total2h / 2, valid: total2h == null ? 10 : 24, expected: 24,
    reason: total2h == null ? "Serie incompleta" : "Completo",
  }];
  return {
    estacion: ESTACION.id, paso: 5,
    windows: [{ minutes: 60, total: intensidad, intensity: intensidad, valid: 12, expected: 12, reason: "Completo" }, ...dosHoras],
    recent: [],
    latest: { time: fin, value: 1, quality: "válido", source: "IERSE" },
  };
}

function mar(valor: number, calidad = "validado", instante = "2026-11-17T15:50:00.000Z"): SimatNivelMar[] {
  return [{
    id: "m1", puerto: "Isla Santa Cruz", tipo: "Nivel observado", instante, horaPublicada: false,
    valor, unidad: "m", referencia: "MLWS", fase: null, calidad, fuente: "MANUAL",
  }];
}

const RELOJ = new Date("2026-11-17T16:00:00Z");

test("scale: rain thresholds give the level and a high sea raises it one step", () => {
  assert.equal(evaluar(CRITERIO, ESTACION, lluvia(2), mar(1), RELOJ).nivel, "Normal");
  assert.equal(evaluar(CRITERIO, ESTACION, lluvia(5), mar(1), RELOJ).nivel, "Vigilancia");
  assert.equal(evaluar(CRITERIO, ESTACION, lluvia(15), mar(1), RELOJ).nivel, "Preparación");
  assert.equal(evaluar(CRITERIO, ESTACION, lluvia(30), mar(1), RELOJ).nivel, "Respuesta");
  const subeMar = evaluar(CRITERIO, ESTACION, lluvia(2), mar(2.5), RELOJ);
  assert.equal(subeMar.nivel, "Vigilancia");
  assert.equal(subeMar.nivelLluvia, "Normal");
  assert.equal(subeMar.marAlto, true);
  assert.deepEqual(subeMar.motivos, []);
  // The sea cannot go past the top of the scale.
  assert.equal(evaluar(CRITERIO, ESTACION, lluvia(30), mar(2.5), RELOJ).nivel, "Respuesta");
  // Without a sea threshold the sea is ignored.
  const sinMar = evaluar({ ...CRITERIO, marM: null }, ESTACION, lluvia(16), [], RELOJ);
  assert.equal(sinMar.nivel, "Preparación");
  assert.equal(sinMar.marAlto, null);
  assert.deepEqual(sinMar.avisos, []);
});

test("scale: rain is required; missing sea data only leaves the rain level", () => {
  const vieja = evaluar(CRITERIO, ESTACION, lluvia(15, "2026-11-17T13:00:00Z"), mar(2.5), RELOJ);
  assert.equal(vieja.nivel, null);
  assert.equal(vieja.nivelOrientativo, null);
  assert.match(vieja.motivos.join(" "), /lluvia está fuera de vigencia/);

  const preliminar = evaluar(CRITERIO, ESTACION, lluvia(15), mar(2.5, "Dato preliminar sin control de calidad"), RELOJ);
  assert.equal(preliminar.nivel, "Preparación");
  assert.equal(preliminar.marAlto, null);
  assert.match(preliminar.avisos.join(" "), /calidad validada/);

  const otroDatum = evaluar({ ...CRITERIO, datum: "NMM" }, ESTACION, lluvia(15), mar(2.5), RELOJ);
  assert.equal(otroDatum.nivel, "Preparación");
  assert.match(otroDatum.avisos.join(" "), /datum configurado/);

  const sinEstacion = evaluar({ ...CRITERIO, estacion: null }, undefined, null, mar(2.5), RELOJ);
  assert.equal(sinEstacion.nivelOrientativo, null);
  assert.match(sinEstacion.motivos.join(" "), /no tiene estación/);
});

test("scale: an inactive (experimental) criterion is only indicative", () => {
  const experimental = evaluar({ ...CRITERIO, activo: false, estadoValidacion: "experimental" }, ESTACION, lluvia(26), mar(1), RELOJ);
  assert.equal(experimental.nivel, null);
  assert.equal(experimental.nivelOrientativo, "Respuesta");
  assert.match(experimental.motivos.join(" "), /experimentales/);
});

test("flood: 60 mm accumulated in 2 h gives Respuesta even below the intensity threshold", () => {
  const conInundacion: SimatCriterio = { ...CRITERIO, marM: null, inundacion: { mm: 60, ventanaMin: 120 } };
  // 40 mm in the first hour and 20 in the last: the last hour alone is Preparación.
  const inunda = evaluar(conInundacion, ESTACION, lluvia(20, undefined, 60), [], RELOJ);
  assert.equal(inunda.nivel, "Respuesta");
  assert.equal(inunda.nivelLluvia, "Respuesta");
  assert.deepEqual(inunda.inundacion, { acumuladoMm: 60, alcanzado: true });
  assert.equal(inunda.lluvia.valor, 20);
  assert.match(inunda.avisos.join(" "), /60 mm en 2 h \(umbral de inundación 60 mm\): inundaciones probables/);
  assert.deepEqual(inunda.motivos, []);

  const bajo = evaluar(conInundacion, ESTACION, lluvia(20, undefined, 59.5), [], RELOJ);
  assert.equal(bajo.nivel, "Preparación");
  assert.deepEqual(bajo.inundacion, { acumuladoMm: 59.5, alcanzado: false });
  assert.deepEqual(bajo.avisos, []);

  // The intensity scale still works on its own.
  assert.equal(evaluar(conInundacion, ESTACION, lluvia(30, undefined, 30), [], RELOJ).nivel, "Respuesta");

  // Without a complete 2-hour window: level by intensity, with a note.
  const sinDosHoras = evaluar(conInundacion, ESTACION, lluvia(16, undefined, null), [], RELOJ);
  assert.equal(sinDosHoras.nivel, "Preparación");
  assert.deepEqual(sinDosHoras.inundacion, { acumuladoMm: null, alcanzado: null });
  assert.match(sinDosHoras.avisos.join(" "), /acumulada en 2 h completa/);

  // Without a flood threshold nothing changes.
  const sinUmbral = evaluar({ ...conInundacion, inundacion: null }, ESTACION, lluvia(20, undefined, 80), [], RELOJ);
  assert.equal(sinUmbral.nivel, "Preparación");
  assert.equal(sinUmbral.inundacion, null);

  // No valid rain: no level and no flood check.
  const vieja = evaluar(conInundacion, ESTACION, lluvia(20, "2026-11-17T13:00:00Z", 80), [], RELOJ);
  assert.equal(vieja.nivelOrientativo, null);
  assert.deepEqual(vieja.inundacion, { acumuladoMm: null, alcanzado: null });

  // Inactive criterion: indicative Respuesta.
  assert.equal(evaluar({ ...conInundacion, activo: false }, ESTACION, lluvia(2, undefined, 61), [], RELOJ).nivelOrientativo, "Respuesta");
});

test("flood: the 2-hour window adds every reading in it", () => {
  // 24 readings every 5 min: 40 mm in the first hour, 20 mm in the last one.
  const serie = construirSerie("X", lecturas("2026-11-17T15:55:00Z", 5, [...Array(12).fill(20 / 12), ...Array(12).fill(40 / 12)]), 5);
  assert.equal(serie.windows.find((w) => w.minutes === 120)!.total, 60);
  assert.equal(serie.windows.find((w) => w.minutes === 60)!.intensity, 20);
  // An hourly station: two readings.
  const horaria = construirSerie("X", lecturas("2026-11-17T15:00:00Z", 60, [25, 35]), 60);
  assert.equal(horaria.windows.find((w) => w.minutes === 120)!.total, 60);
});

test("criteria: window compatible with the station and port on its island", () => {
  const base = {
    puerto: "Isla Santa Cruz", datum: "MLWS", sector: "Malecón", respaldo: "Estudio",
    ventanaMin: 60, vigenciaMin: 60, desfaseMin: 30, lluvia: { vigilancia: 5, preparacion: 15, respuesta: 25 },
    marM: 2 as number | null, estadoValidacion: "experimental" as const, alertasPublicas: false, activo: true,
  };
  assert.equal(construirCriterio(base, ESTACION).ventanaMin, 60);
  assert.throws(() => construirCriterio({ ...base, ventanaMin: 90 }, ESTACION), /compatible/);
  assert.throws(() => construirCriterio({ ...base, ventanaMin: 30 }, { ...ESTACION, pasoMin: 60 }), /compatible/);
  assert.throws(() => construirCriterio({ ...base, puerto: "Puerto Villamil" }, ESTACION), /isla de la estación/);
  assert.throws(() => construirCriterio({ ...base, lluvia: { vigilancia: -1, preparacion: 15, respuesta: 25 } }, ESTACION), /lluvia_vigilancia/);
  assert.throws(() => construirCriterio({ ...base, lluvia: { vigilancia: 5, preparacion: 30, respuesta: 25 } }, ESTACION), /menor a mayor/);
  assert.equal(construirCriterio({ ...base, marM: null }, ESTACION).marM, null);
  assert.equal(construirCriterio(base, ESTACION).inundacion, null);
  assert.deepEqual(construirCriterio({ ...base, inundacion: { mm: 60, ventanaMin: 120 } }, { ...ESTACION, pasoMin: 60 }).inundacion, { mm: 60, ventanaMin: 120 });
  assert.throws(() => construirCriterio({ ...base, inundacion: { mm: 0, ventanaMin: 120 } }, ESTACION), /inundacion_mm/);
  assert.throws(() => construirCriterio({ ...base, inundacion: { mm: 60, ventanaMin: 90 } }, ESTACION), /inundación/);
  assert.throws(() => construirCriterio({ ...base, inundacion: { mm: 60, ventanaMin: 30 } }, { ...ESTACION, pasoMin: 60 }), /inundación/);
  // Without a station the island comes from the port.
  const isabela = construirCriterio({ ...base, puerto: "Puerto Villamil", ventanaMin: 60 }, null);
  assert.equal(isabela.isla, "Isabela");
  assert.equal(isabela.estacion, null);
  assert.throws(() => construirCriterio({ ...base, puerto: "Puerto Inventado" }, null), /inventario/);
  assert.ok(puertoCoincideIsla("Baltra", "Santa Cruz"));
  assert.ok(!puertoCoincideIsla("Baltra", "San Cristóbal"));
});

test("backup station: used only when the main one gives no valid, current window", () => {
  const PRINCIPAL: SimatEstacion = { ...ESTACION, id: "INAMHI-64210", fuente: "INAMHI", nombre: "CHARLES DARWIN 1", pasoMin: 60 };
  const RESPALDO: SimatEstacion = { ...ESTACION, id: "IERSE-n_glps09", codigo: "n_glps09", nombre: "Santa Rosa" };
  const conRespaldo: SimatCriterio = { ...CRITERIO, estacion: PRINCIPAL.id, estacionRespaldo: RESPALDO.id, vigenciaMin: 180, marM: null };
  const respaldo = (intensidad: number, fin?: string) => ({ estacion: RESPALDO, rain: lluvia(intensidad, fin) });

  // Main station fine: the backup is ignored.
  const normal = evaluar(conRespaldo, PRINCIPAL, lluvia(2), [], RELOJ, respaldo(30));
  assert.equal(normal.nivel, "Normal");
  assert.equal(normal.enRespaldo, false);
  assert.equal(normal.estacionUsada, PRINCIPAL.id);
  assert.deepEqual(normal.avisos, []);

  // Main station not transmitting: the level comes from the backup, with a note.
  const caida = evaluar(conRespaldo, { ...PRINCIPAL, activa: false }, lluvia(2), [], RELOJ, respaldo(16));
  assert.equal(caida.nivel, "Preparación");
  assert.equal(caida.enRespaldo, true);
  assert.equal(caida.estacionUsada, RESPALDO.id);
  assert.equal(caida.lluvia.valor, 16);
  assert.deepEqual(caida.motivos, []);
  assert.match(caida.avisos.join(" "), /CHARLES DARWIN 1 no está activa.*respaldo Santa Rosa/);

  // Main station active but stale (3 days old): backup too.
  const vieja = evaluar(conRespaldo, PRINCIPAL, lluvia(2, "2026-11-14T15:00:00Z"), [], RELOJ, respaldo(5));
  assert.equal(vieja.nivel, "Vigilancia");
  assert.match(vieja.avisos.join(" "), /fuera de vigencia/);

  // Both fail: no level, and both reasons.
  const ambas = evaluar(conRespaldo, { ...PRINCIPAL, activa: false }, null, [], RELOJ, { estacion: { ...RESPALDO, activa: false }, rain: lluvia(5) });
  assert.equal(ambas.nivel, null);
  assert.equal(ambas.enRespaldo, false);
  assert.equal(ambas.estacionUsada, PRINCIPAL.id);
  assert.deepEqual(ambas.motivos, ["La estación no está activa.", "Estación de respaldo Santa Rosa: la estación no está activa."]);

  // Without a backup configured, the old behaviour.
  const sinRespaldo = evaluar({ ...conRespaldo, estacionRespaldo: null }, { ...PRINCIPAL, activa: false }, null, [], RELOJ, respaldo(16));
  assert.equal(sinRespaldo.nivel, null);
  assert.deepEqual(sinRespaldo.motivos, ["La estación no está activa."]);
});

test("criteria: the backup station needs a main one, distinct, on the port's island, with a compatible window", () => {
  const base = {
    puerto: "Isla Santa Cruz", datum: "MLWS", sector: "Malecón", respaldo: "Estudio",
    ventanaMin: 60, vigenciaMin: 180, desfaseMin: 60, lluvia: { vigilancia: 5, preparacion: 15, respuesta: 25 },
    marM: null, estadoValidacion: "validado" as const, alertasPublicas: false, activo: true,
  };
  const PRINCIPAL: SimatEstacion = { ...ESTACION, id: "INAMHI-64210", pasoMin: 60 };
  const RESPALDO: SimatEstacion = { ...ESTACION, id: "IERSE-n_glps09" };
  assert.equal(construirCriterio(base, PRINCIPAL, RESPALDO).estacionRespaldo, RESPALDO.id);
  assert.equal(construirCriterio(base, PRINCIPAL).estacionRespaldo, null);
  assert.throws(() => construirCriterio(base, null, RESPALDO), /requiere una estación principal/);
  assert.throws(() => construirCriterio(base, PRINCIPAL, PRINCIPAL), /distinta/);
  assert.throws(() => construirCriterio(base, PRINCIPAL, { ...RESPALDO, isla: "San Cristóbal" }), /isla del puerto/);
  assert.throws(() => construirCriterio({ ...base, ventanaMin: 15 }, RESPALDO, { ...PRINCIPAL, id: "X" }), /respaldo/);
});

// ── Tide monitoring (port of evaluar_marea) ──────────────────────────────────

test("evaluar_marea: every state in the same order as the Python original", () => {
  const ahora = new Date("2026-11-18T16:00:00Z");
  const base = {
    predichaM: 1.2, observadaM: 1.35, fechaObservacion: "2026-11-18T15:30:00Z",
    datumPredicho: "MLWS", datumObservado: "MLWS", fechaPrediccion: "2026-11-18T15:40:00Z",
  };
  assert.deepEqual(evaluarMarea({ ...base, predichaM: null }, ahora), { estado: "SIN_PREDICCION", anomaliaMarM: null });
  assert.deepEqual(evaluarMarea({ ...base, observadaM: null }, ahora), { estado: "SOLO_PREDICCION", mareaPredichaM: 1.2, anomaliaMarM: null });
  assert.equal(evaluarMarea({ ...base, datumObservado: "Referencia instrumental sin datum publicado" }, ahora).estado, "DATUM_INCOMPATIBLE");
  assert.equal(evaluarMarea({ ...base, fechaObservacion: "2026-11-18T15:30:00" }, ahora).estado, "HORA_SIN_ZONA");
  assert.equal(evaluarMarea({ ...base, fechaObservacion: "2026-11-18T13:00:00Z" }, ahora).estado, "DATO_NO_VIGENTE");
  assert.equal(evaluarMarea({ ...base, fechaObservacion: "2026-11-18T16:05:00Z" }, ahora).estado, "DATO_NO_VIGENTE");
  assert.equal(evaluarMarea({ ...base, fechaPrediccion: "2026-11-18T15:40:00" }, ahora).estado, "HORA_SIN_ZONA");
  assert.equal(evaluarMarea({ ...base, fechaPrediccion: null }, ahora).estado, "SIN_HORA_PREDICCION");
  assert.equal(evaluarMarea({ ...base, fechaPrediccion: "2026-11-18T16:10:00Z" }, ahora).estado, "DATOS_DESFASADOS");
  assert.deepEqual(evaluarMarea(base, ahora), {
    estado: "MONITOREO_VALIDO", mareaPredichaM: 1.2, mareaObservadaM: 1.35, anomaliaMarM: 0.15,
    datum: "MLWS", alertaInundacion: false, umbralInundacionValidado: false,
  });
});

test("tide monitoring of a port: curve at the observation time, compatible datum first", () => {
  const pred = (instante: string, valor: number, fase: string): SimatNivelMar => ({
    id: instante, puerto: "Isla Santa Cruz", tipo: "Predicción astronómica", instante, horaPublicada: true,
    valor, unidad: "m", referencia: "MLWS", fase, calidad: "Predicción", fuente: "INOCAR",
  });
  const obs = (instante: string, valor: number, referencia: string): SimatNivelMar => ({
    id: instante + referencia, puerto: "Isla Santa Cruz", tipo: "Nivel observado", instante, horaPublicada: false,
    valor, unidad: "m", referencia, fase: null, calidad: "validado", fuente: "X",
  });
  // Bajamar 0,6 m a las 08:00 y pleamar 1,6 m a las 14:00 (Galápagos): a las 11:00 la curva da 1,1 m.
  const filas = [pred("2026-11-18 08:00", 0.6, "Bajamar"), pred("2026-11-18 14:00", 1.6, "Pleamar")];
  const ahora = new Date("2026-11-18T17:30:00Z");
  const soloIoc = monitoreoPuerto([...filas, obs("2026-11-18T17:00:00Z", 2.3, "Referencia instrumental sin datum publicado")], "Isla Santa Cruz", ahora);
  assert.equal(soloIoc.estado, "DATUM_INCOMPATIBLE");
  assert.equal(soloIoc.anomaliaMarM, null);
  const conMlws = monitoreoPuerto(
    [...filas, obs("2026-11-18T17:20:00Z", 2.4, "Referencia instrumental sin datum publicado"), obs("2026-11-18T17:00:00Z", 1.25, "MLWS")],
    "Isla Santa Cruz",
    ahora,
  );
  assert.equal(conMlws.estado, "MONITOREO_VALIDO");
  assert.equal(conMlws.mareaPredichaM, 1.1);
  assert.equal(conMlws.anomaliaMarM, 0.15);
  assert.equal(monitoreoPuerto(filas, "Isla Santa Cruz", ahora).estado, "SOLO_PREDICCION");
  assert.equal(monitoreoPuerto([], "Puerto Villamil", ahora).estado, "SIN_PREDICCION");
});

// Actual public viewer response, captured with Origin/Referer headers.
import { parseSerieInamhi } from "../modules/simat/conectores/inamhiSeries.js";
test("INAMHI: real hourly response preserves UTC, zero rainfall and variable identity", () => {
  const fixture = JSON.parse(leer("inamhi-hour.json"));
  const rows = parseSerieInamhi(fixture, "INAMHI-64210", new Date("2026-11-01Z"), new Date("2026-12-01Z"));
  assert.ok(rows.length > 0);
  assert.ok(rows.every(r => r.variable === "precipitacion" && r.fuente === "INAMHI"));
  const data = {series: [{code: "017140801h", data: [
    {date: "2026-11-17T14:00:00Z", value: 0},
    {date: "2026-11-17T15:00:00Z", value: -1},
    {date: "2026-11-17T16:00:00", value: 10},
  ]}, {code: "029030401h", data: [{date: "2026-11-17T14:00:00Z", value: 25}]}]};
  const parsed = parseSerieInamhi(data, "INAMHI-64210", new Date("2026-11-17T00:00:00Z"), new Date("2026-11-17T16:00:00Z"));
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].valor, 0);
  assert.equal(parsed[0].instante.toISOString(), "2026-11-17T14:00:00.000Z");
  assert.throws(() => parseSerieInamhi({}, "X", new Date(), new Date()), /formato/);
});
