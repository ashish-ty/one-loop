import { and, asc, eq, inArray, schema } from "@one-loop/db";
import { loopDefinitionSchema } from "@one-loop/domain";
import type { AppDeps } from "../context.js";
import { RaiseError, raiseRun } from "../runs/raise.js";
import { GrillingError } from "./service.js";

type Member = { id: string; role: "contributor" | "builder" | "admin" };
type BriefRow = typeof schema.briefs.$inferSelect;

/** A Conversation's Briefs as the Review stage shows them: Loop, Workspace, inputs, and the Run once raised. */
export async function briefsView(deps: AppDeps, conversationId: string) {
  const rows = await deps.db
    .select({ brief: schema.briefs, version: schema.loopVersions, loop: schema.loops })
    .from(schema.briefs)
    .innerJoin(schema.loopVersions, eq(schema.loopVersions.id, schema.briefs.loopVersionId))
    .innerJoin(schema.loops, eq(schema.loops.id, schema.loopVersions.loopId))
    .where(eq(schema.briefs.conversationId, conversationId))
    .orderBy(asc(schema.briefs.createdAt));
  const runIds = rows.map((r) => r.brief.runId).filter((x): x is string => Boolean(x));
  const runs = runIds.length ? await deps.db.select().from(schema.runs).where(inArray(schema.runs.id, runIds)) : [];
  const workspaces = await deps.db.select({ id: schema.workspaces.id, name: schema.workspaces.name }).from(schema.workspaces);
  return rows.map(({ brief, version, loop }) => {
    const def = loopDefinitionSchema.parse(version.definition);
    const run = runs.find((r) => r.id === brief.runId);
    return {
      id: brief.id,
      state: brief.state,
      requestText: brief.requestText,
      inputs: brief.inputs,
      decisions: brief.decisions,
      sharpness: brief.sharpness,
      workspaceId: brief.workspaceId,
      workspaceName: workspaces.find((w) => w.id === brief.workspaceId)?.name ?? null,
      loop: { id: loop.id, name: loop.name, home: loop.home, version: version.version, grilling: def.grilling, inputs: def.inputs },
      run: run ? { id: run.id, shortId: run.shortId, state: run.state, reason: run.reason, stepIndex: run.stepIndex } : null,
    };
  });
}

async function mine(deps: AppDeps, id: string, member: Member): Promise<BriefRow> {
  const [b] = await deps.db.select().from(schema.briefs).where(eq(schema.briefs.id, id));
  if (!b || b.createdBy !== member.id) throw new GrillingError(404, "not_found", "No such Brief.");
  return b;
}

/** Edit on the Review card: the request, inputs, decisions and Workspace. Raised Briefs belong to their Runs. */
export async function updateBrief(deps: AppDeps, id: string, member: Member, patch: { requestText?: string; inputs?: Record<string, unknown>; decisions?: string[]; workspaceId?: string | null }): Promise<void> {
  const b = await mine(deps, id, member);
  if (b.state !== "pending") throw new GrillingError(409, "not_pending", "This Brief has already been raised.");
  const requestText = patch.requestText ?? b.requestText;
  await deps.db
    .update(schema.briefs)
    .set({ requestText, inputs: { ...(patch.inputs ?? b.inputs), request: requestText }, decisions: patch.decisions ?? b.decisions, workspaceId: patch.workspaceId === undefined ? b.workspaceId : patch.workspaceId })
    .where(eq(schema.briefs.id, id));
}

/** Approve & raise: the Run pins the Brief's Loop version. Refused, with the reason, before any Run exists. */
export async function raiseBrief(deps: AppDeps, id: string, member: Member): Promise<{ runId: string }> {
  const b = await mine(deps, id, member);
  if (b.state !== "pending") throw new GrillingError(409, "not_pending", "This Brief has already been raised.");
  if (!b.workspaceId) throw new GrillingError(400, "no_workspace", "Choose a Workspace for this Brief.");
  if (!b.requestText.trim()) throw new GrillingError(400, "no_request", "Write the request.");
  const [ws] = await deps.db.select().from(schema.workspaces).where(eq(schema.workspaces.id, b.workspaceId));
  if (!ws) throw new GrillingError(404, "workspace_not_found", "No such Workspace.");
  if (!(await deps.snapshots.currentGood(ws.id))) throw new GrillingError(409, "no_snapshot", `${ws.name} has no good Snapshot yet, so a Run can't start there. Fix its build first.`);
  const [version] = await deps.db.select().from(schema.loopVersions).where(eq(schema.loopVersions.id, b.loopVersionId));
  const { request: _request, ...inputs } = b.inputs;
  try {
    const res = await raiseRun(deps, member, {
      loopId: version!.loopId,
      version: version!.version,
      workspaceId: ws.id,
      requestText: b.requestText,
      inputs,
      decisions: b.decisions,
      briefId: b.id,
      conversationId: b.conversationId,
    });
    if (b.conversationId) {
      const [left] = await deps.db.select({ id: schema.briefs.id }).from(schema.briefs).where(and(eq(schema.briefs.conversationId, b.conversationId), eq(schema.briefs.state, "pending")));
      if (!left) await deps.db.update(schema.conversations).set({ stage: "done", lastActivityAt: new Date() }).where(eq(schema.conversations.id, b.conversationId));
    }
    return { runId: res.runId };
  } catch (error) {
    if (error instanceof RaiseError) throw new GrillingError(error.status, error.code, error.message);
    throw error;
  }
}
