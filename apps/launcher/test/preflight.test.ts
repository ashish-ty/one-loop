import { describe, expect, it } from "vitest";
import { evaluatePreflight } from "../src/preflight.js";

const good = { ServerVersion: "27.3.1", CgroupVersion: "2", Driver: "overlay2", DriverStatus: [["Backing Filesystem", "xfs"]] as Array<[string, string]>, Runtimes: { runc: {} }, NCPU: 8, MemTotal: 16 * 1024 ** 3 };

describe("evaluatePreflight", () => {
  it("passes a modern cgroup v2 host with xfs", () => {
    const r = evaluatePreflight(good, { gvisorEnabled: false });
    expect(r).toMatchObject({ ok: true, hard: [], soft: [] });
    expect(r.facts).toMatchObject({ diskQuota: true, cpus: 8, memoryMb: 16384 });
  });

  it("fails hard on cgroup v1", () => {
    const r = evaluatePreflight({ ...good, CgroupVersion: "1" }, { gvisorEnabled: false });
    expect(r.ok).toBe(false);
    expect(r.hard[0]).toMatch(/cgroup v1/);
  });

  it("fails hard on an old Docker", () => {
    expect(evaluatePreflight({ ...good, ServerVersion: "20.10.7" }, { gvisorEnabled: false }).hard[0]).toMatch(/too old/);
    expect(evaluatePreflight({ ...good, ServerVersion: undefined }, { gvisorEnabled: false }).ok).toBe(false);
  });

  it("warns when disk limits can't be enforced", () => {
    const r = evaluatePreflight({ ...good, DriverStatus: [["Backing Filesystem", "extfs"]] }, { gvisorEnabled: false });
    expect(r.ok).toBe(true);
    expect(r.soft[0]).toMatch(/Disk limits/);
    expect(r.facts.diskQuota).toBe(false);
  });

  it("warns when gVisor is on but missing", () => {
    expect(evaluatePreflight(good, { gvisorEnabled: true }).soft).toEqual([expect.stringMatching(/runsc/)]);
    expect(evaluatePreflight({ ...good, Runtimes: { runc: {}, runsc: {} } }, { gvisorEnabled: true }).soft).toEqual([]);
  });
});
