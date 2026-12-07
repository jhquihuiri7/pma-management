import type { Pg2030Dashboard, Pg2030DashboardInstitucion, Pg2030Semaforo } from "@pma/types";
import { LEYENDA } from "../../modules/pg2030/dashboardModule.js";
import type { CamposInforme } from "../../modules/pg2030/informe/documento.js";

/**
 * A made-up closed first quarter, shaped as the dashboard payload: fictitious
 * institutions (ALFA, BETA…) and figures, never real ones (the repository is
 * public). Used by the report tests and to try a model by hand.
 *
 * Built by the rule of 2026-12-04: every goal to report counts, so the four
 * institutions that reported nothing (IOTA, LAMBDA, OMICRON, RHO) are in every
 * average at 0 % and "No reportó"; the totals are those of all eleven.
 */
export const sem = (v: number | null): Pg2030Semaforo | null => (v === null ? null : v >= 0.85 ? "verde" : v >= 0.7 ? "amarillo" : v > 0 ? "rojo" : "sin_avance");

export function inst(
  sigla: string,
  aReportar: number,
  reportadas: number,
  fisico: number | null,
  presupuesto: number | null,
  coherencia: Pg2030DashboardInstitucion["coherencia"],
  /** Goals not reported that came empty or with zeros (the rest of the unreported were never saved). */
  vacias = 0,
): Pg2030DashboardInstitucion {
  const cuenta = aReportar > 0;
  return {
    institucion: { id: `id-${sigla}`, nombre: sigla, sigla, tipo: "Ejecutivo" },
    aReportar,
    reportadas,
    cumplimiento: aReportar ? reportadas / aReportar : null,
    estadoReporte: reportadas === aReportar ? "cumplio" : reportadas === 0 ? "no_cumplio" : "parcial",
    fisico: { valor: fisico, semaforo: sem(fisico) },
    presupuesto: { valor: presupuesto, semaforo: sem(presupuesto), sinPresupuesto: cuenta && presupuesto === null },
    coherencia: reportadas === 0 && cuenta ? "no_reporto" : coherencia,
    cuenta,
    metas: Array.from(
      { length: aReportar },
      (_, i) => ({ cuenta: true, reportada: i < reportadas, sinInformacion: i >= reportadas, vacia: i >= reportadas && i < reportadas + vacias }) as Pg2030DashboardInstitucion["metas"][number],
    ),
  };
}

export const dinero = (planificado: number, computable: number, metas: number) => {
  const avance = planificado > 0 ? computable / planificado : null;
  return { planificado, computable, devengado: computable, avance, semaforo: sem(avance), metas };
};

