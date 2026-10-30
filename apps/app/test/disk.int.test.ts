import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { as } from "./harness.js";
import { fakeScript, startRunWorld, type RunWorld } from "./run-setup.js";

let w: RunWorld;
let hangLoop: string;
let usedPct = 40;

beforeAll(async () => {
  w = await startRunWorld({ checkCommand: "true" });
  hangLoop = await w.createLoop("Hang about", { steps: [{ id: "wait", prompt: fakeScript([{ hang: true }]), proof: [{ command: "true" }] }] });
  vi.spyOn(w.h.deps.launcher, "disk").mockImplementation(async () => ({ totalBytes: 100e9, usedBytes: usedPct * 1e9, usedPct, volumes: [] }));
}, 900_000);
afterAll(async () => {
  vi.restoreAllMocks();
  await w?.stop();
});

const me = async (s = w.admin) => (await w.h.app.inject({ method: "GET", url: "/api/me", ...as(s) })).json();
const run = async (id: string) => (await w.h.pool.query("select state, reason, wait_reason from runs where id = $1", [id])).rows[0];

describe("host disk watermarks", () => {
  it("stop admission at the low mark: Runs wait with 'host disk low' and Admins see the banner", async () => {
    usedPct = 87;
    expect(await w.h.deps.disk.check()).toBe("low");
    const runId = await w.raise(hangLoop, "Wait while the disk is low");
    await w.h.deps.queue.tick();
    expect(await run(runId)).toMatchObject({ state: "queued", wait_reason: "host disk low" });
    expect((await me()).alerts).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "disk", text: expect.stringContaining("87% full") })]));
    expect((await me(w.owner)).alerts).toEqual([]);
    const status = (await w.h.app.inject({ method: "GET", url: "/api/admin/status", ...as(w.admin) })).json();
    expect(status.disk).toMatchObject({ usedPct: 87, lowPct: 85, stopPct: 95 });
    expect(status.queue).toMatchObject({ depth: 1, waitReasons: ["host disk low"] });
    expect((await w.h.app.inject({ method: "GET", url: "/api/admin/status", ...as(w.owner) })).statusCode).toBe(403);

    usedPct = 40;
    expect(await w.h.deps.disk.check()).toBe("ok");
    await w.waitFor(runId, ["running"], 300_000);
    expect((await me()).alerts.filter((a: { kind: string }) => a.kind === "disk")).toEqual([]);
    await w.h.app.inject({ method: "POST", url: `/api/runs/${runId}/cancel`, ...as(w.owner) });
    await w.waitFor(runId, ["cancelled"]);
  }, 600_000);

  it("prune ended Runs' volumes early at the low mark", async () => {
    const ended = (await w.h.pool.query("select id from runs where state = 'cancelled' and volumes_deleted_at is null")).rows;
    expect(ended.length).toBeGreaterThan(0);
    usedPct = 90;
    await w.h.deps.disk.check();
    const left = (await w.h.pool.query("select count(*)::int as n from runs where state = 'cancelled' and volumes_deleted_at is null")).rows[0].n;
    expect(left).toBe(0);
    usedPct = 40;
    await w.h.deps.disk.check();
  });

  it("send running Runs back to the queue at the stop mark, volumes kept and no Inbox item, and resume them once there's room", async () => {
    const runId = await w.raise(hangLoop, "Run while the disk fills");
    await w.waitFor(runId, ["running"], 300_000);
    await expect.poll(async () => (await w.h.pool.query("select count(*)::int as n from passes where run_id = $1 and state = 'running'", [runId])).rows[0].n, { timeout: 60_000 }).toBe(1);
    // Let the hanging turn start before the disk fills.
    await new Promise((r) => setTimeout(r, 3000));
    usedPct = 96;
    expect(await w.h.deps.disk.check()).toBe("stop");
    await expect.poll(async () => (await run(runId)).state, { timeout: 120_000 }).toBe("queued");
    expect(await run(runId)).toMatchObject({ wait_reason: "host disk low" });
    expect((await w.h.pool.query("select count(*)::int as n from inbox_items where run_id = $1", [runId])).rows[0].n).toBe(0);
    await expect.poll(() => w.h.deps.launcher.list({ kind: "run", id: runId }), { timeout: 60_000 }).toEqual([]);
    expect((await w.h.deps.launcher.listVolumes({ kind: "run", id: runId })).length).toBeGreaterThan(0);

    usedPct = 50;
    await w.h.deps.disk.check();
    await w.waitFor(runId, ["running"], 300_000);
    await w.h.app.inject({ method: "POST", url: `/api/runs/${runId}/cancel`, ...as(w.owner) });
    await w.waitFor(runId, ["cancelled"]);
  }, 900_000);

  it("refuse a low mark at or above the stop mark", async () => {
    const res = await w.h.app.inject({ method: "PATCH", url: "/api/admin/capacity", ...as(w.admin), payload: { diskLowPct: 95, diskStopPct: 90 } });
    expect(res.statusCode).toBe(400);
    expect((await w.h.app.inject({ method: "PATCH", url: "/api/admin/capacity", ...as(w.admin), payload: { diskLowPct: 80 } })).json().settings.diskLowPct).toBe(80);
  });
});
