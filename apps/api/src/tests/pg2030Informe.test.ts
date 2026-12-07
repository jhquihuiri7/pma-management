import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { METODOLOGIA_CEROS, armarInforme, fijarRutaPlantilla, plantilla } from "../modules/pg2030/informe/documento.js";
import { ICONOS_EJES } from "../modules/pg2030/informe/iconosEjes.js";
import { leerHechos, pct, usd } from "../modules/pg2030/informe/hechos.js";
import { redactarAnalisis, type Redactor } from "../modules/pg2030/informe/informeModule.js";
import { reemplazar, textoDe } from "../modules/pg2030/informe/ooxml.js";
import {
  nombreInventado,
  textoResumenPlan,
  textoSinInformacion,
  validarInterpretacion,
  validarObservacion,
} from "../modules/pg2030/informe/redaccion.js";
import { escribirZip, leerZip } from "../modules/pg2030/informe/zip.js";
import { CAMPOS, dinero, panelEjemplo } from "./fixtures/pg2030PanelEjemplo.js";

/** A 1×1 PNG. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

const hechos = () =>
  leerHechos(panelEjemplo(), {
    tipo: "Ejecutivo",
    sinAccionesSiglas: ["XI", "PHI"],
    objetivos: new Map([["e-com", "Incrementar el bienestar del habitante isleño."]]),
  });

/**
 * The template is an internal document kept out of the (public) repository:
 * PG2030_INFORME_PLANTILLA, or the copy in the repository root that .gitignore
 * keeps out. Without it the tests that build a report are skipped.
 */
const RUTA_PLANTILLA =
  process.env.PG2030_INFORME_PLANTILLA ?? fileURLToPath(new URL("../../../../6.1 Informe PG2030 2026 1T vf 10abr26.docx", import.meta.url));
const hayPlantilla = existsSync(RUTA_PLANTILLA);
if (hayPlantilla) fijarRutaPlantilla(RUTA_PLANTILLA);
const conPlantilla = { skip: hayPlantilla ? false : `sin plantilla en ${RUTA_PLANTILLA}` };

test("the template still has every paragraph the report takes by position", conPlantilla, () => {
  const P = plantilla();
  assert.equal(P.elementos.length, 239);
});

test("the plan summary agrees in number with whatever the catalog holds", () => {
  const resumen = panelEjemplo().resumenPlan;
  const con = (proyectosConMonto: number, total: number) => textoResumenPlan({ ...resumen, presupuesto: { ...resumen.presupuesto, proyectosConMonto, total } });
  assert.match(con(138, 1_000), /solo 138 cuentan con un presupuesto referencial que asciende a \$1\.000,00\. El proyecto\/acción restante carece de valoración/);
  assert.match(con(139, 2_500), /139 proyectos\/acciones\. Su presupuesto referencial asciende a \$2\.500,00\.$/);
  assert.match(con(0, 0), /Ninguno cuenta con un presupuesto referencial, lo que imposibilita/);
  assert.match(textoResumenPlan({ ...resumen, hitos2030: 1 }), /50 metas, 1 hito al 2030, y/);
});

test("the zeros of the averages are told by kind, and not at all when there are none", () => {
  assert.equal(
    textoSinInformacion({ total: 26, vacias: 2, noReportadas: 24 }),
    "Para el cálculo de los avances se contabilizan con 0% las 26 metas sin información: 2 se reportaron vacías o con cero y 24 no fueron reportadas.",
  );
  assert.equal(
    textoSinInformacion({ total: 24, vacias: 0, noReportadas: 24 }),
    "Para el cálculo de los avances se contabilizan con 0% las 24 metas sin información, que no fueron reportadas.",
  );
  assert.equal(
    textoSinInformacion({ total: 1, vacias: 1, noReportadas: 0 }),
    "Para el cálculo de los avances se contabiliza con 0% 1 meta sin información, que se reportó vacía o con cero.",
  );
  assert.match(textoSinInformacion({ total: 2, vacias: 1, noReportadas: 1 })!, /: 1 se reportó vacía o con cero y 1 no fue reportada\.$/);
  assert.equal(textoSinInformacion({ total: 0, vacias: 0, noReportadas: 0 }), null);
});

