/**
 * Observatorio Territorial de Galápagos — tipos, llamadas y formato.
 * El backend vive en /observatorio (apps/api/src/routes/observatorio).
 */
import { api, apiFetch, apiErrorFromResponse } from "@/lib/api-client";

export type PeriodoTipo = "dia" | "mes" | "trimestre" | "semestre" | "anio" | "anio_lectivo" | "censo" | "corte";
export type Calidad = "buena" | "aceptable" | "baja" | "suprimido";
export type Eje = "territorio" | "ambiente" | "riesgos";

export interface Tematica { codigo: string; eje: Eje; nombre: string; descripcion: string; orden: number }
export interface Territorio { codigo: string; nivel: string; nombre: string; padre: string | null; dpa: boolean; lat: number | null; lon: number | null; orden: number }
export interface Fuente { codigo: string; institucion: string; nombre: string; descripcion: string; url: string | null; periodicidad: string; indicadores: string[] }

export interface Indicador {
  codigo: string;
  tematica: string;
  nombre: string;
  definicion: string;
  formula: string;
  unidad: string;
  decimales: number;
  sentido: "ascendente" | "descendente" | "neutro";
  agregacion: "suma" | "promedio" | "ninguna";
  periodicidad: string;
  nivelMinimo: string;
  fuenteTexto: string;
  ods: string[];
  fase: number;
  tipo: "principal" | "auxiliar";
  sensible: boolean;
  notasCalidad: string;
  metaValor: number | null;
  metaAnio: number | null;
  responsable: string;
  orden: number;
  politicasPg2030: string[];
  actualizadoEn: string;
  cobertura?: { valores: number; desde: string; hasta: string; actualizado: string | null } | null;
}

export interface Valor {
  indicador: string;
  territorio: string;
  periodoTipo: PeriodoTipo;
  inicio: string;
  fin: string;
  etiqueta: string;
  desagregacion: Record<string, string>;
  clave: string;
  valor: number | null;
  numerador: number | null;
  denominador: number | null;
  nCasos: number | null;
  calidad: Calidad;
  nota: string | null;
  fuente: string | null;
  cargaId: string;
}

export interface Catalogo {
  ejes: Array<{ codigo: Eje; nombre: string }>;
  tematicas: Tematica[];
  indicadores: Indicador[];
  territorios: Territorio[];
  fuentes: Fuente[];
}

export interface Tarjeta {
  indicador: string;
  territorio: string;
  periodoTipo: PeriodoTipo | null;
  actual: Valor | null;
  anterior: Valor | null;
  serie: Array<{ etiqueta: string; inicio: string; valor: number | null; calidad: Calidad }>;
  /** Indicador que solo se publica desagregado: la categoría que muestra la tarjeta. */
  categoria?: string | null;
}

export interface AvancePg2030 { indicador: "GOB-06"; valor: number | null; semaforo: string | null; anio: number | null; trimestre: number | null; estadoCorte: string | null }

export interface Disponibilidad {
  periodos: Array<{ tipo: PeriodoTipo; valores: number; desde: string; hasta: string }>;
  territorios: string[];
  desagregaciones: Array<{ dimension: string; categorias: string[] }>;
}

export type EstadoCarga = "pendiente" | "procesando" | "validada" | "con_errores" | "publicada" | "rechazada" | "retirada";

export interface Carga {
  id: string;
  fuente: string | null;
  fuenteNombre: string | null;
  institucion: string | null;
  archivoNombre: string;
  bytes: number;
  estado: EstadoCarga;
  versionEsquema: string | null;
  periodoDesde: string | null;
  periodoHasta: string | null;
  filasLeidas: number | null;
  filasValidas: number | null;
  filasDescartadas: number | null;
  valores: number | null;
  errores: number;
  advertencias: number;
  resumen: Record<string, unknown>;
  error: string | null;
  intentos: number;
  procesadaEn: string | null;
  subidaPor: string;
  publicadaPor: string | null;
  publicadaEn: string | null;
  retiradaEn: string | null;
  observacion: string | null;
  creadaEn: string;
}

