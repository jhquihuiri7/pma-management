"use client";

/** Línea de tendencia mínima (SVG) para las tarjetas del panel: sin ejes, último punto marcado. */
export function Sparkline({ valores, color = "#257de0", ancho = 120, alto = 32 }: { valores: Array<number | null>; color?: string; ancho?: number; alto?: number }) {
  const pts = valores.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v !== null);
  if (pts.length < 2) return <div style={{ width: ancho, height: alto }} />;
  const min = Math.min(...pts.map((p) => p.v));
  const max = Math.max(...pts.map((p) => p.v));
  const rango = max - min || 1;
  const x = (i: number) => 3 + (i / Math.max(valores.length - 1, 1)) * (ancho - 6);
  const y = (v: number) => alto - 4 - ((v - min) / rango) * (alto - 8);
  const d = pts.map((p, k) => `${k ? "L" : "M"}${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const ult = pts[pts.length - 1];
  return (
    <svg width={ancho} height={alto} aria-hidden="true">
      <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(ult.i)} cy={y(ult.v)} r={3} fill={color} stroke="#ffffff" strokeWidth={2} />
    </svg>
  );
}
