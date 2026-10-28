export interface QueueItem {
  id: string;
  kind: "run" | "build";
  cpus: number;
  memoryMb: number;
  /** FIFO key: when it joined the Run queue (again, after a pause). */
  queuedAt: Date;
}

export interface Usage {
  cpus: number;
  memoryMb: number;
  runs: number;
  buildRunning: boolean;
}

export interface AdmissionCapacity {
  cpus: number;
  memoryMb: number;
  maxConcurrentRuns: number | null;
  /** Once the head has waited this long, backfill stops and freed capacity is held for it. */
  backfillWaitMs: number;
  /** Pause-all or host disk low: nothing is admitted. */
  stopped?: boolean;
}

const EPS = 1e-9;

/**
 * Which queued items to admit now. Runs go FIFO with backfill: smaller Runs may start
 * while a big head waits, until the head has waited past the backfill time. Snapshot
 * builds go one at a time, and only when no Run is waiting.
 */
export function admit(queue: QueueItem[], used: Usage, cap: AdmissionCapacity, now: Date): string[] {
  if (cap.stopped) return [];
  const u = { ...used };
  const admitted: string[] = [];
  const fits = (i: QueueItem) =>
    u.cpus + i.cpus <= cap.cpus + EPS && u.memoryMb + i.memoryMb <= cap.memoryMb && (i.kind === "build" || cap.maxConcurrentRuns === null || u.runs < cap.maxConcurrentRuns);
  const take = (i: QueueItem) => {
    admitted.push(i.id);
    u.cpus += i.cpus;
    u.memoryMb += i.memoryMb;
    if (i.kind === "run") u.runs++;
    else u.buildRunning = true;
  };

  const runs = queue.filter((i) => i.kind === "run").sort((a, b) => a.queuedAt.getTime() - b.queuedAt.getTime());
  let headSeen = false;
  for (const r of runs) {
    if (fits(r)) {
      take(r);
      continue;
    }
    if (!headSeen) {
      // The first Run that doesn't fit is the head. Once it has waited long enough,
      // nothing behind it may start: freed capacity is held for it.
      headSeen = true;
      if (now.getTime() - r.queuedAt.getTime() >= cap.backfillWaitMs) break;
    }
  }
  const waitingRuns = runs.some((r) => !admitted.includes(r.id));
  if (!waitingRuns && !u.buildRunning) {
    const next = queue.filter((i) => i.kind === "build").sort((a, b) => a.queuedAt.getTime() - b.queuedAt.getTime())[0];
    if (next && fits(next)) take(next);
  }
  return admitted;
}

/** Grilling containers draw from their own small slice, so chat never waits behind Runs. */
export function fitsGrilling(want: { cpus: number; memoryMb: number }, used: { cpus: number; memoryMb: number }, slice: { cpus: number; memoryMb: number }): boolean {
  return used.cpus + want.cpus <= slice.cpus + EPS && used.memoryMb + want.memoryMb <= slice.memoryMb;
}
