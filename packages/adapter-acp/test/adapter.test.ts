import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AcpAdapter } from "../src/acp-adapter.js";
import { OneLoopTools } from "../src/mcp-host.js";
import { fakeProfile, profileFor } from "../src/profiles.js";
import type { AdapterEvent, SessionOpts } from "../src/types.js";

const fakeBin = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fake-agent/dist/main.js");
const home = mkdtempSync(join(tmpdir(), "fake-home-"));
const cwd = mkdtempSync(join(tmpdir(), "fake-cwd-"));
const tools = new OneLoopTools();

function adapter(): AcpAdapter {
  return new AcpAdapter(fakeProfile, { command: process.execPath, args: [fakeBin], env: { PATH: process.env.PATH ?? "", HOME: home }, files: [] }, (c, a, o) => spawn(c, a, o), cwd);
}

const opts = (over: Partial<SessionOpts> = {}): SessionOpts => ({ cwd, model: null, tools: { allow: [], deny: [] }, webAccess: false, mcpServers: [tools.descriptor], ...over });
const script = (actions: unknown[]) => "Do it.\n```fake-agent\n" + JSON.stringify(actions) + "\n```";

async function collect(it: AsyncIterable<AdapterEvent>): Promise<AdapterEvent[]> {
  const out: AdapterEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

beforeAll(async () => {
  await tools.start();
});
afterAll(async () => {
  await tools.stop();
});

describe("generic ACP Adapter against the fake agent", () => {
  it("starts a session, prompts, and streams the turn to its end", async () => {
    const a = adapter();
    const id = await a.startSession(opts());
    tools.beginTurn({ outputFields: {}, gated: [], askMember: false });
    const events = await collect(a.prompt(id, { text: script([{ say: "hello" }, { think: "hmm" }, { usage: { costUsd: 0.12 } }]) }));
    const kinds = events.map((e) => (e.type === "update" ? e.update.sessionUpdate : e.type));
    expect(kinds).toEqual(["agent_message_chunk", "agent_thought_chunk", "usage_update", "turn_end"]);
    expect(events.at(-1)).toEqual({ type: "turn_end", stopReason: "end_turn" });
    await a.close();
  });

  it("answers permission requests from the tools rule, never a person", async () => {
    const a = adapter();
    const id = await a.startSession(opts({ tools: { allow: [], deny: ["Bash(rm *)"] } }));
    tools.beginTurn({ outputFields: {}, gated: [], askMember: false });
    const events = await collect(a.prompt(id, { text: script([{ tool: { title: "Run", command: "echo allowed" } }, { tool: { title: "Run", command: "git push origin main" } }, { tool: { title: "Run", command: "rm -rf x" } }]) }));
    const decisions = events.filter((e) => e.type === "permission").map((e) => (e as { decision: string }).decision);
    expect(decisions).toEqual(["allow", "deny", "deny"]);
    await a.close();
  });

  it("records submit_output, Proposals and ask_member through the MCP tools, returning at once", async () => {
    const a = adapter();
    const id = await a.startSession(opts());
    tools.beginTurn({ outputFields: { summary: "string", changed: "boolean" }, gated: [{ action: "push", ask: true }, { action: "open_change_request", ask: true }], askMember: true });
    const t0 = Date.now();
    await collect(
      a.prompt(id, {
        text: script([
          { call: { tool: "submit_output", args: { summary: 1 } } },
          { submit: { summary: "done", changed: true } },
          { call: { tool: "propose_push", args: { message: "Fix it" } } },
          { call: { tool: "propose_open_change_request", args: { title: "Fix", body: "Body" } } },
          { call: { tool: "ask_member", args: { question: "Which base?", suggestions: ["main"] } } },
        ]),
      }),
    );
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(tools.result).toEqual({
      output: { summary: "done", changed: true },
      outputError: null,
      proposals: [
        { action: "push", args: { message: "Fix it" } },
        { action: "open_change_request", args: { title: "Fix", body: "Body" } },
      ],
      question: { question: "Which base?", suggestions: ["main"] },
    });
    await a.close();
  });

  it("keeps the validation error for a bad output, and offers only the step's tools", async () => {
    const a = adapter();
    const id = await a.startSession(opts());
    tools.beginTurn({ outputFields: { n: "number" }, gated: [], askMember: false });
    await collect(a.prompt(id, { text: script([{ call: { tool: "submit_output", args: { n: "x" } } }, { call: { tool: "propose_push", args: {} } }]) }));
    expect(tools.result.output).toBeNull();
    expect(tools.result.outputError).toMatch(/n: Expected number/);
    expect(tools.result.proposals).toEqual([]);
    tools.beginNudge();
    expect(tools.result.outputError).toBeNull();
    await a.close();
  });

  it("fills a sample output when the script says nothing", async () => {
    const a = adapter();
    const id = await a.startSession(opts());
    tools.beginTurn({ outputFields: { verdict: "enum:bug|not-a-bug" }, gated: [], askMember: false });
    await collect(a.prompt(id, { text: "No script here" }));
    expect(tools.result.output).toEqual({ verdict: "bug" });
    await a.close();
  });

  it("cancels a hung turn", async () => {
    const a = adapter();
    const id = await a.startSession(opts());
    tools.beginTurn({ outputFields: {}, gated: [], askMember: false });
    setTimeout(() => void a.cancel(id), 300);
    const events = await collect(a.prompt(id, { text: script([{ say: "working" }, { hang: true }]) }));
    expect(events.at(-1)).toEqual({ type: "turn_end", stopReason: "cancelled" });
    await a.close();
  });

  it("resumes a saved session in a new Harness process", async () => {
    const first = adapter();
    const id = await first.startSession(opts());
    tools.beginTurn({ outputFields: {}, gated: [], askMember: false });
    await collect(first.prompt(id, { text: script([{ say: "one" }]) }));
    await first.close();
    const second = adapter();
    await second.resumeSession(id, opts());
    await collect(second.prompt(id, { text: script([{ say: "two" }]) }));
    const state = JSON.parse(readFileSync(join(home, ".fake-agent", `${id}.json`), "utf8")) as { prompts: string[] };
    expect(state.prompts).toHaveLength(2);
    await second.close();
  });

  it("ends the turn with an error when the Harness dies or fails", async () => {
    const a = adapter();
    const id = await a.startSession(opts());
    tools.beginTurn({ outputFields: {}, gated: [], askMember: false });
    const failed = await collect(a.prompt(id, { text: script([{ fail: "model unavailable" }]) }));
    expect(failed.at(-1)).toMatchObject({ type: "turn_end", stopReason: "error" });
    const died = await collect(a.prompt(id, { text: script([{ exit: 3 }]) }));
    expect(died.at(-1)).toMatchObject({ type: "turn_end", stopReason: "error", error: expect.stringMatching(/exited/) });
    await a.close();
  });

  it("refuses to prompt a session it doesn't know", async () => {
    const a = adapter();
    await expect(collect(a.prompt("nope", { text: "x" }))).rejects.toThrow(/no session/);
    await a.close();
  });
});

describe("profiles", () => {
  it("won't select the fake Harness outside the test image", () => {
    expect(() => profileFor("fake", {})).toThrow(/test image/);
    expect(() => profileFor("fake", { ONE_LOOP_ALLOW_FAKE: "1" })).toThrow(/test image/); // binary missing at its image path
    expect(() => profileFor("codex", {})).toThrow(/no Harness profile/);
  });
});
