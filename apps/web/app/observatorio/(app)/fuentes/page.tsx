"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ExternalLink } from "lucide-react";
import { apiErrorMessage } from "@/lib/api-client";
import { formatoFecha, obs, type EstadoFuente } from "@/lib/observatorio";
import { EtiquetaEstado } from "@/components/observatorio/Etiquetas";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export default function FuentesPage() {
  const [fuentes, setFuentes] = useState<EstadoFuente[] | null>(null);
  useEffect(() => { obs.fuentes().then((r) => setFuentes(r.fuentes)).catch((e) => toast.error(apiErrorMessage(e))); }, []);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Fuentes de datos</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Cada base institucional tiene un lector propio que reconoce su formato (y sus cambios de formato), filtra
          Galápagos sin confundir homónimos y calcula los indicadores. Aquí se ve qué tan al día está cada una.
        </p>
      </div>
      <Card>
        <CardContent className="p-0">
          {!fuentes ? <Skeleton className="m-4 h-60" /> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Institución</TableHead><TableHead>Base</TableHead><TableHead>Indicadores</TableHead>
                  <TableHead>Periodicidad</TableHead><TableHead>Datos hasta</TableHead><TableHead>Última publicación</TableHead><TableHead>Última carga</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {fuentes.map((f) => (
                  <TableRow key={f.codigo}>
                    <TableCell className="text-sm font-medium">{f.institucion}</TableCell>
                    <TableCell className="max-w-sm text-sm">
                      {f.nombre}
                      {f.url && <a href={f.url} target="_blank" rel="noreferrer" className="ml-1 inline-flex text-indigo-700"><ExternalLink className="h-3 w-3" /></a>}
                      {f.descripcion && <p className="text-xs text-slate-500">{f.descripcion}</p>}
                    </TableCell>
                    <TableCell className="text-xs">{f.indicadores.join(", ") || "Varios (plantilla)"}</TableCell>
                    <TableCell className="text-xs">{f.periodicidad}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{f.datosHasta ?? "—"}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{formatoFecha(f.ultimaPublicacion)}</TableCell>
                    <TableCell className="text-xs">{f.ultimoEstado ? <EtiquetaEstado estado={f.ultimoEstado} /> : <span className="text-slate-400">Sin cargas</span>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
