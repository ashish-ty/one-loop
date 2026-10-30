import { GATEWAY_PROTOCOL_VERSION, OLDEST_ACCEPTED_PROTOCOL } from "@one-loop/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GatewayClient } from "@one-loop/runner";
import { runOwner } from "../src/runs/container.js";
import { fakeScript, startRunWorld, type RunWorld } from "./run-setup.js";

let w: RunWorld;

beforeAll(async () => {
  w = await startRunWorld({ checkCommand: "true" });
}, 900_000);
afterAll(async () => {
  await w?.stop();
});

const events = async (runId: string) => (await w.h.pool.query("select seq, kind, payload from run_events where run_id = $1 order by seq", [runId])).rows as Array<{ seq: number; kind: string; payload: Record<string, unknown> }>;

describe("upgrades keep Runs running", () => {
  it("an app restart mid-Run loses no events and the Run finishes", async () => {
    const loopId = await w.createLoop("Outlive a restart", {
      steps: [{ id: "slow", prompt: fakeScript([{ say: "before the restart" }, { run: "sleep 12" }, { say: "after the restart" }]), proof: [{ command: "true" }] }],
    });
    const runId = await w.raise(loopId, "Keep going through an upgrade");
    await w.waitFor(runId, ["running"], 300_000);
    await expect.poll(async () => JSON.stringify(await events(runId)), { timeout: 120_000 }).toMatch(/before the restart/);
    const container = (await w.h.deps.launcher.list(runOwner(runId)))[0];

    await w.h.restartApp();

    const done = await w.waitFor(runId, ["done", "failed"], 300_000);
    expect(done.run.state, done.run.errorMessage ?? "").toBe("done");
    // The same container carried on: the Run never restarted.
    expect((await w.h.pool.query("select container_id from runs where id = $1", [runId])).rows[0].container_id).toBe(container?.id);
    const rows = await events(runId);
    expect(JSON.stringify(rows)).toMatch(/after the restart/);
    expect(rows.map((r) => r.seq)).toEqual(Array.from({ length: rows.length }, (_, i) => i + 1));
  }, 900_000);

  it("a runner older than the previous release fails its Run as too old for this version", async () => {
    expect(OLDEST_ACCEPTED_PROTOCOL).toBe(GATEWAY_PROTOCOL_VERSION - 1);
    const loopId = await w.createLoop("Old runner", { steps: [{ id: "wait", prompt: fakeScript([{ hang: true }]), proof: [{ command: "true" }] }] });
    const runId = await w.raise(loopId, "Meet an old runner");
    await w.waitFor(runId, ["running"], 300_000);
    const owner = runOwner(runId);
    const token = await w.h.deps.tokens.issue(owner, "gateway");
    const port = w.h.deps.config.listen.port;
    let refused: string | null = null;
    const old = new GatewayClient({ url: `ws://127.0.0.1:${port}/gateway`, token, owner, runnerVersion: "two-releases-old", protocolVersion: OLDEST_ACCEPTED_PROTOCOL - 1, minBackoffMs: 50, maxBackoffMs: 200 });
    old.onFatal((reason) => (refused = reason));
    old.start();
    await expect.poll(() => refused, { timeout: 30_000 }).toBe("too old for this version");
    old.stop();
    const failed = await w.waitFor(runId, ["failed"], 60_000);
    expect(failed.run.errorMessage).toMatch(/too old for this version/);
  }, 600_000);

  it("a changed run-base rebuilds Snapshots behind Runs, which start from the last good one meanwhile", async () => {
    const good = await w.h.deps.snapshots.currentGood(w.wsId);
    await w.h.pool.query("update snapshots set run_base_version = 'run-base:previous' where workspace_id = $1", [w.wsId]);
    const stale = await w.h.deps.snapshots.staleRunBase();
    expect(stale).toContain(w.wsId);
    const rebuild = await w.h.deps.snapshots.enqueue(w.wsId, "run_base");
    const loopId = await w.createLoop("During a rebuild", { steps: [{ id: "go", prompt: fakeScript([{ say: "done" }]), proof: [{ command: "true" }] }] });
    const runId = await w.raise(loopId, "Run while the Snapshot rebuilds");
    // Raised while the rebuild waits: the Run is pinned to the last good Snapshot.
    expect((await w.h.pool.query("select state from snapshots where id = $1", [rebuild])).rows[0].state).toBe("building");
    w.h.deps.queue.start(300);
    const done = await w.waitFor(runId, ["done", "failed"], 300_000);
    expect(done.run.state).toBe("done");
    expect((await w.h.pool.query("select snapshot_id from runs where id = $1", [runId])).rows[0].snapshot_id).toBe(good!.id);
    // Admission lets the rebuild through once no Run waits; the test world builds admitted Snapshots by hand.
    await expect.poll(async () => (await w.h.pool.query("select admitted_at from snapshots where id = $1", [rebuild])).rows[0].admitted_at, { timeout: 120_000, interval: 1000 }).not.toBeNull();
    expect(await w.h.deps.snapshots.build(rebuild)).toBe("good");
    expect(await w.h.deps.snapshots.staleRunBase()).not.toContain(w.wsId);
  }, 900_000);
});
