"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertCircle, AlertTriangle, ArrowLeft, Download, Info } from "lucide-react";
import { apiErrorMessage } from "@/lib/api-client";
import { bytesLegibles, descargar, formatoFecha, obs, type DetalleCarga } from "@/lib/observatorio";
import { EtiquetaCalidad, EtiquetaEstado } from "@/components/observatorio/Etiquetas";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const ICONO = { error: AlertCircle, advertencia: AlertTriangle, info: Info } as const;
const COLOR = { error: "text-red-600", advertencia: "text-amber-600", info: "text-slate-400" } as const;
const ETIQUETA = { error: "Error", advertencia: "Advertencia", info: "Información" } as const;

export default function DetalleCargaPage() {
  const { id } = useParams<{ id: string }>();
  const [d, setD] = useState<DetalleCarga | null>(null);
  const [admin, setAdmin] = useState(false);
  const [accion, setAccion] = useState<"rechazar" | "retirar" | null>(null);
  const [motivo, setMotivo] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(() => obs.carga(id).then(setD).catch((e) => toast.error(apiErrorMessage(e))), [id]);
  useEffect(() => { cargar(); obs.me().then((m) => setAdmin(m.administra)).catch(() => undefined); }, [cargar]);
  useEffect(() => {
    if (!d || !["pendiente", "procesando"].includes(d.carga.estado)) return;
    const t = setInterval(cargar, 4000);
    return () => clearInterval(t);
  }, [d, cargar]);

  const ejecutar = async (a: "publicar" | "rechazar" | "retirar" | "reprocesar", m?: string) => {
    setOcupado(true);
    try {
      await obs.accion(id, a, m);
      toast.success({ publicar: "Carga publicada", rechazar: "Carga rechazada", retirar: "Carga retirada", reprocesar: "Carga enviada a la cola" }[a]);
      setAccion(null);
      setMotivo("");
      cargar();
    } catch (e) {
      toast.error(apiErrorMessage(e));
    } finally {
      setOcupado(false);
    }
  };

  if (!d) return <Skeleton className="h-96" />;
  const c = d.carga;
  const descartes = (c.resumen?.descartes ?? {}) as Record<string, number>;

  return (
    <div className="space-y-6">
      <Link href="/observatorio/cargas" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" /> Cargas
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-bold text-slate-900">{c.archivoNombre}</h1>
            <EtiquetaEstado estado={c.estado} />
          </div>
          <p className="mt-1 text-sm text-slate-600">
            {c.institucion ? `${c.institucion} · ${c.fuenteNombre}` : "Fuente no identificada"} · {bytesLegibles(c.bytes)} ·
            subido por {c.subidaPor} el {formatoFecha(c.creadaEn)}
            {c.publicadaEn && ` · publicado por ${c.publicadaPor} el ${formatoFecha(c.publicadaEn)}`}
          </p>
          {c.observacion && <p className="mt-1 text-sm text-slate-500">Observación: {c.observacion}</p>}
          {c.error && <p className="mt-2 rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-800">{c.error}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {/* El original trae microdatos sin suprimir: solo lo baja un administrador (la API lo exige). */}
          {admin && (
            <Button variant="outline" size="sm" onClick={() => descargar(`/observatorio/cargas/${c.id}/archivo`, c.archivoNombre).catch((e) => toast.error(apiErrorMessage(e)))}>
              <Download className="mr-1 h-4 w-4" /> Original
            </Button>
          )}
          {admin && c.estado === "validada" && <Button size="sm" disabled={ocupado} onClick={() => ejecutar("publicar")}>Publicar</Button>}
          {admin && ["validada", "con_errores", "pendiente"].includes(c.estado) && <Button size="sm" variant="outline" onClick={() => setAccion("rechazar")}>Rechazar</Button>}
          {admin && c.estado === "publicada" && <Button size="sm" variant="outline" onClick={() => setAccion("retirar")}>Retirar</Button>}
          {admin && ["validada", "con_errores"].includes(c.estado) && <Button size="sm" variant="ghost" disabled={ocupado} onClick={() => ejecutar("reprocesar")}>Reprocesar</Button>}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-5">
        {[
          ["Filas leídas", c.filasLeidas], ["Filas válidas (Galápagos)", c.filasValidas], ["Filas descartadas", c.filasDescartadas],
          ["Valores calculados", c.valores], ["Periodo", c.periodoDesde ? `${c.periodoDesde} → ${c.periodoHasta}` : null],
        ].map(([k, v]) => (
          <Card key={String(k)}><CardContent className="p-4">
            <p className="text-xs text-slate-500">{k}</p>
            <p className="text-lg font-semibold tabular-nums text-slate-900">{typeof v === "number" ? v.toLocaleString("es-EC") : v ?? "—"}</p>
          </CardContent></Card>
        ))}
      </div>
      {c.versionEsquema && <p className="text-xs text-slate-500">Formato reconocido: {c.versionEsquema}</p>}

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Validación y limpieza</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {d.incidencias.length === 0 && <p className="text-sm text-slate-500">Sin incidencias.</p>}
          {d.incidencias.map((i, k) => {
            const Icono = ICONO[i.severidad];
            return (
              <div key={k} className="flex gap-3 rounded-md border border-slate-100 p-3">
                <Icono className={`mt-0.5 h-4 w-4 shrink-0 ${COLOR[i.severidad]}`} aria-label={ETIQUETA[i.severidad]} />
                <div className="min-w-0 text-sm">
                  <p className="text-slate-800"><span className="font-medium">{ETIQUETA[i.severidad]}</span> · {i.mensaje}</p>
                  <p className="text-xs text-slate-500">
                    {i.regla}{i.filas ? ` · ${i.filas.toLocaleString("es-EC")} filas` : ""}
                    {i.ejemplos?.length ? ` · ejemplos: ${JSON.stringify(i.ejemplos).slice(0, 300)}` : ""}
                  </p>
                </div>
              </div>
            );
          })}
          {Object.keys(descartes).length > 0 && (
            <p className="text-xs text-slate-500">Filas apartadas por regla: {Object.entries(descartes).map(([k, v]) => `${k} (${v.toLocaleString("es-EC")})`).join(" · ")}</p>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Indicadores producidos</CardTitle></CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader><TableRow><TableHead>Indicador</TableHead><TableHead className="text-right">Valores</TableHead><TableHead>Periodo</TableHead><TableHead>Notas</TableHead></TableRow></TableHeader>
              <TableBody>
                {d.indicadores.map((i) => (
                  <TableRow key={i.indicador}>
                    <TableCell><Link className="text-indigo-700 hover:underline" href={`/observatorio/indicadores/${i.indicador}`}>{i.indicador}</Link> <span className="text-xs text-slate-500">{i.nombre}</span></TableCell>
                    <TableCell className="text-right tabular-nums">{i.valores.toLocaleString("es-EC")}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{i.desde} → {i.hasta}</TableCell>
                    <TableCell className="text-xs text-slate-500">{i.suprimidos ? `${i.suprimidos} suprimidos ` : ""}{i.baja ? `${i.baja} con pocos casos` : ""}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Muestra de totales</CardTitle></CardHeader>
          <CardContent className="max-h-[420px] overflow-auto p-0">
            <Table>
              <TableHeader><TableRow><TableHead>Indicador</TableHead><TableHead>Territorio</TableHead><TableHead>Periodo</TableHead><TableHead className="text-right">Valor</TableHead><TableHead>Calidad</TableHead></TableRow></TableHeader>
              <TableBody>
                {d.muestra.map((m, k) => (
                  <TableRow key={k}>
                    <TableCell className="text-xs">{m.indicador}</TableCell><TableCell className="text-xs">{m.territorio}</TableCell>
                    <TableCell className="text-xs">{m.etiqueta}</TableCell>
                    <TableCell className="text-right tabular-nums">{m.valor?.toLocaleString("es-EC", { maximumFractionDigits: 2 }) ?? "—"}</TableCell>
                    <TableCell><EtiquetaCalidad calidad={m.calidad} compacta /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      {accion && (
        <Dialog open onOpenChange={(o) => !o && setAccion(null)}>
          <DialogContent>
            <DialogHeader><DialogTitle>{accion === "rechazar" ? "Rechazar la carga" : "Retirar la carga publicada"}</DialogTitle></DialogHeader>
            <p className="text-sm text-slate-600">
              {accion === "retirar"
                ? "Sus valores dejan de ser vigentes; si una carga anterior cubría el mismo periodo, vuelve a mostrarse. La carga y su archivo se conservan."
                : "La carga no se publicará. El archivo original se conserva."}
            </p>
            <Input placeholder="Motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setAccion(null)}>Cancelar</Button>
              <Button disabled={ocupado || motivo.trim().length < 3} onClick={() => ejecutar(accion, motivo)}>Confirmar</Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
