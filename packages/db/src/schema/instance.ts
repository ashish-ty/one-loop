import { boolean, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/** The Instance's one settings row. Columns are added as the slices that own them land. */
export const instanceSettings = pgTable("instance_settings", {
  id: integer("id").primaryKey().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  pauseAll: boolean("pause_all").notNull().default(false),
  note: text("note"),
});
