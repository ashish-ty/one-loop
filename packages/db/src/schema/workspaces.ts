import { doublePrecision, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { members } from "./people.js";
import { repositories } from "./repositories.js";

export interface ServiceDef {
  name: string;
  image: string;
  env: Record<string, string>;
  /** Setup secret names this Service receives as env when it starts. */
  setupSecrets: string[];
  healthCheck: { cmd: string; intervalSec: number; retries: number } | null;
  dataPath?: string | null;
  user?: string | null;
}

export interface PortDef {
  name: string;
  port: number;
}

export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  setupSteps: jsonb("setup_steps").$type<string[]>().notNull().default([]),
  startSteps: jsonb("start_steps").$type<string[]>().notNull().default([]),
  services: jsonb("services").$type<ServiceDef[]>().notNull().default([]),
  ports: jsonb("ports").$type<PortDef[]>().notNull().default([]),
  cpus: doublePrecision("cpus").notNull(),
  memoryMb: integer("memory_mb").notNull(),
  diskGb: integer("disk_gb").notNull(),
  checkCommand: text("check_command"),
  /** Keys Snapshots: repositories, setup and start steps, Services and the Check command. */
  definitionHash: text("definition_hash").notNull(),
  createdBy: uuid("created_by").references(() => members.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const workspaceRepositories = pgTable(
  "workspace_repositories",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    repositoryId: uuid("repository_id")
      .notNull()
      .references(() => repositories.id),
    /** The checkout directory under /workspace. */
    dir: text("dir").notNull(),
    position: integer("position").notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.repositoryId] })],
);

export const snapshotStateEnum = pgEnum("snapshot_state", ["building", "good", "failed"]);

export const snapshots = pgTable("snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  definitionHash: text("definition_hash").notNull(),
  runBaseVersion: text("run_base_version").notNull(),
  state: snapshotStateEnum("state").notNull().default("building"),
  trigger: text("trigger").notNull(),
  imageTag: text("image_tag").notNull(),
  /** clone, setup, start or check: the station that failed. */
  failedStation: text("failed_station"),
  buildLog: text("build_log").notNull().default(""),
  provingLog: text("proving_log").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  prunedAt: timestamp("pruned_at", { withTimezone: true }),
  /** Set when the Run queue admits the build; builds go one at a time, behind Runs. */
  admittedAt: timestamp("admitted_at", { withTimezone: true }),
});
