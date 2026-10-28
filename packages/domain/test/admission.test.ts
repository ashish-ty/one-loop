import { describe, expect, it } from "vitest";
import { admit, fitsGrilling, type QueueItem } from "../src/admission.js";

const t0 = new Date("2026-10-28T10:00:00Z").getTime();
const at = (min: number) => new Date(t0 + min * 60_000);
const run = (id: string, cpus: number, memoryMb: number, queuedMin = 0): QueueItem => ({ id, kind: "run", cpus, memoryMb, queuedAt: at(queuedMin) });
const build = (id: string, cpus = 1, memoryMb = 1024, queuedMin = 0): QueueItem => ({ id, kind: "build", cpus, memoryMb, queuedAt: at(queuedMin) });
const cap = { cpus: 8, memoryMb: 16_384, maxConcurrentRuns: null, backfillWaitMs: 10 * 60_000 };
const idle = { cpus: 0, memoryMb: 0, runs: 0, buildRunning: false };

describe("admit", () => {
  it("admits in FIFO order while Runs fit", () => {
    expect(admit([run("a", 4, 4096), run("b", 4, 4096, 1), run("c", 1, 1024, 2)], idle, cap, at(3))).toEqual(["a", "b"]);
  });

  it("backfills smaller Runs past a head that doesn't fit", () => {
    const used = { ...idle, cpus: 6, memoryMb: 8192, runs: 2 };
    expect(admit([run("big", 4, 4096), run("small", 2, 2048, 1), run("tiny", 1, 1024, 2)], used, cap, at(3))).toEqual(["small"]);
  });

  it("stops backfilling once the head has waited past the backfill time, holding capacity for it", () => {
    const used = { ...idle, cpus: 6, memoryMb: 8192, runs: 2 };
    expect(admit([run("big", 4, 4096, 0), run("small", 2, 2048, 1)], used, cap, at(11))).toEqual([]);
  });

  it("respects the concurrent-Run cap", () => {
    expect(admit([run("a", 1, 512), run("b", 1, 512, 1), run("c", 1, 512, 2)], { ...idle, runs: 1 }, { ...cap, maxConcurrentRuns: 2 }, at(3))).toEqual(["a"]);
  });

  it("checks memory as well as CPU", () => {
    expect(admit([run("a", 1, 20_000)], idle, cap, at(1))).toEqual([]);
  });

  it("admits Snapshot builds one at a time, only behind Runs", () => {
    expect(admit([build("b1"), build("b2", 1, 1024, 1)], idle, cap, at(2))).toEqual(["b1"]);
    expect(admit([build("b1")], { ...idle, buildRunning: true }, cap, at(2))).toEqual([]);
    expect(admit([run("r", 8, 16_384, 5), build("b1", 1, 1024, 0)], { ...idle, cpus: 1, memoryMb: 1024, runs: 1 }, cap, at(6))).toEqual([]);
    expect(admit([run("r", 1, 1024, 5), build("b1", 1, 1024, 0)], idle, cap, at(6))).toEqual(["r", "b1"]);
  });

  it("admits nothing when admission is stopped", () => {
    expect(admit([run("a", 1, 512)], idle, { ...cap, stopped: true }, at(1))).toEqual([]);
  });
});

describe("Grilling slice", () => {
  it("fits against its own slice, never behind Runs", () => {
    const slice = { cpus: 2, memoryMb: 4096 };
    expect(fitsGrilling({ cpus: 0.5, memoryMb: 1024 }, { cpus: 1.5, memoryMb: 3072 }, slice)).toBe(true);
    expect(fitsGrilling({ cpus: 1, memoryMb: 1024 }, { cpus: 1.5, memoryMb: 1024 }, slice)).toBe(false);
  });
});
