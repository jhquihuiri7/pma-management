import { env } from "../../../lib/env.js";
import { celda, escribirXlsx, Hoja, letra, serial, type Estilo, type Valor } from "../../../lib/xlsx.js";
import {
  ANTES_DEL_INICIO,
  SIGNIFICADO,
  SIN_MES,
  TODO_EL_PLAN,
  type Actividad,
  type Evaluacion,
  type EstadoValidacion,
  type ModeloReporteria,
} from "./modelo.js";
import type { DatosReporteria } from "./datos.js";

/**
 * The PMA report: a dashboard whose filters recalculate with formulas, and one
 * sheet per kind of record with every row behind it. Each data row carries an
 * "En el tablero" formula that says whether the current filters include it, so
 * the dashboard only ever counts rows marked "Sí" and the reader can filter any
 * sheet by that column to see exactly what a figure is made of.
 */

const TODOS = "Todos";
const VERDE = "0F766E";
const GRIS = "64748B";
const TINTA = "0F172A";
const LINEA = "E2E8F0";
const EVALUACIONES: Evaluacion[] = ["C", "NC+", "NC-", "N/A", "Sin evaluar"];
const VALIDACIONES: EstadoValidacion[] = ["Válida", "Por aprobar", "Rechazada"];
const COLOR: Record<string, { fuerte: string; texto: string; suave: string }> = {
  C: { fuerte: "059669", texto: "166534", suave: "DCFCE7" },
  "NC+": { fuerte: "DC2626", texto: "991B1B", suave: "FEE2E2" },
  "NC-": { fuerte: "F97316", texto: "9A3412", suave: "FFEDD5" },
  "N/A": { fuerte: "94A3B8", texto: "475569", suave: "F1F5F9" },
  "Sin evaluar": { fuerte: "CBD5E1", texto: "475569", suave: "F8FAFC" },
  Válida: { fuerte: "059669", texto: "166534", suave: "DCFCE7" },
  "Por aprobar": { fuerte: "EAB308", texto: "854D0E", suave: "FEF9C3" },
  Rechazada: { fuerte: "DC2626", texto: "991B1B", suave: "FEE2E2" },
  "Sin entregar": { fuerte: "0EA5E9", texto: "0369A1", suave: "E0F2FE" },
};

const FECHA = "dd/mm/yyyy";
const FECHA_HORA = "dd/mm/yyyy hh:mm";
const PORCENTAJE = "0.0%";
const ENTERO = "#,##0";
const DINERO = '"$"#,##0.00';

const FMT_LOCAL = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Pacific/Galapagos", hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});
/** An instant as the Excel date the Galápagos clock shows. */
function instante(d: Date | string | null | undefined): number | null {
  if (!d) return null;
  const p = Object.fromEntries(FMT_LOCAL.formatToParts(new Date(d)).map((x) => [x.type, Number(x.value)]));
  return serial(p.year!, p.month!, p.day!, p.hour!, p.minute!);
}
function fecha(d: string | null | undefined): number | null {
  const m = d ? /^(\d{4})-(\d{2})-(\d{2})/.exec(d) : null;
  return m ? serial(Number(m[1]), Number(m[2]), Number(m[3])) : null;
}
const primerDia = (mes: number) => serial(Math.floor(mes / 12), (mes % 12) + 1, 1);
const ultimoDia = (mes: number) => primerDia(mes + 1) - 1;

type Columna<T> = {
  titulo: string;
  ancho: number;
  valor: (fila: T) => Valor;
  /** Formula of the cell in the given row; `valor` is then its current result. */
  formula?: (fila: number, col: (titulo: string) => string, dato: T) => string;
  formato?: string;
  centrado?: boolean;
  enlace?: boolean;
  /** Defined name of the column's cells, used by the dashboard's formulas. */
  nombre?: string;
};

type Nombres = [string, string][];
const ENCABEZADO = 4;

/** A title, a live count of the rows the filters leave visible, and the table. */
function hojaTabla<T>(
  nombre: string,
  descripcion: string,
  tabla: string,
  columnas: Columna<T>[],
  filas: T[],
  nombres: Nombres,
  opciones: { color: string; fijas: number; alto?: (fila: T) => number },
): Hoja {
  const h = new Hoja(nombre);
  h.color = opciones.color;
  h.congelar = celda(ENCABEZADO + 1, opciones.fijas + 1);
  h.poner(1, 1, nombre, { negrita: true, tamano: 14, color: VERDE });
  h.poner(2, 1, descripcion, { color: GRIS });
  h.altos.set(1, 22);
  h.altos.set(ENCABEZADO, 30);
  columnas.forEach((c, i) => h.anchos.set(i + 1, c.ancho));

  if (filas.length === 0) {
    h.poner(ENCABEZADO, 1, "Sin registros", { cursiva: true, color: GRIS });
    // The names still have to resolve: point them at an empty cell.
    columnas.forEach((c, i) => c.nombre && nombres.push([c.nombre, `'${nombre}'!$${letra(i + 1)}$${ENCABEZADO + 1}:$${letra(i + 1)}$${ENCABEZADO + 1}`]));
    return h;
  }

  const fin = ENCABEZADO + filas.length;
  h.poner(3, 1, `Registros visibles`, { negrita: true, color: GRIS });
  h.poner(3, 2, filas.length, { negrita: true, color: VERDE, horizontal: "left", formato: ENTERO }, `SUBTOTAL(103,A${ENCABEZADO + 1}:A${fin})`);

  const indice = new Map(columnas.map((c, i) => [c.titulo, letra(i + 1)]));
  const col = (titulo: string) => {
    const l = indice.get(titulo);
    if (!l) throw new Error(`Columna inexistente en ${nombre}: ${titulo}`);
    return l;
  };
  columnas.forEach((c, i) => {
    h.poner(ENCABEZADO, i + 1, c.titulo, { negrita: true, color: "FFFFFF", fondo: VERDE, borde: "FFFFFF", vertical: "center", horizontal: "center", ajustar: true });
    if (c.nombre) nombres.push([c.nombre, `'${nombre}'!$${letra(i + 1)}$${ENCABEZADO + 1}:$${letra(i + 1)}$${fin}`]);
  });
  filas.forEach((dato, k) => {
    const r = ENCABEZADO + 1 + k;
    h.altos.set(r, opciones.alto?.(dato) ?? 30);
    columnas.forEach((c, i) => h.poner(r, i + 1, c.valor(dato), {
      vertical: "top",
      ajustar: true,
      borde: LINEA,
      ...(c.formato ? { formato: c.formato } : {}),
      ...(c.centrado ? { horizontal: "center" as const } : {}),
      ...(c.enlace ? { color: "0369A1", subrayado: true } : {}),
    }, c.formula?.(r, col, dato)));
  });
  h.tabla = { nombre: tabla, ref: `A${ENCABEZADO}:${letra(columnas.length)}${fin}`, columnas: columnas.map((c) => c.titulo) };
  return h;
}

