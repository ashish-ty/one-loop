import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as } from "./harness.js";
import { fakeScript, startRunWorld, type RunWorld } from "./run-setup.js";

let w: RunWorld;
let hangLoop: string;

beforeAll(async () => {
  w = await startRunWorld({ checkCommand: "true" });
  hangLoop = await w.createLoop("Hang", { steps: [{ id: "hang", prompt: fakeScript([{ hang: true }]), proof: [{ command: "true" }] }] });
}, 900_000);
afterAll(async () => {
  await w?.stop();
});

const cancel = (runId: string, who = w.owner) => w.h.app.inject({ method: "POST", url: `/api/runs/${runId}/cancel`, ...as(who) });
const control = (action: "pause-all" | "resume-all") => w.h.app.inject({ method: "POST", url: `/api/admin/runs-control/${action}`, ...as(w.admin) });
const openReservations = async (runId: string) => (await w.h.pool.query("select 1 from reservations where owner_id = $1 and released_at is null", [runId])).rowCount;
const containers = (runId: string) => w.h.deps.launcher.list({ kind: "run", id: runId });

describe("Cancel", () => {
  it("works from Running: the turn is cancelled, containers stop, unperformed Proposals are dropped", async () => {
    const runId = await w.raise(hangLoop, "Cancel me while running");
    await w.waitFor(runId, ["running"]);
    await expect.poll(async () => (await containers(runId)).length, { timeout: 30_000 }).toBe(1);
    const [pass] = (await w.h.pool.query("select id from passes where run_id = $1", [runId])).rows;
    await w.h.pool.query("insert into proposals (run_id, pass_id, action, args, needs_yes, state) values ($1, $2, 'open_pr', '{}', true, 'recorded')", [runId, pass.id]);
    expect((await cancel(runId)).statusCode).toBe(204);
    const done = await w.waitFor(runId, ["cancelled"]);
    expect(done.run.reason).toBe("cancelled");
    await expect.poll(() => containers(runId), { timeout: 30_000 }).toEqual([]);
    expect((await w.h.pool.query("select state from proposals where run_id = $1", [runId])).rows).toEqual([{ state: "dropped" }]);
    expect(await openReservations(runId)).toBe(0);
    expect((await cancel(runId)).statusCode).toBe(409);
  });

  it("works from Paused, only for the Owner or an Admin, and closes the Inbox item", async () => {
    const loopId = await w.createLoop("Ask", { steps: [{ id: "ask", prompt: fakeScript([{ call: { tool: "ask_member", args: { question: "Which?" } } }]), proof: [{ command: "true" }] }] });
    const runId = await w.raise(loopId, "Cancel me while paused");
    const paused = await w.waitFor(runId, ["paused"]);
    expect((await cancel(runId, w.builder)).statusCode).toBe(403);
    expect((await cancel(runId, w.admin)).statusCode).toBe(204);
    expect((await w.waitFor(runId, ["cancelled"])).run.state).toBe("cancelled");
    expect((await w.h.pool.query("select state from inbox_items where id = $1", [paused.openItem!.id])).rows[0].state).toBe("cancelled");
    const audit = await w.h.pool.query("select details from audit_events where action = 'run.cancelled' and record_id = $1", [runId]);
    expect(audit.rows[0].details).toEqual({ from: "paused" });
  });

  it("works from Starting, and nothing it was starting is left behind", async () => {
    const slow = await startRunWorld({ checkCommand: "true", startSteps: ["sleep 8"], repo: "acme/slow" });
    try {
      const loopId = await slow.createLoop("Slow", { steps: [{ id: "s", prompt: fakeScript([{ say: "never" }]), proof: [{ command: "true" }] }] });
      const runId = await slow.raise(loopId, "Cancel me while starting");
      await slow.waitFor(runId, ["starting"]);
      await expect.poll(async () => (await slow.h.deps.launcher.list({ kind: "run", id: runId })).length, { timeout: 60_000 }).toBe(1);
      expect((await slow.h.app.inject({ method: "POST", url: `/api/runs/${runId}/cancel`, ...as(slow.owner) })).statusCode).toBe(204);
      expect((await slow.waitFor(runId, ["cancelled"])).run.state).toBe("cancelled");
      await expect.poll(() => slow.h.deps.launcher.list({ kind: "run", id: runId }), { timeout: 60_000 }).toEqual([]);
      await new Promise((r) => setTimeout(r, 9000));
      expect((await slow.waitFor(runId, ["cancelled", "running"])).run.state).toBe("cancelled");
      expect(await slow.h.deps.launcher.list({ kind: "run", id: runId })).toEqual([]);
    } finally {
      await slow.stop();
    }
  }, 300_000);
});

