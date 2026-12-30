-- Gemelo Galápagos (gemelo): lluvia, escorrentía e inundación de las islas en 3D.
--
-- Fase 1: solo el permiso y el registro de las
-- revisiones de datos. Los archivos están en el NAS, en GEMELO/<isla>/<revision>/,
-- y los registra apps/api/src/scripts/gemelo-registrar.ts.
--
-- La tabla no referencia app_key, así que agregar el valor aquí es seguro aunque
-- el runner aplique todas las migraciones en una transacción.
ALTER TYPE "public"."app_key" ADD VALUE IF NOT EXISTS 'gemelo';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "gemelo_versiones" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "isla" text NOT NULL,
  "revision" text NOT NULL,
  "manifiesto" jsonb NOT NULL,
  "activa" boolean DEFAULT false NOT NULL,
  "registrada_por" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "registrada_en" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "gemelo_versiones_isla_revision_uq" UNIQUE ("isla", "revision"),
  CONSTRAINT "gemelo_versiones_isla_chk" CHECK ("isla" IN ('santa-cruz', 'san-cristobal', 'isabela', 'floreana'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "gemelo_versiones_activa_uq" ON "gemelo_versiones" ("isla") WHERE "activa";
