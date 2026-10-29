import { jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { loops } from "./loops.js";
import { members } from "./people.js";

export interface EnvironmentDefinition {
  composeRepositoryId: string;
  composePath: string;
  /** The Admin-pinned ref the compose file is read from: never a Run's checkout. */
  composeRef: string;
  /** The Repositories it builds services from, each at a directory and a Baseline ref. */
  repositories: Array<{ repositoryId: string; dir: string; baseline: string }>;
  portCount: number;
  healthCheck: { cmd: string; timeoutSec: number };
  maxHoldMinutes: number;
  needsYes: boolean;
}

/** A shared Environment: a Compose project one-loop runs on the host (ADR 0011). */
export const environments = pgTable("environments", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  definition: jsonb("definition").$type<EnvironmentDefinition>().notNull(),
  /** Edits while it's held apply at the next reset to Baseline. */
  pendingDefinition: jsonb("pending_definition").$type<EnvironmentDefinition>(),
  /** baseline, deploying, leased, being repaired, maintenance, failed. */
  state: text("state").notNull().default("deploying"),
  lastLog: text("last_log").notNull().default(""),
  lastError: text("last_error"),
  deployedAt: timestamp("deployed_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => members.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** The Catalog Loops that may deploy to an Environment, all their versions. */
export const environmentLoops = pgTable(
  "environment_loops",
  {
    environmentId: uuid("environment_id")
      .notNull()
      .references(() => environments.id, { onDelete: "cascade" }),
    loopId: uuid("loop_id")
      .notNull()
      .references(() => loops.id),
  },
  (t) => [primaryKey({ columns: [t.environmentId, t.loopId] })],
);

