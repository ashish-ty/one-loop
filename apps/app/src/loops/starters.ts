import { and, eq, schema, sql, type Db } from "@one-loop/db";
import { defaultResolver, importLoopYaml, readLoopYaml, type LoopDefinition, type LoopResolver } from "@one-loop/domain";
import { STARTER_LOOPS } from "@one-loop/starter-loops";
import { appendVersion } from "./service.js";

const STARTER_LOCK = 4_211_340;

/** Hand-offs between Starter Loops resolve against each other. */
function parseStarters(): Map<string, LoopDefinition> {
  const plain = new Map(STARTER_LOOPS.map((s) => [s.name.toLowerCase(), readLoopYaml(s.yaml)]));
  const resolver: LoopResolver = { ...defaultResolver, loopInputs: (name) => plain.get(name.toLowerCase())?.inputs ?? null };
  const out = new Map<string, LoopDefinition>();
  for (const s of STARTER_LOOPS) {
    const res = importLoopYaml(s.yaml, resolver);
    if (!res.ok) throw new Error(`Starter Loop ${s.name} is invalid: ${res.errors.join("; ")}`);
    out.set(s.name, res.definition);
  }
  return out;
}

/** jsonb doesn't keep key order, so compare with keys sorted. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]));
  return v;
}
const same = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/**
 * Seeds the Starter Loops, and on upgrade adds a new version of any that changed
 * (ADR 0026). Runs keep the version they pinned. Safe to run on every start.
 */
export async function seedStarterLoops(db: Db): Promise<{ created: string[]; upgraded: string[] }> {
  const defs = parseStarters();
  const created: string[] = [];
  const upgraded: string[] = [];
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${STARTER_LOCK})`);
    for (const [name, def] of defs) {
      const [existing] = await tx.select().from(schema.loops).where(sql`lower(${schema.loops.name}) = lower(${name}) and ${schema.loops.home} in ('starter', 'catalog')`);
      if (existing && existing.home !== "starter") {
        console.warn(`A Catalog Loop is named ${name}; the ${name} Starter Loop isn't seeded.`);
        continue;
      }
      if (!existing) {
        const [loop] = await tx.insert(schema.loops).values({ name, home: "starter" }).returning();
        await appendVersion(tx, loop!.id, def, null, "Shipped with one-loop");
        created.push(name);
        continue;
      }
      const [latest] = await tx.select().from(schema.loopVersions).where(and(eq(schema.loopVersions.loopId, existing.id), eq(schema.loopVersions.version, existing.latestVersion)));
      if (!latest || !same(latest.definition, def)) {
        await appendVersion(tx, existing.id, def, null, "Upgraded with one-loop");
        upgraded.push(name);
      }
    }
  });
  return { created, upgraded };
}
