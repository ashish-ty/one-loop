import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { failedBuildLog } from "../src/grilling/workspace-drafts.js";
import { as } from "./harness.js";
import { startRunWorld, type RunWorld } from "./run-setup.js";

let w: RunWorld;
let repoId: string;

beforeAll(async () => {
  w = await startRunWorld({ checkCommand: "true", setupSecrets: { NPM_TOKEN: "npm-setup-secret-9" } });
  await w.h.pool.query("update instance_settings set grilling_harness = 'fake', grilling_cpus = 8, grilling_memory_mb = 16384");
  repoId = (await w.h.pool.query("select id from repositories limit 1")).rows[0].id;
}, 900_000);
afterAll(async () => {
  await w?.stop();
});

type View = { conversation: { status: string; containerId: string | null }; messages: Array<{ role: string; kind: string; text: string; data: Record<string, unknown> | null }> };
const script = (actions: unknown[]) => "```fake-agent\n" + JSON.stringify(actions) + "\n```";
const view = async (id: string) => (await w.h.app.inject({ method: "GET", url: `/api/conversations/${id}`, ...as(w.builder) })).json() as View;
const post = (url: string, payload: Record<string, unknown> = {}) => w.h.app.inject({ method: "POST", url, ...as(w.builder), payload });

async function say(id: string, text: string, extra: Record<string, unknown> = {}): Promise<View> {
  const before = (await view(id)).messages.length;
  const res = await post(`/api/conversations/${id}/messages`, { text, ...extra });
  expect(res.statusCode, res.body).toBe(202);
  let v = await view(id);
  for (let i = 0; i < 400 && (v.conversation.status !== "idle" || v.messages.length < before + 2); i++) {
    await new Promise((r) => setTimeout(r, 250));
    v = await view(id);
  }
  return v;
}

describe("Workspace editor", () => {
  it("refuses Docker inside a Run when validating", async () => {
    const res = await post("/api/workspaces/validate", { definition: { name: "d", repositories: [{ repositoryId: repoId, dir: "app" }], setupSteps: ["docker compose up -d db"], cpus: 1, memoryMb: 512, diskGb: 5 } });
    expect(res.json().problems.join(" ")).toMatch(/Docker doesn't run inside a Run/);
    const fine = await post("/api/workspaces/validate", { definition: { name: "d", repositories: [{ repositoryId: repoId, dir: "app" }], setupSteps: ["pnpm install"], cpus: 1, memoryMb: 512, diskGb: 5 } });
    expect(fine.json().problems).toEqual([]);
  });

  it("Grilling reads the draft's Repositories read-only and drafts a Workspace, keeping secrets to names", async () => {
    const id = (await post("/api/conversations", { kind: "workspace_editor", title: "New Workspace" })).json().conversation.id as string;
    const definition = { name: "drafted", repositories: [{ repositoryId: repoId, dir: "app" }], setupSteps: ["true"], cpus: 1, memoryMb: 512, diskGb: 5, checkCommand: "test -f README.md", secrets: [{ name: "NPM_TOKEN", scope: "setup", value: "leaked-value-123" }] };
    const v = await say(id, `Set it up.\n${script([{ run: "test -f /workspace/app/README.md" }, { submit: { kind: "workspace_draft", text: "Here's a draft.", data: JSON.stringify({ definition }) } }])}`, { draft: { repositories: [{ repositoryId: repoId, dir: "app" }] } });
    const reply = v.messages.at(-1)!;
    expect(reply).toMatchObject({ kind: "workspace_draft", data: { problems: [], secrets: [{ name: "NPM_TOKEN", scope: "setup" }] } });
    expect(JSON.stringify(reply.data)).not.toContain("leaked-value-123");
    const [c] = await w.h.deps.launcher.list({ kind: "grilling", id });
    const mounts = JSON.parse(execFileSync("docker", ["inspect", "-f", "{{json .Mounts}}", c!.id], { encoding: "utf8" })) as Array<{ Destination: string; RW: boolean }>;
    expect(mounts.find((m) => m.Destination === "/workspace")?.RW).toBe(false);
  });

  it("carries the failed build's scrubbed log in the Builder's next message", async () => {
    const ws = await w.h.app.inject({ method: "POST", url: "/api/workspaces", ...as(w.builder), payload: { name: "fails", repositories: [{ repositoryId: repoId, dir: "app" }], setupSteps: ['echo "token is $NPM_TOKEN"; exit 3'], cpus: 1, memoryMb: 512, diskGb: 5, checkCommand: "true" } });
    const wsId = ws.json().id as string;
    await w.h.app.inject({ method: "PUT", url: `/api/workspaces/${wsId}/secrets/setup/NPM_TOKEN`, ...as(w.builder), payload: { value: "npm-setup-secret-9" } });
    const snap = (await w.h.app.inject({ method: "GET", url: `/api/workspaces/${wsId}`, ...as(w.builder) })).json().workspace.snapshot.latest.id;
    expect(await w.h.deps.snapshots.build(snap)).toBe("failed");
    const log = await failedBuildLog(w.h.deps, wsId);
    expect(log).toContain("failed at setup");
    expect(log).toContain("token is [redacted]");
    expect(log).not.toContain("npm-setup-secret-9");
    // The Builder's message carries it; Grilling answers as usual.
    const id = (await post("/api/conversations", { kind: "workspace_editor", workspaceId: wsId })).json().conversation.id as string;
    const v = await say(id, `Why did it fail?\n${script([{ submit: { kind: "question", text: "Reading the log." } }])}`, { attachBuildLog: true });
    expect(v.messages.at(-1)).toMatchObject({ kind: "question", text: "Reading the log." });
  });
});
