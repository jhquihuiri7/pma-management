"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GemeloIsla, GemeloIslaDisponible } from "@pma/types";
import { AlertTriangle, Loader2, Maximize2 } from "lucide-react";
import { apiErrorMessage, auth } from "@/lib/api-client";
import { gemelo, islaInicial, megas } from "@/lib/gemelo";

/**
 * El visor 3D va en un iframe del mismo origen (public/gemelo-visor), una página
 * por isla. Las islas ya abiertas quedan montadas y ocultas: el visor mira el
 * `hidden` de su iframe para dejar de dibujar y de consultar datos.
 */
export default function GemeloPage() {
  const [islas, setIslas] = useState<GemeloIslaDisponible[] | null>(null);
  const [error, setError] = useState("");
  const [actual, setActual] = useState<GemeloIsla | null>(null);
  const [abiertas, setAbiertas] = useState<GemeloIsla[]>([]);
  const escena = useRef<HTMLDivElement>(null);

  const cargar = useCallback(() => {
    setError("");
    gemelo.islas().then((r) => {
      setIslas(r.islas);
      setActual(islaInicial(r.islas, new URLSearchParams(window.location.search).get("isla")));
    }).catch((e) => setError(apiErrorMessage(e)));
  }, []);
  useEffect(cargar, [cargar]);

  // El iframe no puede renovar la sesión (dura 15 minutos): se renueva antes de
  // abrir cada isla. Si falla, el propio visor lo avisa al pedir los datos.
  useEffect(() => {
    if (!actual || abiertas.includes(actual)) return;
    let vigente = true;
    auth.refresh().catch(() => undefined).then(() => {
      if (vigente) setAbiertas((a) => (a.includes(actual) ? a : [...a, actual]));
    });
    return () => { vigente = false; };
  }, [actual, abiertas]);

  const elegir = (isla: GemeloIsla) => {
    setActual(isla);
    window.history.replaceState(null, "", `?isla=${isla}`);
  };

  return (
    <div className="flex h-[100dvh] min-h-[560px] flex-col">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3 bg-gradient-to-br from-teal-700 via-teal-600 to-emerald-700 px-4 py-3 sm:px-6">
        <h1 className="text-lg font-bold text-white">Gemelo Galápagos</h1>
        {islas && islas.length > 0 && (
          <div role="group" aria-label="Isla" className="flex flex-wrap gap-1">
            {islas.map((i) => (
              <button
                key={i.isla}
                type="button"
                aria-pressed={i.isla === actual}
                title={`Datos: ${megas(i.bytes)}`}
                onClick={() => elegir(i.isla)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  i.isla === actual ? "bg-white text-teal-800" : "text-white hover:bg-white/15"
                }`}
              >
                {i.nombre}
              </button>
            ))}
          </div>
        )}
        {actual && (
          <button
            type="button"
            onClick={() => void escena.current?.requestFullscreen?.().catch(() => undefined)}
            className="ml-auto hidden items-center gap-2 rounded-lg border border-white/40 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-white/15 sm:flex"
          >
            <Maximize2 className="h-4 w-4" />
            Pantalla completa
          </button>
        )}
      </header>

      <p className="flex items-start gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 sm:px-6">
        <AlertTriangle className="mt-px h-4 w-4 shrink-0" />
        <span>
          <strong className="font-semibold">Estimación sin calibrar.</strong> Las alertas del visor salen de su propio
          modelo. El nivel oficial es el de Monitoreo Hidrometeorológico (SIMAT-GAL).
        </span>
      </p>

      <div ref={escena} className="relative min-h-0 flex-1 bg-[#102d38] text-sm text-slate-200">
        {error ? (
          <div role="alert" className="absolute inset-0 grid place-content-center justify-items-center gap-4 p-6 text-center">
            <p>No se pudieron cargar las islas: {error}</p>
            <button type="button" onClick={cargar} className="h-10 rounded-lg bg-teal-600 px-4 font-medium text-white transition-colors hover:bg-teal-700">
              Reintentar
            </button>
          </div>
        ) : islas?.length === 0 ? (
          <p className="absolute inset-0 grid place-content-center p-6 text-center">
            Todavía no hay islas disponibles. Falta registrar sus datos en el servidor.
          </p>
        ) : (!actual || !abiertas.includes(actual)) && (
          <p role="status" className="absolute inset-0 flex items-center justify-center gap-2">
            <Loader2 className="h-5 w-5 animate-spin" />
            Abriendo el visor…
          </p>
        )}
        {abiertas.map((isla) => (
          <iframe
            key={isla}
            src={`/gemelo-visor/${isla}.html`}
            title={`Visor 3D de ${islas?.find((i) => i.isla === isla)?.nombre ?? isla}`}
            allow="fullscreen"
            hidden={isla !== actual}
            className="absolute inset-0 h-full w-full border-0 [&[hidden]]:hidden"
          />
        ))}
      </div>
    </div>
  );
}
