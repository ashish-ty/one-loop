import { pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { gitHostEnum, members } from "./people.js";

export const repositoryStateEnum = pgEnum("repository_state", ["ok", "needs_reconnecting"]);

/** A git-host repository an Admin connected. On GitLab its credential is a system secret owned by it (ADR 0029). */
export const repositories = pgTable(
  "repositories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    host: gitHostEnum("host").notNull(),
    externalId: text("external_id").notNull(),
    fullPath: text("full_path").notNull(),
    defaultBranch: text("default_branch").notNull(),
    cloneUrl: text("clone_url").notNull(),
    state: repositoryStateEnum("state").notNull().default("ok"),
    connectedBy: uuid("connected_by").references(() => members.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("repositories_host_external").on(t.host, t.externalId)],
);
