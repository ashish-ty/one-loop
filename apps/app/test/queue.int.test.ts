import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { schema } from "@one-loop/db";
import { seedBasics, seedRun } from "./fixtures.js";
import { as, startHarness, type Harness, type Session } from "./harness.js";

let h: Harness;
let admin: Session;
let basics: Awaited<ReturnType<typeof seedBasics>>;

beforeAll(async () => {
  h = await startHarness();
  admin = await h.login("github", "first-admin");
  basics = await seedBasics(h);
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.pool.query("update runs set state = 'done'");
  await h.pool.query("update reservations set released_at = now() where released_at is null");
  await h.pool.query("update snapshots set state = 'failed'");
  await h.pool.query("insert into instance_settings (id) values (1) on conflict do nothing");
  await h.pool.query("update instance_settings set run_cpus = 4, run_memory_mb = 8192, max_concurrent_runs = null, backfill_wait_minutes = 10, grilling_cpus = 2, grilling_memory_mb = 4096");
});

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);
const stateOf = async (id: string) => (await h.pool.query("select state from runs where id = $1", [id])).rows[0].state as string;

describe("Run queue", () => {
  it("admits FIFO, committing the reservation, the state change and its event together", async () => {
    const a = await seedRun(h, admin.memberId, basics, { cpus: 2, memoryMb: 2048, queuedAt: minutesAgo(3) });
    const b = await seedRun(h, admin.memberId, basics, { cpus: 2, memoryMb: 2048, queuedAt: minutesAgo(2) });
    const c = await seedRun(h, admin.memberId, basics, { cpus: 2, memoryMb: 2048, queuedAt: minutesAgo(1) });
    const res = await h.deps.queue.tick();
    expect(res.runs).toEqual([a.id, b.id]);
    expect(await stateOf(c.id)).toBe("queued");
    const { rows } = await h.pool.query("select r.cpus, e.kind, e.payload->>'state' as state from reservations r join run_events e on e.run_id::text = r.owner_id where r.owner_id = $1", [a.id]);
    expect(rows).toEqual([{ cpus: 2, kind: "state", state: "starting" }]);
  });

  it("backfills smaller Runs, then holds capacity for a head that has waited too long", async () => {
    await seedRun(h, admin.memberId, basics, { cpus: 3, memoryMb: 1024, state: "running" }).then((r) => h.deps.db.insert(schema.reservations).values({ ownerKind: "run", ownerId: r.id, cpus: 3, memoryMb: 1024 }));
    const big = await seedRun(h, admin.memberId, basics, { cpus: 2, memoryMb: 1024, queuedAt: minutesAgo(2) });
    const small = await seedRun(h, admin.memberId, basics, { cpus: 1, memoryMb: 1024, queuedAt: minutesAgo(1) });
    expect((await h.deps.queue.tick()).runs).toEqual([small.id]);
    await h.pool.query("update reservations set released_at = now() where owner_id = $1", [small.id]);
    await h.pool.query("update runs set state = 'done' where id = $1", [small.id]);
    await h.pool.query("update runs set queued_at = now() - interval '20 minutes' where id = $1", [big.id]);
    const later = await seedRun(h, admin.memberId, basics, { cpus: 1, memoryMb: 1024 });
    expect((await h.deps.queue.tick()).runs).toEqual([]);
    expect(await stateOf(later.id)).toBe("queued");
  });

  it("respects the concurrent-Run cap", async () => {
    await h.pool.query("update instance_settings set max_concurrent_runs = 1");
    const a = await seedRun(h, admin.memberId, basics, { cpus: 1, memoryMb: 512, queuedAt: minutesAgo(2) });
    await seedRun(h, admin.memberId, basics, { cpus: 1, memoryMb: 512, queuedAt: minutesAgo(1) });
    expect((await h.deps.queue.tick()).runs).toEqual([a.id]);
  });

  it("admits Snapshot builds one at a time, behind Runs", async () => {
    const [s1] = await h.deps.db.insert(schema.snapshots).values({ workspaceId: basics.workspace.id, definitionHash: "h", runBaseVersion: "x", trigger: "save", imageTag: "one-loop-snapshot/a:b" }).returning();
    await h.deps.db.insert(schema.snapshots).values({ workspaceId: basics.workspace.id, definitionHash: "h", runBaseVersion: "x", trigger: "save", imageTag: "one-loop-snapshot/a:c" });
    const r = await seedRun(h, admin.memberId, basics, { cpus: 4, memoryMb: 1024 });
    const first = await h.deps.queue.tick();
    expect(first).toEqual({ runs: [r.id], builds: [] });
    await h.deps.queue.release("run", r.id);
    await h.pool.query("update runs set state = 'done' where id = $1", [r.id]);
    const second = await h.deps.queue.tick();
    expect(second.builds).toEqual([s1!.id]);
    expect((await h.deps.queue.tick()).builds).toEqual([]);
  });

  it("stops admitting while a stop check says so, and shows why on the waiting Run", async () => {
    h.deps.queue.stopChecks.push(async () => "pause-all");
    try {
      const r = await seedRun(h, admin.memberId, basics, { cpus: 1, memoryMb: 512 });
      expect((await h.deps.queue.tick()).runs).toEqual([]);
      expect((await h.pool.query("select wait_reason from runs where id = $1", [r.id])).rows[0].wait_reason).toBe("pause-all");
    } finally {
      h.deps.queue.stopChecks.pop();
    }
  });

  it("gives Grilling its own slice, never behind Runs", async () => {
    await seedRun(h, admin.memberId, basics, { cpus: 4, memoryMb: 8192, state: "running" }).then((r) => h.deps.db.insert(schema.reservations).values({ ownerKind: "run", ownerId: r.id, cpus: 4, memoryMb: 8192 }));
    expect(await h.deps.queue.reserveGrilling("c1", { cpus: 1, memoryMb: 2048 })).toBe(true);
    expect(await h.deps.queue.reserveGrilling("c1", { cpus: 1, memoryMb: 2048 })).toBe(true);
    expect(await h.deps.queue.reserveGrilling("c2", { cpus: 1, memoryMb: 2048 })).toBe(true);
    expect(await h.deps.queue.reserveGrilling("c3", { cpus: 1, memoryMb: 2048 })).toBe(false);
    await h.deps.queue.release("grilling", "c1");
    expect(await h.deps.queue.reserveGrilling("c3", { cpus: 1, memoryMb: 2048 })).toBe(true);
  });
});

describe("Capacity page", () => {
  it("shows and sets capacity, Admin-only", async () => {
    const res = await h.app.inject({ method: "PATCH", url: "/api/admin/capacity", ...as(admin), payload: { runCpus: 6, maxConcurrentRuns: 3, backfillWaitMinutes: 15, gvisor: true } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ settings: { runCpus: 6, maxConcurrentRuns: 3, backfillWaitMinutes: 15, gvisor: true }, allocatable: { cpus: 6 }, queue: { queued: expect.any(Number) } });
    const builder = await h.member("cap-builder", "builder");
    expect((await h.app.inject({ method: "GET", url: "/api/admin/capacity", ...as(builder) })).statusCode).toBe(403);
  });
});
