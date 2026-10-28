import { describe, expect, it } from "vitest";
import { groupActivity, type RunEvent } from "./activity.js";

let seq = 0;
const ev = (kind: string, payload: Record<string, unknown>): RunEvent => ({ seq: ++seq, kind, source: "runner", payload, at: "" });

describe("groupActivity", () => {
  it("groups by Pass, merges message chunks and tool-call updates, and keeps Run-level events apart", () => {
    const events = [
      ev("state", { state: "running" }),
      ev("step_started", { stepId: "plan", pass: 1, passId: "p1" }),
      ev("agent_message_chunk", { turnId: "p1", update: { content: { type: "text", text: "Hello " } } }),
      ev("agent_message_chunk", { turnId: "p1", update: { content: { type: "text", text: "there" } } }),
      ev("tool_call", { turnId: "p1", update: { toolCallId: "t1", title: "Terminal", kind: "execute", status: "pending", rawInput: {} } }),
      ev("tool_call_update", { turnId: "p1", update: { toolCallId: "t1", title: "ls", status: "completed", rawInput: { command: "ls" }, rawOutput: "a b" } }),
      ev("permission_answered", { turnId: "p1", tool: "git push", decision: "deny", reason: "Gated" }),
      ev("step_ended", { stepId: "plan", passId: "p1", ok: false, proofs: [{ kind: "command", ok: false, reasons: ["exit 1"] }] }),
      ev("state", { state: "failed", reason: "proof" }),
    ];
    const groups = groupActivity(events);
    expect(groups.map((g) => [g.passId, g.label])).toEqual([[null, "Run"], ["p1", "plan · pass 1"]]);
    const pass = groups[1]!;
    expect(pass.items[0]).toMatchObject({ type: "event", text: "Step plan, pass 1 started" });
    expect(pass.items[1]).toMatchObject({ type: "message", role: "agent", text: "Hello there" });
    expect(pass.items[2]).toMatchObject({ type: "tool", title: "ls", status: "completed", input: { command: "ls" }, output: "a b" });
    expect(pass.items[3]).toMatchObject({ type: "event", tone: "bad", text: "Denied git push: Gated" });
    expect(pass.items[4]).toMatchObject({ type: "event", tone: "bad", text: "Step plan failed: ✗ command (exit 1)" });
    expect(pass.count).toBe(7);
    expect(groups[0]!.items.map((i) => (i as { text: string }).text)).toEqual(["State: running", "State: failed · proof"]);
  });

  it("labels Judge verdicts and Gated actions in their Pass", () => {
    const groups = groupActivity([
      ev("step_started", { stepId: "write", pass: 1, passId: "p9" }),
      ev("judge_started", { passId: "p9", index: 0, criteria: "Says hello\nmore" }),
      ev("judge_verdict", { passId: "p9", index: 0, ok: false, reasons: ["No greeting"] }),
      ev("proposal_failed", { proposalId: "x", action: "open_change_request", error: "Pushing failed." }),
    ]);
    const texts = groups.flatMap((g) => g.items.map((i) => ("text" in i ? i.text : "")));
    expect(texts).toContain("Judge 1 started: Says hello");
    expect(texts).toContain("Judge failed: No greeting");
    expect(texts).toContain("open change request failed: Pushing failed.");
  });
});