function pintarEstados(h: Hoja, columna: number, filas: number, estados: string[]): void {
  if (!filas) return;
  const ref = `${letra(columna)}${ENCABEZADO + 1}:${letra(columna)}${ENCABEZADO + filas}`;
  for (const e of estados) h.condicionales.push({ ref, tipo: "igual", valor: e, color: COLOR[e]!.texto, fondo: COLOR[e]!.suave });
}

const porcentaje = (c: number, mayor: number, menor: number): Valor => (c + mayor + menor > 0 ? c / (c + mayor + menor) : "—");

/** "En el tablero": the filters each sheet answers to, by its own columns. */
function filtro(columnas: { Plan: string; Direccion?: string; Subplan?: string; Responsables?: string; Periodo?: string; Anio?: string }) {
  return (r: number, col: (t: string) => string) => {
    const partes = [`OR(F_Plan="${TODOS}",${col(columnas.Plan)}${r}=F_Plan)`];
    if (columnas.Periodo) partes.push(`OR(F_Periodo="${TODOS}",${col(columnas.Periodo)}${r}=F_Periodo)`);
    if (columnas.Anio) partes.push(`OR(F_Anio="${TODOS}",${col(columnas.Anio)}${r}=F_Anio)`);
    if (columnas.Direccion) partes.push(`OR(F_Direccion="${TODOS}",${col(columnas.Direccion)}${r}=F_Direccion)`);
    if (columnas.Subplan) partes.push(`OR(F_Subplan="${TODOS}",${col(columnas.Subplan)}${r}=F_Subplan)`);
    if (columnas.Responsables) partes.push(`OR(F_Responsable="${TODOS}",ISNUMBER(SEARCH(F_Responsable,${col(columnas.Responsables)}${r})))`);
    return `IF(AND(${partes.join(",")}),"Sí","No")`;
  };
}