test("a missing template is a readable error", () => {
  fijarRutaPlantilla("/no/existe/plantilla.docx");
  try {
    assert.throws(() => plantilla(), /No se encontró la plantilla del informe en \/no\/existe\/plantilla\.docx/);
  } finally {
    fijarRutaPlantilla(hayPlantilla ? RUTA_PLANTILLA : null);
  }
});

test("the ZIP writer round-trips its files", () => {
  const archivos = new Map<string, Buffer>([
    ["[Content_Types].xml", Buffer.from("<Types/>")],
    ["word/document.xml", Buffer.from("<w:document>ñandú «x»</w:document>".repeat(200))],
    ["word/media/a.png", PNG],
  ]);
  const otra = leerZip(escribirZip(archivos));
  assert.deepEqual([...otra.keys()], [...archivos.keys()]);
  for (const [k, v] of archivos) assert.ok(otra.get(k)!.equals(v), k);
});

test("text is replaced even when Word split it across runs, keeping the first run's format", () => {
  const xml = '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>del 202</w:t></w:r><w:r><w:t>6 y más</w:t></w:r></w:p>';
  const out = reemplazar(xml, "2026", "2027");
  assert.equal(textoDe(out), "del 2027 y más");
  assert.match(out, /<w:b\/><\/w:rPr><w:t xml:space="preserve">del 2027<\/w:t>/);
  assert.throws(() => reemplazar(xml, "2030", "x"), /no se encontró/);
});

test("an interpretation with figures, acronyms or another script is rejected", () => {
  const ok = "La gestión muestra avances, pero se requiere fortalecer la planificación para cumplir el Plan Galápagos 2030 en el corto plazo.";
  assert.equal(validarInterpretacion(ok, 2026), ok);
  assert.equal(validarInterpretacion("El avance del 80 % refleja una gestión adecuada de las metas institucionales del período.", 2026), null);
  assert.equal(validarInterpretacion("La institución SIGMA muestra rezagos importantes en la ejecución de las metas del período evaluado.", 2026), null);
  assert.equal(validarInterpretacion("这是一个测试 de la gestión de las metas del plan en el período evaluado y más.", 2026), null);
  // An answer cut by the token limit keeps its complete sentences only.
  assert.equal(validarInterpretacion(`${ok} Además, las instituciones deben`, 2026), ok);
  assert.equal(validarInterpretacion(`<think>pienso</think>**${ok}**`, 2026), ok);
});

test("praise for a result short of expected and made-up names are rejected (real 2B answers, 2026-11-24)", () => {
  const presupuesto =
    "La ejecución presupuestaria del primer trimestre de 2026 muestra un avance significativo respecto a la planificación inicial, lo cual refuerza el cumplimiento progresivo de los objetivos institucionales.";
  assert.equal(validarInterpretacion(presupuesto, 2026, { valoracion: "desfavorable" }), null);
  assert.ok(validarInterpretacion(presupuesto, 2026, { valoracion: "favorable" }));
  const inventado =
    "El avance físico cercano al esperado confirma que la infraestructura física está progresando, aunque se requiere supervisión específica en los sectores de Anticipación y Seguridad.";
  assert.equal(nombreInventado(inventado, "HALLAZGOS: El avance físico promedio alcanzó el 80%."), "Anticipación");
  assert.equal(validarInterpretacion(inventado, 2026, { entrada: "HALLAZGOS: avance físico", valoracion: "mixta" }), null);
  // Names the input gave (the axes) are fine.
  const ejes = "La concentración de metas en los ejes de Comunidad y Hábitat exige fortalecer la articulación con el Plan Galápagos 2030 en el resto de ejes.";
  assert.equal(validarInterpretacion(ejes, 2026, { entrada: "mayor concentración de metas en los ejes de Comunidad y Hábitat", valoracion: "mixta" }), ejes);
  // Alarm for a result within expected is rejected too.
  assert.equal(validarInterpretacion("El resultado revela deficiencias graves en la gestión de las metas institucionales del período.", 2026, { valoracion: "favorable" }), null);
});

test("the note's rewrite keeps its figures and acronyms and adds none", () => {
  const nota = "La institución ALFA remitió la matriz sin la programación mensual de 3 metas.";
  assert.ok(validarObservacion("La institución (ALFA) remitió la matriz sin incluir la programación mensual de 3 metas, lo que impidió evaluarlas.", nota));
  assert.equal(validarObservacion("La institución ALFA remitió la matriz sin la programación de 4 metas.", nota), null, "changed a figure");
  assert.equal(validarObservacion("Las instituciones ALFA y BETA remitieron la matriz sin la programación mensual de 3 metas.", nota), null, "added an acronym");
});