export interface Incidencia { severidad: "error" | "advertencia" | "info"; regla: string; mensaje: string; filas: number; ejemplos: unknown[] }

export interface DetalleCarga {
  carga: Carga;
  incidencias: Incidencia[];
  indicadores: Array<{ indicador: string; nombre: string; valores: number; suprimidos: number; baja: number; desde: string; hasta: string }>;
  muestra: Array<{ indicador: string; territorio: string; etiqueta: string; valor: number | null; calidad: Calidad; nota: string | null }>;
}

export interface EstadoFuente extends Fuente {
  activa: boolean;
  cargas: number;
  ultimoEstado: EstadoCarga | null;
  ultimaCarga: string | null;
  ultimaPublicacion: string | null;
  datosHasta: string | null;
}

export const obs = {
  me: () => api.get<{ rol: string; administra: boolean }>("/observatorio/me"),
  catalogo: () => api.get<Catalogo>("/observatorio/catalogo"),
  panel: (territorio: string) =>
    api.get<{ territorio: string; tarjetas: Tarjeta[]; pg2030: AvancePg2030 | null }>(`/observatorio/panel?territorio=${encodeURIComponent(territorio)}`),
  indicador: (codigo: string) =>
    api.get<{ indicador: Indicador; disponibilidad: Disponibilidad; fuentes: Fuente[]; pg2030: AvancePg2030 | null }>(`/observatorio/indicadores/${codigo}`),
  valores: (codigo: string, q: { territorios?: string[]; periodoTipo?: PeriodoTipo; clave?: string }) => {
    const p = new URLSearchParams();
    if (q.territorios?.length) p.set("territorios", q.territorios.join(","));
    if (q.periodoTipo) p.set("periodoTipo", q.periodoTipo);
    if (q.clave !== undefined) p.set("clave", q.clave);
    return api.get<{ valores: Valor[] }>(`/observatorio/indicadores/${codigo}/valores?${p.toString()}`);
  },
  corte: (codigo: string, periodoTipo: PeriodoTipo, inicio: string, clave = "") =>
    api.get<{ valores: Array<Valor & { nivel: string; territorioNombre: string }> }>(
      `/observatorio/indicadores/${codigo}/corte?periodoTipo=${periodoTipo}&inicio=${inicio}&clave=${encodeURIComponent(clave)}`),
  editarFicha: (codigo: string, cambios: Partial<Indicador>) =>
    api.patch<{ indicador: Indicador }>(`/observatorio/indicadores/${codigo}`, cambios),
  fuentes: () => api.get<{ fuentes: EstadoFuente[] }>("/observatorio/fuentes"),
  cargas: (estado?: EstadoCarga) => api.get<{ cargas: Carga[] }>(`/observatorio/cargas${estado ? `?estado=${estado}` : ""}`),
  carga: (id: string) => api.get<DetalleCarga>(`/observatorio/cargas/${id}`),
  subir: (archivo: File, fuente: string | null, observacion: string) => {
    const form = new FormData();
    if (fuente) form.append("fuente", fuente);
    if (observacion) form.append("observacion", observacion);
    form.append("archivo", archivo);
    return api.upload<{ carga: Carga }>("/observatorio/cargas", form, { timeoutMs: 0 });
  },
  accion: (id: string, accion: "publicar" | "rechazar" | "retirar" | "reprocesar", motivo?: string) =>
    api.post<{ carga: Carga }>(`/observatorio/cargas/${id}/${accion}`, motivo ? { motivo } : {}),
};

