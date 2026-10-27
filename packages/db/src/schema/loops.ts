import { boolean, integer, jsonb, pgEnum, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { members } from "./people.js";

export const loopHomeEnum = pgEnum("loop_home", ["starter", "catalog", "personal"]);

export const loops = pgTable("loops", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  home: loopHomeEnum("home").notNull(),
  /** Personal Loops only. */
  ownerId: uuid("owner_id").references(() => members.id),
  /** Starter Loops only, set by an Admin. */
  hidden: boolean("hidden").notNull().default(false),
  copiedFromVersionId: uuid("copied_from_version_id"),
  latestVersion: integer("latest_version").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Every save makes one; versions are never edited. Runs pin one. */
export const loopVersions = pgTable(
  "loop_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    loopId: uuid("loop_id")
      .notNull()
      .references(() => loops.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    definition: jsonb("definition").$type<Record<string, unknown>>().notNull(),
    /** Null for versions one-loop ships (Starter Loops). */
    savedBy: uuid("saved_by").references(() => members.id),
    savedAt: timestamp("saved_at", { withTimezone: true }).notNull().defaultNow(),
    note: text("note"),
  },
  (t) => [unique("loop_versions_loop_version").on(t.loopId, t.version)],
);
