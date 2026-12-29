import { getPeriodicityInterval } from "../evidencesModule.js";
import {
  getBusinessMonthIndex,
  getPeriodBounds,
  getPlanCalendar,
  getPlanEndIndex,
  getPlanPeriods,
  monthKeyOf,
  monthLabelOf,
  type PlanCalendar,
} from "../planSchedule.js";
import type { DatosReporteria } from "./datos.js";

/**
 * Turns the module's tables into the flat rows the workbook lists. The rules
 * are the ones the Cronograma applies on screen (apps/web .../plans/[id]):
 * the same periods, the same year per period, the same evidence ranges and the
 * same precedence between several evidences of one range. A figure in the
 * workbook that disagrees with the page is a bug here.
 */

export type Evaluacion = "C" | "NC+" | "NC-" | "N/A" | "Sin evaluar";
export type EstadoEntrega = "Válida" | "Por aprobar" | "Rechazada" | "Sin entregar";
export type EstadoValidacion = Exclude<EstadoEntrega, "Sin entregar">;

export const SIGNIFICADO: Record<Evaluacion, string> = {
  C: "Conforme",
  "NC+": "No conforme mayor",
  "NC-": "No conforme menor",
  "N/A": "No aplica",
  "Sin evaluar": "Sin evaluar",
};
const VALIDACION: Record<"valid" | "pending" | "invalid", EstadoValidacion> = {
  valid: "Válida",
  pending: "Por aprobar",
  invalid: "Rechazada",
};
/** Same precedence the calendar uses when a range has several evidences. */
const PRIORIDAD: Record<EstadoValidacion, number> = { Válida: 3, Rechazada: 2, "Por aprobar": 1 };

export const TODO_EL_PLAN = "Todo el plan";
export const ANTES_DEL_INICIO = "Anterior al inicio del plan";
export const SIN_MES = "Sin mes asignado";
export const SIN_DIRECCION = "Sin dirección";
export const SIN_RESPONSABLE = "Sin responsable";

type PlanFila = DatosReporteria["planes"][number];
type Item = DatosReporteria["items"][number];

export type Actividad = {
  id: string;
  plan: string;
  item: string;
  subplan: string;
  direccion: string;
  responsables: string;
  colaboradores: string;
  origen: Item;
};
export type Conteo = { total: number; validas: number; porAprobar: number; rechazadas: number };
export type FilaPlan = { nombre: string; origen: PlanFila; inicio: number; fin: number | null; periodos: string[]; actividades: number; presupuesto: number };
export type FilaCumplimiento = {
  act: Actividad;
  periodo: string;
  desde: number;
  hasta: number;
  anio: number;
  enCurso: boolean;
  evaluacion: Evaluacion;
  fecha: Date | null;
  evidencias: Conteo;
};
export type FilaEntrega = {
  act: Actividad;
  rango: string;
  desde: number;
  /** Null for the activities done once: they have no deadline of their own. */
  hasta: number | null;
  periodo: string;
  anio: number | null;
  estado: EstadoEntrega;
  plazo: "Vencido" | "En plazo" | "Sin fecha límite";
  evidencias: number;
  evaluacion: Evaluacion | null;
};
export type FilaEvidencia = {
  plan: string;
  act: Actividad | null;
  origen: DatosReporteria["evidencias"][number];
  periodo: string;
  mes: string;
  anio: number | null;
  estado: EstadoValidacion;
  validadoPor: string;
  evaluacion: Evaluacion | null;
};

export type ModeloReporteria = {
  planes: FilaPlan[];
  actividades: Actividad[];
  cumplimiento: FilaCumplimiento[];
  entregas: FilaEntrega[];
  evidencias: FilaEvidencia[];
  /** Grades stored under a period the plan's calendar does not show. */
  fueraDeCalendario: { plan: string; item: string; periodo: string; evaluacion: string; fecha: Date }[];
  /** Distinct periods, oldest first. */
  periodos: string[];
};

const orden = new Intl.Collator("es", { numeric: true, sensitivity: "base" });
const clave = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

function agrupar<T>(filas: T[], por: (fila: T) => string): Map<string, T[]> {
  const grupos = new Map<string, T[]>();
  for (const fila of filas) {
    const grupo = grupos.get(por(fila));
    if (grupo) grupo.push(fila);
    else grupos.set(por(fila), [fila]);
  }
  return grupos;
}
const anioDe = (mes: number) => Math.floor(mes / 12);

/**
 * One spelling per subplan. Half the plans were loaded with accents and half
 * without, and a filter listing "Plan de Capacitación" and "Plan de
 * Capacitacion" as two values would split every count. The accented one wins.
 */