/** Descarga un archivo autenticado (CSV de un indicador, original de una carga). */
export async function descargar(ruta: string, nombre: string): Promise<void> {
  const res = await apiFetch(ruta, { method: "GET" });
  if (!res.ok) throw await apiErrorFromResponse(res);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ── formato ──
const UNIDADES_PORCENTAJE = new Set(["%"]);

export function formatoValor(v: number | null | undefined, ind: Pick<Indicador, "unidad" | "decimales">): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  const dec = Math.abs(v) >= 1000 && ind.decimales > 0 && !UNIDADES_PORCENTAJE.has(ind.unidad) ? 0 : ind.decimales;
  const n = v.toLocaleString("es-EC", { minimumFractionDigits: dec, maximumFractionDigits: dec });
  if (ind.unidad === "%") return `${n} %`;
  if (ind.unidad === "USD") return `$ ${n}`;
  return n;
}

export function formatoCompacto(v: number | null, ind: Pick<Indicador, "unidad" | "decimales">): string {
  if (v === null) return "—";
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toLocaleString("es-EC", { maximumFractionDigits: 1 })} M${ind.unidad === "USD" ? " USD" : ""}`;
  return formatoValor(v, ind);
}

export function unidadVisible(unidad: string): string | null {
  return unidad === "%" || unidad === "USD" ? null : unidad;
}

export const NOMBRE_PERIODO: Record<PeriodoTipo, string> = {
  dia: "Diario", mes: "Mensual", trimestre: "Trimestral", semestre: "Semestral", anio: "Anual",
  anio_lectivo: "Año lectivo", censo: "Censal", corte: "Corte",
};

export const CALIDAD: Record<Calidad, { etiqueta: string; descripcion: string; clase: string }> = {
  buena: { etiqueta: "Buena", descripcion: "Dato completo de la fuente oficial.", clase: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  aceptable: { etiqueta: "Aceptable", descripcion: "Periodo incompleto, denominador aproximado o muestra pequeña: úsese con cautela.", clase: "bg-amber-50 text-amber-800 border-amber-200" },
  baja: { etiqueta: "Baja", descripcion: "Calculado con pocos casos (menos de 20).", clase: "bg-orange-50 text-orange-800 border-orange-200" },
  suprimido: { etiqueta: "Suprimido", descripcion: "Menos de 5 casos: no se publica para proteger a las personas.", clase: "bg-slate-100 text-slate-600 border-slate-200" },
};

export const ESTADO_CARGA: Record<EstadoCarga, { etiqueta: string; clase: string }> = {
  pendiente: { etiqueta: "En cola", clase: "bg-slate-100 text-slate-700 border-slate-200" },
  procesando: { etiqueta: "Procesando", clase: "bg-sky-50 text-sky-800 border-sky-200" },
  validada: { etiqueta: "Validada", clase: "bg-indigo-50 text-indigo-800 border-indigo-200" },
  con_errores: { etiqueta: "Con errores", clase: "bg-red-50 text-red-800 border-red-200" },
  publicada: { etiqueta: "Publicada", clase: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  rechazada: { etiqueta: "Rechazada", clase: "bg-slate-100 text-slate-500 border-slate-200" },
  retirada: { etiqueta: "Retirada", clase: "bg-slate-100 text-slate-500 border-slate-200" },
};

/** Paleta categórica validada (orden fijo, nunca rotado) y rampa secuencial azul. */
export const SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
export const RAMPA_AZUL = ["#84b9f3", "#519ced", "#257de0", "#1b64be", "#0f4a96"];

export function nombreTerritorio(cat: Catalogo | null, codigo: string): string {
  return cat?.territorios.find((t) => t.codigo === codigo)?.nombre ?? codigo;
}

export function formatoFecha(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString("es-EC", { day: "2-digit", month: "short", year: "numeric" });
}

export function bytesLegibles(b: number): string {
  if (b >= 1 << 20) return `${(b / (1 << 20)).toFixed(1)} MB`;
  if (b >= 1 << 10) return `${(b / (1 << 10)).toFixed(0)} KB`;
  return `${b} B`;
}
