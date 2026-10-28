import { and, eq, inArray, schema, sql } from "@one-loop/db";
import { audit } from "../audit.js";
import type { AppDeps } from "../context.js";
import { getSettings, updateSettings } from "../instance/settings.js";
import { QUEUES } from "../jobs.js";
import { runOwner } from "./container.js";
import type { PassRow, RunCtx, RunEngine, SideTurn } from "./engine.js";

export const PAUSE_ALL_GRACE_MS = 5 * 60_000;
/** Time the runner gets to cancel its turn and send its final usage and transcript. */
const CANCEL_GRACE_MS = 30_000;
const LIVE = ["queued", "starting", "running", "paused"] as const;

export class RunControlError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface Canceller {
  memberId: string;
  isAdmin: boolean;
}

const REDO_TEXT = "An Admin paused all Runs and your last turn was cut short. Carry on with the step where you left off.";

/**
 * Ending and holding Runs from outside: Cancel (Owner or Admin, any live state),
 * Admin pause-all and resume-all, and cancelling a removed Member's Runs.
 */
export function registerRunControl(deps: AppDeps, engine: RunEngine) {
  const pausedAll = async () => (await getSettings(deps.db)).pauseAll;

  // Pause-all stops admission and resuming: queued Runs wait with reason pause-all.
  deps.queue.stopChecks.push(async () => ((await pausedAll()) ? "pause-all" : null));

  // A running Run pauses before its next turn starts, and that turn is sent on resume.
  engine.beforeTurnListeners.push(async (ctx: RunCtx, pass: PassRow, prompt: string, sessionId: string | null, side?: SideTurn) => {
    if (!(await pausedAll())) return "continue";
    // A Judge starts afresh on resume, from the Proofs after the deterministic ones.
    if (side) {
      await engine.pause(ctx.run, "pause-all", null, { kind: "evaluate", passId: pass.id });
      return "handled";
    }
    if (sessionId && !pass.sessionId) await deps.db.update(schema.passes).set({ sessionId }).where(eq(schema.passes.id, pass.id));
    await engine.pause(ctx.run, "pause-all", null, { kind: "continue", passId: pass.id, text: prompt });
    return "handled";
  });

  // After the grace the turn was cancelled: pause now, and redo it on resume.
  engine.turnEndListeners.unshift(async (ctx: RunCtx, pass: PassRow) => {
    const pending = ctx.run.pendingStop as { kind?: string } | null;
    // A cancelled Run's last turn ends while the Cancel finishes; nothing else may act on it.
    if (pending?.kind === "cancel") return "handled";
    if (pending?.kind !== "pause-all") return "continue";
    await deps.db.update(schema.runs).set({ pendingStop: null }).where(eq(schema.runs.id, ctx.run.id));
    await engine.pause({ ...ctx.run, pendingStop: null }, "pause-all", null, { kind: "continue", passId: pass.id, text: REDO_TEXT });
    return "handled";
  });

  engine.workers.push(async () => {
    await deps.jobs.work(QUEUES.pauseAllGrace, async () => {
      await checkPauseAllGrace();
    });
    await deps.jobs.schedule(QUEUES.pauseAllGrace, "* * * * *");
  });

  /** Cancels the turns of Runs still running 5 minutes after pause-all went on. */
  async function checkPauseAllGrace(now = new Date()): Promise<number> {
    const s = await getSettings(deps.db);
    if (!s.pauseAll || !s.pauseAllSince || now.getTime() - s.pauseAllSince.getTime() < PAUSE_ALL_GRACE_MS) return 0;
    const claimed = await deps.db
      .update(schema.runs)
      .set({ pendingStop: { kind: "pause-all" } })
      .where(and(eq(schema.runs.state, "running"), sql`${schema.runs.pendingStop} is null`))
      .returning({ id: schema.runs.id });
    for (const { id } of claimed) {
      await engine.log(id, "pause_all_grace_over", {});
      const res = (await deps.gateway.control(runOwner(id), { op: "cancel", reason: "an Admin paused all Runs" }).catch(() => ({ cancelled: false }))) as { cancelled: boolean };
      // No turn was running; the next one will pause before it starts.
      if (!res.cancelled) await deps.db.update(schema.runs).set({ pendingStop: null }).where(eq(schema.runs.id, id));
    }
    return claimed.length;
  }

  async function affected(): Promise<number> {
    const [row] = await deps.db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.runs)
      .where(sql`${schema.runs.state} in ('queued', 'starting', 'running') or (${schema.runs.state} = 'paused' and ${schema.runs.reason} = 'pause-all')`);
    return row?.n ?? 0;
  }

  async function status() {
    const s = await getSettings(deps.db);
    return { pauseAll: s.pauseAll, since: s.pauseAllSince, affected: await affected() };
  }

  async function pauseAll(by: string) {
    const s = await getSettings(deps.db);
    if (!s.pauseAll) {
      await updateSettings(deps.db, { pauseAll: true, pauseAllSince: new Date() });
      await audit(deps.db, { actorId: by, action: "runs.paused_all", recordType: "instance", recordId: "runs", details: { affected: await affected() } });
    }
    return status();
  }

  async function resumeAll(by: string) {
    const s = await getSettings(deps.db);
    if (s.pauseAll) {
      await updateSettings(deps.db, { pauseAll: false, pauseAllSince: null });
      await deps.db.transaction(async (tx) => {
        const paused = await tx.select({ id: schema.runs.id }).from(schema.runs).where(and(eq(schema.runs.state, "paused"), eq(schema.runs.reason, "pause-all")));
        for (const r of paused) await engine.requeue(tx, r.id, null, { resumedAll: true });
        await audit(tx, { actorId: by, action: "runs.resumed_all", recordType: "instance", recordId: "runs", details: { resumed: paused.length } });
      });
      deps.queue.kick();
    }
    return status();
  }

  /** Cancels a live Run: the runner gets 30 s to wrap up, then containers stop and the Run ends Cancelled. */
  async function cancel(runId: string, by: Canceller | null, reason = "cancelled"): Promise<void> {
    const [run] = await deps.db.select().from(schema.runs).where(eq(schema.runs.id, runId));
    if (!run) throw new RunControlError(404, "not_found", "No such Run.");
    if (by && !by.isAdmin && run.ownerId !== by.memberId) throw new RunControlError(403, "forbidden", "Only the Run's Owner or an Admin can cancel it.");
    if (!(LIVE as readonly string[]).includes(run.state)) throw new RunControlError(409, "not_live", "The Run has already ended.");
    if (run.state === "running") {
      await deps.db.update(schema.runs).set({ pendingStop: { kind: "cancel" } }).where(eq(schema.runs.id, runId));
      await deps.gateway.control(runOwner(runId), { op: "shutdown" }, CANCEL_GRACE_MS).catch(() => undefined);
    }
    const message = by ? null : "The Run's Owner was removed.";
    const finish = async () => {
      const [now] = await deps.db.select().from(schema.runs).where(eq(schema.runs.id, runId));
      if (!now || !(LIVE as readonly string[]).includes(now.state)) return;
      await engine.end(now, "cancelled", reason, message);
    };
    // A start holds the Run's chain for minutes, and a Queued Run may be admitted meanwhile:
    // the start's own checks see the Cancel and clean up. Only live turns and answers share the chain.
    if (run.state === "running" || run.state === "paused") await engine.serial(runId, finish);
    else await finish();
    if (by) await audit(deps.db, { actorId: by.memberId, action: "run.cancelled", recordType: "run", recordId: runId, details: { from: run.state } });
  }

  deps.events.on("member.removed", async ({ memberId }) => {
    const live = await deps.db
      .select({ id: schema.runs.id })
      .from(schema.runs)
      .where(and(eq(schema.runs.ownerId, memberId), inArray(schema.runs.state, [...LIVE])));
    for (const r of live) await cancel(r.id, null, "owner_removed").catch((e: unknown) => console.error(`cancelling run ${r.id} failed`, e));
  });

  return { cancel, pauseAll, resumeAll, status, checkPauseAllGrace };
}

export type RunControl = ReturnType<typeof registerRunControl>;
