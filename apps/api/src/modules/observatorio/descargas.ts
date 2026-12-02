import type { Indicador, ValorVigente } from "./consultas.js";

/**
 * CSV de un indicador. «excel» usa punto y coma y coma decimal (lo que abre bien
 * Excel con configuración regional de Ecuador); «csv» es el estándar con coma y
 * punto decimal, para R, Python o QGIS. Siempre con BOM para que las tildes se lean.
 */
export function csvValores(ind: Indicador, valores: ValorVigente[], formato: "excel" | "csv"): string {
  const sep = formato === "excel" ? ";" : ",";
  const numero = (v: number | null) => {
    if (v === null) return "";
    const s = String(Number(v.toFixed(6)));
    return formato === "excel" ? s.replace(".", ",") : s;
  };
  const celda = (v: string) => (/[";,\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const dims = [...new Set(valores.flatMap((v) => Object.keys(v.desagregacion)))].sort();
  const enc = ["indicador", "nombre", "unidad", "territorio", "periodo_tipo", "periodo_inicio", "periodo_fin", "periodo",
    ...dims.map((d) => `desag_${d}`), "valor", "numerador", "denominador", "n_casos", "calidad", "nota", "fuente"];
  const filas = valores.map((v) => [
    ind.codigo, ind.nombre, ind.unidad, v.territorio, v.periodoTipo, v.inicio, v.fin, v.etiqueta,
    ...dims.map((d) => v.desagregacion[d] ?? ""), numero(v.valor), numero(v.numerador), numero(v.denominador),
    v.nCasos === null ? "" : String(v.nCasos), v.calidad, v.nota ?? "", v.fuente ?? "",
  ].map((x) => celda(String(x))).join(sep));
  return "﻿" + [enc.join(sep), ...filas].join("\r\n") + "\r\n";
}

export const PLANTILLA_CSV = "﻿" + [
  "indicador,territorio,periodo,valor,numerador,denominador,n_casos,desag_uso,calidad,nota",
  "AGU-01,2003,2025-01,152340,,,,,buena,Facturación total del GAD Santa Cruz",
  "AGU-01,2003,2025-01,120000,,,,Residencial,buena,",
  "ENE-01,ISL-SCR,2025-01,,1200,4800,,,buena,MWh renovables / MWh totales",
  "RES-01,2001,2025,4820,,,,,buena,Toneladas recolectadas en el año",
].join("\r\n") + "\r\n";
