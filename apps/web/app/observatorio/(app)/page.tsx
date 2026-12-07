"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Info, Search } from "lucide-react";
import { apiErrorMessage } from "@/lib/api-client";
import {
  formatoCompacto, nombreTerritorio, obs, unidadVisible,
  type AvancePg2030, type Catalogo, type Eje, type Indicador, type Tarjeta,
} from "@/lib/observatorio";
import { Sparkline } from "@/components/observatorio/Sparkline";
import { EtiquetaCalidad } from "@/components/observatorio/Etiquetas";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

const selectClass = "flex h-10 rounded-md border border-input bg-background px-3 py-2 text-sm";

function Variacion({ ind, tarjeta }: { ind: Indicador; tarjeta: Tarjeta }) {
  const a = tarjeta.actual?.valor;
  const b = tarjeta.anterior?.valor;
  if (a === null || a === undefined || b === null || b === undefined || b === 0) return null;
  const cambio = ind.unidad === "%" ? a - b : ((a - b) / Math.abs(b)) * 100;
  const sube = cambio > 0;
  const plano = Math.abs(cambio) < 0.05;
  const mejora = ind.sentido === "neutro" || plano ? null : (ind.sentido === "ascendente") === sube;
  const Icono = plano ? ArrowRight : sube ? ArrowUpRight : ArrowDownRight;
  const colorIcono = mejora === null ? "text-slate-400" : mejora ? "text-emerald-600" : "text-red-600";
  const texto = ind.unidad === "%"
    ? `${sube ? "+" : ""}${cambio.toLocaleString("es-EC", { maximumFractionDigits: 1 })} p. p.`
    : `${sube ? "+" : ""}${cambio.toLocaleString("es-EC", { maximumFractionDigits: 1 })} %`;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-slate-600" title={`Frente a ${tarjeta.anterior?.etiqueta}`}>
      <Icono className={`h-3.5 w-3.5 ${colorIcono}`} aria-hidden="true" />
      {texto}
      <span className="text-slate-400">vs {tarjeta.anterior?.etiqueta}</span>
      {mejora !== null && <span className="sr-only">{mejora ? "(mejora)" : "(empeora)"}</span>}
    </span>
  );
}

function TarjetaIndicador({ ind, tarjeta, cat, territorio }: { ind: Indicador; tarjeta?: Tarjeta; cat: Catalogo; territorio: string }) {
  const actual = tarjeta?.actual ?? null;
  const otroTerritorio = tarjeta && tarjeta.territorio !== territorio;
  return (
    <Link href={`/observatorio/indicadores/${ind.codigo}?territorio=${tarjeta?.territorio ?? territorio}`} className="group">
      <Card className="h-full transition-shadow group-hover:shadow-md">
        <CardContent className="flex h-full flex-col gap-2 p-4">
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm font-medium leading-snug text-slate-800">{ind.nombre}</p>
            <span className="shrink-0 font-mono text-[10px] text-slate-400">{ind.codigo}</span>
          </div>
          {actual ? (
            <>
              <div className="flex items-end justify-between gap-2">
                <div>
                  <p className="text-2xl font-semibold tabular-nums text-slate-900">
                    {actual.calidad === "suprimido" ? "Suprimido" : formatoCompacto(actual.valor, ind)}
                  </p>
                  <p className="text-xs text-slate-500">
                    {unidadVisible(ind.unidad) ? `${unidadVisible(ind.unidad)} · ` : ""}
                    {tarjeta?.categoria ? `${tarjeta.categoria} · ` : ""}{actual.etiqueta}
                  </p>
                </div>
                <Sparkline valores={tarjeta!.serie.map((s) => s.valor)} />
              </div>
              <div className="mt-auto flex flex-wrap items-center gap-2">
                <Variacion ind={ind} tarjeta={tarjeta!} />
                {actual.calidad !== "buena" && <EtiquetaCalidad calidad={actual.calidad} />}
                {otroTerritorio && (
                  <span className="text-[11px] text-slate-500" title="No hay dato a este nivel territorial">
                    Dato de {nombreTerritorio(cat, tarjeta!.territorio)}
                  </span>
                )}
              </div>
            </>
          ) : (
            <p className="mt-auto text-xs text-slate-400">
              Sin datos publicados {ind.fase > 1 ? `· fase ${ind.fase}` : ""}
            </p>
          )}
        </CardContent>
      </Card>
    </Link>
  );
}

function TarjetaPg2030({ avance }: { avance: AvancePg2030 | null }) {
  return (
    <Link href="/observatorio/indicadores/GOB-06" className="group">
      <Card className="h-full transition-shadow group-hover:shadow-md">
        <CardContent className="flex h-full flex-col gap-2 p-4">
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm font-medium text-slate-800">Avance del Plan Galápagos 2030</p>
            <span className="font-mono text-[10px] text-slate-400">GOB-06</span>
          </div>
          {avance?.valor !== null && avance?.valor !== undefined ? (
            <>
              <p className="text-2xl font-semibold tabular-nums text-slate-900">
                {avance.valor.toLocaleString("es-EC", { maximumFractionDigits: 1 })} %
              </p>
              <p className="text-xs text-slate-500">Avance físico promedio · {avance.anio} T{avance.trimestre} · en vivo desde PG2030</p>
            </>
          ) : (
            <p className="mt-auto text-xs text-slate-400">El módulo PG2030 aún no tiene avance reportado para el corte vigente.</p>
          )}
        </CardContent>
      </Card>
    </Link>
  );
}