export function generarReporteria(
  modelo: ModeloReporteria,
  datos: DatosReporteria,
  contexto: { generadoPor: string; ahora: Date; alcance: string },
): Buffer {
  const nombres: Nombres = [];
  const origen = new URL(env.FRONTEND_ORIGIN).origin;
  const evidenciasPorItem = new Map<string, number>();
  for (const e of modelo.evidencias) if (e.act) evidenciasPorItem.set(e.act.id, (evidenciasPorItem.get(e.act.id) ?? 0) + 1);

  const altoTexto = (a: Actividad) => {
    const lineas = (t: string, ancho: number) => t.split("\n").reduce((s, l) => s + Math.max(1, Math.ceil(l.length / ancho)), 0);
    const o = a.origen;
    const max = Math.max(lineas(o.proposedMeasure, 58), lineas(o.verificationMethod, 34), lineas(o.identifiedEnvironmentalImpact, 32), lineas(o.environmentalActivity, 32), lineas(o.indicator, 26), lineas(a.plan, 32), lineas(o.observation ?? "", 28));
    return Math.min(400, Math.max(30, max * 13 + 4));
  };

  const cumplimiento = hojaTabla("Cumplimiento", "Una fila por actividad y período de reporte, con su evaluación y las evidencias cargadas en ese período.", "TablaCumplimiento", [
    { titulo: "Plan", ancho: 34, valor: (x) => x.act.plan, nombre: "Cump_Plan" },
    { titulo: "Ítem", ancho: 10, valor: (x) => x.act.item, centrado: true },
    { titulo: "Período", ancho: 20, valor: (x) => x.periodo, centrado: true, nombre: "Cump_Periodo" },
    { titulo: "Año", ancho: 8, valor: (x) => x.anio, centrado: true, nombre: "Cump_Anio" },
    { titulo: "Evaluación", ancho: 13, valor: (x) => x.evaluacion, centrado: true, nombre: "Cump_Evaluacion" },
    { titulo: "Significado", ancho: 19, valor: (x) => SIGNIFICADO[x.evaluacion] },
    { titulo: "Fecha de evaluación", ancho: 16, valor: (x) => instante(x.fecha), formato: FECHA_HORA, centrado: true },
    { titulo: "Medida propuesta", ancho: 50, valor: (x) => x.act.origen.proposedMeasure },
    { titulo: "Subplan", ancho: 28, valor: (x) => x.act.subplan, nombre: "Cump_Subplan" },
    { titulo: "Dirección", ancho: 13, valor: (x) => x.act.direccion, centrado: true, nombre: "Cump_Direccion" },
    { titulo: "Responsables", ancho: 30, valor: (x) => x.act.responsables },
    { titulo: "Periodicidad", ancho: 18, valor: (x) => x.act.origen.periodicity },
    { titulo: "Inicio del período", ancho: 12, valor: (x) => primerDia(x.desde), formato: FECHA, centrado: true },
    { titulo: "Fin del período", ancho: 12, valor: (x) => ultimoDia(x.hasta), formato: FECHA, centrado: true },
    { titulo: "Situación del período", ancho: 13, valor: (x) => (x.enCurso ? "En curso" : "Cerrado"), centrado: true },
    { titulo: "Evidencias cargadas", ancho: 12, valor: (x) => x.evidencias.total, centrado: true },
    { titulo: "Válidas", ancho: 10, valor: (x) => x.evidencias.validas, centrado: true },
    { titulo: "Por aprobar", ancho: 10, valor: (x) => x.evidencias.porAprobar, centrado: true },
    { titulo: "Rechazadas", ancho: 11, valor: (x) => x.evidencias.rechazadas, centrado: true },
    { titulo: "En el tablero", ancho: 10, valor: () => "Sí", centrado: true, nombre: "Cump_Tablero", formula: filtro({ Plan: "Plan", Periodo: "Período", Anio: "Año", Direccion: "Dirección", Subplan: "Subplan", Responsables: "Responsables" }) },
  ], modelo.cumplimiento, nombres, { color: "059669", fijas: 3 });
  pintarEstados(cumplimiento, 5, modelo.cumplimiento.length, EVALUACIONES);

  const entregas = hojaTabla("Entregas", "Calendario de entregas según la periodicidad de cada actividad: qué evidencia correspondía, si se cargó y en qué estado está.", "TablaEntregas", [
    { titulo: "Plan", ancho: 34, valor: (x) => x.act.plan, nombre: "Ent_Plan" },
    { titulo: "Ítem", ancho: 10, valor: (x) => x.act.item, centrado: true },
    { titulo: "Entrega correspondiente a", ancho: 27, valor: (x) => x.rango, centrado: true },
    { titulo: "Estado de la entrega", ancho: 15, valor: (x) => x.estado, centrado: true, nombre: "Ent_Estado" },
    { titulo: "Plazo", ancho: 15, valor: (x) => x.plazo, centrado: true },
    { titulo: "Desde", ancho: 12, valor: (x) => primerDia(x.desde), formato: FECHA, centrado: true },
    { titulo: "Fecha límite", ancho: 12, valor: (x) => (x.hasta === null ? null : ultimoDia(x.hasta)), formato: FECHA, centrado: true },
    { titulo: "Evidencias cargadas", ancho: 12, valor: (x) => x.evidencias, centrado: true },
    { titulo: "Período", ancho: 20, valor: (x) => x.periodo, centrado: true },
    { titulo: "Año", ancho: 8, valor: (x) => x.anio, centrado: true, nombre: "Ent_Anio" },
    { titulo: "Evaluación del período", ancho: 13, valor: (x) => x.evaluacion, centrado: true },
    { titulo: "Periodicidad", ancho: 18, valor: (x) => x.act.origen.periodicity },
    { titulo: "Medida propuesta", ancho: 50, valor: (x) => x.act.origen.proposedMeasure },
    { titulo: "Subplan", ancho: 28, valor: (x) => x.act.subplan },
    { titulo: "Dirección", ancho: 13, valor: (x) => x.act.direccion, centrado: true },
    { titulo: "Responsables", ancho: 30, valor: (x) => x.act.responsables },
    { titulo: "En el tablero", ancho: 10, valor: () => "Sí", centrado: true, nombre: "Ent_Tablero", formula: filtro({ Plan: "Plan", Periodo: "Período", Anio: "Año", Direccion: "Dirección", Subplan: "Subplan", Responsables: "Responsables" }) },
  ], modelo.entregas, nombres, { color: "0EA5E9", fijas: 3 });
  pintarEstados(entregas, 4, modelo.entregas.length, [...VALIDACIONES, "Sin entregar"]);
  pintarEstados(entregas, 11, modelo.entregas.length, EVALUACIONES);

  const evidencias = hojaTabla("Evidencias", "Todos los archivos cargados. «Abrir» muestra el archivo en SIGTAR (pide iniciar sesión).", "TablaEvidencias", [
    { titulo: "Plan", ancho: 34, valor: (x) => x.plan, nombre: "Evi_Plan" },
    { titulo: "Ítem", ancho: 10, valor: (x) => x.act?.item ?? "Plan general", centrado: true },
    { titulo: "Archivo", ancho: 44, valor: (x) => x.origen.fileName },
    { titulo: "Ver", ancho: 9, valor: () => "Abrir", centrado: true, enlace: true, formula: (_r, _c, x) => `HYPERLINK("${origen}/pma/evidences/${x.origen.id}","Abrir")` },
    { titulo: "Estado de validación", ancho: 14, valor: (x) => x.estado, centrado: true, nombre: "Evi_Estado" },
    { titulo: "Tipo", ancho: 18, valor: (x) => x.origen.evidenceType, centrado: true },
    { titulo: "Descripción", ancho: 40, valor: (x) => x.origen.description },
    { titulo: "Período", ancho: 20, valor: (x) => x.periodo, centrado: true },
    { titulo: "Mes de la actividad", ancho: 12, valor: (x) => x.mes, centrado: true },
    { titulo: "Año", ancho: 8, valor: (x) => x.anio, centrado: true, nombre: "Evi_Anio" },
    { titulo: "Evaluación del período", ancho: 13, valor: (x) => x.evaluacion, centrado: true },
    { titulo: "Cargada por", ancho: 28, valor: (x) => x.origen.uploaderName },
    { titulo: "Fecha de carga", ancho: 16, valor: (x) => instante(x.origen.createdAt), formato: FECHA_HORA, centrado: true },
    { titulo: "Validada por", ancho: 28, valor: (x) => x.validadoPor },
    { titulo: "Fecha de validación", ancho: 16, valor: (x) => instante(x.origen.validatedAt), formato: FECHA_HORA, centrado: true },
    { titulo: "Comentario de validación", ancho: 36, valor: (x) => x.origen.validationComment ?? null },
    { titulo: "Medida propuesta", ancho: 50, valor: (x) => x.act?.origen.proposedMeasure ?? null },
    { titulo: "Subplan", ancho: 28, valor: (x) => x.act?.subplan ?? null },
    { titulo: "Dirección", ancho: 13, valor: (x) => x.act?.direccion ?? null, centrado: true },
    { titulo: "Responsables", ancho: 30, valor: (x) => x.act?.responsables ?? null },
    { titulo: "Ruta de almacenamiento", ancho: 60, valor: (x) => x.origen.storagePath },
    { titulo: "En el tablero", ancho: 10, valor: () => "Sí", centrado: true, nombre: "Evi_Tablero", formula: filtro({ Plan: "Plan", Periodo: "Período", Anio: "Año", Direccion: "Dirección", Subplan: "Subplan", Responsables: "Responsables" }) },
  ], modelo.evidencias, nombres, { color: "8B5CF6", fijas: 3 });
  pintarEstados(evidencias, 5, modelo.evidencias.length, VALIDACIONES);
  pintarEstados(evidencias, 11, modelo.evidencias.length, EVALUACIONES);

  const actividades = hojaTabla("Actividades", "Ficha completa de cada actividad (ítem) de los planes.", "TablaActividades", [
    { titulo: "Plan", ancho: 34, valor: (x) => x.plan, nombre: "Act_Plan" },
    { titulo: "Ítem", ancho: 10, valor: (x) => x.item, centrado: true },
    { titulo: "Subplan", ancho: 28, valor: (x) => x.subplan, nombre: "Act_Subplan" },
    { titulo: "Dirección", ancho: 13, valor: (x) => x.direccion, centrado: true, nombre: "Act_Direccion" },
    { titulo: "Responsables", ancho: 30, valor: (x) => x.responsables },
    { titulo: "Colaboradores", ancho: 26, valor: (x) => x.colaboradores },
    { titulo: "Actividad ambiental", ancho: 34, valor: (x) => x.origen.environmentalActivity },
    { titulo: "Impacto ambiental identificado", ancho: 34, valor: (x) => x.origen.identifiedEnvironmentalImpact },
    { titulo: "Medida propuesta", ancho: 60, valor: (x) => x.origen.proposedMeasure },
    { titulo: "Indicador", ancho: 28, valor: (x) => x.origen.indicator },
    { titulo: "Medio de verificación", ancho: 36, valor: (x) => x.origen.verificationMethod },
    { titulo: "Periodicidad", ancho: 18, valor: (x) => x.origen.periodicity },
    { titulo: "Período de reporte", ancho: 12, valor: (x) => x.origen.reportPer, centrado: true },
    { titulo: "Presupuesto", ancho: 14, valor: (x) => Number(x.origen.budget), formato: DINERO, nombre: "Act_Presupuesto" },
    { titulo: "Observación", ancho: 30, valor: (x) => x.origen.observation },
    { titulo: "Evidencias cargadas", ancho: 12, valor: (x) => evidenciasPorItem.get(x.id) ?? 0, centrado: true },
    { titulo: "Última modificación", ancho: 16, valor: (x) => instante(x.origen.updatedAt), formato: FECHA_HORA, centrado: true },
    { titulo: "En el tablero", ancho: 10, valor: () => "Sí", centrado: true, nombre: "Act_Tablero", formula: filtro({ Plan: "Plan", Direccion: "Dirección", Subplan: "Subplan", Responsables: "Responsables" }) },
  ], modelo.actividades, nombres, { color: "F59E0B", fijas: 2, alto: altoTexto });

  const lista = (v: unknown): string | null => {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v !== "object") return String(v);
    if (Array.isArray(v)) return v.map(lista).filter(Boolean).join("; ") || null;
    return Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, lista(x)] as const).filter(([, x]) => x).map(([k, x]) => `${k}: ${x}`).join("; ") || null;
  };
  const cuenta = (plan: string, e: Evaluacion) => modelo.cumplimiento.filter((x) => x.act.plan === plan && x.evaluacion === e).length;
  const planes = hojaTabla("Planes", "Datos generales de cada plan y su resultado acumulado (no cambia con los filtros del tablero).", "TablaPlanes", [
    { titulo: "Plan", ancho: 44, valor: (x) => x.nombre },
    { titulo: "Descripción", ancho: 50, valor: (x) => x.origen.description },
    { titulo: "Tipo", ancho: 20, valor: (x) => x.origen.tipo, centrado: true },
    { titulo: "Fase", ancho: 14, valor: (x) => x.origen.fase, centrado: true },
    { titulo: "Estado", ancho: 11, valor: (x) => x.origen.estado, centrado: true },
    { titulo: "Período de reporte", ancho: 12, valor: (x) => x.origen.reportPer, centrado: true },
    { titulo: "Fecha de inicio", ancho: 12, valor: (x) => fecha(x.origen.startDate), formato: FECHA, centrado: true },
    { titulo: "Fecha de fin", ancho: 12, valor: (x) => fecha(x.origen.endDate), formato: FECHA, centrado: true },
    { titulo: "Plan de Acción", ancho: 12, valor: (x) => (x.origen.actionPlanActive ? "Activo" : "Inactivo"), centrado: true },
    { titulo: "Períodos de reporte", ancho: 11, valor: (x) => x.periodos.length, centrado: true },
    { titulo: "Actividades", ancho: 12, valor: (x) => x.actividades, centrado: true },
    { titulo: "Presupuesto", ancho: 15, valor: (x) => x.presupuesto, formato: DINERO, formula: (r, c) => `SUMIFS(Act_Presupuesto,Act_Plan,${c("Plan")}${r})` },
    ...EVALUACIONES.map((e): Columna<ModeloReporteria["planes"][number]> => ({
      titulo: e, ancho: 10, centrado: true, formato: ENTERO, valor: (x) => cuenta(x.nombre, e),
      formula: (r, c) => `COUNTIFS(Cump_Plan,${c("Plan")}${r},Cump_Evaluacion,"${e}")`,
    })),
    { titulo: "% de cumplimiento", ancho: 13, centrado: true, formato: PORCENTAJE, valor: (x) => porcentaje(cuenta(x.nombre, "C"), cuenta(x.nombre, "NC+"), cuenta(x.nombre, "NC-")), formula: (r, c) => `IF(${c("C")}${r}+${c("NC+")}${r}+${c("NC-")}${r}=0,"—",${c("C")}${r}/(${c("C")}${r}+${c("NC+")}${r}+${c("NC-")}${r}))` },
    { titulo: "Evidencias cargadas", ancho: 12, centrado: true, valor: (x) => modelo.evidencias.filter((e) => e.plan === x.nombre).length, formula: (r, c) => `COUNTIFS(Evi_Plan,${c("Plan")}${r})` },
    { titulo: "Zona", ancho: 12, valor: (x) => x.origen.zoneType, centrado: true },
    { titulo: "Ubicación", ancho: 30, valor: (x) => lista(x.origen.location) },
    { titulo: "CIIU", ancho: 24, valor: (x) => lista(x.origen.ciiu) },
    { titulo: "Formato de coordenadas", ancho: 14, valor: (x) => x.origen.coordinateFormat },
    { titulo: "Área geográfica", ancho: 30, valor: (x) => lista(x.origen.geographicArea) },
    { titulo: "Área de implantación", ancho: 30, valor: (x) => lista(x.origen.implantationArea) },
    { titulo: "URL de visualización", ancho: 30, valor: (x) => x.origen.visualizationUrl },
    { titulo: "Ver", ancho: 9, valor: () => "Abrir", centrado: true, enlace: true, formula: (_r, _c, x) => `HYPERLINK("${origen}/pma/plans/${x.origen.id}","Abrir")` },
    { titulo: "Creado", ancho: 12, valor: (x) => instante(x.origen.createdAt), formato: FECHA, centrado: true },
  ], modelo.planes, nombres, { color: "0F766E", fijas: 1, alto: () => 42 });

  // One row per plan and period, so any plan can be read period by period.
  const porPeriodo = new Map<string, { plan: string; periodo: string; desde: number; hasta: number; anio: number; enCurso: boolean; n: Record<Evaluacion, number>; evidencias: number }>();
  for (const x of modelo.cumplimiento) {
    const k = `${x.act.plan}\u0000${x.periodo}`;
    let f = porPeriodo.get(k);
    if (!f) porPeriodo.set(k, (f = { plan: x.act.plan, periodo: x.periodo, desde: x.desde, hasta: x.hasta, anio: x.anio, enCurso: x.enCurso, n: { C: 0, "NC+": 0, "NC-": 0, "N/A": 0, "Sin evaluar": 0 }, evidencias: 0 }));
    f.n[x.evaluacion] += 1;
    f.evidencias += x.evidencias.total;
  }
  const filasPeriodo = [...porPeriodo.values()];
  const orden = new Map(modelo.planes.map((p, i) => [p.nombre, i]));
  filasPeriodo.sort((a, b) => orden.get(a.plan)! - orden.get(b.plan)! || a.desde - b.desde);
  const periodos = hojaTabla("Por período", "Resultado de cada plan en cada período de reporte (no cambia con los filtros del tablero).", "TablaPeriodos", [
    { titulo: "Plan", ancho: 50, valor: (x) => x.plan },
    { titulo: "Período", ancho: 21, valor: (x) => x.periodo, centrado: true },
    { titulo: "Año", ancho: 8, valor: (x) => x.anio, centrado: true },
    { titulo: "Inicio", ancho: 12, valor: (x) => primerDia(x.desde), formato: FECHA, centrado: true },
    { titulo: "Fin", ancho: 12, valor: (x) => ultimoDia(x.hasta), formato: FECHA, centrado: true },
    { titulo: "Situación", ancho: 12, valor: (x) => (x.enCurso ? "En curso" : "Cerrado"), centrado: true },
    ...EVALUACIONES.map((e): Columna<(typeof filasPeriodo)[number]> => ({
      titulo: e, ancho: 11, centrado: true, formato: ENTERO, valor: (x) => x.n[e],
      formula: (r, c) => `COUNTIFS(Cump_Plan,${c("Plan")}${r},Cump_Periodo,${c("Período")}${r},Cump_Evaluacion,"${e}")`,
    })),
    { titulo: "% de cumplimiento", ancho: 16, centrado: true, formato: PORCENTAJE, valor: (x) => porcentaje(x.n.C, x.n["NC+"], x.n["NC-"]), formula: (r, c) => `IF(${c("C")}${r}+${c("NC+")}${r}+${c("NC-")}${r}=0,"—",${c("C")}${r}/(${c("C")}${r}+${c("NC+")}${r}+${c("NC-")}${r}))` },
    { titulo: "Evidencias del período", ancho: 13, valor: (x) => x.evidencias, centrado: true },
  ], filasPeriodo, nombres, { color: "14B8A6", fijas: 2, alto: () => 18 });
  if (filasPeriodo.length) periodos.condicionales.push({ tipo: "barra", ref: `L${ENCABEZADO + 1}:L${ENCABEZADO + filasPeriodo.length}`, color: "5EEAD4" });

  const listas = hojaListas(modelo, nombres);
  const hojas = [
    hojaTablero(modelo, contexto, nombres),
    periodos, cumplimiento, entregas, evidencias, actividades, planes,
  ];

  const nombrePlan = new Map(modelo.planes.map((p) => [p.origen.id, p.nombre]));
  if (datos.hallazgos) {
    hojas.push(hojaTabla("Hallazgos", "Hallazgos registrados en los planes.", "TablaHallazgos", [
      { titulo: "Plan", ancho: 44, valor: (x) => nombrePlan.get(x.planId) ?? null },
      { titulo: "Componente", ancho: 15, valor: (x) => x.component, centrado: true },
      { titulo: "Nudos críticos", ancho: 44, valor: (x) => x.nudosCriticos },
      { titulo: "Alarmas", ancho: 44, valor: (x) => x.alarmas },
      { titulo: "Riesgos", ancho: 44, valor: (x) => x.riesgos },
      { titulo: "Propuestas de solución", ancho: 44, valor: (x) => x.propuestasSolucion },
      { titulo: "Registrado por", ancho: 28, valor: (x) => x.createdByName },
      { titulo: "Fecha", ancho: 16, valor: (x) => instante(x.createdAt), formato: FECHA_HORA, centrado: true },
    ], datos.hallazgos, nombres, { color: "64748B", fijas: 1, alto: () => 60 }));
  }
  if (datos.planAccion) {
    hojas.push(hojaTabla("Plan de Acción", "Historial de activaciones y desactivaciones del Plan de Acción.", "TablaPlanAccion", [
      { titulo: "Plan", ancho: 44, valor: (x) => nombrePlan.get(x.planId) ?? null },
      { titulo: "Cambio", ancho: 15, valor: (x) => (x.active ? "Activación" : "Desactivación"), centrado: true },
      { titulo: "Motivo", ancho: 70, valor: (x) => x.reason },
      { titulo: "Registrado por", ancho: 28, valor: (x) => x.actorName },
      { titulo: "Fecha", ancho: 16, valor: (x) => instante(x.createdAt), formato: FECHA_HORA, centrado: true },
    ], datos.planAccion, nombres, { color: "64748B", fijas: 1 }));
  }
  if (datos.avisos) {
    hojas.push(hojaTabla("Avisos enviados", "Correos de «Notificar pendientes» enviados a los reportadores.", "TablaAvisos", [
      { titulo: "Plan", ancho: 44, valor: (x) => nombrePlan.get(x.planId) ?? null },
      { titulo: "Período", ancho: 21, valor: (x) => x.periodKey, centrado: true },
      { titulo: "Reportador", ancho: 28, valor: (x) => x.reporterName },
      { titulo: "Correo", ancho: 34, valor: (x) => x.reporterEmail },
      { titulo: "Con copia a", ancho: 34, valor: (x) => lista(x.ccEmails) },
      { titulo: "Asunto", ancho: 50, valor: (x) => x.subject },
      { titulo: "Actividades pendientes", ancho: 13, valor: (x) => x.activityCount, centrado: true },
      { titulo: "Resultado", ancho: 13, valor: (x) => (x.delivered ? "Enviado" : "No enviado"), centrado: true },
      { titulo: "Error", ancho: 34, valor: (x) => x.errorMessage },
      { titulo: "Enviado por", ancho: 34, valor: (x) => x.sentByEmail },
      { titulo: "Fecha", ancho: 16, valor: (x) => instante(x.createdAt), formato: FECHA_HORA, centrado: true },
    ], datos.avisos, nombres, { color: "64748B", fijas: 1 }));
  }
  if (modelo.fueraDeCalendario.length) {
    hojas.push(hojaTabla("Fuera de calendario", "Evaluaciones guardadas con un período que el calendario actual del plan no muestra. No suman en ningún indicador.", "TablaFuera", [
      { titulo: "Plan", ancho: 50, valor: (x) => x.plan },
      { titulo: "Ítem", ancho: 10, valor: (x) => x.item, centrado: true },
      { titulo: "Período guardado", ancho: 22, valor: (x) => x.periodo, centrado: true },
      { titulo: "Evaluación", ancho: 13, valor: (x) => x.evaluacion, centrado: true },
      { titulo: "Fecha", ancho: 16, valor: (x) => instante(x.fecha), formato: FECHA_HORA, centrado: true },
    ], modelo.fueraDeCalendario, nombres, { color: "64748B", fijas: 1, alto: () => 18 }));
  }
  hojas.push(hojaNotas(modelo, contexto), listas);
  return escribirXlsx({ titulo: "Reportería de Planes de Manejo Ambiental", hojas, nombres, creado: contexto.ahora });
}

