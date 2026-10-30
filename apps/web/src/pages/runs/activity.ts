export interface RunEvent {
  seq: number;
  kind: string;
  source: string;
  payload: Record<string, unknown> | null;
  at: string;
}

/** One row of the activity log: ACP update kinds and one-loop's own events, shown as they are. */
export type ActivityItem =
  | { type: "message"; role: "agent" | "thought"; text: string; seq: number }
  | { type: "tool"; id: string; title: string; kind: string; status: string; input: unknown; output: unknown; seq: number }
  | { type: "event"; kind: string; text: string; payload: unknown; seq: number; tone: "ok" | "bad" | "info" };

export interface ActivityGroup {
  /** The Pass this group belongs to, or null for Run-level events. */
  passId: string | null;
  label: string;
  items: ActivityItem[];
  count: number;
}

const textOf = (content: unknown): string => {
  const c = content as { type?: string; text?: string } | undefined;
  return c?.type === "text" ? (c.text ?? "") : c ? `[${c.type}]` : "";
};

function describeEvent(e: RunEvent): { text: string; tone: "ok" | "bad" | "info" } {
  const p = (e.payload ?? {}) as Record<string, unknown>;
  switch (e.kind) {
    case "state":
      return { text: `State: ${String(p.state)}${p.reason ? ` · ${String(p.reason)}` : ""}${p.message ? ` — ${String(p.message)}` : ""}`, tone: p.state === "failed" ? "bad" : p.state === "done" ? "ok" : "info" };
    case "step_started":
      return { text: `Step ${String(p.stepId)}, pass ${String(p.pass)} started`, tone: "info" };
    case "step_ended": {
      const proofs = (p.proofs as Array<{ kind: string; ok: boolean; reasons: string[] }> | undefined) ?? [];
      return { text: `Step ${String(p.stepId)} ${p.ok ? "passed" : "failed"}: ${proofs.map((x) => `${x.ok ? "✓" : "✗"} ${x.kind}${x.reasons.length ? ` (${x.reasons.join("; ")})` : ""}`).join(", ")}`, tone: p.ok ? "ok" : "bad" };
    }
    case "permission_answered":
      return { text: `${p.decision === "allow" ? "Allowed" : "Denied"} ${String(p.tool)}: ${String(p.reason)}`, tone: p.decision === "allow" ? "info" : "bad" };
    case "output_nudge":
      return { text: `Nudged for submit_output${p.error ? `: ${String(p.error)}` : ""}`, tone: "info" };
    case "turn_ended":
      return { text: `Turn ended: ${String(p.stopReason)}${p.error ? ` — ${String(p.error)}` : ""}`, tone: p.error ? "bad" : "info" };
    case "checkout":
      return { text: p.ok ? "Checked out the Run's branch" : "Checkout failed", tone: p.ok ? "info" : "bad" };
    case "start_steps":
      return { text: p.ok ? "Start steps passed" : "Start steps failed", tone: p.ok ? "info" : "bad" };
    case "deploy_queued":
      return { text: String(p.label ?? "Deploy queued"), tone: "info" };
    case "deploy_started":
      return { text: `Deploying to ${String(p.environment)}`, tone: "info" };
    case "deploy_live":
      return { text: `${String(p.environment)} is live: ${String(p.label ?? "")}`, tone: "ok" };
    case "deploy_failed":
      return { text: `Deploy to ${String(p.environment)} failed: ${String(p.error)}`, tone: "bad" };
    case "lease_ended":
      return { text: `Released the Environment (${String(p.reason).replace(/_/g, " ")})`, tone: "info" };
    case "environment_repair_started":
      return { text: `${String(p.environment)} stopped answering; repairing it (the hold clock is paused)`, tone: "bad" };
    case "environment_repaired":
      return { text: `Repaired ${String(p.environment)}`, tone: "ok" };
    case "environment_repair_failed":
      return { text: `Couldn't repair ${String(p.environment)}: ${String(p.error)}`, tone: "bad" };
    case "lease_hold_warning":
      return { text: `The hold on ${String(p.environment)} ends in about ${String(p.leftMinutes)} min`, tone: "bad" };
    case "judge_started":
      return { text: `Judge ${Number(p.index ?? 0) + 1} started: ${String(p.criteria ?? "").split("\n")[0]}`, tone: "info" };
    case "judge_verdict": {
      const reasons = (p.reasons as string[] | undefined) ?? [];
      return { text: `Judge ${p.ok ? "passed" : "failed"}${reasons.length ? `: ${reasons.join("; ")}` : ""}`, tone: p.ok ? "ok" : "bad" };
    }
    case "proposal_performed":
      return { text: `Performed ${String(p.action).replace(/_/g, " ")}`, tone: "ok" };
    case "proposal_failed":
      return { text: `${String(p.action).replace(/_/g, " ")} failed: ${String(p.error)}`, tone: "bad" };
    case "usage_update": {
      const cost = (p.update as { cost?: { amount: number } } | undefined)?.cost?.amount;
      return { text: cost !== undefined ? `Cost so far $${cost.toFixed(4)}` : "Usage update", tone: "info" };
    }
    default:
      return { text: e.kind.replace(/_/g, " "), tone: "info" };
  }
}

