import type { Capacity } from "@one-loop/domain";
import type { Preflight } from "@one-loop/protocol";
import type { AppDeps } from "../context.js";
import { getSettings } from "./settings.js";

/** Headroom left for one-loop's own services when no Admin has set capacity. */
export const HEADROOM = { cpus: 1, memoryMb: 2048 };

let cached: { at: number; facts: Preflight["facts"] } | null = null;

async function hostFacts(deps: AppDeps): Promise<Preflight["facts"] | null> {
  if (cached && Date.now() - cached.at < 60_000) return cached.facts;
  try {
    const p = await deps.launcher.preflight();
    cached = { at: Date.now(), facts: p.facts };
    return p.facts;
  } catch {
    return cached?.facts ?? null;
  }
}

/** Allocatable CPU and memory for Runs: the Admin's setting, or the host minus headroom. */
export async function allocatableCapacity(deps: AppDeps): Promise<Capacity> {
  const s = await getSettings(deps.db);
  const facts = await hostFacts(deps);
  return {
    cpus: s.runCpus ?? Math.max(1, (facts?.cpus ?? 2) - HEADROOM.cpus),
    memoryMb: s.runMemoryMb ?? Math.max(1024, (facts?.memoryMb ?? 4096) - HEADROOM.memoryMb),
  };
}
