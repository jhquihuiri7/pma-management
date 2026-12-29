"use client";

import { useState } from "react";
import { toast } from "sonner";
import { FileSpreadsheet, Loader2 } from "lucide-react";
import { apiErrorMessage, checkedApiFetch } from "@/lib/api-client";
import { Button } from "@/components/ui/button";

/** Downloads the Excel report: every plan the user can see, or one with `planId`. */
export default function BotonReporteria({ planId, nombre, size }: { planId?: string; nombre?: string; size?: "sm" }) {
  const [pendiente, setPendiente] = useState(false);

  async function descargar() {
    setPendiente(true);
    try {
      const res = await checkedApiFetch(
        `/pma/api/reporteria${planId ? `?planId=${planId}` : ""}`,
        { timeoutMs: 120_000 },
        "No se pudo generar la reportería",
      );
      const url = URL.createObjectURL(await res.blob());
      const enlace = document.createElement("a");
      const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Galapagos" }).format(new Date());
      const plan = nombre?.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, "_").slice(0, 60);
      enlace.href = url;
      enlace.download = `Reporteria_PMA_${plan ? `${plan}_` : ""}${hoy}.xlsx`;
      document.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5_000);
      toast.success("Reportería descargada");
    } catch (error) {
      toast.error(apiErrorMessage(error, "No se pudo generar la reportería"));
    } finally {
      setPendiente(false);
    }
  }

  return (
    <Button
      type="button"
      size={size}
      disabled={pendiente}
      aria-busy={pendiente}
      onClick={descargar}
      title="Excel con tablero, cumplimiento, entregas, evidencias y actividades"
      className="rounded-lg border border-white/40 bg-white text-teal-700 shadow-lg hover:bg-teal-50 hover:text-teal-800"
    >
      {pendiente ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileSpreadsheet className="mr-2 h-4 w-4" />}
      {pendiente ? "Generando..." : "Descargar reportería"}
    </Button>
  );
}