test("the report keeps the template and writes the cutoff's figures", conPlantilla, async () => {
  const h = hechos();
  // A model that answers well once, breaks the rules once, then fails outright.
  let llamadas = 0;
  const redactor: Redactor = async (usuario) => {
    llamadas += 1;
    if (usuario.startsWith("Redacta el siguiente TEXTO")) return "La institución ALFA remitió la matriz sin la programación mensual de 3 metas, lo que impidió evaluar su cumplimiento.";
    if (usuario.includes("alineación")) return "La planificación se concentra en acciones de apoyo; se requiere orientarla hacia una contribución directa al Plan Galápagos 2030.";
    if (usuario.includes("avance físico de las metas")) return "La institución GAMA alcanzó el 90 % y eso es bueno para el plan provincial.";
    throw new (await import("../modules/pg2030/ia/cliente.js")).ProveedorIaError("Tiempo agotado");
  };
  const avisos: string[] = [];
  const pasos: string[] = [];
  const textos = await redactarAnalisis(h, CAMPOS, redactor, (_p, _t, d) => pasos.push(d), (a) => avisos.push(a));
  assert.equal(llamadas, 4, "after the provider fails, the remaining slots do not call it");
  assert.match(avisos[0], /No se pudo usar la IA \(Tiempo agotado\)/);
  assert.match(textos.interpretaciones.get("alineacion")!, /contribución directa al Plan/);
  // Every obligated institution counts (2026-12-04): four at 0 % put the average in red.
  assert.match(textos.interpretaciones.get("avanceFisico")!, /^El nivel alcanzado evidencia rezagos/, "rule-breaking answer → fallback");
  assert.equal(pasos[pasos.length - 1], "Armando el documento");

  const docx = armarInforme(h, CAMPOS, textos, { coherencia: PNG });
  if (process.env.PG2030_INFORME_SALIDA) writeFileSync(process.env.PG2030_INFORME_SALIDA, docx);
  const archivos = leerZip(docx);
  const doc = archivos.get("word/document.xml")!.toString("utf8");
  const texto = textoDe(doc);

  for (const esperado of [
    "Nro. CGREG-DGTAR-2026-099",
    "Período Enero – Marzo 2026",
    "15 de abril del 2026",
    "Mediante Oficio Nro. CGREG-P-2025-0001-OF, del 3 de noviembre de 2025, el CGREG notificó a 24 instituciones públicas",
    "con fecha límite de remisión para el 20 de marzo de 2026.",
    "6 instituciones cumplieron con la entrega de los reportes de avance del primer trimestre (ALFA, BETA, DELTA, KAPA, OMEGA, SIGMA).",
    "1 institución entregó sus reportes de forma parcial (GAMA).",
    "4 instituciones no remitieron la información (IOTA, LAMBDA, OMICRON, RHO).",
    "instituciones indicaron no tener acciones en su planificación vinculadas al cumplimiento del Plan Galápagos 2030 (PHI, XI).",
    `El avance físico institucional promedio alcanzó un ${pct(5.6 / 11)}`,
    `asciende a ${usd(300000)} frente a una planificación de ${usd(540000)}`,
    // The rule of 2026-12-04: what was not reported counts at 0 %, and the report says how many and why.
    "se reportaron 16 de las 26 metas (61,54%). Para el cálculo de los avances se contabilizan con 0% las 10 metas sin información: 1 se reportó vacía o con cero y 9 no fueron reportadas.",
    // The module follows the quarterly Word report (2026-12-07): its sentences, Tabla 2 over the goals to report.
    "se evaluaron las 26 metas que debían reportar 11 instituciones: 16 metas reportadas por 7 instituciones y 10 metas sin información, que se contabilizan con 0%.",
    "no reportaron IOTA (0%), LAMBDA (0%), OMICRON (0%), RHO (0%).",
    "Se consolidan las 26 metas que las instituciones debían reportar en el período",
    "correspondiente al primer trimestre (enero – marzo de 2026)",
    "Número de metas a reportar",
    "Distribución Total",
    "El desempeño financiero de las 11 instituciones obligadas se distribuye de la siguiente manera:",
    "4 instituciones (36,36%) no reportaron información (IOTA, LAMBDA, OMICRON, RHO).",
    `La meta con presupuesto que no reportó suma ${usd(40000)}, el 7,41% del presupuesto planificado al corte, y se contabiliza con un devengado de ${usd(0)}.`,
    "4 instituciones no reportaron sus metas, por lo que no se evalúa su coherencia (IOTA, LAMBDA, OMICRON, RHO)",
    "0% (No reportó)",
    // The methodology: the coherence states include "No reportó" and the zero rule replaces the excluded reports.
    "categorizar los reportes institucionales en los siguientes estados",
    "No reportó: La institución no reportó ninguna de las metas que debía reportar en el período; su avance físico se registra con 0% y no se evalúa su coherencia.",
    METODOLOGIA_CEROS,
    "Cumplimiento del reporte de avances",
    "Gráfico 1: Avance físico frente a avance presupuestario por institución – Primer trimestre 2026",
    "La institución ALFA remitió la matriz sin la programación mensual de 3 metas, lo que impidió evaluar su cumplimiento.",
    "Matriz consolidada “PG2030_Consolidado metas año 2026 T1”",
    "https://drive.example.org/matriz",
    "Firmas de responsabilidad",
    // Antecedents: the plan's figures come from the catalog (D4), not from the template.
    "que engloban 50 metas, 47 hitos al 2030, y 139 proyectos/acciones.",
    `solo 70 cuentan con un presupuesto referencial que asciende a ${usd(98_765_000)}. Los 69 proyectos/acciones restantes carecen de valoración`,
  ]) {
    assert.ok(texto.includes(esperado), `falta: ${esperado}`);
  }
  // Alignment is Tabla 2; the compliance section is text only, so physical progress follows as Tabla 3.
  assert.ok(texto.includes("Tabla 2: Resumen de metas, contribución y alineación por eje"), "alineación = Tabla 2");
  assert.ok(!texto.includes("Cumplimiento del reporte de avances por institución"), "sin tabla de cumplimiento");
  assert.ok(texto.includes("Tabla 3: Avance físico acumulado por institución"), "avance físico = Tabla 3");
  // The legal framework and methodology are the template's text, but for the zero rule.
  assert.ok(texto.includes("El Código Orgánico Administrativo en el artículo 28"));
  assert.ok(texto.includes("Contribución directa (Alineación total):"));
  assert.ok(!texto.includes("excluidos del análisis cuantitativo"), "the system excludes nothing");
  assert.ok(!texto.includes("metas reportadas en el 2026"), "Tabla 2 counts the goals to report, not the reported ones");
  assert.ok(!texto.includes("metas establecidas"), "nor the year's goals");
  // Tabla 4 lists the sources with a budget planned (Cooperación has none here), as the Word report.
  const tabla4 = texto.slice(texto.indexOf("Tabla 4:"), texto.indexOf("Análisis comparativo"));
  assert.ok(tabla4.includes("Corriente") && tabla4.includes("Inversión") && !tabla4.includes("Cooperación"), tabla4);

  // Every bookmark is whole, every TOC line points at one, every image has its part.
  const inicios = [...doc.matchAll(/<w:bookmarkStart w:id="(\d+)" w:name="([^"]+)"\/>/g)];
  const fines = new Set([...doc.matchAll(/<w:bookmarkEnd w:id="(\d+)"\/>/g)].map((m) => m[1]));
  for (const m of inicios) assert.ok(fines.has(m[1]), `marcador sin cierre: ${m[2]}`);
  const nombres = new Set(inicios.map((m) => m[2]));
  const anclas = [...doc.matchAll(/w:anchor="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(anclas.length, 17, "TOC: title, 10 sections, 2 + 4 subsections");
  for (const a of anclas) assert.ok(nombres.has(a), `el índice apunta a ${a}, que no existe`);
  const rels = archivos.get("word/_rels/document.xml.rels")!.toString("utf8");
  for (let n = 1; n <= 1; n++) {
    assert.ok(rels.includes(`Id="rIdPG${n}"`));
    assert.ok(archivos.has(`word/media/pg2030_grafico${n}.png`));
  }
  // Every axis row carries its icon; Gobernanza has no goals here, so no row and no icon.
  for (const l of ["C", "N", "E", "H"]) {
    assert.ok(archivos.has(`word/media/pg2030_eje_${l.toLowerCase()}.png`), `falta el ícono del eje ${l}`);
    assert.ok(doc.includes(`r:embed="rIdEje${l}"`) && rels.includes(`Id="rIdEje${l}"`));
  }
  assert.ok(!archivos.has("word/media/pg2030_eje_g.png"));
  assert.ok(ICONOS_EJES.G, "Gobernanza has its own icon for when it has goals");
  assert.ok(rels.includes('Target="https://drive.example.org/matriz"'));
  assert.match(archivos.get("word/settings.xml")!.toString("utf8"), /<w:updateFields w:val="true"\/><w:hdrShapeDefaults/);
  assert.equal((doc.match(/<w:tbl>/g) ?? []).length + (doc.match(/<w:tbl [^>]*>/g) ?? []).length, 6, "tabla 1 + 4 tables + signatures");
});

test("a cutoff with nothing to average still produces the report", conPlantilla, async () => {
  const d = panelEjemplo();
  // No goal to report: nobody is obligated, so nothing counts, not even at 0 %.
  d.instituciones = d.instituciones.map((i) => ({ ...i, aReportar: 0, reportadas: 0, cuenta: false, estadoReporte: "no_obligada", metas: [] }));
  d.cumplimiento = { obligadas: 0, cumplio: 0, parcial: 0, noCumplio: 0, aReportar: 0, reportadas: 0, sinInformacion: { total: 0, vacias: 0, noReportadas: 0 } };
  d.avanceFisico = { valor: null, semaforo: null };
  d.presupuesto.total = dinero(0, 0, 0);
  d.inversion = [];
  const h = leerHechos(d, { sinAccionesSiglas: [], objetivos: new Map() });
  const textos = await redactarAnalisis(h, { ...CAMPOS, observaciones: "" }, async () => "", () => {}, () => {});
  const texto = textoDe(leerZip(armarInforme(h, { ...CAMPOS, enlaceAnexo: "" }, textos, {})).get("word/document.xml")!.toString("utf8"));
  assert.ok(texto.includes("no se registraron metas a reportar con avance físico programado que permitan calcular el avance institucional"));
  assert.ok(texto.includes("ninguna institución tenía metas programadas que reportar."));
  assert.ok(!texto.includes("metas sin información"), "no zeros, no sentence about them");
  assert.ok(!texto.includes("https://"), "no link paragraph without a link");
  const archivos = leerZip(armarInforme(h, { ...CAMPOS, enlaceAnexo: "" }, textos, {}));
  assert.ok(!archivos.get("word/_rels/document.xml.rels")!.toString("utf8").includes('Id="rId12"'), "nor the template's hyperlink relationship");
  // Whatever link the template had, the report does not carry it.
  for (const [nombre, datos] of archivos) assert.ok(!/\/drive\/d\/s\//.test(datos.toString("latin1")), `${nombre} lleva un enlace compartido`);
});

test("a busy provider (429) is retried before falling back; a second failure gives up", async () => {
  const { ProveedorIaError } = await import("../modules/pg2030/ia/cliente.js");
  const ok = "La gestión requiere fortalecer la planificación para cumplir el Plan Galápagos 2030 en los siguientes cortes del año.";
  const pausas: number[] = [];
  let llamadas = 0;
  const unaVez: Redactor = async () => {
    llamadas += 1;
    if (llamadas === 1) throw new ProveedorIaError("HTTP 429: temporarily rate-limited upstream");
    return ok;
  };
  const textos = await redactarAnalisis(hechos(), { ...CAMPOS, observaciones: "" }, unaVez, () => {}, () => {}, { pausa: async (ms) => void pausas.push(ms) });
  assert.deepEqual(pausas, [10_000], "one wait, then the retry answered");
  assert.equal(textos.interpretaciones.get("alineacion"), ok);

  const avisos: string[] = [];
  llamadas = 0;
  const siempre: Redactor = async () => {
    llamadas += 1;
    throw new ProveedorIaError("HTTP 429: busy");
  };
  await redactarAnalisis(hechos(), { ...CAMPOS, observaciones: "" }, siempre, () => {}, (a) => avisos.push(a), { pausa: async () => {} });
  assert.equal(llamadas, 3, "first try + two retries, then every other slot skips the provider");
  assert.match(avisos[0], /No se pudo usar la IA \(HTTP 429/);
});
