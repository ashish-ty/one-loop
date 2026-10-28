import { randomBytes } from "node:crypto";
import { loopDefinitionSchema, type LoopDefinition } from "@one-loop/domain";
import { and, eq, schema } from "@one-loop/db";
import type { AppDeps } from "../context.js";
import { allocatableCapacity } from "../instance/capacity.js";
import { visibleTo } from "../loops/service.js";
import { appendRunEvent } from "./events.js";

export class RaiseError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export interface RaiseInput {
  loopId: string;
  /** A version to pin; the latest when absent. */
  version?: number;
  workspaceId: string;
  requestText: string;
  inputs?: Record<string, unknown>;
  decisions?: string[];
  title?: string;
  baseBranch?: string | null;
  conversationId?: string | null;
  mapId?: string | null;
  retryOf?: string | null;
  handedOffFrom?: string | null;
  /** Hand-offs may continue on the parent's branch. */
  branch?: string | null;
  briefId?: string | null;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "run";

/** Checks a Raise, writes its Brief and a Queued Run pinned to the Loop version and the good Snapshot. */
export async function raiseRun(deps: AppDeps, owner: { id: string; role: "contributor" | "builder" | "admin" }, input: RaiseInput): Promise<{ runId: string; state: string }> {
  const { db } = deps;
  const [loop] = await db.select().from(schema.loops).where(eq(schema.loops.id, input.loopId));
  if (!loop || !visibleTo(loop, owner)) throw new RaiseError("loop_not_found", "No such Loop.", 404);
  const versionNumber = input.version ?? loop.latestVersion;
  const [version] = await db.select().from(schema.loopVersions).where(and(eq(schema.loopVersions.loopId, loop.id), eq(schema.loopVersions.version, versionNumber)));
  if (!version) throw new RaiseError("version_not_found", "No such Loop version.", 404);
  const def: LoopDefinition = loopDefinitionSchema.parse(version.definition);
  const [ws] = await db.select().from(schema.workspaces).where(eq(schema.workspaces.id, input.workspaceId));
  if (!ws) throw new RaiseError("workspace_not_found", "No such Workspace.", 404);

  const cap = await allocatableCapacity(deps);
  if (ws.cpus > cap.cpus || ws.memoryMb > cap.memoryMb) throw new RaiseError("too_big", `${ws.name} needs more CPU or memory than this Instance allocates for Runs.`);
  if (loop.home === "starter" && !ws.checkCommand && def.steps.some((s) => JSON.stringify(s).includes("@check"))) {
    throw new RaiseError("needs_check_command", `${loop.name} needs a Check command, and ${ws.name} has none.`);
  }
  const inputs: Record<string, unknown> = { request: input.requestText, ...(input.inputs ?? {}) };
  const missing = def.inputs.filter((i) => i.required && (inputs[i.name] === undefined || inputs[i.name] === "") && i.default === undefined);
  if (missing.length) throw new RaiseError("missing_inputs", `Fill the required inputs: ${missing.map((i) => i.name).join(", ")}.`);
  for (const i of def.inputs) if (inputs[i.name] === undefined && i.default !== undefined) inputs[i.name] = i.default;

  const snapshot = await deps.snapshots.currentGood(ws.id);
  const shortId = randomBytes(3).toString("hex");
  const title = input.title ?? input.requestText.split("\n")[0]!.slice(0, 80);
  const baseInput = def.inputs.find((i) => i.type === "branch");
  const baseBranch = input.baseBranch ?? (baseInput && typeof inputs[baseInput.name] === "string" && inputs[baseInput.name] !== "@default" ? (inputs[baseInput.name] as string) : null);

  const run = await db.transaction(async (tx) => {
    let briefId = input.briefId ?? null;
    if (briefId) {
      await tx.update(schema.briefs).set({ state: "raised" }).where(eq(schema.briefs.id, briefId));
    } else {
      const [brief] = await tx
        .insert(schema.briefs)
        .values({ loopVersionId: version.id, workspaceId: ws.id, requestText: input.requestText, inputs, decisions: input.decisions ?? [], createdBy: owner.id, state: "raised", conversationId: input.conversationId ?? null, mapId: input.mapId ?? null })
        .returning();
      briefId = brief!.id;
    }
    const [created] = await tx
      .insert(schema.runs)
      .values({
        shortId,
        title,
        ownerId: owner.id,
        loopId: loop.id,
        loopVersionId: version.id,
        loopVersion: version.version,
        workspaceId: ws.id,
        snapshotId: snapshot?.id ?? null,
        briefId,
        branch: input.branch ?? `one-loop/${shortId}-${slug(title)}`,
        baseBranch,
        inputs,
        reservedCpus: ws.cpus,
        reservedMemoryMb: ws.memoryMb,
        conversationId: input.conversationId ?? null,
        mapId: input.mapId ?? null,
        retryOf: input.retryOf ?? null,
        handedOffFrom: input.handedOffFrom ?? null,
        // No good Snapshot: the Run fails setup at once, with no agent spend.
        ...(snapshot ? {} : { state: "failed" as const, reason: "setup", errorMessage: `${ws.name} has never built a good Snapshot.`, endedAt: new Date() }),
      })
      .returning();
    await tx.update(schema.briefs).set({ runId: created!.id }).where(eq(schema.briefs.id, briefId));
    await appendRunEvent(tx, created!.id, "state", snapshot ? { state: "queued" } : { state: "failed", reason: "setup", message: created!.errorMessage });
    return created!;
  });
  if (run.state === "queued") deps.queue.kick();
  return { runId: run.id, state: run.state };
}