/** Hidden sheet with the values of the drop-down lists. */
function hojaListas(modelo: ModeloReporteria, nombres: Nombres): Hoja {
  const h = new Hoja("Listas");
  h.oculta = true;
  const compara = new Intl.Collator("es", { numeric: true }).compare;
  const unicos = (v: string[]) => [...new Set(v)].sort(compara);
  const anios = new Set<number>();
  for (const x of [...modelo.cumplimiento, ...modelo.entregas, ...modelo.evidencias]) if (x.anio !== null) anios.add(x.anio);
  const personas = modelo.actividades.flatMap((a) => a.responsables.split(", "));
  const columnas: [string, Valor[]][] = [
    ["L_Plan", modelo.planes.map((p) => p.nombre)],
    ["L_Anio", [...anios].sort((a, b) => b - a)],
    ["L_Direccion", unicos(modelo.actividades.map((a) => a.direccion))],
    ["L_Subplan", unicos(modelo.actividades.map((a) => a.subplan))],
    ["L_Responsable", unicos(personas)],
  ];
  columnas.forEach(([nombre, valores], i) => {
    const c = i + 1;
    h.poner(1, c, nombre, { negrita: true });
    [TODOS, ...valores].forEach((v, k) => h.poner(k + 2, c, v));
    nombres.push([nombre, `Listas!$${letra(c)}$2:$${letra(c)}$${valores.length + 2}`]);
  });
  // Plan | period pairs, grouped by plan: the period list shows only the
  // periods of the chosen plan, newest first.
  const extra = [TODO_EL_PLAN, ANTES_DEL_INICIO, SIN_MES].filter((e) => modelo.entregas.some((x) => x.periodo === e) || modelo.evidencias.some((x) => x.periodo === e));
  const pares: [string, string][] = [
    ...[TODOS, ...[...modelo.periodos].reverse(), ...extra].map((p): [string, string] => [TODOS, p]),
    ...modelo.planes.flatMap((p) => {
      const propios = extra.filter((e) => modelo.entregas.some((x) => x.act.plan === p.nombre && x.periodo === e) || modelo.evidencias.some((x) => x.plan === p.nombre && x.periodo === e));
      return [TODOS, ...[...p.periodos].reverse(), ...propios].map((k): [string, string] => [p.nombre, k]);
    }),
  ];
  h.poner(1, 7, "Plan", { negrita: true });
  h.poner(1, 8, "Período", { negrita: true });
  pares.forEach(([a, b], k) => {
    h.poner(k + 2, 7, a);
    h.poner(k + 2, 8, b);
  });
  nombres.push(["L_PeriodoPlan", `Listas!$G$2:$G$${pares.length + 1}`]);
  return h;
}

