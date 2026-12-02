"use client";

import { useState } from "react";
import { toast } from "sonner";
import { apiErrorMessage } from "@/lib/api-client";
import { obs, type Indicador } from "@/lib/observatorio";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const areaClass = "flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm";

export function FichaEditor({ indicador, onCerrar, onGuardado }: { indicador: Indicador; onCerrar: () => void; onGuardado: (i: Indicador) => void }) {
  const [f, setF] = useState({
    nombre: indicador.nombre, definicion: indicador.definicion, formula: indicador.formula, notasCalidad: indicador.notasCalidad,
    responsable: indicador.responsable, sentido: indicador.sentido,
    metaValor: indicador.metaValor === null ? "" : String(indicador.metaValor), metaAnio: indicador.metaAnio === null ? "" : String(indicador.metaAnio),
  });
  const [guardando, setGuardando] = useState(false);
  const guardar = async () => {
    setGuardando(true);
    try {
      const { indicador: nuevo } = await obs.editarFicha(indicador.codigo, {
        ...f,
        metaValor: f.metaValor === "" ? null : Number(f.metaValor.replace(",", ".")),
        metaAnio: f.metaAnio === "" ? null : Number(f.metaAnio),
      } as Partial<Indicador>);
      toast.success("Ficha actualizada");
      onGuardado(nuevo);
    } catch (e) {
      toast.error(apiErrorMessage(e));
    } finally {
      setGuardando(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>Ficha de {indicador.codigo}</DialogTitle></DialogHeader>
        <div className="grid gap-3">
          <div><Label>Nombre</Label><Input value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} /></div>
          <div><Label>Definición</Label><textarea className={areaClass} value={f.definicion} onChange={(e) => setF({ ...f, definicion: e.target.value })} /></div>
          <div><Label>Fórmula</Label><Input value={f.formula} onChange={(e) => setF({ ...f, formula: e.target.value })} /></div>
          <div><Label>Notas de calidad</Label><textarea className={areaClass} value={f.notasCalidad} onChange={(e) => setF({ ...f, notasCalidad: e.target.value })} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Responsable</Label><Input value={f.responsable} onChange={(e) => setF({ ...f, responsable: e.target.value })} /></div>
            <div><Label>Sentido deseado</Label>
              <select className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={f.sentido} onChange={(e) => setF({ ...f, sentido: e.target.value as Indicador["sentido"] })}>
                <option value="ascendente">Mejor si sube</option><option value="descendente">Mejor si baja</option><option value="neutro">Sin dirección</option>
              </select>
            </div>
            <div><Label>Meta (valor)</Label><Input inputMode="decimal" value={f.metaValor} onChange={(e) => setF({ ...f, metaValor: e.target.value })} /></div>
            <div><Label>Año de la meta</Label><Input inputMode="numeric" value={f.metaAnio} onChange={(e) => setF({ ...f, metaAnio: e.target.value })} /></div>
          </div>
          <p className="text-xs text-slate-500">La forma de cálculo vive en el servicio ETL; aquí se documenta la ficha y la meta.</p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onCerrar}>Cancelar</Button>
            <Button onClick={guardar} disabled={guardando}>{guardando ? "Guardando…" : "Guardar"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
