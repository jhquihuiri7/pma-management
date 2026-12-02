"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Download, Pencil } from "lucide-react";
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { apiErrorMessage } from "@/lib/api-client";
import {
  CALIDAD, NOMBRE_PERIODO, SERIES, descargar, formatoValor, nombreTerritorio, obs, unidadVisible,
  type AvancePg2030, type Catalogo, type Disponibilidad, type Fuente, type Indicador, type PeriodoTipo, type Valor,
} from "@/lib/observatorio";
import { EtiquetaCalidad } from "@/components/observatorio/Etiquetas";
import { MapaCantones } from "@/components/observatorio/MapaCantones";
import { FichaEditor } from "@/components/observatorio/FichaEditor";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const selectClass = "flex h-9 rounded-md border border-input bg-background px-3 py-1 text-sm";
const MAX_SERIES = 8;

interface Datos { indicador: Indicador; disponibilidad: Disponibilidad; fuentes: Fuente[]; pg2030: AvancePg2030 | null }

function TooltipSerie({ active, payload, label, ind }: { active?: boolean; payload?: Array<{ name: string; value: number | null; color: string }>; label?: string; ind: Indicador }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs shadow-sm">
      <p className="mb-1 font-medium text-slate-800">{label}</p>
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-2 text-slate-700">
          <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
          <span>{p.name}</span>
          <span className="ml-auto font-medium tabular-nums">{formatoValor(p.value, ind)}</span>
        </p>
      ))}
    </div>
  );
}

