import { and, eq, inArray, schema } from "@one-loop/db";
import type { AppDeps } from "../context.js";
import { InboxError, type InboxRow } from "../inbox/service.js";
import type { PassRow, RunCtx, RunEngine } from "./engine.js";
import { localOnly } from "./container.js";
import { appendRunEvent } from "./events.js";

export interface ApproveLine {
  id: string;
  type: "output" | "proposal";
  proposalId?: string;
  action?: string;
  summary: string;
  detail: unknown;
}

/** "If you approve, one-loop will…" for a Proposal. */
export function describeProposal(action: string, args: Record<string, unknown>, declaration: Record<string, unknown>, localOnly = false): string {
  switch (action) {
    case "push":
      return `push the Run's branch${args.message ? ` with the commit message "${String(args.message)}"` : ""}`;
    case "open_change_request":
      // A Workspace of local repos has no git host to open one on (ADR 0032).
      return localOnly ? "mark the Run's branch ready in your local repo, to review and merge with git" : `open a pull/merge request titled "${String(args.title ?? "")}"`;
    case "deploy":
      return `deploy the Run's work to ${String(declaration.environment ?? "the Environment")}`;
    case "post_reply":
      return "post a reply on the Run's issue";
    case "hand_off":
      return `raise a follow-on Run of ${String(declaration.loop ?? "another Loop")}`;
    default:
      return action.replace(/_/g, " ");
  }
}

const decisionsSchema = (lines: ApproveLine[], answer: Record<string, unknown>) => {
  const decisions = (answer.decisions ?? {}) as Record<string, { approve?: boolean; note?: string }>;
  for (const l of lines) {
    const d = decisions[l.id];
    if (!d || typeof d.approve !== "boolean") throw new InboxError(400, "undecided", "Approve or reject every line.");
    if (!d.approve && !d.note?.trim()) throw new InboxError(400, "note_required", "A rejection needs a note: it's the agent's feedback.");
  }
  return decisions;
};

/**
 * Approval Proofs and Proposals that need a yes. Once a step's deterministic Proofs
 * pass, the Run pauses with one Approve item: one line per output and Proposal.
 */
export function registerApprovals(deps: AppDeps, engine: RunEngine): void {
  engine.afterProofs.push(async (ctx: RunCtx, pass: PassRow) => {
    const { step } = ctx.steps[ctx.run.stepIndex]!;
    const [given] = await deps.db.select().from(schema.proofResults).where(and(eq(schema.proofResults.passId, pass.id), eq(schema.proofResults.kind, "approval")));
    if (given?.ok) return "continue";
    const pending = await deps.db.select().from(schema.proposals).where(and(eq(schema.proposals.passId, pass.id), eq(schema.proposals.state, "recorded")));
    const needsApproval = step.proof.some((p) => "approval" in p);
    const lines: ApproveLine[] = [];
    if (needsApproval) lines.push({ id: "output", type: "output", summary: `Approve the output of ${step.title ?? step.id}`, detail: pass.output });
    const local = await localOnly(deps, ctx.ws.id);
    for (const p of pending.filter((x) => x.needsYes)) lines.push({ id: p.id, type: "proposal", proposalId: p.id, action: p.action, summary: `If you approve, one-loop will ${describeProposal(p.action, p.args, p.declaration, local)}.`, detail: p.args });
    // Proposals that don't ask are approved with the Proof.
    const auto = pending.filter((x) => !x.needsYes).map((x) => x.id);
    if (auto.length) await deps.db.update(schema.proposals).set({ state: "approved", decidedAt: new Date() }).where(inArray(schema.proposals.id, auto));
    if (!lines.length) return "continue";
    await engine.pause(ctx.run, "inbox", { kind: "approve", payload: { passId: pass.id, stepId: step.id, lines } }, { kind: "evaluate", passId: pass.id });
    return "handled";
  });

  deps.inbox.onAnswer("approve", async (item: InboxRow, answer: Record<string, unknown>) => {
    const lines = (item.payload.lines ?? []) as ApproveLine[];
    const decisions = decisionsSchema(lines, answer);
    const passId = String(item.payload.passId);
    const rejected = lines.filter((l) => decisions[l.id]!.approve === false);
    const feedback = rejected.map((l) => `${l.summary.replace(/^If you approve, one-loop will /, "Rejected: ")} — ${decisions[l.id]!.note}`).join("\n");
    await engine.serial(item.runId!, async () => {
      const [run] = await deps.db.select().from(schema.runs).where(eq(schema.runs.id, item.runId!));
      if (!run || run.state !== "paused") return;
      await deps.db.transaction(async (tx) => {
        if (!(await deps.inbox.resolve(tx, item.id, "answered", { decisions }))) return;
        const now = new Date();
        if (rejected.length) {
          // Any rejection is a failed Proof: the note is feedback and the step's Proposals are dropped.
          await tx.insert(schema.proofResults).values({ passId, kind: "approval", ok: false, output: feedback, reasons: rejected.map((l) => decisions[l.id]!.note!) });
          await tx.update(schema.proposals).set({ state: "dropped", decidedAt: now }).where(and(eq(schema.proposals.passId, passId), inArray(schema.proposals.state, ["recorded", "approved"])));
          await appendRunEvent(tx, run.id, "approval_answered", { passId, approved: false, feedback });
          await engine.requeue(tx, run.id, { kind: "rejected", passId, feedback: `The Owner rejected this step's work:\n${feedback}` });
        } else {
          await tx.insert(schema.proofResults).values({ passId, kind: "approval", ok: true, output: "", reasons: [] });
          const ids = lines.filter((l) => l.proposalId).map((l) => l.proposalId!);
          if (ids.length) await tx.update(schema.proposals).set({ state: "approved", decidedAt: now }).where(inArray(schema.proposals.id, ids));
          await appendRunEvent(tx, run.id, "approval_answered", { passId, approved: true });
          await engine.requeue(tx, run.id, { kind: "evaluate", passId });
        }
      });
    });
    deps.queue.kick();
  });
}
