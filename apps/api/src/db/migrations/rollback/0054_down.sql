-- Rollback of 0054_gemelo_module.sql — Gemelo Galápagos.
--
-- NOT run by the migration runner. Rolling the images back is enough: the
-- table and the 'gemelo' value in app_key are inert once the api no longer
-- references them. Use this only if they must actually disappear. The data
-- files stay on the NAS under GEMELO/ and can be registered again.
--
-- Run it inside a single transaction.
DROP TABLE IF EXISTS "gemelo_versiones";

-- PostgreSQL cannot drop one enum value directly. Recreate app_key without
-- 'gemelo' after deleting the grants that reference it. Keep this list in
-- sync with schema/enums.ts: it is a literal snapshot.
DELETE FROM "user_apps" WHERE "app_key" = 'gemelo';
ALTER TYPE "public"."app_key" RENAME TO "app_key_with_gemelo";
CREATE TYPE "public"."app_key" AS ENUM ('pma', 'rgdp', 'geo', 'previene', 'pg2030', 'plan_familiar', 'riesgos', 'protocolo_limpieza', 'simat', 'coe_reporte', 'observatorio');
ALTER TABLE "user_apps" ALTER COLUMN "app_key" TYPE "public"."app_key"
  USING "app_key"::text::"public"."app_key";
DROP TYPE "public"."app_key_with_gemelo";

DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1793277605000;
