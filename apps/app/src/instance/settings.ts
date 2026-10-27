import { eq, schema, type Db } from "@one-loop/db";

export type InstanceSettings = typeof schema.instanceSettings.$inferSelect;

/** The one settings row, created with defaults on first read. */
export async function getSettings(db: Db): Promise<InstanceSettings> {
  await db.insert(schema.instanceSettings).values({ id: 1 }).onConflictDoNothing();
  const [row] = await db.select().from(schema.instanceSettings).where(eq(schema.instanceSettings.id, 1));
  return row!;
}

export async function updateSettings(db: Db, patch: Partial<Omit<InstanceSettings, "id" | "createdAt">>): Promise<InstanceSettings> {
  await getSettings(db);
  const [row] = await db.update(schema.instanceSettings).set(patch).where(eq(schema.instanceSettings.id, 1)).returning();
  return row!;
}
