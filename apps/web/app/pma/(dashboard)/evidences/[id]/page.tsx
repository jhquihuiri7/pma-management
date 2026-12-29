"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { api, apiErrorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import type { PmaEvidence } from "@/types";

/**
 * Opens an evidence file from outside the app (the links of the Excel report).
 * A direct /storage link answers 401 as soon as the 15-minute access cookie
 * expires; this page goes through the API client, which renews it first.
 */
export default function AbrirEvidenciaPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const [evidencia, setEvidencia] = useState<PmaEvidence | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelado = false;
    api
      .get<PmaEvidence>(`/pma/api/evidences/${id}`)
      .then((ev) => {
        if (cancelado) return;
        setEvidencia(ev);
        if (ev.driveUrl) window.location.replace(ev.driveUrl);
      })
      .catch((err) => {
        if (!cancelado) setError(apiErrorMessage(err, "No se pudo abrir la evidencia"));
      });
    return () => {
      cancelado = true;
    };
  }, [id, user]);

  if (error) {
    return <p role="alert" className="py-16 text-center text-sm text-red-700">{error}</p>;
  }
  return (
    <p className="py-16 text-center text-sm text-slate-500">
      {evidencia ? (
        <>
          Abriendo {evidencia.fileName}. Si no se abre o descarga,{" "}
          <a href={evidencia.driveUrl} className="font-medium text-teal-700 underline">ábralo aquí</a>.
        </>
      ) : (
        "Buscando la evidencia..."
      )}
    </p>
  );
}
