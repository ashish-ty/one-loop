import { describe, expect, it, vi } from "vitest";
import { Orchestrator } from "../src/orchestrator.js";

describe("Orchestrator", () => {
  it("runs its loops only while it holds leadership, and retries while passive", async () => {
    vi.useFakeTimers();
    const attempts = [false, true];
    const release = vi.fn(async () => {});
    const acquire = vi.fn(async () => ({ isLeader: attempts.shift() ?? true, release }));
    const onLead = vi.fn();
    const orc = new Orchestrator({ acquire, onLead, retryMs: 1000 });

    await orc.start();
    expect(orc.isLeader).toBe(false);
    expect(onLead).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1000);
    expect(orc.isLeader).toBe(true);
    expect(onLead).toHaveBeenCalledTimes(1);

    await orc.stop();
    expect(release).toHaveBeenCalled();
    vi.useRealTimers();
  });
});