function unificador(valores: string[]): (v: string) => string {
  const acentos = (v: string) => v.normalize("NFD").length - v.length;
  const mejor = new Map<string, string>();
  for (const v of valores.map((x) => x.replace(/\s+/g, " ").trim())) {
    const previo = mejor.get(clave(v));
    if (previo === undefined || acentos(v) > acentos(previo)) mejor.set(clave(v), v);
  }
  return (v) => mejor.get(clave(v)) ?? v;
}

function mesDe(valor: string | null | undefined): number | null {
  const m = valor ? /^(\d{4})-(\d{2})$/.exec(valor) : null;
  return m ? Number(m[1]) * 12 + Number(m[2]) - 1 : null;
}

function contar(estados: EstadoValidacion[]): Conteo {
  const n = (e: EstadoValidacion) => estados.filter((x) => x === e).length;
  return { total: estados.length, validas: n("Válida"), porAprobar: n("Por aprobar"), rechazadas: n("Rechazada") };
}

export function construirModelo(datos: DatosReporteria, now = new Date()): ModeloReporteria {
  const mesReal = getBusinessMonthIndex(now);
  const subplan = unificador(datos.items.map((i) => i.subplan));
  const nombre = (id: string) => datos.nombres.get(id) ?? "Usuario eliminado";

  // Two plans may share a title; the filters tell plans apart by name.
  const usados = new Map<string, number>();
  const planes = [...datos.planes]
    .sort((a, b) => orden.compare(a.title, b.title) || a.startDate.localeCompare(b.startDate))
    .map((origen) => {
      const titulo = origen.title.replace(/\s+/g, " ").trim();
      const n = (usados.get(clave(titulo)) ?? 0) + 1;
      usados.set(clave(titulo), n);
      const agenda = { startDate: origen.startDate, endDate: origen.endDate, createdAt: origen.createdAt, reportPer: origen.reportPer };
      const calendario = getPlanCalendar(agenda, now);
      const fin = getPlanEndIndex(agenda);
      // `getPlanPeriods` keeps the first block of a plan that has not started;
      // the API refuses to grade it, so it is not owed here either.
      const periodos = calendario.currentIndex < calendario.originIndex ? [] : getPlanPeriods(calendario);
      return { origen, nombre: n > 1 ? `${titulo} (${n})` : titulo, calendario, fin, periodos };
    });

  const itemsDe = agrupar(datos.items, (i) => i.planId);
  const asignados = agrupar(datos.asignaciones, (a) => a.planItemId);
  const evidenciasDe = agrupar(datos.evidencias, (e) => e.planItemId ?? "");
  const notas = new Map(datos.evaluaciones.map((e) => [`${e.planItemId}::${e.periodKey}`, e]));
  const itemsPorId = new Map(datos.items.map((i) => [i.id, i]));

  const modelo: ModeloReporteria = { planes: [], actividades: [], cumplimiento: [], entregas: [], evidencias: [], fueraDeCalendario: [], periodos: [] };
  const actividades = new Map<string, Actividad>();
  const ordenPeriodos = new Map<string, number>();

  for (const p of planes) {
    const { calendario } = p;
    const items = [...(itemsDe.get(p.origen.id) ?? [])].sort((a, b) => orden.compare(a.item, b.item));
    // The calendar draws one month past the current one, never past the end.
    const ultimoVisible = p.fin === null ? calendario.currentIndex + 1 : Math.min(calendario.currentIndex + 1, p.fin);
    for (const per of p.periodos) ordenPeriodos.set(per.key, getPeriodBounds(calendario, per.blockIndex).startIndex * 100 + calendario.blockSize);

    modelo.planes.push({
      nombre: p.nombre,
      origen: p.origen,
      inicio: calendario.originIndex,
      fin: p.fin,
      periodos: p.periodos.map((x) => x.key),
      actividades: items.length,
      presupuesto: items.reduce((s, i) => s + Number(i.budget), 0),
    });

    for (const item of items) {
      const quienes = (cat: "Responsable" | "Colaborador") => (asignados.get(item.id) ?? [])
        .filter((a) => a.category === cat).map((a) => nombre(a.userId)).sort(orden.compare).join(", ");
      const act: Actividad = {
        id: item.id,
        plan: p.nombre,
        item: item.item.trim(),
        subplan: subplan(item.subplan),
        direccion: item.direccion?.trim() || SIN_DIRECCION,
        responsables: quienes("Responsable") || SIN_RESPONSABLE,
        colaboradores: quienes("Colaborador"),
        origen: item,
      };
      actividades.set(item.id, act);
      modelo.actividades.push(act);

      const subidas = (evidenciasDe.get(item.id) ?? [])
        .map((e) => ({ mes: mesDe(e.activityMonth), estado: VALIDACION[e.validationStatus] }))
        .filter((e): e is { mes: number; estado: EstadoValidacion } => e.mes !== null);
      const entre = (desde: number, hasta: number) => subidas.filter((e) => e.mes >= desde && e.mes <= hasta).map((e) => e.estado);

      for (const per of p.periodos) {
        const { startIndex, endIndex } = getPeriodBounds(calendario, per.blockIndex);
        const nota = notas.get(`${item.id}::${per.key}`);
        modelo.cumplimiento.push({
          act,
          periodo: per.key,
          desde: startIndex,
          hasta: endIndex,
          anio: anioDe(endIndex <= ultimoVisible ? endIndex : calendario.currentIndex),
          enCurso: endIndex >= mesReal,
          evaluacion: nota?.status ?? "Sin evaluar",
          fecha: nota?.updatedAt ?? null,
          evidencias: contar(entre(startIndex, endIndex)),
        });
      }

      for (const r of rangos(item.periodicity, calendario)) {
        const estados = entre(r.desde, r.hasta ?? ultimoVisible);
        const mejor = estados.reduce<EstadoValidacion | null>((m, e) => (m === null || PRIORIDAD[e] > PRIORIDAD[m] ? e : m), null);
        // A range wider than the reporting period counts where it falls due.
        const cierre = r.hasta === null ? null : Math.min(r.hasta, calendario.currentIndex);
        const periodo = cierre === null ? TODO_EL_PLAN : periodoDe(p, cierre);
        modelo.entregas.push({
          act,
          rango: r.hasta === null ? `${monthLabelOf(r.desde)} → fin` : r.desde === r.hasta ? monthLabelOf(r.desde) : `${monthLabelOf(r.desde)} – ${monthLabelOf(r.hasta)}`,
          desde: r.desde,
          hasta: r.hasta,
          periodo,
          anio: cierre === null ? null : anioDe(cierre),
          estado: mejor ?? "Sin entregar",
          plazo: r.hasta === null ? "Sin fecha límite" : r.hasta < mesReal ? "Vencido" : "En plazo",
          evidencias: estados.length,
          evaluacion: cierre === null ? null : notas.get(`${item.id}::${periodo}`)?.status ?? "Sin evaluar",
        });
      }
    }

    const vigentes = new Set(p.periodos.map((x) => x.key));
    for (const e of datos.evaluaciones) {
      const item = itemsPorId.get(e.planItemId);
      if (item?.planId !== p.origen.id || vigentes.has(e.periodKey)) continue;
      modelo.fueraDeCalendario.push({ plan: p.nombre, item: item.item, periodo: e.periodKey, evaluacion: e.status, fecha: e.updatedAt });
    }

    for (const e of datos.evidencias) {
      if (e.planId !== p.origen.id) continue;
      const mes = mesDe(e.activityMonth);
      const periodo = mes === null ? SIN_MES : periodoDe(p, mes);
      const act = e.planItemId ? actividades.get(e.planItemId) ?? null : null;
      modelo.evidencias.push({
        plan: p.nombre,
        act,
        origen: e,
        periodo,
        mes: mes === null ? "" : monthKeyOf(mes),
        anio: mes === null ? null : anioDe(mes),
        estado: VALIDACION[e.validationStatus],
        validadoPor: e.validatedBy ? nombre(e.validatedBy) : "",
        evaluacion: act && vigentes.has(periodo) ? notas.get(`${act.id}::${periodo}`)?.status ?? "Sin evaluar" : null,
      });
    }
  }

  const posicion = new Map(modelo.planes.map((p, i) => [p.nombre, i]));
  modelo.evidencias.sort((a, b) =>
    posicion.get(a.plan)! - posicion.get(b.plan)!
    || orden.compare(a.act?.item ?? "", b.act?.item ?? "")
    || a.mes.localeCompare(b.mes)
    || orden.compare(a.origen.fileName, b.origen.fileName));
  modelo.periodos = [...ordenPeriodos].sort((a, b) => a[1] - b[1]).map(([k]) => k);
  return modelo;
}

function periodoDe(p: { calendario: PlanCalendar; periodos: { blockIndex: number; key: string }[] }, mes: number): string {
  const bloque = Math.floor((mes - p.calendario.originIndex) / p.calendario.blockSize);
  if (bloque < 0) return ANTES_DEL_INICIO;
  return p.periodos.find((x) => x.blockIndex === bloque)?.key ?? "Posterior al período en curso";
}

/** Evidence ranges already begun, as `getItemRanges` draws them on the web. */
function rangos(periodicidad: string, cal: PlanCalendar): { desde: number; hasta: number | null }[] {
  let ancho: number;
  try {
    ancho = getPeriodicityInterval(periodicidad);
  } catch {
    // A periodicity outside the catalogue has no calendar to owe evidence on.
    return [];
  }
  if (cal.originIndex > cal.currentIndex) return [];
  if (ancho >= 1200) return [{ desde: cal.originIndex, hasta: null }];
  const salida: { desde: number; hasta: number }[] = [];
  for (let desde = cal.originIndex; desde <= cal.currentIndex; desde += ancho) salida.push({ desde, hasta: desde + ancho - 1 });
  return salida;
}