export default function ObservatorioPanel() {
  const [cat, setCat] = useState<Catalogo | null>(null);
  const [territorio, setTerritorio] = useState("20");
  const [eje, setEje] = useState<Eje>("territorio");
  const [busqueda, setBusqueda] = useState("");
  const [tarjetas, setTarjetas] = useState<Map<string, Tarjeta> | null>(null);
  const [pg2030, setPg2030] = useState<AvancePg2030 | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [soloConDatos, setSoloConDatos] = useState(false);

  useEffect(() => {
    obs.catalogo().then(setCat).catch((e) => setError(apiErrorMessage(e)));
  }, []);

  useEffect(() => {
    setTarjetas(null);
    obs.panel(territorio)
      .then((r) => {
        setTarjetas(new Map(r.tarjetas.map((t) => [t.indicador, t])));
        setPg2030(r.pg2030);
      })
      .catch((e) => setError(apiErrorMessage(e)));
  }, [territorio]);

  const opcionesTerritorio = useMemo(() => {
    if (!cat) return [];
    const t = cat.territorios.filter((x) => ["provincia", "canton", "parroquia", "isla"].includes(x.nivel));
    return t.map((x) => ({
      codigo: x.codigo,
      etiqueta: x.nivel === "provincia" ? `Provincia de ${x.nombre}` : x.nivel === "canton" ? `Cantón ${x.nombre}` :
        x.nivel === "parroquia" ? `   ${x.nombre} (parroquia)` : `${x.nombre}`,
      grupo: x.nivel,
    }));
  }, [cat]);

  const q = busqueda.trim().toLowerCase();
  const tematicas = (cat?.tematicas ?? []).filter((t) => (q ? true : t.eje === eje));
  const conDatos = tarjetas ? Array.from(tarjetas.values()).filter((t) => t.actual).length : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Observatorio Territorial de Galápagos</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">
            Indicadores oficiales de las instituciones, estandarizados y validados por la DGTAR. Cada cifra muestra su
            periodo y su calidad; haga clic para ver la ficha, la serie, el mapa y la descarga.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="territorio">Territorio</label>
          <select id="territorio" className={selectClass} value={territorio} onChange={(e) => setTerritorio(e.target.value)}>
            <optgroup label="Provincia y cantones">
              {opcionesTerritorio.filter((o) => o.grupo === "provincia" || o.grupo === "canton").map((o) => (
                <option key={o.codigo} value={o.codigo}>{o.etiqueta}</option>
              ))}
            </optgroup>
            <optgroup label="Parroquias">
              {opcionesTerritorio.filter((o) => o.grupo === "parroquia").map((o) => (
                <option key={o.codigo} value={o.codigo}>{o.etiqueta.trim()}</option>
              ))}
            </optgroup>
            <optgroup label="Islas">
              {opcionesTerritorio.filter((o) => o.grupo === "isla").map((o) => (
                <option key={o.codigo} value={o.codigo}>{o.etiqueta}</option>
              ))}
            </optgroup>
          </select>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <Input className="w-64 pl-9" placeholder="Buscar indicador…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
          </div>
        </div>
      </div>

      {error && <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1" role="tablist" aria-label="Eje">
          {(cat?.ejes ?? []).map((e) => (
            <button
              key={e.codigo}
              role="tab"
              aria-selected={eje === e.codigo && !q}
              onClick={() => { setEje(e.codigo); setBusqueda(""); }}
              className={`rounded-md px-4 py-1.5 text-sm font-medium ${eje === e.codigo && !q ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}
            >
              {e.nombre}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-4 text-xs text-slate-500">
          {tarjetas && <span>{conDatos} indicadores con datos para {nombreTerritorio(cat, territorio)}</span>}
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" checked={soloConDatos} onChange={(e) => setSoloConDatos(e.target.checked)} />
            Solo con datos
          </label>
        </div>
      </div>

      {!cat || !tarjetas ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-36" />)}
        </div>
      ) : (
        tematicas.map((tem) => {
          const inds = cat.indicadores
            .filter((i) => i.tematica === tem.codigo && i.tipo === "principal")
            .filter((i) => !q || i.nombre.toLowerCase().includes(q) || i.codigo.toLowerCase().includes(q))
            .filter((i) => !soloConDatos || tarjetas.get(i.codigo)?.actual || i.codigo === "GOB-06");
          if (!inds.length) return null;
          return (
            <section key={tem.codigo} className="space-y-3">
              <div className="flex items-baseline gap-3">
                <h2 className="text-lg font-semibold text-slate-900">{tem.nombre}</h2>
                <p className="text-xs text-slate-500">{tem.descripcion}</p>
              </div>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                {inds.map((ind) =>
                  ind.codigo === "GOB-06"
                    ? <TarjetaPg2030 key={ind.codigo} avance={pg2030} />
                    : <TarjetaIndicador key={ind.codigo} ind={ind} tarjeta={tarjetas.get(ind.codigo)} cat={cat} territorio={territorio} />,
                )}
              </div>
            </section>
          );
        })
      )}

      <p className="flex items-start gap-2 text-xs text-slate-500">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        Las flechas comparan con el periodo anterior del mismo tipo; el color de la flecha indica si el cambio va en la
        dirección deseada para el indicador (verde) o en la contraria (rojo). Los valores con menos de 5 casos en
        indicadores sensibles se suprimen.
      </p>
    </div>
  );
}