export default function IndicadorPage() {
  const { codigo } = useParams<{ codigo: string }>();
  const params = useSearchParams();
  const [cat, setCat] = useState<Catalogo | null>(null);
  const [datos, setDatos] = useState<Datos | null>(null);
  const [admin, setAdmin] = useState(false);
  const [editando, setEditando] = useState(false);
  const [periodoTipo, setPeriodoTipo] = useState<PeriodoTipo | null>(null);
  const [territorios, setTerritorios] = useState<string[]>([]);
  const [dimension, setDimension] = useState<string>("");
  const [valores, setValores] = useState<Valor[] | null>(null);
  const [corte, setCorte] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    obs.catalogo().then(setCat).catch(() => undefined);
    obs.me().then((m) => setAdmin(m.administra)).catch(() => undefined);
    obs.indicador(codigo)
      .then((d) => {
        setDatos(d);
        const tipos = d.disponibilidad.periodos;
        // Por defecto, el tipo de periodo con datos más recientes (anual antes que mensual si empatan).
        const masReciente = [...tipos].sort((a, b) => b.hasta.localeCompare(a.hasta))[0];
        setPeriodoTipo(tipos.find((t) => t.tipo === "anio" && t.hasta >= (masReciente?.hasta ?? "")) ? "anio" : masReciente?.tipo ?? null);
        const pedido = params.get("territorio");
        const disp = d.disponibilidad.territorios;
        const inicial = pedido && disp.includes(pedido) ? [pedido] : disp.includes("20") ? ["20"] : disp.slice(0, 1);
        // Si hay cantones, compararlos de entrada.
        const cantones = ["2001", "2002", "2003"].filter((c) => disp.includes(c));
        setTerritorios(inicial[0] === "20" && cantones.length ? ["20", ...cantones] : inicial);
      })
      .catch((e) => setError(apiErrorMessage(e)));
  }, [codigo, params]);

  useEffect(() => {
    if (!periodoTipo || !territorios.length) return;
    setValores(null);
    obs.valores(codigo, { territorios, periodoTipo, clave: dimension ? "*" : "" })
      .then((r) => setValores(dimension ? r.valores.filter((v) => v.clave === "" || Object.keys(v.desagregacion).join() === dimension) : r.valores))
      .catch((e) => setError(apiErrorMessage(e)));
  }, [codigo, periodoTipo, territorios, dimension]);

  const ind = datos?.indicador;
  const fmt = (v: number | null) => (ind ? formatoValor(v, ind) : String(v));

  // Series: un territorio por línea; con desagregación, una categoría por línea (un territorio).
  const { filas, nombres } = useMemo(() => {
    if (!valores) return { filas: [], nombres: [] as string[] };
    const porPeriodo = new Map<string, Record<string, number | string | null>>();
    const nombres: string[] = [];
    for (const v of valores) {
      if (dimension && v.clave === "") continue;
      if (dimension && v.territorio !== territorios[0]) continue;
      const serie = dimension ? Object.values(v.desagregacion)[0] : nombreTerritorio(cat, v.territorio);
      if (!nombres.includes(serie)) nombres.push(serie);
      const fila = porPeriodo.get(v.inicio) ?? { inicio: v.inicio, etiqueta: v.etiqueta };
      fila[serie] = v.valor;
      porPeriodo.set(v.inicio, fila);
    }
    const filas = Array.from(porPeriodo.values()).sort((a, b) => String(a.inicio).localeCompare(String(b.inicio)));
    return { filas, nombres: nombres.slice(0, MAX_SERIES) };
  }, [valores, dimension, territorios, cat]);

  const periodos = filas.map((f) => String(f.inicio));
  const corteActivo = corte && periodos.includes(corte) ? corte : periodos.at(-1) ?? "";
  const [mapa, setMapa] = useState<Array<Valor & { nivel: string; territorioNombre: string }>>([]);
  useEffect(() => {
    if (!periodoTipo || !corteActivo) return;
    obs.corte(codigo, periodoTipo, corteActivo).then((r) => setMapa(r.valores)).catch(() => setMapa([]));
  }, [codigo, periodoTipo, corteActivo]);

  if (error) return <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>;
  if (!datos || !ind) return <Skeleton className="h-96" />;

  const disp = datos.disponibilidad;
  const tematica = cat?.tematicas.find((t) => t.codigo === ind.tematica);
  const territoriosDisp = (cat?.territorios ?? []).filter((t) => disp.territorios.includes(t.codigo));
  const valoresMapa = Object.fromEntries(mapa.filter((m) => m.nivel === "canton").map((m) => [m.territorio, m.valor]));
  const puntosMapa = mapa.filter((m) => ["estacion", "puerto", "isla"].includes(m.nivel)).flatMap((m) => {
    const t = cat?.territorios.find((x) => x.codigo === m.territorio);
    const padre = t?.lat === null ? cat?.territorios.find((x) => x.codigo === t?.padre) : t;
    return t && padre && padre.lat !== null && padre.lon !== null
      ? [{ codigo: m.territorio, nombre: m.territorioNombre, lat: padre.lat, lon: padre.lon, valor: m.valor, texto: fmt(m.valor) }]
      : [];
  });
  const unSoloPeriodo = filas.length <= 1;

  return (
    <div className="space-y-6">
      <Link href="/observatorio" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" /> Panel
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-3xl">
          <p className="text-xs uppercase tracking-wide text-slate-500">{tematica?.nombre} · {ind.codigo}</p>
          <h1 className="text-2xl font-bold text-slate-900">{ind.nombre}</h1>
          <p className="mt-1 text-sm text-slate-600">{ind.definicion}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => descargar(`/observatorio/indicadores/${ind.codigo}/descarga?formato=excel`, `${ind.codigo}.csv`).catch((e) => toast.error(apiErrorMessage(e)))}>
            <Download className="mr-1 h-4 w-4" /> CSV para Excel
          </Button>
          <Button variant="outline" size="sm" onClick={() => descargar(`/observatorio/indicadores/${ind.codigo}/descarga?formato=csv`, `${ind.codigo}_estandar.csv`).catch((e) => toast.error(apiErrorMessage(e)))}>
            <Download className="mr-1 h-4 w-4" /> CSV estándar
          </Button>
          {admin && (
            <Button size="sm" onClick={() => setEditando(true)}><Pencil className="mr-1 h-4 w-4" /> Editar ficha</Button>
          )}
        </div>
      </div>

      {ind.codigo === "GOB-06" && (
        <Card><CardContent className="p-4 text-sm text-slate-700">
          {datos.pg2030?.valor !== null && datos.pg2030?.valor !== undefined
            ? <>Avance físico promedio del Plan Galápagos 2030 en el corte {datos.pg2030.anio} T{datos.pg2030.trimestre}: <strong>{datos.pg2030.valor.toLocaleString("es-EC", { maximumFractionDigits: 1 })} %</strong>. Se calcula en vivo desde el módulo PG2030.</>
            : "El módulo PG2030 aún no tiene avance reportado para el corte vigente."}
        </CardContent></Card>
      )}

      {disp.periodos.length === 0 ? (
        <Card><CardContent className="p-6 text-sm text-slate-600">
          Este indicador aún no tiene datos publicados. {ind.fase > 1 && `Está previsto para la fase ${ind.fase}.`} Fuente esperada: {ind.fuenteTexto}.
          {" "}Si la institución entrega el dato, súbalo en <Link className="text-indigo-700 underline" href="/observatorio/cargas">Cargas</Link> con la plantilla estándar.
        </CardContent></Card>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3">
            <label className="text-xs text-slate-600">Periodicidad
              <select className={selectClass} value={periodoTipo ?? ""} onChange={(e) => setPeriodoTipo(e.target.value as PeriodoTipo)}>
                {disp.periodos.map((p) => <option key={p.tipo} value={p.tipo}>{NOMBRE_PERIODO[p.tipo]} ({p.desde.slice(0, 4)}–{p.hasta.slice(0, 4)})</option>)}
              </select>
            </label>
            {disp.desagregaciones.length > 0 && (
              <label className="text-xs text-slate-600">Desagregar por
                <select className={selectClass} value={dimension} onChange={(e) => { setDimension(e.target.value); if (e.target.value) setTerritorios((t) => t.slice(0, 1)); }}>
                  <option value="">Sin desagregar (total)</option>
                  {disp.desagregaciones.map((d) => <option key={d.dimension} value={d.dimension}>{d.dimension.replace(/_/g, " ")}</option>)}
                </select>
              </label>
            )}
            <div className="flex flex-wrap items-center gap-1 text-xs">
              <span className="mr-1 text-slate-600">Territorios:</span>
              {territoriosDisp.map((t) => {
                const activo = territorios.includes(t.codigo);
                return (
                  <button key={t.codigo}
                    onClick={() => setTerritorios((cur) => dimension ? [t.codigo] : activo ? (cur.length > 1 ? cur.filter((c) => c !== t.codigo) : cur) : [...cur, t.codigo].slice(-MAX_SERIES))}
                    className={`rounded-full border px-2.5 py-1 ${activo ? "border-indigo-300 bg-indigo-50 text-indigo-800" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}>
                    {t.nombre}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-6 xl:grid-cols-5">
            <Card className="xl:col-span-3">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">
                  {dimension ? `${nombreTerritorio(cat, territorios[0])} por ${dimension.replace(/_/g, " ")}` : "Evolución"}
                  {unidadVisible(ind.unidad) && <span className="ml-2 text-xs font-normal text-slate-500">({ind.unidad})</span>}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {!valores ? <Skeleton className="h-72" /> : filas.length === 0 ? (
                  <p className="py-16 text-center text-sm text-slate-500">Sin valores para esta combinación.</p>
                ) : (
                  <ResponsiveContainer width="100%" height={320}>
                    {unSoloPeriodo ? (
                      <BarChart data={nombres.map((n) => ({ nombre: n, valor: filas[0][n] as number | null }))} margin={{ top: 8, right: 16, left: 8, bottom: 8 }}>
                        <CartesianGrid vertical={false} stroke="#eeeeee" />
                        <XAxis dataKey="nombre" tick={{ fontSize: 11, fill: "#666666" }} interval={0} />
                        <YAxis tick={{ fontSize: 11, fill: "#666666" }} tickFormatter={(v) => fmt(v)} width={80} />
                        <Tooltip formatter={(v) => fmt(v as number)} cursor={{ fill: "#f5f5f5" }} />
                        <Bar dataKey="valor" name={String(filas[0].etiqueta)} fill={SERIES[0]} radius={[4, 4, 0, 0]} maxBarSize={48} />
                      </BarChart>
                    ) : (
                      <LineChart data={filas} margin={{ top: 8, right: 16, left: 8, bottom: 8 }}>
                        <CartesianGrid vertical={false} stroke="#eeeeee" />
                        <XAxis dataKey="etiqueta" tick={{ fontSize: 11, fill: "#666666" }} minTickGap={24} />
                        <YAxis tick={{ fontSize: 11, fill: "#666666" }} tickFormatter={(v) => fmt(v)} width={80} />
                        <Tooltip content={<TooltipSerie ind={ind} />} />
                        {nombres.length > 1 && <Legend wrapperStyle={{ fontSize: 12, color: "#666666" }} />}
                        {nombres.map((n, i) => (
                          <Line key={n} type="monotone" dataKey={n} stroke={SERIES[i % SERIES.length]} strokeWidth={2}
                            dot={filas.length <= 24 ? { r: 3, strokeWidth: 2, stroke: "#ffffff" } : false} activeDot={{ r: 5 }} connectNulls={false} />
                        ))}
                      </LineChart>
                    )}
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            <Card className="xl:col-span-2">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-base">Mapa</CardTitle>
                <select className={selectClass} value={corteActivo} onChange={(e) => setCorte(e.target.value)}>
                  {filas.map((f) => <option key={String(f.inicio)} value={String(f.inicio)}>{String(f.etiqueta)}</option>)}
                </select>
              </CardHeader>
              <CardContent>
                {Object.keys(valoresMapa).length === 0 && puntosMapa.length === 0 ? (
                  <p className="py-16 text-center text-sm text-slate-500">Este indicador no se publica por cantón para el periodo elegido.</p>
                ) : (
                  <MapaCantones valores={valoresMapa} puntos={puntosMapa} formato={fmt} />
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}

      <div className="grid gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <CardHeader className="pb-2"><CardTitle className="text-base">Valores</CardTitle></CardHeader>
          <CardContent className="max-h-[420px] overflow-auto p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Periodo</TableHead><TableHead>Territorio</TableHead>
                  {dimension && <TableHead>{dimension.replace(/_/g, " ")}</TableHead>}
                  <TableHead className="text-right">Valor</TableHead><TableHead className="text-right">Num. / den.</TableHead>
                  <TableHead>Calidad</TableHead><TableHead>Nota</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(valores ?? []).slice().reverse().slice(0, 500).map((v) => (
                  <TableRow key={`${v.territorio}-${v.inicio}-${v.clave}`}>
                    <TableCell className="whitespace-nowrap">{v.etiqueta}</TableCell>
                    <TableCell>{nombreTerritorio(cat, v.territorio)}</TableCell>
                    {dimension && <TableCell>{Object.values(v.desagregacion)[0] ?? "Total"}</TableCell>}
                    <TableCell className="text-right tabular-nums">{v.calidad === "suprimido" ? "—" : fmt(v.valor)}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums text-slate-500">
                      {v.numerador !== null && v.denominador !== null ? `${v.numerador.toLocaleString("es-EC")} / ${v.denominador.toLocaleString("es-EC", { maximumFractionDigits: 0 })}` : ""}
                    </TableCell>
                    <TableCell><EtiquetaCalidad calidad={v.calidad} compacta /></TableCell>
                    <TableCell className="max-w-xs truncate text-xs text-slate-500" title={v.nota ?? ""}>{v.nota}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader className="pb-2"><CardTitle className="text-base">Ficha del indicador</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <dl className="grid grid-cols-3 gap-x-3 gap-y-2">
              <dt className="text-slate-500">Fórmula</dt><dd className="col-span-2">{ind.formula || "—"}</dd>
              <dt className="text-slate-500">Unidad</dt><dd className="col-span-2">{ind.unidad}</dd>
              <dt className="text-slate-500">Periodicidad</dt><dd className="col-span-2">{ind.periodicidad}</dd>
              <dt className="text-slate-500">Nivel mínimo</dt><dd className="col-span-2">{ind.nivelMinimo}</dd>
              <dt className="text-slate-500">Sentido</dt><dd className="col-span-2">{ind.sentido === "ascendente" ? "Mejor si sube" : ind.sentido === "descendente" ? "Mejor si baja" : "Sin dirección deseada"}</dd>
              <dt className="text-slate-500">Fuente</dt><dd className="col-span-2">{ind.fuenteTexto}</dd>
              <dt className="text-slate-500">ODS</dt><dd className="col-span-2">{ind.ods.length ? ind.ods.map((o) => `ODS ${o}`).join(", ") : "—"}</dd>
              <dt className="text-slate-500">Plan Galápagos 2030</dt><dd className="col-span-2">{ind.politicasPg2030.length ? ind.politicasPg2030.join(", ") : "—"}</dd>
              <dt className="text-slate-500">Fase</dt><dd className="col-span-2">{ind.fase}{ind.sensible ? " · indicador sensible (supresión de celdas pequeñas)" : ""}</dd>
              {ind.metaValor !== null && (<><dt className="text-slate-500">Meta</dt><dd className="col-span-2">{fmt(ind.metaValor)} al {ind.metaAnio}</dd></>)}
              {ind.responsable && (<><dt className="text-slate-500">Responsable</dt><dd className="col-span-2">{ind.responsable}</dd></>)}
            </dl>
            {ind.notasCalidad && <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900">{ind.notasCalidad}</p>}
            {datos.fuentes.length > 0 && (
              <div>
                <p className="mb-1 text-xs font-medium text-slate-500">Bases que alimentan el indicador</p>
                <ul className="list-disc space-y-0.5 pl-5 text-xs text-slate-600">
                  {datos.fuentes.map((f) => <li key={f.codigo}>{f.institucion}: {f.nombre} ({f.periodicidad})</li>)}
                </ul>
              </div>
            )}
            <div className="flex flex-wrap gap-1">
              {Object.entries(CALIDAD).map(([k, c]) => <span key={k} title={c.descripcion} className={`rounded-full border px-2 py-0.5 text-[11px] ${c.clase}`}>{c.etiqueta}: {c.descripcion}</span>)}
            </div>
          </CardContent>
        </Card>
      </div>

      {editando && <FichaEditor indicador={ind} onCerrar={() => setEditando(false)} onGuardado={(i) => { setDatos({ ...datos, indicador: i }); setEditando(false); }} />}
    </div>
  );
}
