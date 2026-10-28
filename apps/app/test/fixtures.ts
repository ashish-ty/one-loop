import { randomUUID } from "node:crypto";
import { schema } from "@one-loop/db";
import type { Harness } from "./harness.js";

/** A minimal Loop, Workspace and Brief, for seeding Runs straight into the DB. */
export async function seedBasics(h: Harness) {
  const db = h.deps.db;
  const [loop] = await db.insert(schema.loops).values({ name: `L-${randomUUID().slice(0, 6)}`, home: "catalog", latestVersion: 1 }).returning();
  const [version] = await db
    .insert(schema.loopVersions)
    .values({ loopId: loop!.id, version: 1, definition: { name: loop!.name, steps: [{ id: "a", prompt: "x", proof: [{ command: "true" }] }] } })
    .returning();
  const [ws] = await db.insert(schema.workspaces).values({ name: `W-${randomUUID().slice(0, 6)}`, cpus: 1, memoryMb: 1024, diskGb: 10, definitionHash: "h" }).returning();
  return { loop: loop!, version: version!, workspace: ws! };
}

export async function seedRun(h: Harness, ownerId: string, basics: Awaited<ReturnType<typeof seedBasics>>, opts: { cpus: number; memoryMb: number; queuedAt?: Date; state?: "queued" | "running" }) {
  const db = h.deps.db;
  const [brief] = await db.insert(schema.briefs).values({ loopVersionId: basics.version.id, workspaceId: basics.workspace.id, requestText: "x", createdBy: ownerId, state: "raised" }).returning();
  const short = randomUUID().slice(0, 6);
  const [run] = await db
    .insert(schema.runs)
    .values({
      shortId: short,
      title: "seeded",
      ownerId,
      loopId: basics.loop.id,
      loopVersionId: basics.version.id,
      loopVersion: 1,
      workspaceId: basics.workspace.id,
      briefId: brief!.id,
      branch: `one-loop/${short}-x`,
      reservedCpus: opts.cpus,
      reservedMemoryMb: opts.memoryMb,
      queuedAt: opts.queuedAt ?? new Date(),
      state: opts.state ?? "queued",
    })
    .returning();
  return run!;
}
