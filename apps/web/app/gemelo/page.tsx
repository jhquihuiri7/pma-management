"use client";

import { useCallback, useEffect, useState } from "react";
import type { GemeloIslaDisponible } from "@pma/types";
import { AlertTriangle, Mountain } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { apiErrorMessage } from "@/lib/api-client";
import { extension, fechaCorta, gemelo, megas, zonaUtm } from "@/lib/gemelo";

const TARJETA = "rounded-2xl border border-slate-100 bg-white p-5 shadow-xl";

export default function GemeloPage() {
  const [islas, setIslas] = useState<GemeloIslaDisponible[] | null>(null);
  const [error, setError] = useState("");

  const cargar = useCallback(() => {
    setError("");
    gemelo.islas().then((r) => setIslas(r.islas)).catch((e) => setError(apiErrorMessage(e)));
  }, []);
  useEffect(cargar, [cargar]);

  return (
    <>
      <header className="bg-gradient-to-br from-teal-700 via-teal-600 to-emerald-700 px-4 pb-24 pt-10 sm:px-8 sm:pt-12">
        <div className="mx-auto max-w-7xl">
          <div className="mb-3 flex items-center gap-2 text-teal-200">
            <Mountain className="h-6 w-6" />
            <span className="text-sm font-medium uppercase tracking-widest">Estimación sin calibrar</span>
          </div>
          <h1 className="mb-2 text-2xl font-bold text-white sm:text-3xl">Gemelo Galápagos</h1>
          <p className="max-w-2xl text-base text-teal-100">
            Lluvia, escorrentía e inundación de las islas, por cuenca y cruce de vía.
          </p>
        </div>
      </header>

      <div className="relative mx-auto -mt-16 max-w-7xl space-y-6 px-4 pb-10 sm:px-8">
        {error ? (
          <div role="alert" className={TARJETA}>
            <p className="text-sm text-slate-700">No se pudieron cargar las islas: {error}</p>
            <button
              type="button"
              onClick={cargar}
              className="mt-4 h-10 rounded-lg bg-teal-600 px-4 text-sm font-medium text-white transition-colors hover:bg-teal-700"
            >
              Reintentar
            </button>
          </div>
        ) : !islas ? (
          <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-4" aria-busy="true" aria-label="Cargando islas">
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-56 rounded-2xl" />)}
          </div>
        ) : islas.length === 0 ? (
          <div className={TARJETA}>
            <h2 className="text-base font-semibold text-slate-900">Todavía no hay islas disponibles</h2>
            <p className="mt-1 text-sm text-slate-600">Falta registrar los datos de las islas en el servidor.</p>
          </div>
        ) : (
          <ul className="grid gap-6 sm:grid-cols-2 xl:grid-cols-4">
            {islas.map((isla) => (
              <li key={isla.isla} className={TARJETA}>
                <h2 className="text-lg font-semibold text-slate-900">{isla.nombre}</h2>
                <dl className="mt-4 space-y-2 text-sm">
                  <Dato nombre="Área" valor={extension(isla.bounds)} />
                  <Dato nombre="Coordenadas" valor={zonaUtm(isla.crs)} />
                  <Dato nombre="Datos" valor={megas(isla.bytes)} />
                  <Dato nombre="Revisión" valor={isla.revision} />
                  <Dato nombre="Registrada" valor={fechaCorta(isla.registradaEn)} />
                </dl>
              </li>
            ))}
          </ul>
        )}

        <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <p>
            <strong className="font-semibold">El visor 3D todavía no está disponible aquí.</strong> Por ahora solo se
            ven los datos cargados de cada isla. El nivel de alerta oficial es el del módulo Monitoreo
            Hidrometeorológico (SIMAT-GAL).
          </p>
        </div>
      </div>
    </>
  );
}

function Dato({ nombre, valor }: { nombre: string; valor: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-slate-500">{nombre}</dt>
      <dd className="whitespace-nowrap text-right font-medium text-slate-900">{valor}</dd>
    </div>
  );
}
