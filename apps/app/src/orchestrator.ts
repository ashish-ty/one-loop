import type { Leadership } from "@one-loop/db";

export interface OrchestratorDeps {
  acquire: () => Promise<Leadership>;
  /** Starts the leader-only loops. Returns a stop function. */
  onLead: () => (() => Promise<void> | void) | void;
  retryMs?: number;
}

/**
 * Runs the leader-only parts of the app (Run queue, timers, reconcile) while it
 * holds the Postgres advisory lock. A second app process stays passive and retries.
 */
export class Orchestrator {
  private leadership: Leadership | undefined;
  private stopLoops: (() => Promise<void> | void) | undefined;
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(private readonly deps: OrchestratorDeps) {}

  get isLeader(): boolean {
    return this.leadership?.isLeader === true;
  }

  async start(): Promise<void> {
    this.stopped = false;
    await this.tryLead();
  }

  private async tryLead(): Promise<void> {
    if (this.stopped) return;
    const attempt = await this.deps.acquire();
    if (attempt.isLeader) {
      this.leadership = attempt;
      this.stopLoops = this.deps.onLead() ?? undefined;
      return;
    }
    await attempt.release();
    this.timer = setTimeout(() => void this.tryLead(), this.deps.retryMs ?? 5000);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.stopLoops?.();
    await this.leadership?.release();
    this.leadership = undefined;
  }
}
