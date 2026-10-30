import { eq, or, schema } from "@one-loop/db";
import type { AppDeps } from "../context.js";
import { raiseRun, RaiseError } from "./raise.js";

type RunRow = typeof schema.runs.$inferSelect;
type Retrier = { id: string; role: "contributor" | "builder" | "admin" };

export interface RunLink {
  id: string;
  shortId: string;
  title: string;
  state: string;
}

/**
 * Retry raises a new linked Run from the same Brief, fresh from the Snapshot, on the
 * pinned or latest Loop version. The Owner retries their Failed or Cancelled Runs; any
 * Member may retry a Cancelled one. Whoever retries owns the new Run.
 */
export async function retryRun(deps: AppDeps, who: Retrier, runId: string, version: "pinned" | "latest"): Promise<{ runId: string; state: string }> {
  const [run] = await deps.db.select().from(schema.runs).where(eq(schema.runs.id, runId));
  if (!run) throw new RaiseError("not_found", "No such Run.", 404);
  if (run.state !== "failed" && run.state !== "cancelled") throw new RaiseError("not_retryable", "Only a Failed or Cancelled Run can be retried.", 409);
  if (run.state === "failed" && run.ownerId !== who.id) throw new RaiseError("forbidden", "Only the Run's Owner can retry a Failed Run.", 403);
  const [brief] = await deps.db.select().from(schema.briefs).where(eq(schema.briefs.id, run.briefId));
  if (!brief) throw new RaiseError("not_found", "The Run's Brief is gone.", 404);
  const { request: _request, ...inputs } = brief.inputs;
  return raiseRun(deps, who, {
    loopId: run.loopId,
    version: version === "pinned" ? run.loopVersion : undefined,
    workspaceId: run.workspaceId,
    requestText: brief.requestText,
    inputs,
    decisions: brief.decisions,
    title: run.title,
    baseBranch: run.baseBranch,
    briefId: brief.id,
    retryOf: run.id,
  });
}

const link = (r: RunRow): RunLink => ({ id: r.id, shortId: r.shortId, title: r.title, state: r.state });

/** The Runs this one was retried or handed off from, and those retried or handed off from it. */
export async function runLinks(deps: AppDeps, run: RunRow) {
  const parents = [run.retryOf, run.handedOffFrom].filter((x): x is string => Boolean(x));
  const related = await deps.db
    .select()
    .from(schema.runs)
    .where(or(eq(schema.runs.retryOf, run.id), eq(schema.runs.handedOffFrom, run.id), ...parents.map((id) => eq(schema.runs.id, id))));
  const find = (id: string | null) => {
    const r = id ? related.find((x) => x.id === id) : undefined;
    return r ? link(r) : null;
  };
  return {
    retryOf: find(run.retryOf),
    handedOffFrom: find(run.handedOffFrom),
    retries: related.filter((r) => r.retryOf === run.id).map(link),
    handOffs: related.filter((r) => r.handedOffFrom === run.id).map(link),
    map: await mapOf(deps, run),
  };
}

/** The Map a Run came from: raised from its Briefs, or a Research Ticket's Run. */
async function mapOf(deps: AppDeps, run: RunRow): Promise<{ id: string; title: string; ticketNumber: number | null } | null> {
  const [ticket] = run.mapId ? [] : await deps.db.select({ mapId: schema.tickets.mapId, number: schema.tickets.number }).from(schema.tickets).where(eq(schema.tickets.runId, run.id));
  const mapId = run.mapId ?? ticket?.mapId;
  if (!mapId) return null;
  const [m] = await deps.db.select({ id: schema.maps.id, title: schema.maps.title }).from(schema.maps).where(eq(schema.maps.id, mapId));
  return m ? { ...m, ticketNumber: ticket?.number ?? null } : null;
}
