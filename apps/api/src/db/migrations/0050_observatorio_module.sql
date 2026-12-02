-- Observatorio Territorial de Galápagos (observatorio).
--
-- Indicadores territoriales para la toma de decisiones de la DGTAR. Los datos
-- llegan como archivos de las instituciones (SRI, INEC, MINEDUC, DPNG, ABG,
-- CGREG...), los procesa el servicio services/observatorio-etl (Python) y un
-- administrador publica cada carga después de revisar sus incidencias.
--
-- Modelo: un catálogo (territorios, temáticas, indicadores con su ficha) y una
-- sola tabla de valores en formato largo. Cada valor pertenece a una carga; la
-- vista obs_valores_vigentes muestra, para cada clave, el valor de la carga
-- publicada más reciente, así que una corrección nunca borra la anterior.
--
-- La semilla del catálogo está en 0051_observatorio_catalogo.sql. Las tablas
-- del módulo no referencian app_key, así que agregar el valor aquí es seguro
-- aunque el runner aplique todas las migraciones en una transacción.
ALTER TYPE "public"."app_key" ADD VALUE IF NOT EXISTS 'observatorio';
--> statement-breakpoint
-- Territorios: país, provincia, cantones y parroquias con su código DPA del
-- INEC (texto, con el cero a la izquierda), más niveles propios para las
-- fuentes que no usan DPA: islas (ISL-*), estaciones (EST-*) y puertos (PTO-*).
CREATE TABLE IF NOT EXISTS "obs_territorios" (
  "codigo" text PRIMARY KEY NOT NULL,
  "nivel" text NOT NULL,
  "nombre" text NOT NULL,
  "padre" text REFERENCES "obs_territorios"("codigo") ON DELETE RESTRICT,
  "dpa" boolean DEFAULT false NOT NULL,
  "lat" double precision,
  "lon" double precision,
  "orden" integer DEFAULT 0 NOT NULL,
  CONSTRAINT "obs_territorios_nivel_chk" CHECK ("nivel" IN ('pais', 'provincia', 'canton', 'parroquia', 'isla', 'estacion', 'puerto'))
);
--> statement-breakpoint
-- Cómo cada fuente nombra un territorio: códigos del SRI (42003), capitanías
-- (CAPAYO), puertos del DPNG (Baltra) o nombres escritos de varias formas.
-- `codigo_origen` se guarda normalizado: mayúsculas, sin tildes, sin dobles espacios.
CREATE TABLE IF NOT EXISTS "obs_equivalencias" (
  "tipo" text NOT NULL,
  "codigo_origen" text NOT NULL,
  "territorio_codigo" text NOT NULL REFERENCES "obs_territorios"("codigo") ON DELETE CASCADE,
  "nota" text,
  CONSTRAINT "obs_equivalencias_pk" PRIMARY KEY ("tipo", "codigo_origen")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "obs_fuentes" (
  "codigo" text PRIMARY KEY NOT NULL,
  "institucion" text NOT NULL,
  "nombre" text NOT NULL,
  "descripcion" text DEFAULT '' NOT NULL,
  "url" text,
  "periodicidad" text DEFAULT '' NOT NULL,
  "patron_archivo" text DEFAULT '' NOT NULL,
  "indicadores" text[] DEFAULT '{}'::text[] NOT NULL,
  "activa" boolean DEFAULT true NOT NULL,
  "orden" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "obs_tematicas" (
  "codigo" text PRIMARY KEY NOT NULL,
  "eje" text NOT NULL,
  "nombre" text NOT NULL,
  "descripcion" text DEFAULT '' NOT NULL,
  "orden" integer NOT NULL,
  CONSTRAINT "obs_tematicas_eje_chk" CHECK ("eje" IN ('territorio', 'ambiente', 'riesgos'))
);
--> statement-breakpoint
-- La ficha del indicador. `tipo` = 'auxiliar' son conteos que solo alimentan
-- tasas (nacimientos, defunciones, camas): no salen en el panel, sí en descargas.
-- `sensible` = las celdas de 1 a 4 casos se suprimen al desagregar.
CREATE TABLE IF NOT EXISTS "obs_indicadores" (
  "codigo" text PRIMARY KEY NOT NULL,
  "tematica_codigo" text NOT NULL REFERENCES "obs_tematicas"("codigo") ON DELETE RESTRICT,
  "nombre" text NOT NULL,
  "definicion" text DEFAULT '' NOT NULL,
  "formula" text DEFAULT '' NOT NULL,
  "unidad" text NOT NULL,
  "decimales" smallint DEFAULT 0 NOT NULL,
  "sentido" text DEFAULT 'neutro' NOT NULL,
  "agregacion" text DEFAULT 'suma' NOT NULL,
  "periodicidad" text NOT NULL,
  "nivel_minimo" text NOT NULL,
  "fuente_texto" text DEFAULT '' NOT NULL,
  "ods" text[] DEFAULT '{}'::text[] NOT NULL,
  "fase" smallint NOT NULL,
  "tipo" text DEFAULT 'principal' NOT NULL,
  "sensible" boolean DEFAULT false NOT NULL,
  "notas_calidad" text DEFAULT '' NOT NULL,
  "meta_valor" numeric(20, 6),
  "meta_anio" integer,
  "responsable" text DEFAULT '' NOT NULL,
  "orden" integer DEFAULT 0 NOT NULL,
  "actualizado_por" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "obs_indicadores_sentido_chk" CHECK ("sentido" IN ('ascendente', 'descendente', 'neutro')),
  CONSTRAINT "obs_indicadores_agregacion_chk" CHECK ("agregacion" IN ('suma', 'promedio', 'ninguna')),
  CONSTRAINT "obs_indicadores_fase_chk" CHECK ("fase" BETWEEN 1 AND 3),
  CONSTRAINT "obs_indicadores_tipo_chk" CHECK ("tipo" IN ('principal', 'auxiliar')),
  CONSTRAINT "obs_indicadores_decimales_chk" CHECK ("decimales" BETWEEN 0 AND 6)
);
--> statement-breakpoint
-- Vínculo con el Plan Galápagos 2030 por código de política (G1 a N3).
CREATE TABLE IF NOT EXISTS "obs_indicador_pg2030" (
  "indicador_codigo" text NOT NULL REFERENCES "obs_indicadores"("codigo") ON DELETE CASCADE,
  "politica_codigo" text NOT NULL REFERENCES "pg2030_politicas"("codigo") ON DELETE RESTRICT,
  CONSTRAINT "obs_indicador_pg2030_pk" PRIMARY KEY ("indicador_codigo", "politica_codigo")
);
--> statement-breakpoint
-- Un archivo recibido. El original se guarda en el NAS y nunca se modifica.
-- Ciclo: pendiente → procesando → validada | con_errores → publicada | rechazada.
-- Un administrador puede retirar una carga publicada ('retirada'): sus valores
-- dejan de ser vigentes, pero la carga y su bitácora se conservan.
CREATE TABLE IF NOT EXISTS "obs_cargas" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "fuente_codigo" text REFERENCES "obs_fuentes"("codigo") ON DELETE RESTRICT,
  "archivo_nombre" text NOT NULL,
  "archivo_ruta" text NOT NULL,
  "sha256" text NOT NULL,
  "bytes" bigint NOT NULL,
  "estado" text DEFAULT 'pendiente' NOT NULL,
  "version_esquema" text,
  "periodo_desde" date,
  "periodo_hasta" date,
  "filas_leidas" integer,
  "filas_validas" integer,
  "filas_descartadas" integer,
  "valores" integer,
  "resumen" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "error" text,
  "intentos" integer DEFAULT 0 NOT NULL,
  "bloqueada_en" timestamp with time zone,
  "procesada_en" timestamp with time zone,
  "subida_por" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "subida_por_nombre" text DEFAULT '' NOT NULL,
  "publicada_por" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "publicada_por_nombre" text,
  "publicada_en" timestamp with time zone,
  "retirada_en" timestamp with time zone,
  "observacion" text,
  "creada_en" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "obs_cargas_estado_chk" CHECK ("estado" IN ('pendiente', 'procesando', 'validada', 'con_errores', 'publicada', 'rechazada', 'retirada')),
  CONSTRAINT "obs_cargas_sha_chk" CHECK ("sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "obs_cargas_publicada_chk" CHECK ("estado" NOT IN ('publicada', 'retirada') OR "publicada_en" IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "obs_cargas_estado_idx" ON "obs_cargas" ("estado", "creada_en");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "obs_cargas_fuente_idx" ON "obs_cargas" ("fuente_codigo", "creada_en" DESC);
--> statement-breakpoint
-- Lo que la validación encontró en una carga. `error` impide publicar.
CREATE TABLE IF NOT EXISTS "obs_incidencias" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "carga_id" uuid NOT NULL REFERENCES "obs_cargas"("id") ON DELETE CASCADE,
  "severidad" text NOT NULL,
  "regla" text NOT NULL,
  "mensaje" text NOT NULL,
  "filas" integer DEFAULT 0 NOT NULL,
  "ejemplos" jsonb DEFAULT '[]'::jsonb NOT NULL,
  CONSTRAINT "obs_incidencias_severidad_chk" CHECK ("severidad" IN ('error', 'advertencia', 'info'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "obs_incidencias_carga_idx" ON "obs_incidencias" ("carga_id");
--> statement-breakpoint
-- Los datos. `desagregacion` es un objeto plano de texto ({"sexo":"M"}); `{}`
-- es el total. `clave` lo repite ordenado para la unicidad y los cruces.
-- `calidad`: buena | aceptable (denominador aproximado, año incompleto) |
-- baja (pocos casos) | suprimido (1 a 4 casos en un indicador sensible: valor nulo).
CREATE TABLE IF NOT EXISTS "obs_valores" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "carga_id" uuid NOT NULL REFERENCES "obs_cargas"("id") ON DELETE CASCADE,
  "indicador_codigo" text NOT NULL REFERENCES "obs_indicadores"("codigo") ON DELETE CASCADE,
  "territorio_codigo" text NOT NULL REFERENCES "obs_territorios"("codigo") ON DELETE RESTRICT,
  "periodo_tipo" text NOT NULL,
  "periodo_inicio" date NOT NULL,
  "periodo_fin" date NOT NULL,
  "periodo_etiqueta" text NOT NULL,
  "desagregacion" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "clave" text DEFAULT '' NOT NULL,
  "valor" numeric(24, 6),
  "numerador" numeric(24, 6),
  "denominador" numeric(24, 6),
  "n_casos" integer,
  "calidad" text DEFAULT 'buena' NOT NULL,
  "nota" text,
  CONSTRAINT "obs_valores_periodo_chk" CHECK ("periodo_tipo" IN ('dia', 'mes', 'trimestre', 'semestre', 'anio', 'anio_lectivo', 'censo', 'corte')),
  CONSTRAINT "obs_valores_rango_chk" CHECK ("periodo_fin" >= "periodo_inicio"),
  CONSTRAINT "obs_valores_calidad_chk" CHECK ("calidad" IN ('buena', 'aceptable', 'baja', 'suprimido')),
  CONSTRAINT "obs_valores_suprimido_chk" CHECK ("calidad" <> 'suprimido' OR "valor" IS NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "obs_valores_unico_idx"
  ON "obs_valores" ("carga_id", "indicador_codigo", "territorio_codigo", "periodo_tipo", "periodo_inicio", "periodo_fin", "clave");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "obs_valores_serie_idx"
  ON "obs_valores" ("indicador_codigo", "territorio_codigo", "periodo_inicio");
--> statement-breakpoint
-- El valor vigente de cada clave: el de la carga publicada más reciente. Un
-- valor 'aceptable' (p. ej. un mes que el archivo cubre a medias) nunca tapa a
-- uno completo de otra carga, aunque sea más nuevo.
CREATE OR REPLACE VIEW "obs_valores_vigentes" AS
SELECT DISTINCT ON (v."indicador_codigo", v."territorio_codigo", v."periodo_tipo", v."periodo_inicio", v."periodo_fin", v."clave")
  v."id", v."carga_id", v."indicador_codigo", v."territorio_codigo", v."periodo_tipo",
  v."periodo_inicio", v."periodo_fin", v."periodo_etiqueta", v."desagregacion", v."clave",
  v."valor", v."numerador", v."denominador", v."n_casos", v."calidad", v."nota",
  c."fuente_codigo", c."publicada_en"
FROM "obs_valores" v
JOIN "obs_cargas" c ON c."id" = v."carga_id"
WHERE c."estado" = 'publicada'
ORDER BY v."indicador_codigo", v."territorio_codigo", v."periodo_tipo", v."periodo_inicio", v."periodo_fin", v."clave",
  CASE WHEN v."calidad" = 'aceptable' THEN 1 ELSE 0 END, c."publicada_en" DESC, v."id" DESC;
