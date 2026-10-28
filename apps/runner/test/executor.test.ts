import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { AcpAdapter, fakeProfile } from "@one-loop/adapter-acp";
import type { TurnEnded } from "@one-loop/protocol";
import { TurnExecutor } from "../src/executor.js";

const fakeBin = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fake-agent/dist/main.js");
const home = mkdtempSync(join(tmpdir(), "exec-home-"));
const cwd = mkdtempSync(join(tmpdir(), "exec-cwd-"));
const script = (actions: unknown[]) => "Work.\n```fake-agent\n" + JSON.stringify(actions) + "\n```";

let executors: TurnExecutor[] = [];
afterEach(async () => {
  for (const e of executors) await e.stop();
  executors = [];
});

async function make() {
  const events: Array<{ kind: string; payload: unknown }> = [];
  const ex = new TurnExecutor({
    emit: (kind, payload) => events.push({ kind, payload }),
    spawn: (c, a, o) => spawn(c, a, o),
    launch: { proxyUrl: "http://proxy", proxyToken: "tok", home, webToolsAllowed: true },
    makeAdapter: () => new AcpAdapter(fakeProfile, { command: process.execPath, args: [fakeBin], env: { PATH: process.env.PATH ?? "", HOME: home }, files: [] }, (c, a, o) => spawn(c, a, o), cwd),
  });
  await ex.start();
  executors.push(ex);
  const ended = () => events.filter((e) => e.kind === "turn_ended").map((e) => e.payload as TurnEnded);
  return { ex, events, ended };
}

const turn = (over: Record<string, unknown>) => ({ turnId: "t1", sessionKey: "step:a", harness: "fake", cwd, text: "x", ...over });

describe("TurnExecutor", () => {
  it("plays a turn, streams updates, and reports output and Proposals", async () => {
    const { ex, events, ended } = await make();
    ex.prompt(turn({ outputFields: { summary: "string" }, gated: [{ action: "push", ask: true }], text: script([{ say: "hi" }, { usage: { costUsd: 0.5 } }, { call: { tool: "propose_push", args: {} } }, { submit: { summary: "ok" } }]) }));
    expect(() => ex.prompt(turn({}))).toThrow(/already running/);
    await ex.idle();
    expect(events.map((e) => e.kind)).toContain("agent_message_chunk");
    expect(ended()[0]).toMatchObject({ stopReason: "end_turn", output: { summary: "ok" }, nudged: false, costUsd: 0.5, proposals: [{ action: "push", args: {} }], error: null });
  });

  it("nudges exactly once when a turn ends without a valid submit_output", async () => {
    const { ex, ended, events } = await make();
    ex.prompt(turn({ outputFields: { n: "number" }, text: script([{ call: { tool: "submit_output", args: { n: "nope" } } }]) }));
    await ex.idle();
    const r = ended()[0]!;
    expect(r.nudged).toBe(true);
    expect(events.find((e) => e.kind === "output_nudge")?.payload).toMatchObject({ error: expect.stringMatching(/Expected number/) });
    // The nudge prompt has no script, so the fake fills a valid sample.
    expect(r.output).toEqual({ n: 0 });
  });

  it("reports a failed schema Proof after the nudge too misses", async () => {
    const { ex, ended } = await make();
    ex.prompt(turn({ sessionKey: "step:b", outputFields: { n: "number" }, text: script([{ say: "no output" }, { setNext: [{ say: "still nothing" }] }]) }));
    await ex.idle();
    expect(ended()[0]).toMatchObject({ nudged: true, output: null, outputError: "no submit_output call" });
  });

  it("doesn't nudge a turn that asked the Member a question", async () => {
    const { ex, ended } = await make();
    ex.prompt(turn({ outputFields: { n: "number" }, askMember: true, text: script([{ call: { tool: "ask_member", args: { question: "Which?" } } }]) }));
    await ex.idle();
    expect(ended()[0]).toMatchObject({ nudged: false, question: { question: "Which?", suggestions: [] }, outputError: null });
  });

  it("keeps one session per key across turns, and cancels a running turn", async () => {
    const { ex, ended } = await make();
    ex.prompt(turn({ turnId: "p1", sessionKey: "repeat:verify", text: script([{ say: "pass 1" }]) }));
    await ex.idle();
    ex.prompt(turn({ turnId: "p2", sessionKey: "repeat:verify", text: script([{ hang: true }]) }));
    await new Promise((r) => setTimeout(r, 300));
    expect(await ex.cancel()).toEqual({ cancelled: true });
    await ex.idle();
    const [a, b] = ended();
    expect(a!.sessionId).toBe(b!.sessionId);
    expect(b!.stopReason).toBe("cancelled");
    expect(await ex.cancel()).toEqual({ cancelled: false });
  });

  it("ends a turn cancelled before its session started, instead of letting it run", async () => {
    const { ex, ended } = await make();
    ex.prompt(turn({ turnId: "early", sessionKey: "step:early", text: script([{ hang: true }]) }));
    expect(await ex.cancel()).toEqual({ cancelled: true });
    await ex.idle();
    expect(ended()[0]).toMatchObject({ turnId: "early", stopReason: "cancelled" });
  });

  it("resumes a session id it doesn't hold yet, as after a pause", async () => {
    const first = await make();
    first.ex.prompt(turn({ sessionKey: "step:c", text: script([{ say: "before pause" }]) }));
    await first.ex.idle();
    const sid = first.ended()[0]!.sessionId!;
    await first.ex.stop();
    const second = await make();
    second.ex.prompt(turn({ sessionKey: "step:c", resumeSessionId: sid, text: script([{ say: "after" }]) }));
    await second.ex.idle();
    expect(second.ended()[0]).toMatchObject({ sessionId: sid, stopReason: "end_turn" });
  });

  it("reports an error when the Harness can't start", async () => {
    const events: Array<{ kind: string; payload: unknown }> = [];
    const ex = new TurnExecutor({ emit: (k, p) => events.push({ kind: k, payload: p }), spawn: (c, a, o) => spawn(c, a, o), launch: { proxyUrl: "", proxyToken: "", home, webToolsAllowed: true } });
    await ex.start();
    executors.push(ex);
    ex.prompt(turn({ harness: "nope" }));
    await ex.idle();
    expect(events.at(-1)).toMatchObject({ kind: "turn_ended", payload: { error: expect.stringMatching(/no Harness profile/) } });
  });
});
