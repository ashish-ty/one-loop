import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { aliasedTable, and, asc, desc, eq, gt, inArray, schema, type SQL } from "@one-loop/db";
import { member } from "../auth/plugin.js";
import type { AppDeps } from "../context.js";
import { fail, typed } from "../http.js";
import { can, effectiveLimit } from "@one-loop/domain";
import { describeProposal } from "./approvals.js";
import { localOnly } from "./container.js";
import { costLimit, runningTimeLimitMs } from "./stop-rules.js";
import { readFullPayload } from "./live.js";
import { previewUrl } from "./ports.js";
import { RaiseError, raiseRun } from "./raise.js";
import { retryRun, runLinks } from "./retry.js";
import { RunControlError } from "./control.js";
import { SteeringError } from "./steering.js";

const idParams = z.object({ id: z.string().uuid() });
const STATES = ["queued", "starting", "running", "paused", "done", "failed", "cancelled"] as const;

export async function runRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const r = typed(app);
  const { db } = deps;
  const owner = aliasedTable(schema.members, "owner");

  r.post(
    "/api/runs",
    {
      config: { access: "run.raise" },
      schema: { body: z.object({ loopId: z.string().uuid(), version: z.number().int().min(1).optional(), workspaceId: z.string().uuid(), requestText: z.string().trim().min(1).max(50_000), inputs: z.record(z.unknown()).default({}), title: z.string().max(200).optional() }) },
    },
    async (req, reply) => {
      try {
        const res = await raiseRun(deps, member(req), req.body);
        return reply.code(201).send({ id: res.runId, state: res.state });
      } catch (error) {
        if (error instanceof RaiseError) return fail(reply, error.status, error.code, error.message);
        throw error;
      }
    },
  );

  r.get(
    "/api/runs",
    {
      config: { access: "member" },
      schema: { querystring: z.object({ mine: z.coerce.boolean().optional(), state: z.enum(STATES).optional(), loopId: z.string().uuid().optional(), workspaceId: z.string().uuid().optional(), ownerId: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }) },
    },
    async (req) => {
      const q = req.query;
      const where: SQL[] = [];
      if (q.mine) where.push(eq(schema.runs.ownerId, member(req).id));
      if (q.state) where.push(eq(schema.runs.state, q.state));
      if (q.loopId) where.push(eq(schema.runs.loopId, q.loopId));
      if (q.workspaceId) where.push(eq(schema.runs.workspaceId, q.workspaceId));
      if (q.ownerId) where.push(eq(schema.runs.ownerId, q.ownerId));
      const rows = await db
        .select({ run: schema.runs, loopName: schema.loops.name, workspaceName: schema.workspaces.name, ownerName: owner.displayName })
        .from(schema.runs)
        .innerJoin(schema.loops, eq(schema.loops.id, schema.runs.loopId))
        .innerJoin(schema.workspaces, eq(schema.workspaces.id, schema.runs.workspaceId))
        .innerJoin(owner, eq(owner.id, schema.runs.ownerId))
        .where(where.length ? and(...where) : undefined)
        .orderBy(desc(schema.runs.createdAt))
        .limit(q.limit);
      return { runs: rows.map((x) => runSummary(x.run, x.loopName, x.workspaceName, x.ownerName)) };
    },
  );

  r.get("/api/runs/:id", { config: { access: "member" }, schema: { params: idParams } }, async (req, reply) => {
    const [row] = await db
      .select({ run: schema.runs, loopName: schema.loops.name, workspaceName: schema.workspaces.name, ownerName: owner.displayName, brief: schema.briefs, definition: schema.loopVersions.definition })
      .from(schema.runs)
      .innerJoin(schema.loops, eq(schema.loops.id, schema.runs.loopId))
      .innerJoin(schema.loopVersions, eq(schema.loopVersions.id, schema.runs.loopVersionId))
      .innerJoin(schema.workspaces, eq(schema.workspaces.id, schema.runs.workspaceId))
      .innerJoin(owner, eq(owner.id, schema.runs.ownerId))
      .innerJoin(schema.briefs, eq(schema.briefs.id, schema.runs.briefId))
      .where(eq(schema.runs.id, req.params.id));
    if (!row) return fail(reply, 404, "not_found", "No such Run.");
    const passes = await db.select().from(schema.passes).where(eq(schema.passes.runId, row.run.id)).orderBy(asc(schema.passes.startedAt));
    const proofs = passes.length ? await db.select().from(schema.proofResults).where(inArray(schema.proofResults.passId, passes.map((p) => p.id))).orderBy(asc(schema.proofResults.at)) : [];
    const isOwner = row.run.ownerId === member(req).id;
    const ctx = await deps.engine.load(row.run.id);
    const current = ctx?.steps[Math.min(row.run.stepIndex, Math.max(0, ctx.steps.length - 1))];
    const failedHere = current ? (await db.select().from(schema.passes).where(and(eq(schema.passes.runId, row.run.id), eq(schema.passes.stepId, current.step.id)))).filter((p) => p.state === "failed").length : 0;
    const meters = ctx
      ? {
          costUsd: row.run.costUsd,
          budgetUsd: costLimit(ctx),
          runningMs: row.run.runningMs + (row.run.runningSince ? Date.now() - row.run.runningSince.getTime() : 0),
          runningLimitMs: effectiveLimit(await runningTimeLimitMs(deps, ctx), row.run.allowances, "time"),
          failedProofs: failedHere,
          maxFailedProofs: current?.repeat ? null : effectiveLimit(ctx.def.stopRules.maxFailedProofs, row.run.allowances, "failedProofs"),
          maxPasses: current?.repeat ? effectiveLimit(Math.min(current.repeat.maxPasses, ctx.def.stopRules.maxPasses), row.run.allowances, "passes") : null,
        }
      : null;
    const proposals = await db.select().from(schema.proposals).where(eq(schema.proposals.runId, row.run.id)).orderBy(asc(schema.proposals.createdAt));
    const local = await localOnly(deps, row.run.workspaceId);
    const open = await deps.inbox.openForRunId(row.run.id);
    return {
      run: { ...runSummary(row.run, row.loopName, row.workspaceName, row.ownerName), outputs: row.run.outputs, inputs: row.run.inputs, errorMessage: row.run.errorMessage, isOwner, runningMs: row.run.runningMs, runningSince: row.run.runningSince },
      // The open Inbox item is the Owner's alone to see and answer.
      meters,
      links: await runLinks(deps, row.run),
      // "Waiting for qa (3rd)" while its deploy request queues.
      waitingFor: row.run.state === "paused" && row.run.reason === "environment" ? await deps.deploys.waitingFor(row.run.id) : null,
      previews:
        row.run.state === "running"
          ? (await db.select().from(schema.portLeases).where(and(eq(schema.portLeases.ownerKind, "run"), eq(schema.portLeases.ownerId, row.run.id)))).map((l) => ({ name: l.name, url: previewUrl(deps, row.run.shortId, l.name) }))
          : [],
      notes: isOwner ? (await deps.steering.list(row.run.id)).map((n) => ({ id: n.id, text: n.text, interrupt: n.interrupt, sentAt: n.sentAt, deliveredAt: n.deliveredAt })) : [],
      openItem: isOwner && open ? { id: open.id, kind: open.kind, payload: open.payload, expiresAt: open.expiresAt } : null,
      brief: { requestText: row.brief.requestText, decisions: row.brief.decisions, inputs: row.brief.inputs },
      definition: row.definition,
      passes: passes.map((p) => ({ ...p, proofs: proofs.filter((x) => x.passId === p.id) })),
      proposals: proposals.map((p) => ({ id: p.id, passId: p.passId, action: p.action, args: p.args, state: p.state, needsYes: p.needsYes, summary: describeProposal(p.action, p.args, p.declaration, local), result: p.result })),
    };
  });

  r.post("/api/runs/:id/notes", { config: { access: "run.steerOwn" }, schema: { params: idParams, body: z.object({ text: z.string().trim().min(1).max(20_000), interrupt: z.boolean().default(false) }) } }, async (req, reply) => {
    try {
      const note = await deps.steering.send(req.params.id, member(req), req.body.text, req.body.interrupt);
      return reply.code(201).send({ note });
    } catch (error) {
      if (error instanceof SteeringError) return fail(reply, error.status, "steering", error.message);
      throw error;
    }
  });

  r.post("/api/runs/:id/cancel", { config: { access: "run.cancelOwn" }, schema: { params: idParams } }, async (req, reply) => {
    const me = member(req);
    try {
      await deps.runControl.cancel(req.params.id, { memberId: me.id, isAdmin: can(me.role, "run.cancelAny") });
      return reply.code(204).send();
    } catch (error) {
      if (error instanceof RunControlError) return fail(reply, error.status, error.code, error.message);
      throw error;
    }
  });

  r.post("/api/runs/:id/retry", { config: { access: "run.raise" }, schema: { params: idParams, body: z.object({ version: z.enum(["pinned", "latest"]).default("pinned") }) } }, async (req, reply) => {
    try {
      const res = await retryRun(deps, member(req), req.params.id, req.body.version);
      return reply.code(201).send({ id: res.runId, state: res.state });
    } catch (error) {
      if (error instanceof RaiseError) return fail(reply, error.status, error.code, error.message);
      throw error;
    }
  });

  r.get("/api/admin/runs-control", { config: { access: "runs.pauseAll" } }, async () => deps.runControl.status());
  r.post("/api/admin/runs-control/pause-all", { config: { access: "runs.pauseAll" } }, async (req) => deps.runControl.pauseAll(member(req).id));
  r.post("/api/admin/runs-control/resume-all", { config: { access: "runs.pauseAll" } }, async (req) => deps.runControl.resumeAll(member(req).id));

  r.get("/api/runs/:id/events", { config: { access: "member" }, schema: { params: idParams, querystring: z.object({ after: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(5000).default(1000) }) } }, async (req) => {
    return { events: await eventsAfter(deps, req.params.id, req.query.after, req.query.limit) };
  });
}

