-- Revierte 0053: quita el umbral de inundación de los criterios. El texto de
-- respaldo, la versión y el autor de los 11 criterios quedan como en 0053
-- (restaurar el respaldo de la base si hace falta el estado exacto).
ALTER TABLE "simat_criterios" DROP CONSTRAINT IF EXISTS "simat_criterios_inundacion_chk";
ALTER TABLE "simat_criterios" DROP COLUMN IF EXISTS "inundacion_ventana_min";
ALTER TABLE "simat_criterios" DROP COLUMN IF EXISTS "inundacion_mm";
UPDATE "simat_criterios"
SET "respaldo" = substr("respaldo", length('Inundación: 60 mm acumulados en 2 h o menos llevan a Respuesta (07/12/2026). ') + 1)
WHERE "respaldo" LIKE 'Inundación: 60 mm acumulados en 2 h o menos llevan a Respuesta (07/12/2026). %';
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1793277604000;