function hojaTablero(modelo: ModeloReporteria, contexto: { generadoPor: string; ahora: Date; alcance: string }, nombres: Nombres): Hoja {
  const h = new Hoja("Tablero");
  h.color = VERDE;
  h.cuadricula = false;
  h.zoom = 90;
  // B is the label column of every table; C..N hold one figure each.
  h.anchos.set(1, 2);
  h.anchos.set(2, 58);
  for (let c = 3; c <= 14; c++) h.anchos.set(c, 13);
  const ANCHO = 14;

  const banda: Estilo = { fondo: VERDE, color: "FFFFFF", negrita: true, tamano: 18, vertical: "center" };
  h.poner(1, 1, null, banda);
  h.poner(1, 2, "Reportería de Planes de Manejo Ambiental", banda);
  h.combinar(1, 2, 1, ANCHO, banda);
  h.altos.set(1, 34);
  const sub: Estilo = { fondo: VERDE, color: "CCFBF1", vertical: "center" };
  const generado = new Intl.DateTimeFormat("es-EC", { timeZone: "Pacific/Galapagos", dateStyle: "long", timeStyle: "short" }).format(contexto.ahora);
  h.poner(2, 1, null, sub);
  h.poner(2, 2, `SIGTAR · Consejo de Gobierno del Régimen Especial de Galápagos · ${contexto.alcance} · Generado el ${generado} por ${contexto.generadoPor}`, sub);
  h.combinar(2, 2, 2, ANCHO, sub);
  h.altos.set(2, 20);

  // Filters.
  h.poner(4, 2, "FILTROS: haga clic en una celda amarilla y elija de la lista", { negrita: true, color: VERDE });
  const etiqueta: Estilo = { negrita: true, color: GRIS, vertical: "center" };
  const entrada: Estilo = { fondo: "FEF9C3", borde: "EAB308", negrita: true, color: TINTA, vertical: "center" };
  const filtroEn = (fila: number, colEtiqueta: number, colIni: number, colFin: number, titulo: string, nombre: string, formula: string, ayuda: string) => {
    h.poner(fila, colEtiqueta, titulo, { ...etiqueta, horizontal: "right" });
    h.poner(fila, colIni, TODOS, { ...entrada, horizontal: "left" });
    h.combinar(fila, colIni, fila, colFin, entrada);
    h.altos.set(fila, 21);
    nombres.push([nombre, `Tablero!$${letra(colIni)}$${fila}`]);
    h.listas.push({ ref: celda(fila, colIni), formula, titulo, ayuda });
  };
  filtroEn(5, 2, 3, 7, "Plan", "F_Plan", "L_Plan", "Elija un plan o «Todos».");
  filtroEn(6, 2, 3, 7, "Período de reporte", "F_Periodo", "OFFSET(L_PeriodoPlan,MATCH(F_Plan,L_PeriodoPlan,0)-1,1,COUNTIF(L_PeriodoPlan,F_Plan),1)", "La lista muestra los períodos del plan elegido.");
  filtroEn(7, 2, 3, 7, "Año", "F_Anio", "L_Anio", "Año en que cierra el período, o el actual si está en curso.");
  filtroEn(5, 9, 10, 14, "Dirección", "F_Direccion", "L_Direccion", "Dirección a cargo de la actividad.");
  filtroEn(6, 9, 10, 14, "Subplan", "F_Subplan", "L_Subplan", "Subplan al que pertenece la actividad.");
  filtroEn(7, 9, 10, 14, "Responsable", "F_Responsable", "L_Responsable", "Persona asignada a la actividad.");
  const aviso: Estilo = { negrita: true, color: "B91C1C" };
  h.poner(8, 2, "", aviso, 'IF(COUNTIF(Cump_Tablero,"Sí")+COUNTIF(Ent_Tablero,"Sí")+COUNTIF(Evi_Tablero,"Sí")=0,"No hay registros con esta combinación: revise que el período corresponda al plan elegido, o vuelva a «Todos».","")');
  h.combinar(8, 2, 8, ANCHO, aviso);

  // Headline figures. Column B is wide enough to be a card of its own.
  const n = (e: Evaluacion) => modelo.cumplimiento.filter((x) => x.evaluacion === e).length;
  const ev = (e: EstadoValidacion) => modelo.evidencias.filter((x) => x.estado === e).length;
  const cumple = (e: string) => `COUNTIFS(Cump_Tablero,"Sí",Cump_Evaluacion,"${e}")`;
  const evi = (e: string) => `COUNTIFS(Evi_Tablero,"Sí",Evi_Estado,"${e}")`;
  const tarjeta = (fila: number, c1: number, c2: number, titulo: string, v: Valor, f: string, formato: string, color: string) => {
    const t: Estilo = { fondo: "F8FAFC", color: GRIS, negrita: true, tamano: 9, horizontal: "center", vertical: "center", borde: LINEA, ajustar: true };
    const s: Estilo = { fondo: "F8FAFC", color, negrita: true, tamano: c1 === 2 ? 26 : 18, horizontal: "center", vertical: "center", borde: LINEA, formato };
    h.poner(fila, c1, titulo, t);
    h.poner(fila + 1, c1, v, s, f);
    if (c2 > c1) {
      h.combinar(fila, c1, fila, c2, t);
      h.combinar(fila + 1, c1, fila + 1, c2, s);
    }
    h.altos.set(fila, 20);
    h.altos.set(fila + 1, 36);
  };
  tarjeta(10, 2, 2, "CUMPLIMIENTO = C ÷ (C + NC+ + NC-)", porcentaje(n("C"), n("NC+"), n("NC-")), `IF(C11+E11+G11=0,"—",C11/(C11+E11+G11))`, PORCENTAJE, VERDE);
  EVALUACIONES.forEach((e, i) => tarjeta(10, 3 + i * 2, 4 + i * 2, e === "Sin evaluar" ? "SIN EVALUAR" : `${e} · ${SIGNIFICADO[e]}`, n(e), cumple(e), ENTERO, e === "Sin evaluar" || e === "N/A" ? "475569" : COLOR[e]!.fuerte));
  tarjeta(10, 13, 14, "ACTIVIDADES", modelo.actividades.length, 'COUNTIF(Act_Tablero,"Sí")', ENTERO, TINTA);
  const presupuesto = modelo.actividades.reduce((s, a) => s + Number(a.origen.budget), 0);
  tarjeta(12, 2, 2, "PRESUPUESTO DE LAS ACTIVIDADES", presupuesto, 'SUMIFS(Act_Presupuesto,Act_Tablero,"Sí")', DINERO, TINTA);
  tarjeta(12, 3, 4, "EVIDENCIAS CARGADAS", modelo.evidencias.length, 'COUNTIF(Evi_Tablero,"Sí")', ENTERO, TINTA);
  VALIDACIONES.forEach((e, i) => tarjeta(12, 5 + i * 2, 6 + i * 2, ["VÁLIDAS", "POR APROBAR", "RECHAZADAS"][i]!, ev(e), evi(e), ENTERO, e === "Por aprobar" ? "A16207" : COLOR[e]!.fuerte));
  const entregadas = modelo.entregas.filter((x) => x.estado !== "Sin entregar").length;
  tarjeta(12, 11, 12, "ENTREGAS CON EVIDENCIA", entregadas, 'COUNTIF(Ent_Tablero,"Sí")-M13', ENTERO, "059669");
  tarjeta(12, 13, 14, "ENTREGAS SIN EVIDENCIA", modelo.entregas.length - entregadas, 'COUNTIFS(Ent_Tablero,"Sí",Ent_Estado,"Sin entregar")', ENTERO, "0369A1");

  // Charts sit between the figures and the tables they read from.
  const FILA_GRAFICOS = 15;
  const ALTO_GRAFICOS = 17;
  let fila = FILA_GRAFICOS + ALTO_GRAFICOS + 1;

  const cab: Estilo = { fondo: VERDE, color: "FFFFFF", negrita: true, tamano: 9, horizontal: "center", vertical: "center", ajustar: true, borde: "FFFFFF" };
  const num: Estilo = { horizontal: "center", vertical: "center", borde: LINEA, formato: ENTERO };
  const pct: Estilo = { ...num, formato: PORCENTAJE, negrita: true };
  const rotulo: Estilo = { vertical: "center", borde: LINEA, ajustar: true, horizontal: "left" };
  type Fila = { etiqueta: string | number; act?: number; n: number[]; ev: number[]; sin?: number };
  const bloque = (titulo: string, etiquetaCol: string, filas: Fila[], c: { cump: string; evi?: string; act?: string; ent?: string }) => {
    h.poner(fila, 2, titulo, { negrita: true, tamano: 12, color: VERDE });
    fila += 1;
    const titulos = [etiquetaCol, ...(c.act ? ["Actividades"] : []), ...EVALUACIONES, "% de cumplimiento", ...(c.evi ? ["Evidencias cargadas", ...["Válidas", "Por aprobar", "Rechazadas"]] : []), ...(c.ent ? ["Entregas sin evidencia"] : [])];
    titulos.forEach((t, i) => h.poner(fila, 2 + i, t, cab));
    h.altos.set(fila, 28);
    const inicio = fila + 1;
    const colN = c.act ? 4 : 3;
    for (const x of filas) {
      fila += 1;
      h.altos.set(fila, String(x.etiqueta).length > 58 ? 28 : 18);
      h.poner(fila, 2, x.etiqueta, rotulo);
      if (c.act) h.poner(fila, 3, x.act ?? 0, num, `COUNTIFS(Act_Tablero,"Sí",${c.act},$B${fila})`);
      EVALUACIONES.forEach((e, i) => h.poner(fila, colN + i, x.n[i]!, num, `COUNTIFS(Cump_Tablero,"Sí",${c.cump},$B${fila},Cump_Evaluacion,"${e}")`));
      const [a, b, d] = [0, 1, 2].map((i) => celda(fila, colN + i));
      h.poner(fila, colN + 5, porcentaje(x.n[0]!, x.n[1]!, x.n[2]!), pct, `IF(${a}+${b}+${d}=0,"—",${a}/(${a}+${b}+${d}))`);
      if (c.evi) {
        const total = celda(fila, colN + 7);
        h.poner(fila, colN + 6, x.ev.reduce((s, v) => s + v, 0), num, `SUM(${total}:${celda(fila, colN + 9)})`);
        VALIDACIONES.forEach((e, i) => h.poner(fila, colN + 7 + i, x.ev[i]!, num, `COUNTIFS(Evi_Tablero,"Sí",${c.evi},$B${fila},Evi_Estado,"${e}")`));
      }
      if (c.ent) h.poner(fila, colN + 10, x.sin ?? 0, num, `COUNTIFS(Ent_Tablero,"Sí",${c.ent},$B${fila},Ent_Estado,"Sin entregar")`);
    }
    const fin = fila;
    if (filas.length) h.condicionales.push({ tipo: "barra", ref: `${celda(inicio, colN + 5)}:${celda(fin, colN + 5)}`, color: "5EEAD4" });
    fila += 2;
    return { inicio, fin, colN, filas };
  };
  const resumen = (filtroC: (x: ModeloReporteria["cumplimiento"][number]) => boolean, filtroE?: (x: ModeloReporteria["evidencias"][number]) => boolean) => {
    const c = modelo.cumplimiento.filter(filtroC);
    const e = filtroE ? modelo.evidencias.filter(filtroE) : [];
    return { n: EVALUACIONES.map((k) => c.filter((x) => x.evaluacion === k).length), ev: VALIDACIONES.map((k) => e.filter((x) => x.estado === k).length) };
  };

  bloque("Cumplimiento y evidencias por plan", "Plan", modelo.planes.map((p) => ({
    etiqueta: p.nombre,
    act: p.actividades,
    ...resumen((x) => x.act.plan === p.nombre, (x) => x.plan === p.nombre),
    sin: modelo.entregas.filter((x) => x.act.plan === p.nombre && x.estado === "Sin entregar").length,
  })), { cump: "Cump_Plan", evi: "Evi_Plan", act: "Act_Plan", ent: "Ent_Plan" });

  const anios = [...new Set([...modelo.cumplimiento.map((x) => x.anio), ...modelo.evidencias.flatMap((x) => x.anio ?? [])])].sort((a, b) => a - b);
  const porAnio = bloque("Evolución por año", "Año", anios.map((a) => ({
    etiqueta: a,
    ...resumen((x) => x.anio === a, (x) => x.anio === a),
    sin: modelo.entregas.filter((x) => x.anio === a && x.estado === "Sin entregar").length,
  })), { cump: "Cump_Anio", evi: "Evi_Anio", ent: "Ent_Anio" });

  const direcciones = [...new Set(modelo.actividades.map((a) => a.direccion))].sort();
  const porDireccion = bloque("Cumplimiento por dirección", "Dirección", direcciones.map((d) => ({
    etiqueta: d,
    act: modelo.actividades.filter((a) => a.direccion === d).length,
    ...resumen((x) => x.act.direccion === d),
  })), { cump: "Cump_Direccion", act: "Act_Direccion" });

  const subplanes = [...new Set(modelo.actividades.map((a) => a.subplan))].sort(new Intl.Collator("es").compare);
  bloque("Cumplimiento por subplan", "Subplan", subplanes.map((s) => ({
    etiqueta: s,
    act: modelo.actividades.filter((a) => a.subplan === s).length,
    ...resumen((x) => x.act.subplan === s),
  })), { cump: "Cump_Subplan", act: "Act_Subplan" });

  h.poner(fila, 2, "Para ver las filas que forman estas cifras, abra Cumplimiento, Entregas, Evidencias o Actividades y filtre la columna «En el tablero» por «Sí».", { cursiva: true, color: GRIS });

  type Bloque = typeof porAnio;
  const serie = (b: Bloque, columna: number, nombre: string, color: string, valores: number[]) => ({ ref: `Tablero!$${letra(columna)}$${b.inicio}:$${letra(columna)}$${b.fin}`, nombre, color, valores });
  const grafico = (titulo: string, b: Bloque, colIni: number, colFin: number, horizontal: boolean, series: ReturnType<typeof serie>[]) => {
    if (!b.filas.length) return;
    h.graficos.push({
      titulo, horizontal, series,
      desde: { col: colIni, fila: FILA_GRAFICOS - 1 },
      hasta: { col: colFin, fila: FILA_GRAFICOS - 1 + ALTO_GRAFICOS },
      categorias: { ref: `Tablero!$B$${b.inicio}:$B$${b.fin}`, valores: b.filas.map((x) => x.etiqueta) },
    });
  };
  const evaluadas = (b: Bloque) => EVALUACIONES.map((e, i) => serie(b, b.colN + i, e, COLOR[e]!.fuerte, b.filas.map((x) => x.n[i]!)));
  grafico("Evaluaciones por año", porAnio, 1, 3, false, evaluadas(porAnio));
  grafico("Evidencias cargadas por año", porAnio, 3, 8, false, VALIDACIONES.map((e, i) => serie(porAnio, porAnio.colN + 7 + i, ["Válidas", "Por aprobar", "Rechazadas"][i]!, COLOR[e]!.fuerte, porAnio.filas.map((x) => x.ev[i]!))));
  grafico("Evaluaciones por dirección", porDireccion, 8, 14, true, evaluadas(porDireccion));
  return h;
}

