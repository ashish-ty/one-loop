import { and, asc, eq, inArray, schema } from "@one-loop/db";
import { loopDefinitionSchema } from "@one-loop/domain";
import type { AppDeps } from "../context.js";
import { WAITING } from "../loops/catalog.js";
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
  const loopIds = [...new Set(rows.map((r) => r.loop.id))];
  const requests = loopIds.length ? await deps.db.select().from(schema.catalogRequests).where(inArray(schema.catalogRequests.loopId, loopIds)).orderBy(asc(schema.catalogRequests.createdAt)) : [];
  return rows.map(({ brief, version, loop }) => {
    const def = loopDefinitionSchema.parse(version.definition);
    const run = runs.find((r) => r.id === brief.runId);
    const request = requests.filter((q) => q.loopId === loop.id).at(-1);
    return {
      id: brief.id,
      state: brief.state,
      requestText: brief.requestText,
      inputs: brief.inputs,
      decisions: brief.decisions,
      ticketIds: brief.ticketIds,
      sharpness: brief.sharpness,
      workspaceId: brief.workspaceId,
      workspaceName: workspaces.find((w) => w.id === brief.workspaceId)?.name ?? null,
      loop: { id: loop.id, name: loop.name, home: loop.home, version: version.version, grilling: def.grilling, inputs: def.inputs },
      run: run ? { id: run.id, shortId: run.shortId, state: run.state, reason: run.reason, stepIndex: run.stepIndex } : null,
      // A Brief waiting for the Catalog shows how its request went.
      catalogRequest: brief.state === WAITING && request ? { state: request.state, note: request.note } : null,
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
  // Choosing the Workspace on the Review card gives Grilling its repos, if the Conversation has none yet (spec: Raise wizard).
  if (patch.workspaceId && b.conversationId) {
    const [c] = await deps.db.select({ workspaceId: schema.conversations.workspaceId, status: schema.conversations.status }).from(schema.conversations).where(eq(schema.conversations.id, b.conversationId));
    if (c && !c.workspaceId && c.status === "idle") await deps.grilling.setWorkspace(b.conversationId, member, patch.workspaceId);
  }
}

/** Approve & raise: the Run pins the Brief's Loop version. Refused, with the reason, before any Run exists. */
export async function raiseBrief(deps: AppDeps, id: string, member: Member): Promise<{ runId: string }> {
  const b = await mine(deps, id, member);
  if (b.state === WAITING) throw new GrillingError(409, "waiting_for_catalog", "This Brief waits for a Builder to publish its Loop to the Catalog.");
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
      mapId: b.mapId,
    });
    if (b.conversationId) await finishIfRaised(deps, b.conversationId);
    return { runId: res.runId };
  } catch (error) {
    if (error instanceof RaiseError) throw new GrillingError(error.status, error.code, error.message);
    throw error;
  }
}

/** Discard a pending Brief; the Conversation keeps its transcript. */
export async function discardBrief(deps: AppDeps, id: string, member: Member): Promise<void> {
  const b = await mine(deps, id, member);
  if (b.state !== "pending" && b.state !== WAITING) throw new GrillingError(409, "not_pending", "Only a pending Brief can be discarded.");
  await deps.db.update(schema.briefs).set({ state: "discarded" }).where(eq(schema.briefs.id, id));
  if (b.conversationId) await finishIfRaised(deps, b.conversationId);
}

/**
 * Changing a Brief's Loop keeps the request and decisions, maps inputs that share a name
 * and leaves the rest empty. A Loop whose Grilling is required sends the Brief back to Questions.
 */
export async function changeBriefLoop(deps: AppDeps, id: string, member: Member, loopId: string): Promise<{ backToQuestions: boolean }> {
  const b = await mine(deps, id, member);
  if (b.state !== "pending" && b.state !== WAITING) throw new GrillingError(409, "not_pending", "This Brief has already been raised.");
  const [row] = await deps.db
    .select({ loop: schema.loops, version: schema.loopVersions })
    .from(schema.loops)
    .innerJoin(schema.loopVersions, and(eq(schema.loopVersions.loopId, schema.loops.id), eq(schema.loopVersions.version, schema.loops.latestVersion)))
    .where(eq(schema.loops.id, loopId));
  if (!row || (row.loop.home === "personal" && row.loop.ownerId !== member.id) || (row.loop.home === "starter" && row.loop.hidden && member.role !== "admin")) throw new GrillingError(404, "loop_not_found", "No such Loop.");
  if (b.conversationId) {
    const [conv] = await deps.db.select({ pinnedLoopId: schema.conversations.pinnedLoopId }).from(schema.conversations).where(eq(schema.conversations.id, b.conversationId));
    if (conv?.pinnedLoopId && conv.pinnedLoopId !== loopId) throw new GrillingError(409, "pinned", "This Conversation's Loop is pinned; every Brief uses it.");
  }
  const def = loopDefinitionSchema.parse(row.version.definition);
  const names = new Set(def.inputs.map((i) => i.name));
  const inputs = Object.fromEntries(Object.entries(b.inputs).filter(([k]) => k === "request" || names.has(k)));
  const backToQuestions = def.grilling === "required";
  await deps.db
    .update(schema.briefs)
    .set({ state: "pending", loopVersionId: row.version.id, inputs, ...(backToQuestions ? { sharpness: "needs answers" } : {}) })
    .where(eq(schema.briefs.id, id));
  if (backToQuestions && b.conversationId) await deps.db.update(schema.conversations).set({ stage: "questions", lastActivityAt: new Date() }).where(eq(schema.conversations.id, b.conversationId));
  return { backToQuestions };
}

/** Raise all pending: every ready Brief raises its own Run; those that can't say why. */
export async function raiseAllPending(deps: AppDeps, conversationId: string, member: Member): Promise<Array<{ briefId: string; runId?: string; error?: string }>> {
  const pending = await deps.db
    .select({ id: schema.briefs.id })
    .from(schema.briefs)
    .where(and(eq(schema.briefs.conversationId, conversationId), eq(schema.briefs.state, "pending"), eq(schema.briefs.createdBy, member.id)))
    .orderBy(asc(schema.briefs.createdAt));
  const out: Array<{ briefId: string; runId?: string; error?: string }> = [];
  for (const { id } of pending) {
    try {
      out.push({ briefId: id, ...(await raiseBrief(deps, id, member)) });
    } catch (error) {
      if (!(error instanceof GrillingError)) throw error;
      out.push({ briefId: id, error: error.message });
    }
  }
  return out;
}

async function finishIfRaised(deps: AppDeps, conversationId: string): Promise<void> {
  const [left] = await deps.db.select({ id: schema.briefs.id }).from(schema.briefs).where(and(eq(schema.briefs.conversationId, conversationId), eq(schema.briefs.state, "pending")));
  const [raised] = await deps.db.select({ id: schema.briefs.id }).from(schema.briefs).where(and(eq(schema.briefs.conversationId, conversationId), eq(schema.briefs.state, "raised")));
  if (!left && raised) await deps.db.update(schema.conversations).set({ stage: "done", lastActivityAt: new Date() }).where(eq(schema.conversations.id, conversationId));
  // A Map closes once no Brief drafted from it is pending.
  const [conv] = await deps.db.select({ mapId: schema.conversations.mapId }).from(schema.conversations).where(eq(schema.conversations.id, conversationId));
  if (!left && conv?.mapId) await deps.db.update(schema.maps).set({ state: "closed", closedAt: new Date() }).where(and(eq(schema.maps.id, conv.mapId), eq(schema.maps.briefsConversationId, conversationId), eq(schema.maps.state, "open")));
}
