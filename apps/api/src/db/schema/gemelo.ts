import { sql } from "drizzle-orm";
import { boolean, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { GemeloManifiesto } from "../../modules/gemelo/manifiesto.js";
import { users } from "./shared.js";

/**
 * Revisiones de los datos del gemelo (migration 0054). Los archivos están en el
 * NAS, en GEMELO/<isla>/<revision>/, y no cambian nunca: corregir los datos es
 * registrar otra revisión. Hay a lo sumo una activa por isla.
 */
export const gemeloVersiones = pgTable(
  "gemelo_versiones",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    isla: text("isla").notNull(),
    revision: text("revision").notNull(),
    manifiesto: jsonb("manifiesto").$type<GemeloManifiesto>().notNull(),
    activa: boolean("activa").notNull().default(false),
    registradaPor: uuid("registrada_por").references(() => users.id, { onDelete: "set null" }),
    registradaEn: timestamp("registrada_en", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    islaRevision: unique("gemelo_versiones_isla_revision_uq").on(t.isla, t.revision),
    unaActiva: uniqueIndex("gemelo_versiones_activa_uq").on(t.isla).where(sql`${t.activa}`),
  }),
);