describe("Pause all", () => {
  it("stops admission: a Queued Run waits pause-all and can be cancelled there", async () => {
    const res = await control("pause-all");
    expect(res.json()).toMatchObject({ pauseAll: true });
    const me = (await w.h.app.inject({ method: "GET", url: "/api/me", ...as(w.admin) })).json();
    // Other alerts (a preflight warning on this host) may show alongside.
    expect(me.alerts).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "pause-all" })]));
    expect((await w.h.app.inject({ method: "GET", url: "/api/me", ...as(w.owner) })).json().alerts).toEqual([]);
    const runId = await w.raise(hangLoop, "Wait for resume");
    await w.h.deps.queue.tick();
    expect((await w.h.pool.query("select state, wait_reason from runs where id = $1", [runId])).rows[0]).toEqual({ state: "queued", wait_reason: "pause-all" });
    expect((await cancel(runId)).statusCode).toBe(204);
    expect((await w.waitFor(runId, ["cancelled"])).run.state).toBe("cancelled");
    await control("resume-all");
  });

  it("pauses a running Run when its turn ends, and Resume all sends it back through admission", async () => {
    const loopId = await w.createLoop("Two steps", {
      steps: [
        { id: "one", prompt: fakeScript([{ run: "sleep 3" }, { say: "one done" }]), proof: [{ command: "true" }] },
        { id: "two", prompt: fakeScript([{ say: "two done" }]), proof: [{ command: "true" }] },
      ],
    });
    const runId = await w.raise(loopId, "Pause between steps");
    await w.waitFor(runId, ["running"]);
    await control("pause-all");
    const paused = await w.waitFor(runId, ["paused", "done"]);
    expect(paused.run.state).toBe("paused");
    expect(paused.run.reason).toBe("pause-all");
    expect(paused.openItem).toBeNull();
    expect(paused.passes.map((p) => p.stepId)).toEqual(["one", "two"]);
    expect((await w.h.app.inject({ method: "GET", url: "/api/admin/runs-control", ...as(w.admin) })).json().affected).toBeGreaterThanOrEqual(1);
    await control("resume-all");
    const done = await w.waitFor(runId, ["done", "failed"]);
    expect(done.run.state, done.run.errorMessage ?? "").toBe("done");
  });

  it("cancels a turn still running after 5 minutes, and redoes it on resume", async () => {
    const loopId = await w.createLoop("Long turn", { steps: [{ id: "long", prompt: fakeScript([{ setNext: [{ say: "redone" }] }, { hang: true }]), proof: [{ command: "true" }] }] });
    const runId = await w.raise(loopId, "A long turn");
    await w.waitFor(runId, ["running"]);
    await expect.poll(async () => (await w.h.pool.query("select 1 from run_events where run_id = $1 and kind = 'turn_started'", [runId])).rowCount, { timeout: 60_000 }).toBe(1);
    await control("pause-all");
    expect(await w.h.deps.runControl.checkPauseAllGrace(new Date())).toBe(0);
    expect(await w.h.deps.runControl.checkPauseAllGrace(new Date(Date.now() + 5 * 60_000 + 1000))).toBe(1);
    const paused = await w.waitFor(runId, ["paused"]);
    expect(paused.run.reason).toBe("pause-all");
    await control("resume-all");
    const done = await w.waitFor(runId, ["done", "failed"]);
    expect(done.run.state, done.run.errorMessage ?? "").toBe("done");
    expect(done.passes).toHaveLength(1);
    const text = JSON.stringify((await w.h.pool.query("select payload from run_events where run_id = $1 and kind = 'agent_message_chunk'", [runId])).rows);
    expect(text).toContain("redone");
  });
});

describe("Removing a Member", () => {
  it("cancels their live Runs and releases their queue places", async () => {
    const leaving = await w.h.member("leaving-member", "contributor");
    const running = await w.raise(hangLoop, "Mine, running", leaving);
    await w.waitFor(running, ["running"]);
    const res = await w.h.app.inject({ method: "POST", url: `/api/admin/members/${leaving.memberId}/remove`, ...as(w.admin) });
    expect(res.statusCode, res.body).toBeLessThan(300);
    const done = await w.waitFor(running, ["cancelled"]);
    expect(done.run.reason).toBe("owner_removed");
    expect(await openReservations(running)).toBe(0);
  });
});
