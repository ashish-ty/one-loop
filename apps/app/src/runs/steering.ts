import { and, asc, eq, schema, sql } from "@one-loop/db";
import type { TurnEnded } from "@one-loop/protocol";
import type { AppDeps } from "../context.js";
import { runOwner } from "./container.js";
import type { PassRow, RunCtx, RunEngine } from "./engine.js";
import { appendRunEvent } from "./events.js";

export class SteeringError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Steering notes: only the Owner sends them; they wait for the Run's next turn.
 * Interrupt cancels the current turn and re-prompts the same step with the note,
 * dropping that turn's Proposals. Notes never answer an Inbox item (ADR 0015).
 */
export function registerSteering(deps: AppDeps, engine: RunEngine) {
  engine.turnEndListeners.unshift(async (ctx: RunCtx, pass: PassRow, t: TurnEnded) => {
    const pending = ctx.run.pendingStop as { kind?: string } | null;
    if (pending?.kind !== "interrupt") return "continue";
    await deps.db.transaction(async (tx) => {
      await tx.update(schema.runs).set({ pendingStop: null }).where(eq(schema.runs.id, ctx.run.id));
      for (const p of t.proposals) await tx.insert(schema.proposals).values({ runId: ctx.run.id, passId: pass.id, action: p.action, args: p.args, needsYes: false, state: "dropped", note: "Dropped when the turn was interrupted." });
      await appendRunEvent(tx, ctx.run.id, "turn_interrupted", { passId: pass.id, droppedProposals: t.proposals.length });
    });
    await engine.runTurn({ ...ctx, run: { ...ctx.run, pendingStop: null } }, pass, "The Run's Owner interrupted your turn with a steering note. Redo this step with it in mind.", pass.sessionId);
    return "handled";
  });

  return {
    async send(runId: string, by: { id: string }, text: string, interrupt: boolean) {
      const [run] = await deps.db.select().from(schema.runs).where(eq(schema.runs.id, runId));
      if (!run) throw new SteeringError(404, "No such Run.");
      if (run.ownerId !== by.id) throw new SteeringError(403, "Only the Run's Owner steers it.");
      if (["done", "failed", "cancelled"].includes(run.state)) throw new SteeringError(409, "The Run has ended.");
      const [note] = await deps.db.transaction(async (tx) => {
        const rows = await tx.insert(schema.steeringNotes).values({ runId, text, interrupt, sentBy: by.id }).returning();
        await appendRunEvent(tx, runId, "steering_note", { id: rows[0]!.id, text, interrupt });
        return rows;
      });
      if (interrupt && run.state === "running") {
        const claimed = await deps.db
          .update(schema.runs)
          .set({ pendingStop: { kind: "interrupt", noteId: note!.id } })
          .where(and(eq(schema.runs.id, runId), eq(schema.runs.state, "running"), sql`${schema.runs.pendingStop} is null`))
          .returning({ id: schema.runs.id });
        if (claimed.length) {
          const res = (await deps.gateway.control(runOwner(runId), { op: "cancel", reason: "interrupted by a steering note" }).catch(() => ({ cancelled: false }))) as { cancelled: boolean };
          // No turn running: the note simply waits for the next one.
          if (!res.cancelled) await deps.db.update(schema.runs).set({ pendingStop: null }).where(eq(schema.runs.id, runId));
        }
      }
      return note!;
    },
    async list(runId: string) {
      return deps.db.select().from(schema.steeringNotes).where(eq(schema.steeringNotes.runId, runId)).orderBy(asc(schema.steeringNotes.sentAt));
    },
  };
}

export type Steering = ReturnType<typeof registerSteering>;
