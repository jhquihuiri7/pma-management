-- Rollback of 0050_observatorio_module.sql and 0051_observatorio_catalogo.sql —
-- Observatorio Territorial de Galápagos.
--
-- NOT run by the migration runner. Rolling the images back is enough: the
-- tables and the 'observatorio' value in app_key are inert once the api no
-- longer references them. Use this only if they must actually disappear.
-- Every load and value is destroyed; dump them first if they matter:
--
--   docker exec pma-postgres pg_dump -U postgres -d pma_db -t 'obs_*' > observatorio.sql
--
-- The original files stay on the NAS under observatorio/cargas/.
-- Run it inside a single transaction.
DROP VIEW IF EXISTS "obs_valores_vigentes";
DROP TABLE IF EXISTS "obs_valores";
DROP TABLE IF EXISTS "obs_incidencias";
DROP TABLE IF EXISTS "obs_cargas";
DROP TABLE IF EXISTS "obs_indicador_pg2030";
DROP TABLE IF EXISTS "obs_indicadores";
DROP TABLE IF EXISTS "obs_tematicas";
DROP TABLE IF EXISTS "obs_fuentes";
DROP TABLE IF EXISTS "obs_equivalencias";
DROP TABLE IF EXISTS "obs_territorios";

-- PostgreSQL cannot drop one enum value directly. Recreate app_key without
-- 'observatorio' after deleting the grants that reference it. Keep this list in
-- sync with schema/enums.ts: it is a literal snapshot.
DELETE FROM "user_apps" WHERE "app_key" = 'observatorio';
ALTER TYPE "public"."app_key" RENAME TO "app_key_with_observatorio";
CREATE TYPE "public"."app_key" AS ENUM ('pma', 'rgdp', 'geo', 'previene', 'pg2030', 'plan_familiar', 'riesgos', 'protocolo_limpieza', 'simat', 'coe_reporte');
ALTER TABLE "user_apps" ALTER COLUMN "app_key" TYPE "public"."app_key"
  USING "app_key"::text::"public"."app_key";
DROP TYPE "public"."app_key_with_observatorio";

DELETE FROM drizzle.__drizzle_migrations WHERE created_at IN (1793277601000, 1793277602000);