function hojaNotas(modelo: ModeloReporteria, contexto: { alcance: string }): Hoja {
  const h = new Hoja("Notas");
  h.color = "64748B";
  h.cuadricula = false;
  h.anchos.set(1, 34);
  h.anchos.set(2, 120);
  h.poner(1, 1, "Cómo leer este libro", { negrita: true, tamano: 14, color: VERDE });
  const antes = modelo.evidencias.filter((x) => x.periodo === ANTES_DEL_INICIO).length;
  const sinMes = modelo.evidencias.filter((x) => x.periodo === SIN_MES).length;
  const notas: [string, string][] = [
    ["Alcance", `${contexto.alcance}. Contiene solo lo que la persona que lo descargó puede ver en SIGTAR. Es una copia del momento: para datos nuevos hay que descargarlo otra vez.`],
    ["Habilitar edición", "Si Excel lo abre en Vista protegida, pulse «Habilitar edición»: hasta entonces los filtros del tablero no recalculan."],
    ["Filtros del tablero", "Plan, período, año, dirección, subplan y responsable se combinan. Al cambiar de plan, revise el período: la lista se ajusta al plan elegido. Las hojas «Por período» y «Planes» no dependen de los filtros."],
    ["Columna «En el tablero»", "Indica si la fila entra en los filtros actuales. Filtrarla por «Sí» muestra el detalle exacto de las cifras del tablero. Si cambia los filtros después, vuelva a aplicar el filtro de la hoja (Datos > Volver a aplicar)."],
    ["Evaluación", "C: conforme. NC+: no conforme mayor. NC-: no conforme menor. N/A: no aplica. Sin evaluar: el período existe pero nadie lo ha calificado."],
    ["% de cumplimiento", "C ÷ (C + NC+ + NC-). No cuenta las N/A ni las sin evaluar. Es el cálculo del Cronograma del plan; los medidores por dirección del Panel Principal sí incluyen las N/A en el total y por eso dan valores más bajos."],
    ["Año de un período", "El año en que cierra. Si el período está en curso y no cierra este mes ni el siguiente, el año actual. Es el año bajo el que lo muestra el Cronograma."],
    ["Año de una evidencia", "El del mes de actividad con que se cargó. En un período de dos años puede ser distinto del año del período."],
    ["Entregas", "Cada actividad debe una evidencia por cada tramo de su periodicidad (mensual, trimestral, anual…), contado desde el inicio del plan. Si un tramo tiene varias evidencias, manda la válida, luego la rechazada y luego la que está por aprobar. Incluye actividades evaluadas N/A y las que solo proceden «en caso de suceder», así que «sin evidencia» no equivale por sí solo a incumplimiento."],
    ["Período de una entrega", "El período en que vence el tramo. Las de una sola vez o al finalizar la operación no tienen fecha límite: figuran como «Todo el plan» y no entran al filtrar por año."],
    ["Subplanes", "Los nombres escritos con y sin tildes se unificaron en uno solo."],
    ["Fechas y horas", "Hora de Galápagos."],
  ];
  if (antes) notas.push(["Evidencias anteriores al inicio", `${antes} evidencia(s) tienen un mes anterior al inicio de su plan. Figuran en la hoja Evidencias y suman en el total, pero no pertenecen a ningún período.`]);
  if (sinMes) notas.push(["Evidencias sin mes", `${sinMes} evidencia(s) no tienen mes de actividad asignado; no se pueden ubicar en un período ni en un año.`]);
  notas.forEach(([a, b], i) => {
    const r = i + 3;
    h.poner(r, 1, a, { negrita: true, vertical: "top", borde: LINEA, fondo: "F8FAFC", ajustar: true });
    h.poner(r, 2, b, { vertical: "top", ajustar: true, borde: LINEA });
    h.altos.set(r, Math.ceil(b.length / 120) * 14 + 6);
  });
  return h;
}