export function panelEjemplo(): Pg2030Dashboard {
  const eje = (id: string, codigo: string, nombre: string) => ({ id, codigo, nombre });
  // The Plan's axes are public (catalog of the Plan Galápagos 2030).
  const ejes = [
    eje("e-gob", "GOB", "Nuestra GOBERNANZA (G): Consolidando una ciudadanía empoderada y buen gobierno"),
    eje("e-com", "COM", "Nuestra COMUNIDAD (C): Generación de Bienestar y Calidad de Vida"),
    eje("e-ent", "ENT", "Nuestro ENTORNO (E): Custodios del valor patrimonial humano y natural de Galápagos"),
    eje("e-hab", "E.H", "Nuestro HÁBITAT (H): Territorios inclusivos y sostenibles"),
    eje("e-eco", "ECO", "Nuestra ECONOMIA (N): Impulso productivo, emprendimiento y oportunidades para todos"),
  ];
  const cat = (rel: number, comp: number, dir: number, sin: number) => ({
    "Contribución directa": dir,
    "Contribución complementaria": comp,
    "Alineación relativa": rel,
    "Sin alineación": sin,
  });
  return {
    anio: { anio: 2026, primerCorte: 1, fechaLimiteCarga: null, abiertoPorNombre: "Admin", createdAt: "2026-01-01", cortes: [] },
    corte: { trimestre: 1, habilitado: true, estado: "cerrado", hasta: 3, enCurso: false },
    leyenda: LEYENDA,
    // Not the template's figures, so a test can tell the catalog's apart from a copied paragraph.
    resumenPlan: {
      ejes: 5,
      objetivos: 5,
      politicas: 17,
      estrategias: 40,
      metas: 50,
      metasCuantificables: 12,
      proyectos: 139,
      hitos2030: 47,
      presupuesto: {
        proyectosConMonto: 70,
        total: 98_765_000,
        porEstado: { Monto: 70, SPI: 64, "No disponible": 3, "A definirse en la LISS": 1, "Sin dato": 1 },
      },
      conflictosPendientes: 0,
    },
    ejes,
    planificacion: {
      convocadas: 24,
      conMetas: 18,
      sinAcciones: 2,
      sinRespuesta: 4,
      institucionesSinRespuesta: ["PI", "CHI", "PSI", "TAU"].map((s) => ({ id: s, nombre: s, sigla: s })),
      metas: 52,
      metasConPresupuesto: 20,
    },
    // 10 goals without information (26 − 16): GAMA saved one empty, and the 9 of the four that reported nothing.
    cumplimiento: {
      obligadas: 11, cumplio: 6, parcial: 1, noCumplio: 4, aReportar: 26, reportadas: 16,
      sinInformacion: { total: 10, vacias: 1, noReportadas: 9 },
    },
    // Over the 26 goals to report.
    alineacion: {
      categorias: ["Contribución directa", "Contribución complementaria", "Alineación relativa", "Sin alineación"],
      porEje: [
        { eje: ejes[0], total: 0, porCategoria: cat(0, 0, 0, 0) },
        { eje: ejes[1], total: 8, porCategoria: cat(1, 4, 3, 0) },
        { eje: ejes[2], total: 6, porCategoria: cat(2, 1, 2, 1) },
        { eje: ejes[3], total: 7, porCategoria: cat(0, 3, 4, 0) },
        { eje: ejes[4], total: 5, porCategoria: cat(0, 3, 1, 1) },
      ],
    },
    // (0,6 + 1 + 0,9 + 0,75 + 0,95 + 1 + 0,4 + 0 + 0 + 0 + 0) ÷ 11.
    avanceFisico: { valor: 5.6 / 11, semaforo: "rojo" },
    presupuesto: {
      // IOTA's unreported goal adds its $40.000 plan and nothing accrued.
      total: dinero(540000, 300000, 12),
      porFuente: [
        { fuente: "Cooperación", dinero: dinero(0, 0, 0) },
        { fuente: "Corriente", dinero: dinero(60000, 57000, 4) },
        { fuente: "Inversión", dinero: dinero(480000, 243000, 8) },
      ],
      metasAReportarConPresupuesto: 12,
      metasConPresupuestoReportadas: 11,
      presupuestoSinReporte: { planificado: 40000, proporcion: 40000 / 540000 },
      institucionesPorSemaforo: { verde: 3, amarillo: 0, rojo: 2, sin_avance: 0, sin_presupuesto: 2, no_reporto: 4 },
    },
    coherenciaConteo: { coherente: 2, sin_financiamiento: 2, incoherencia_brecha: 3, no_aplica: 0, no_reporto: 4 },
    inversion: [
      { tipo: "Servicios", total: dinero(360000, 170000, 7), porFuente: [] },
      { tipo: "Obras", total: dinero(180000, 130000, 5), porFuente: [] },
    ],
    instituciones: [
      inst("ALFA", 3, 3, 0.6, null, "sin_financiamiento"),
      inst("BETA", 1, 1, 1, 1, "coherente"),
      inst("GAMA", 5, 4, 0.9, 0.45, "incoherencia_brecha", 1),
      inst("DELTA", 2, 2, 0.75, 0.98, "incoherencia_brecha"),
      inst("SIGMA", 3, 3, 0.95, 0.88, "incoherencia_brecha"),
      inst("OMEGA", 2, 2, 1, null, "sin_financiamiento"),
      inst("KAPA", 1, 1, 0.4, 0.37, "coherente"),
      // Reported nothing: 0 % in every average ("No reportó"); only IOTA had a budget planned.
      inst("IOTA", 3, 0, 0, 0, "no_reporto"),
      inst("LAMBDA", 2, 0, 0, null, "no_reporto"),
      inst("OMICRON", 2, 0, 0, null, "no_reporto"),
      inst("RHO", 2, 0, 0, null, "no_reporto"),
    ],
  };
}

export const CAMPOS: CamposInforme = {
  numeroInforme: "CGREG-DGTAR-2026-099",
  fecha: "2026-04-15",
  oficiosMetas: "Oficio Nro. CGREG-P-2025-0001-OF, del 3 de noviembre de 2025",
  oficioAvances: "Oficio Nro. CGREG-P-2026-0002-OF, del 2 de marzo de 2026",
  fechaLimite: "2026-03-20",
  enlaceAnexo: "https://drive.example.org/matriz",
  observaciones: "La institución ALFA remitió la matriz sin la programación mensual de 3 metas.",
};
