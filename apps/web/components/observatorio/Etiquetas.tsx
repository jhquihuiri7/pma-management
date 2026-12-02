"use client";

import { CALIDAD, ESTADO_CARGA, type Calidad, type EstadoCarga } from "@/lib/observatorio";

export function EtiquetaCalidad({ calidad, compacta = false }: { calidad: Calidad; compacta?: boolean }) {
  const c = CALIDAD[calidad];
  return (
    <span title={c.descripcion} className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${c.clase}`}>
      {compacta ? c.etiqueta[0] : `Calidad ${c.etiqueta.toLowerCase()}`}
    </span>
  );
}

export function EtiquetaEstado({ estado }: { estado: EstadoCarga }) {
  const e = ESTADO_CARGA[estado];
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${e.clase}`}>{e.etiqueta}</span>;
}
