import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, startHarness, type Harness, type Session } from "./harness.js";

let h: Harness;
let builder: Session;
let owner: Session;
let wsId: string;
let emptyWsId: string;

const script = (actions: unknown[]) => "Do the request.\n```fake-agent\n" + JSON.stringify(actions) + "\n```";
const loopDef = (name: string, step: Record<string, unknown>) => ({ name, harness: "fake", inputs: [{ name: "request", type: "string", required: true }], steps: [{ id: "do-it", ...step }] });

async function createLoop(name: string, step: Record<string, unknown>): Promise<string> {
  const res = await h.app.inject({ method: "POST", url: "/api/loops", ...as(builder), payload: { home: "catalog", definition: loopDef(name, step) } });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().id;
}

async function waitForEnd(runId: string, timeoutMs = 180_000, also: string[] = []): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const res = (await h.app.inject({ method: "GET", url: `/api/runs/${runId}`, ...as(owner) })).json();
    if (["done", "failed", "cancelled", ...also].includes(res.run.state)) return res;
    if (Date.now() > deadline) throw new Error(`Run still ${res.run.state}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

beforeAll(async () => {
  h = await startHarness({}, { launcher: true, listen: true });
  const admin = await h.login("github", "first-admin");
  builder = await h.member("run-builder", "builder");
  owner = await h.member("run-owner", "contributor");
  await h.pool.query("insert into instance_settings (id, run_cpus, run_memory_mb) values (1, 4, 8192) on conflict (id) do update set run_cpus = 4, run_memory_mb = 8192");
  h.fake.github.addRepo({ fullPath: "acme/site", defaultBranch: "main" });
  const avail = (await h.app.inject({ method: "GET", url: "/api/admin/repositories/available?host=github", ...as(admin) })).json().repositories as Array<{ externalId: string; fullPath: string }>;
  const repoId = (await h.app.inject({ method: "POST", url: "/api/admin/repositories", ...as(admin), payload: { host: "github", externalId: avail.find((r) => r.fullPath === "acme/site")!.externalId } })).json().repository.id;
  const ws = await h.app.inject({ method: "POST", url: "/api/workspaces", ...as(builder), payload: { name: "site", repositories: [{ repositoryId: repoId, dir: "site" }], setupSteps: [], startSteps: ["touch started.txt"], cpus: 1, memoryMb: 1024, diskGb: 10, checkCommand: "test -f README.md" } });
  wsId = ws.json().id;
  const snap = (await h.app.inject({ method: "GET", url: `/api/workspaces/${wsId}`, ...as(builder) })).json().workspace.snapshot.latest.id;
  expect(await h.deps.snapshots.build(snap)).toBe("good");
  const empty = await h.app.inject({ method: "POST", url: "/api/workspaces", ...as(builder), payload: { name: "never-built", repositories: [{ repositoryId: repoId, dir: "site" }], cpus: 1, memoryMb: 1024, diskGb: 10 } });
  emptyWsId = empty.json().id;
  await h.pool.query("update snapshots set state = 'failed' where workspace_id = $1", [emptyWsId]);
  await h.deps.engine.startWorkers();
  h.deps.queue.start(500);
}, 600_000);

afterAll(async () => {
  h.deps.queue.stop();
  await h.stop();
});

describe("raising and running a one-step Loop", () => {
  it("fails setup at once, with no agent spend, on a Workspace with no good Snapshot", async () => {
    const loopId = await createLoop("Nothing", { prompt: "x", proof: [{ command: "true" }] });
    const res = await h.app.inject({ method: "POST", url: "/api/runs", ...as(owner), payload: { loopId, workspaceId: emptyWsId, requestText: "try" } });
    expect(res.json().state).toBe("failed");
    const run = (await h.app.inject({ method: "GET", url: `/api/runs/${res.json().id}`, ...as(owner) })).json();
    expect(run.run).toMatchObject({ state: "failed", reason: "setup" });
    expect(run.passes).toEqual([]);
  });

  it("refuses a Workspace bigger than allocatable capacity", async () => {
    const loopId = await createLoop("Big", { prompt: "x", proof: [{ command: "true" }] });
    await h.pool.query("update instance_settings set run_cpus = 0.5");
    try {
      const res = await h.app.inject({ method: "POST", url: "/api/runs", ...as(owner), payload: { loopId, workspaceId: wsId, requestText: "try" } });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe("too_big");
    } finally {
      await h.pool.query("update instance_settings set run_cpus = 4");
    }
  });

  it("runs to Done: checkout, start steps, one turn, command then schema Proof, output stored by name", async () => {
    const loopId = await createLoop("Do it", {
      prompt: script([{ say: "on it" }, { run: "git rev-parse --abbrev-ref HEAD > branch.txt && test -f started.txt" }, { writeFile: { path: "done.txt", content: "ok" } }, { submit: { summary: "made done.txt" } }]),
      output: { summary: "string" },
      proof: [{ schema: true }, { command: "test -f done.txt" }, { command: "@check" }],
    });
    const res = await h.app.inject({ method: "POST", url: "/api/runs", ...as(owner), payload: { loopId, workspaceId: wsId, requestText: "Make done.txt" } });
    expect(res.statusCode, res.body).toBe(201);
    const done = await waitForEnd(res.json().id);
    expect(done.run).toMatchObject({ state: "done", outputs: { "do-it": { summary: "made done.txt" } } });
    const passes = done.passes as Array<{ state: string; proofs: Array<{ kind: string; ok: boolean }> }>;
    expect(passes).toHaveLength(1);
    expect(passes[0]!.proofs.map((p) => [p.kind, p.ok])).toEqual([["command", true], ["command", true], ["schema", true]]);

    const events = (await h.app.inject({ method: "GET", url: `/api/runs/${res.json().id}/events`, ...as(owner) })).json().events as Array<{ kind: string; payload: { state?: string } }>;
    const states = events.filter((e) => e.kind === "state").map((e) => e.payload.state);
    expect(states).toEqual(["queued", "starting", "running", "done"]);
    expect(events.map((e) => e.kind)).toEqual(expect.arrayContaining(["checkout", "start_steps", "step_started", "turn_started", "agent_message_chunk", "turn_ended", "step_ended"]));

    const runId = res.json().id as string;
    const branch = (done.run as { branch: string }).branch;
    expect(branch).toMatch(/^one-loop\/[0-9a-f]{6}-make-done-txt$/);
    await expect.poll(() => h.deps.launcher.list({ kind: "run", id: runId }), { timeout: 20_000 }).toEqual([]);
    const vol = execFileSync("docker", ["run", "--rm", "-v", `ol-run-${runId}-ws:/w`, "alpine:3.20", "cat", "/w/site/branch.txt"], { encoding: "utf8" }).trim();
    expect(vol).toBe(branch);
    expect((await h.pool.query("select count(*)::int as n from reservations where owner_id = $1 and released_at is null", [runId])).rows[0].n).toBe(0);
  });

  it("retries a failed command Proof, then pauses at the Stop rule, keeping the Proof output", async () => {
    const loopId = await createLoop("Fails", { prompt: script([{ say: "nope" }]), proof: [{ command: "echo boom && exit 3" }] });
    const res = await h.app.inject({ method: "POST", url: "/api/runs", ...as(owner), payload: { loopId, workspaceId: wsId, requestText: "Fail please" } });
    const done = await waitForEnd(res.json().id, 180_000, ["paused"]);
    expect(done.run).toMatchObject({ state: "paused", reason: "inbox" });
    expect((done.passes as unknown[]).length).toBe(2);
    const proof = (done.passes as Array<{ proofs: Array<{ ok: boolean; output: string; reasons: string[] }> }>)[0]!.proofs[0]!;
    expect(proof.ok).toBe(false);
    expect(proof.output).toContain("boom");
  });

  it("deletes ended Runs' volumes after 7 days", async () => {
    const { rows } = await h.pool.query("select id from runs where state = 'done' limit 1");
    const id = rows[0].id as string;
    await h.pool.query("update runs set ended_at = now() - interval '8 days' where id = $1", [id]);
    expect(await h.deps.engine.pruneVolumes()).toBeGreaterThanOrEqual(1);
    const vols = execFileSync("docker", ["volume", "ls", "-q", "--filter", `name=ol-run-${id}`], { encoding: "utf8" }).trim();
    expect(vols).toBe("");
  });
});