/** Reads events after a seq, for SSE replay and polling. */
async function eventsAfter(deps: AppDeps, runId: string, after: number, limit = 1000) {
  const rows = await deps.db
    .select()
    .from(schema.runEvents)
    .where(and(eq(schema.runEvents.runId, runId), gt(schema.runEvents.seq, after)))
    .orderBy(asc(schema.runEvents.seq))
    .limit(limit);
  return rows.map((e) => ({ seq: e.seq, kind: e.kind, source: e.source, payload: e.payload, at: e.at }));
}

/** Live activity over SSE: replays from Last-Event-ID, then follows NOTIFY. Every Member may watch any Run. */
export async function runStreamRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const r = typed(app);
  r.get("/api/runs/:id/stream", { config: { access: "member" }, schema: { params: idParams, querystring: z.object({ after: z.coerce.number().int().min(0).optional() }) } }, async (req, reply) => {
    const [run] = await deps.db.select({ id: schema.runs.id }).from(schema.runs).where(eq(schema.runs.id, req.params.id));
    if (!run) return fail(reply, 404, "not_found", "No such Run.");
    const header = Number(req.headers["last-event-id"]);
    let last = Number.isFinite(header) && header > 0 ? header : (req.query.after ?? 0);
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive", "x-accel-buffering": "no" });
    let closed = false;
    let pumping = false;
    let again = false;
    const pump = async () => {
      if (pumping) {
        again = true;
        return;
      }
      pumping = true;
      try {
        do {
          again = false;
          for (;;) {
            const batch = await eventsAfter(deps, run.id, last, 500);
            if (closed || batch.length === 0) break;
            for (const e of batch) res.write(`id: ${e.seq}\nevent: run\ndata: ${JSON.stringify(e)}\n\n`);
            last = batch.at(-1)!.seq;
          }
        } while (again && !closed);
      } finally {
        pumping = false;
      }
    };
    const unsubscribe = await deps.runEvents.subscribe(run.id, () => void pump());
    const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), 15_000);
    req.raw.on("close", () => {
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
    });
    await pump();
  });

  r.get("/api/runs/:id/events/:key/full", { config: { access: "member" }, schema: { params: idParams.extend({ key: z.string().regex(/^[a-z]+-[0-9]+$/) }) } }, async (req, reply) => {
    const full = readFullPayload(deps.config.dataDir, req.params.id, req.params.key);
    if (full === null) return fail(reply, 404, "not_found", "That payload isn't kept any more.");
    return reply.header("content-type", "application/json").send(full);
  });
}

export function runSummary(run: typeof schema.runs.$inferSelect, loopName: string, workspaceName: string, ownerName: string) {
  return {
    id: run.id,
    shortId: run.shortId,
    title: run.title,
    state: run.state,
    reason: run.reason,
    waitReason: run.waitReason,
    loopId: run.loopId,
    loopName,
    loopVersion: run.loopVersion,
    workspaceId: run.workspaceId,
    workspaceName,
    ownerId: run.ownerId,
    ownerName,
    costUsd: run.costUsd,
    branch: run.branch,
    stepIndex: run.stepIndex,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
  };
}