/** Groups events by step and Pass, merging message chunks and tool-call updates, in seq order. */
export function groupActivity(events: RunEvent[]): ActivityGroup[] {
  const groups: ActivityGroup[] = [];
  const byPass = new Map<string | null, ActivityGroup>();
  const tools = new Map<string, Extract<ActivityItem, { type: "tool" }>>();
  const group = (passId: string | null, label?: string): ActivityGroup => {
    let g = byPass.get(passId);
    if (!g) {
      g = { passId, label: label ?? (passId ? "Pass" : "Run"), items: [], count: 0 };
      byPass.set(passId, g);
      groups.push(g);
    }
    if (label) g.label = label;
    return g;
  };
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const passId = (p.passId as string | undefined) ?? (p.turnId as string | undefined) ?? null;
    const g = group(passId, e.kind === "step_started" ? `${String(p.stepId)} · pass ${String(p.pass)}` : undefined);
    g.count++;
    const update = p.update as Record<string, unknown> | undefined;
    if ((e.kind === "agent_message_chunk" || e.kind === "agent_thought_chunk") && update) {
      const role = e.kind === "agent_message_chunk" ? "agent" : "thought";
      const last = g.items.at(-1);
      const text = textOf(update.content);
      if (last?.type === "message" && last.role === role) last.text += text;
      else g.items.push({ type: "message", role, text, seq: e.seq });
      continue;
    }
    if ((e.kind === "tool_call" || e.kind === "tool_call_update") && update) {
      const id = String(update.toolCallId);
      const existing = tools.get(id);
      if (existing) {
        if (update.title) existing.title = String(update.title);
        if (update.status) existing.status = String(update.status);
        if (update.rawInput && Object.keys(update.rawInput as object).length) existing.input = update.rawInput;
        if (update.rawOutput !== undefined) existing.output = update.rawOutput;
      } else {
        const item = { type: "tool" as const, id, title: String(update.title ?? "tool"), kind: String(update.kind ?? "other"), status: String(update.status ?? "pending"), input: update.rawInput, output: update.rawOutput, seq: e.seq };
        tools.set(id, item);
        g.items.push(item);
      }
      continue;
    }
    if (["available_commands_update", "turn_started", "runner_started", "harness_launch", "harness_stderr", "plan_update", "session_info_update"].includes(e.kind)) continue;
    const d = describeEvent(e);
    g.items.push({ type: "event", kind: e.kind, text: d.text, payload: e.payload, seq: e.seq, tone: d.tone });
  }
  return groups;
}
