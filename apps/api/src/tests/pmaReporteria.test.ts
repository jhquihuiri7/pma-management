import assert from "node:assert/strict";
import test from "node:test";
import { inflateRawSync } from "node:zlib";
import { construirModelo } from "../modules/pma/reporteria/modelo.js";
import { generarReporteria } from "../modules/pma/reporteria/libro.js";
import type { DatosReporteria } from "../modules/pma/reporteria/datos.js";

const AHORA = new Date("2026-08-15T18:00:00Z");

function item(id: string, over: Record<string, unknown> = {}) {
  return {
    id, planId: "p1", item: id, subplan: "Plan de Capacitacion", direccion: "DAF ", environmentalActivity: "", identifiedEnvironmentalImpact: "",
    proposedMeasure: "Medida <&> \u0001", indicator: "", verificationMethod: "", periodicity: "Trimestral", budget: "10.50", reportPer: "6 meses",
    observation: null, storagePath: null, createdAt: AHORA, updatedAt: AHORA, ...over,
  };
}
function evidencia(id: string, planItemId: string, activityMonth: string | undefined, validationStatus: string) {
  return { id, planId: "p1", planItemId, activityMonth, validationStatus, fileName: `${id}.pdf`, uploaderName: "Ana", uploadedBy: "u1", description: "", evidenceType: "Otros", storagePath: `PMA/${id}.pdf`, createdAt: AHORA };
}
function datos(): DatosReporteria {
  return {
    planes: [{ id: "p1", title: "Plan Uno", startDate: "2025-09-10", endDate: null, createdAt: AHORA, updatedAt: AHORA, reportPer: "6 meses", description: "", estado: "Vigente", actionPlanActive: false, tipo: null, fase: null, zoneType: null, coordinateFormat: null, visualizationUrl: null }],
    items: [item("PMA-10", { subplan: "Plan de Capacitación" }), item("PMA-2"), item("PMA-3", { periodicity: "Unica vez" })],
    asignaciones: [{ planItemId: "PMA-2", userId: "u1", category: "Responsable" }],
    evaluaciones: [
      { planItemId: "PMA-2", periodKey: "sept 2025-feb 2026", status: "C", updatedAt: AHORA },
      { planItemId: "PMA-10", periodKey: "sept 2025-feb 2026", status: "NC-", updatedAt: AHORA },
      { planItemId: "PMA-2", periodKey: "mar-jul 2026", status: "C", updatedAt: AHORA },
    ],
    evidencias: [
      evidencia("a", "PMA-2", "2025-09", "invalid"),
      evidencia("b", "PMA-2", "2025-10", "pending"),
      evidencia("c", "PMA-2", "2026-03", "valid"),
      evidencia("d", "PMA-2", "2025-08", "valid"),
      evidencia("e", "PMA-3", undefined, "valid"),
    ],
    hallazgos: [], planAccion: [], avisos: null,
    nombres: new Map([["u1", "Ana"]]),
  } as unknown as DatosReporteria;
}

test("one compliance row per item and started period, ungraded ones included", () => {
  const m = construirModelo(datos(), AHORA);
  assert.deepEqual(m.periodos, ["sept 2025-feb 2026", "mar-ago 2026"]);
  assert.equal(m.cumplimiento.length, 6);
  assert.deepEqual(m.actividades.map((a) => a.item), ["PMA-2", "PMA-3", "PMA-10"]);
  const fila = m.cumplimiento.find((x) => x.act.item === "PMA-2" && x.periodo === "sept 2025-feb 2026")!;
  assert.equal(fila.evaluacion, "C");
  assert.deepEqual(fila.evidencias, { total: 2, validas: 0, porAprobar: 1, rechazadas: 1 });
  assert.equal(m.cumplimiento.filter((x) => x.evaluacion === "Sin evaluar").length, 4);
  assert.deepEqual(m.fueraDeCalendario.map((x) => x.periodo), ["mar-jul 2026"]);
});

test("deliveries follow the periodicity and keep the calendar's precedence", () => {
  const m = construirModelo(datos(), AHORA);
  const e = m.entregas.filter((x) => x.act.item === "PMA-2");
  assert.deepEqual(e.map((x) => x.estado), ["Rechazada", "Sin entregar", "Válida", "Sin entregar"]);
  assert.deepEqual(e.map((x) => x.plazo), ["Vencido", "Vencido", "Vencido", "En plazo"]);
  const unica = m.entregas.filter((x) => x.act.item === "PMA-3");
  assert.equal(unica.length, 1);
  assert.equal(unica[0]!.periodo, "Todo el plan");
});

test("spellings of a subplan are unified and stray evidences are labelled", () => {
  const m = construirModelo(datos(), AHORA);
  assert.deepEqual([...new Set(m.actividades.map((a) => a.subplan))], ["Plan de Capacitación"]);
  assert.equal(m.actividades[0]!.direccion, "DAF");
  assert.equal(m.evidencias.find((x) => x.origen.id === "d")!.periodo, "Anterior al inicio del plan");
  assert.equal(m.evidencias.find((x) => x.origen.id === "e")!.periodo, "Sin mes asignado");
});

test("a plan that has not started owes nothing", () => {
  const d = datos();
  d.planes[0]!.startDate = "2027-01-01";
  const m = construirModelo(d, AHORA);
  assert.equal(m.cumplimiento.length, 0);
  assert.equal(m.entregas.length, 0);
});

/** Entries of a ZIP written by `createZip`. */
function abrir(zip: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  for (let p = 0; zip.readUInt32LE(p) === 0x04034b50; ) {
    const n = zip.readUInt16LE(p + 26);
    const largo = zip.readUInt32LE(p + 18);
    const datos = inflateRawSync(zip.subarray(p + 30 + n, p + 30 + n + largo));
    assert.equal(datos.length, zip.readUInt32LE(p + 22));
    out.set(zip.subarray(p + 30, p + 30 + n).toString(), datos.toString());
    p += 30 + n + largo;
  }
  return out;
}

test("the workbook carries its sheets, stored results and only legal XML", () => {
  for (const d of [datos(), { ...datos(), evidencias: [], evaluaciones: [], items: [], asignaciones: [] }]) {
    const partes = abrir(generarReporteria(construirModelo(d, AHORA), d, { generadoPor: "Ana", ahora: AHORA, alcance: "Todos los planes" }));
    const libro = partes.get("xl/workbook.xml")!;
    for (const h of ["Tablero", "Por período", "Cumplimiento", "Entregas", "Evidencias", "Actividades", "Planes", "Hallazgos", "Notas"]) assert.match(libro, new RegExp(`name="${h}"`));
    // Null means the role may not read them, so the sheet must not exist.
    assert.doesNotMatch(libro, /Avisos enviados/);
    for (const [nombre, xml] of partes) {
      assert.doesNotMatch(xml, /[\u0000-\u0008]/, nombre);
      assert.doesNotMatch(xml, /<\/f><\/c>/, `${nombre}: fórmula sin valor guardado`);
      assert.doesNotMatch(xml, /NaN|undefined/, nombre);
    }
  }
});
