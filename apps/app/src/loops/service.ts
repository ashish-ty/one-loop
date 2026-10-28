import { and, desc, eq, inArray, or, schema, sql, type Db } from "@one-loop/db";
import { HARNESS_CAPABILITIES, loopDefinitionSchema, validateLoop, type LoopDefinition, type LoopResolver } from "@one-loop/domain";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type LoopRow = typeof schema.loops.$inferSelect;
export type LoopVersionRow = typeof schema.loopVersions.$inferSelect;

/** Resolves hand-off targets against the Catalog and the Starter Loops. */
export async function loopResolver(db: Db): Promise<LoopResolver> {
  const rows = await db
    .select({ name: schema.loops.name, definition: schema.loopVersions.definition })
    .from(schema.loops)
    .innerJoin(schema.loopVersions, and(eq(schema.loopVersions.loopId, schema.loops.id), eq(schema.loopVersions.version, schema.loops.latestVersion)))
    .where(inArray(schema.loops.home, ["starter", "catalog"]));
  const inputs = new Map(rows.map((r) => [r.name.toLowerCase(), loopDefinitionSchema.parse(r.definition).inputs]));
  return {
    loopInputs: (name) => inputs.get(name.toLowerCase()) ?? null,
    capabilities: (h) => new Set(HARNESS_CAPABILITIES[h] ?? []),
  };
}

export interface CheckedDefinition {
  definition: LoopDefinition | null;
  errors: string[];
  warnings: string[];
}

/** Parses and validates a definition with the save rules. */
export async function checkDefinition(db: Db, raw: unknown): Promise<CheckedDefinition> {
  const parsed = loopDefinitionSchema.safeParse(raw);
  if (!parsed.success) return { definition: null, errors: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`), warnings: [] };
  const { errors, warnings } = validateLoop(parsed.data, await loopResolver(db));
  return { definition: parsed.data, errors, warnings };
}

/** Is the name free for this home? Catalog and Starter names are shared, since hand-offs name them. */
export async function nameTaken(db: Db, name: string, home: "starter" | "catalog" | "personal", ownerId: string | null, exceptId?: string): Promise<boolean> {
  const scope = home === "personal" ? and(eq(schema.loops.home, "personal"), eq(schema.loops.ownerId, ownerId ?? "")) : inArray(schema.loops.home, ["starter", "catalog"]);
  const rows = await db.select({ id: schema.loops.id }).from(schema.loops).where(and(scope, sql`lower(${schema.loops.name}) = lower(${name})`));
  return rows.some((r) => r.id !== exceptId);
}

/** Appends an immutable version and moves the Loop's latest pointer. */
export async function appendVersion(tx: Tx | Db, loopId: string, definition: LoopDefinition, savedBy: string | null, note?: string): Promise<LoopVersionRow> {
  const [loop] = await tx.select().from(schema.loops).where(eq(schema.loops.id, loopId)).for("update");
  const version = (loop?.latestVersion ?? 0) + 1;
  const [row] = await tx.insert(schema.loopVersions).values({ loopId, version, definition: definition as unknown as Record<string, unknown>, savedBy, note }).returning();
  await tx.update(schema.loops).set({ latestVersion: version, name: definition.name, updatedAt: new Date() }).where(eq(schema.loops.id, loopId));
  return row!;
}

export async function createLoop(db: Db, home: "starter" | "catalog" | "personal", definition: LoopDefinition, savedBy: string | null, ownerId: string | null, copiedFromVersionId?: string, note?: string): Promise<{ loop: LoopRow; version: LoopVersionRow }> {
  return db.transaction(async (tx) => {
    const [loop] = await tx.insert(schema.loops).values({ name: definition.name, home, ownerId, copiedFromVersionId }).returning();
    const version = await appendVersion(tx, loop!.id, definition, savedBy, note);
    return { loop: { ...loop!, latestVersion: version.version }, version };
  });
}

/** Personal Loops are only their owner's. Hidden Starter Loops are only for Admins. */
export function visibleTo(loop: LoopRow, member: { id: string; role: string }): boolean {
  if (loop.home === "personal") return loop.ownerId === member.id;
  if (loop.home === "starter" && loop.hidden) return member.role === "admin";
  return true;
}

export async function listVisible(db: Db, member: { id: string; role: string }) {
  const rows = await db
    .select({ loop: schema.loops, definition: schema.loopVersions.definition, savedAt: schema.loopVersions.savedAt })
    .from(schema.loops)
    .innerJoin(schema.loopVersions, and(eq(schema.loopVersions.loopId, schema.loops.id), eq(schema.loopVersions.version, schema.loops.latestVersion)))
    .where(or(inArray(schema.loops.home, ["starter", "catalog"]), and(eq(schema.loops.home, "personal"), eq(schema.loops.ownerId, member.id))))
    .orderBy(sql`case ${schema.loops.home} when 'starter' then 0 when 'catalog' then 1 else 2 end`, schema.loops.name);
  return rows.filter((r) => visibleTo(r.loop, member));
}

export async function versionsOf(db: Db, loopId: string) {
  return db
    .select({ v: schema.loopVersions, savedByUsername: schema.members.username })
    .from(schema.loopVersions)
    .leftJoin(schema.members, eq(schema.members.id, schema.loopVersions.savedBy))
    .where(eq(schema.loopVersions.loopId, loopId))
    .orderBy(desc(schema.loopVersions.version));
}
