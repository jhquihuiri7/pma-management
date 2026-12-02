"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { apiErrorMessage } from "@/lib/api-client";
import { obs, type Catalogo } from "@/lib/observatorio";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export default function CatalogoPage() {
  const [cat, setCat] = useState<Catalogo | null>(null);
  const [q, setQ] = useState("");
  const [fase, setFase] = useState("");
  const [auxiliares, setAuxiliares] = useState(false);
  useEffect(() => { obs.catalogo().then(setCat).catch((e) => toast.error(apiErrorMessage(e))); }, []);
  if (!cat) return <Skeleton className="h-96" />;
  const t = q.trim().toLowerCase();
  const inds = cat.indicadores
    .filter((i) => auxiliares || i.tipo === "principal")
    .filter((i) => !fase || String(i.fase) === fase)
    .filter((i) => !t || `${i.codigo} ${i.nombre} ${i.fuenteTexto}`.toLowerCase().includes(t));
  const conDatos = cat.indicadores.filter((i) => i.tipo === "principal" && i.cobertura).length;
  const principales = cat.indicadores.filter((i) => i.tipo === "principal").length;
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Catálogo de indicadores</h1>
        <p className="mt-1 text-sm text-slate-600">
          {principales} indicadores en tres ejes de la DGTAR, vinculados al Plan Galápagos 2030 y a los ODS. {conDatos} tienen datos publicados.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Input className="w-72" placeholder="Buscar por código, nombre o fuente" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="flex h-10 rounded-md border border-input bg-background px-3 text-sm" value={fase} onChange={(e) => setFase(e.target.value)}>
          <option value="">Todas las fases</option><option value="1">Fase 1</option><option value="2">Fase 2</option><option value="3">Fase 3</option>
        </select>
        <label className="inline-flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={auxiliares} onChange={(e) => setAuxiliares(e.target.checked)} /> Mostrar auxiliares (conteos para tasas)
        </label>
      </div>
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Código</TableHead><TableHead>Indicador</TableHead><TableHead>Temática</TableHead><TableHead>Unidad</TableHead>
                <TableHead>Nivel</TableHead><TableHead>Fuente</TableHead><TableHead>PG2030</TableHead><TableHead>Fase</TableHead><TableHead>Datos</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {inds.map((i) => (
                <TableRow key={i.codigo}>
                  <TableCell className="font-mono text-xs">{i.codigo}</TableCell>
                  <TableCell><Link className="text-indigo-700 hover:underline" href={`/observatorio/indicadores/${i.codigo}`}>{i.nombre}</Link></TableCell>
                  <TableCell className="text-xs">{cat.tematicas.find((x) => x.codigo === i.tematica)?.nombre}</TableCell>
                  <TableCell className="text-xs">{i.unidad}</TableCell>
                  <TableCell className="text-xs">{i.nivelMinimo}</TableCell>
                  <TableCell className="max-w-xs text-xs text-slate-600">{i.fuenteTexto}</TableCell>
                  <TableCell className="text-xs">{i.politicasPg2030.join(", ")}</TableCell>
                  <TableCell className="text-xs">{i.fase}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs">{i.cobertura ? `${i.cobertura.desde.slice(0, 4)}–${i.cobertura.hasta.slice(0, 4)}` : i.codigo === "GOB-06" ? "En vivo" : <span className="text-slate-400">Sin datos</span>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
