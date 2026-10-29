import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { loopVersions, loops } from "./loops.js";
import { members } from "./people.js";

/**
 * A Personal Loop with a deploy step, waiting for a Builder to publish it to the Catalog
 * (ADR 0025). One open request per Loop; the first Builder or Admin to act decides it.
 */
export const catalogRequests = pgTable("catalog_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  loopId: uuid("loop_id")
    .notNull()
    .references(() => loops.id),
  loopVersionId: uuid("loop_version_id")
    .notNull()
    .references(() => loopVersions.id),
  requesterId: uuid("requester_id")
    .notNull()
    .references(() => members.id),
  /** open, published, turned_down, lapsed. */
  state: text("state").notNull().default("open"),
  note: text("note"),
  decidedBy: uuid("decided_by").references(() => members.id),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  publishedLoopId: uuid("published_loop_id").references(() => loops.id),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
