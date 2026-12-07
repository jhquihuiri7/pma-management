-- SIMAT-GAL · umbral de inundación por lluvia acumulada (2026-12-07).
-- Decisión del usuario: «lluvia acumulada de 60 mm en 2 horas o menos ya
-- generaría inundaciones». Se suma a la escala por intensidad (vigilancia ≥ 5,
-- preparación ≥ 15 y respuesta ≥ 25 mm/h en 60 min), que no cambia: si la
-- lluvia acumulada en los últimos 120 min alcanza 60 mm, el sector pasa a
-- Respuesta con el aviso de inundaciones probables. Se aplica a los 11
-- sectores (Isabela, Floreana y Baltra siguen sin evaluarse: no tienen
-- estación de lluvia). Una ventana móvil de 2 h cubre «2 horas o menos»: si
-- caen 60 mm en menos tiempo, el acumulado de 2 h también llega a 60.
ALTER TABLE "simat_criterios"
  ADD COLUMN IF NOT EXISTS "inundacion_mm" double precision,
  ADD COLUMN IF NOT EXISTS "inundacion_ventana_min" integer;
--> statement-breakpoint
ALTER TABLE "simat_criterios" DROP CONSTRAINT IF EXISTS "simat_criterios_inundacion_chk";
--> statement-breakpoint
ALTER TABLE "simat_criterios" ADD CONSTRAINT "simat_criterios_inundacion_chk" CHECK (
  ("inundacion_mm" IS NULL AND "inundacion_ventana_min" IS NULL)
  OR ("inundacion_mm" > 0 AND "inundacion_ventana_min" > 0)
);
--> statement-breakpoint
UPDATE "simat_criterios"
SET "inundacion_mm" = 60,
    "inundacion_ventana_min" = 120,
    "respaldo" = left('Inundación: 60 mm acumulados en 2 h o menos llevan a Respuesta (07/12/2026). ' || "respaldo", 500),
    "version" = "version" + 1,
    "actualizado_por" = NULL,
    "actualizado_por_nombre" = 'Umbral de inundación · 07/12/2026',
    "actualizado_en" = now()
WHERE "inundacion_mm" IS NULL;
