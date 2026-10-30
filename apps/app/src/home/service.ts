import { aliasedTable, and, desc, eq, inArray, max, ne, or, schema, sql } from "@one-loop/db";
import type { AppDeps } from "../context.js";
import { runSummary } from "../runs/routes.js";

type Member = { id: string; role: "contributor" | "builder" | "admin" };

type RunState = (typeof schema.runs.$inferSelect)["state"];
const LIVE: RunState[] = ["queued", "starting", "running", "paused"];
const ENDED: RunState[] = ["done", "failed", "cancelled"];
const FINISHED_LATELY = 10;

/**
 * My work: everything the viewer owns, by what it needs from them. Runs paused for the
 * Inbox show only under Needs you.
 */
export async function homeView(deps: AppDeps, member: Member) {
  const { db } = deps;
  const owner = aliasedTable(schema.members, "owner");
  const runsWhere = (states: RunState[]) =>
    db
      .select({ run: schema.runs, loopName: schema.loops.name, workspaceName: schema.workspaces.name, ownerName: owner.displayName })
      .from(schema.runs)
      .innerJoin(schema.loops, eq(schema.loops.id, schema.runs.loopId))
      .innerJoin(schema.workspaces, eq(schema.workspaces.id, schema.runs.workspaceId))
      .innerJoin(owner, eq(owner.id, schema.runs.ownerId))
      .where(and(eq(schema.runs.ownerId, member.id), inArray(schema.runs.state, states)))
      .orderBy(desc(schema.runs.createdAt));
  const live = (await runsWhere(LIVE)).filter((r) => !(r.run.state === "paused" && r.run.reason === "inbox"));
  const finished = await runsWhere(ENDED).limit(FINISHED_LATELY);
  const passes = live.length
    ? await db.select({ runId: schema.passes.runId, n: max(schema.passes.number) }).from(schema.passes).where(inArray(schema.passes.runId, live.map((r) => r.run.id))).groupBy(schema.passes.runId)
    : [];
  const running = live.map((r) => ({ ...runSummary(r.run, r.loopName, r.workspaceName, r.ownerName), pass: passes.find((p) => p.runId === r.run.id)?.n ?? null }));
  const needsYou = (await deps.inbox.list(member.id)).filter((i) => i.tier === "needs_you" && i.state === "open");
  const drafts = (await deps.grilling.list(member, true)).filter((c) => c.kind !== "ticket").map((c) => ({ id: c.id, kind: c.kind, title: c.title, stage: c.stage, pendingBriefs: c.pendingBriefs, lastActivityAt: c.lastActivityAt }));
  const maps = (await deps.maps.list(member, true)).filter((m) => m.state === "open");
  const isNew = !running.length && !finished.length && !drafts.length && !maps.length && !needsYou.length && !(await hasAnything(deps, member.id));
  return {
    needsYou,
    running,
    drafts,
    maps,
    finished: finished.map((r) => runSummary(r.run, r.loopName, r.workspaceName, r.ownerName)),
    isNew,
    starters: isNew ? await starterLoops(deps) : [],
  };
}

/** A new Member's starting points: the visible Starter Loops. */
async function starterLoops(deps: AppDeps) {
  const rows = await deps.db
    .select({ id: schema.loops.id, name: schema.loops.name, definition: schema.loopVersions.definition })
    .from(schema.loops)
    .innerJoin(schema.loopVersions, and(eq(schema.loopVersions.loopId, schema.loops.id), eq(schema.loopVersions.version, schema.loops.latestVersion)))
    .where(and(eq(schema.loops.home, "starter"), eq(schema.loops.hidden, false)));
  return rows.map((r) => ({ id: r.id, name: r.name, description: String((r.definition as { description?: string }).description ?? "") }));
}

async function hasAnything(deps: AppDeps, memberId: string): Promise<boolean> {
  const [r] = await deps.db.select({ id: schema.runs.id }).from(schema.runs).where(eq(schema.runs.ownerId, memberId)).limit(1);
  const [c] = await deps.db.select({ id: schema.conversations.id }).from(schema.conversations).where(eq(schema.conversations.memberId, memberId)).limit(1);
  return Boolean(r || c);
}

/** The rail's counts: Needs-you (the red badge), and quiet counts of your live Runs, Drafts and open Maps. */
export async function navCounts(deps: AppDeps, member: Member) {
  const { db } = deps;
  const [runs] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.runs)
    .where(and(eq(schema.runs.ownerId, member.id), inArray(schema.runs.state, LIVE), or(ne(schema.runs.state, "paused"), sql`${schema.runs.reason} is distinct from 'inbox'`)));
  const [maps] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.maps).where(and(eq(schema.maps.ownerId, member.id), eq(schema.maps.state, "open")));
  const drafts = (await deps.grilling.list(member, true)).filter((c) => c.kind !== "ticket").length;
  return { needsYou: await deps.inbox.needsYouCount(member.id), runs: runs?.n ?? 0, conversations: drafts, maps: maps?.n ?? 0 };
}
