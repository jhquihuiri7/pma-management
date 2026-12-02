"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Download, RefreshCw, UploadCloud } from "lucide-react";
import { apiErrorMessage } from "@/lib/api-client";
import { bytesLegibles, descargar, ESTADO_CARGA, formatoFecha, obs, type Carga, type EstadoCarga, type Fuente } from "@/lib/observatorio";
import { EtiquetaEstado } from "@/components/observatorio/Etiquetas";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const selectClass = "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm";

export default function CargasPage() {
  const [cargas, setCargas] = useState<Carga[] | null>(null);
  const [fuentes, setFuentes] = useState<Fuente[]>([]);
  const [estado, setEstado] = useState<EstadoCarga | "">("");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [fuente, setFuente] = useState("");
  const [observacion, setObservacion] = useState("");
  const [subiendo, setSubiendo] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const cargar = useCallback(() => {
    obs.cargas(estado || undefined).then((r) => setCargas(r.cargas)).catch((e) => toast.error(apiErrorMessage(e)));
  }, [estado]);

  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => {
    obs.catalogo().then((c) => setFuentes(c.fuentes.filter((f) => !["obs_derivados", "sigtar_pg2030"].includes(f.codigo)))).catch(() => undefined);
  }, []);
  // Mientras haya cargas en cola o procesándose, refrescar cada 5 s.
  useEffect(() => {
    if (!cargas?.some((c) => c.estado === "pendiente" || c.estado === "procesando")) return;
    const t = setInterval(cargar, 5000);
    return () => clearInterval(t);
  }, [cargas, cargar]);

  const subir = async () => {
    if (!archivo) return;
    setSubiendo(true);
    try {
      await obs.subir(archivo, fuente || null, observacion);
      toast.success("Archivo recibido: se validará en unos segundos.");
      setArchivo(null);
      setObservacion("");
      if (input.current) input.current.value = "";
      cargar();
    } catch (e) {
      toast.error(apiErrorMessage(e));
    } finally {
      setSubiendo(false);
    }
  };

  const institucion = new Map(fuentes.map((f) => [f.institucion, [] as Fuente[]]));
  fuentes.forEach((f) => institucion.get(f.institucion)!.push(f));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Cargas y validación</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Suba el archivo tal como lo entrega la institución (CSV, Excel u ODS). El sistema reconoce la fuente, lo limpia,
          valida y calcula los indicadores; un administrador revisa las incidencias y lo publica. El original queda
          guardado sin cambios.
        </p>
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><UploadCloud className="h-4 w-4" /> Nueva carga</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-4">
          <div className="md:col-span-2">
            <Label htmlFor="archivo">Archivo</Label>
            <Input id="archivo" ref={input} type="file" accept=".csv,.txt,.xlsx,.xls,.xlsm,.ods" onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />
            {archivo && <p className="mt-1 text-xs text-slate-500">{archivo.name} · {bytesLegibles(archivo.size)}</p>}
          </div>
          <div>
            <Label htmlFor="fuente">Fuente</Label>
            <select id="fuente" className={selectClass} value={fuente} onChange={(e) => setFuente(e.target.value)}>
              <option value="">Detectar por el nombre del archivo</option>
              {Array.from(institucion.entries()).map(([inst, fs]) => (
                <optgroup key={inst} label={inst}>
                  {fs.map((f) => <option key={f.codigo} value={f.codigo}>{f.nombre}</option>)}
                </optgroup>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="obs">Observación (opcional)</Label>
            <Input id="obs" value={observacion} onChange={(e) => setObservacion(e.target.value)} placeholder="p. ej. corte enviado por oficio" />
          </div>
          <div className="flex flex-wrap items-center gap-3 md:col-span-4">
            <Button onClick={subir} disabled={!archivo || subiendo}>{subiendo ? "Subiendo…" : "Subir y validar"}</Button>
            <Button variant="outline" onClick={() => descargar("/observatorio/plantilla", "plantilla_observatorio.csv").catch((e) => toast.error(apiErrorMessage(e)))}>
              <Download className="mr-1 h-4 w-4" /> Plantilla estándar
            </Button>
            <p className="text-xs text-slate-500">Use la plantilla para datos que no tienen un formato institucional propio (GAD, Elecgalápagos, SNGR…).</p>
          </div>
        </CardContent>
      </Card>

      <div className="flex items-center justify-between">
        <select className="flex h-9 rounded-md border border-input bg-background px-3 text-sm" value={estado} onChange={(e) => setEstado(e.target.value as EstadoCarga | "")}>
          <option value="">Todos los estados</option>
          {Object.entries(ESTADO_CARGA).map(([k, v]) => <option key={k} value={k}>{v.etiqueta}</option>)}
        </select>
        <Button variant="ghost" size="sm" onClick={cargar}><RefreshCw className="mr-1 h-4 w-4" /> Actualizar</Button>
      </div>

      <Card>
        <CardContent className="p-0">
          {!cargas ? <Skeleton className="m-4 h-40" /> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Archivo</TableHead><TableHead>Fuente</TableHead><TableHead>Estado</TableHead>
                  <TableHead>Periodo</TableHead><TableHead className="text-right">Filas válidas</TableHead>
                  <TableHead className="text-right">Valores</TableHead><TableHead>Incidencias</TableHead><TableHead>Subida</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {cargas.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="max-w-xs truncate"><Link className="text-indigo-700 hover:underline" href={`/observatorio/cargas/${c.id}`} title={c.archivoNombre}>{c.archivoNombre}</Link></TableCell>
                    <TableCell className="text-xs text-slate-600">{c.institucion ? `${c.institucion} · ${c.fuenteNombre}` : "Sin identificar"}</TableCell>
                    <TableCell><EtiquetaEstado estado={c.estado} /></TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{c.periodoDesde ? `${c.periodoDesde} → ${c.periodoHasta}` : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{c.filasValidas?.toLocaleString("es-EC") ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{c.valores?.toLocaleString("es-EC") ?? "—"}</TableCell>
                    <TableCell className="text-xs">
                      {c.errores > 0 && <span className="mr-2 text-red-700">{c.errores} error{c.errores > 1 ? "es" : ""}</span>}
                      {c.advertencias > 0 && <span className="text-amber-700">{c.advertencias} advertencia{c.advertencias > 1 ? "s" : ""}</span>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-slate-500">{formatoFecha(c.creadaEn)} · {c.subidaPor}</TableCell>
                  </TableRow>
                ))}
                {cargas.length === 0 && <TableRow><TableCell colSpan={8} className="py-10 text-center text-sm text-slate-500">No hay cargas.</TableCell></TableRow>}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
