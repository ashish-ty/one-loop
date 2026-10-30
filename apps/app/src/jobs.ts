import PgBoss from "pg-boss";

export const QUEUES = {
  snapshotBuild: "snapshot-build",
  snapshotNightly: "snapshot-nightly",
  runStart: "run-start",
  runVolumeRetention: "run-volume-retention",
  inboxExpiry: "inbox-expiry",
  runWatchdog: "run-watchdog",
  pauseAllGrace: "pause-all-grace",
  diskWatch: "disk-watch",
  nightlyBackup: "nightly-backup",
  retention: "retention",
  grillingIdle: "grilling-idle",
  conversationRetention: "conversation-retention",
  catalogLapse: "catalog-lapse",
  envDeploy: "env-deploy",
  leaseWatchdog: "lease-watchdog",
  envReconcile: "env-reconcile",
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** Durable jobs and timers in Postgres (pg-boss). Workers run only on the orchestrator leader. */
export class Jobs {
  readonly boss: PgBoss;
  private started = false;

  constructor(connectionString: string) {
    this.boss = new PgBoss({ connectionString, schema: "pgboss", application_name: "one-loop" });
    this.boss.on("error", (error) => console.error("job queue error", error));
  }

  async start(): Promise<void> {
    if (this.started) return;
    await this.boss.start();
    for (const name of Object.values(QUEUES)) await this.boss.createQueue(name);
    this.started = true;
  }

  async stop(): Promise<void> {
    if (!this.started) return;
    this.started = false;
    await this.boss.stop({ graceful: true, wait: true, timeout: 10_000 });
  }

  async send<T extends object>(name: QueueName, data: T, options: PgBoss.SendOptions = {}): Promise<string | null> {
    return this.boss.send(name, data, options);
  }

  /** One job at a time per queue: Snapshot builds run serially, behind Runs. */
  async work<T>(name: QueueName, handler: (data: T) => Promise<void>, opts: { parallel?: number } = {}): Promise<string> {
    // pg-boss workers take one job per fetch; several workers run jobs side by side.
    const ids: string[] = [];
    for (let i = 0; i < (opts.parallel ?? 1); i++) {
      ids.push(
        await this.boss.work<T>(name, { batchSize: 1, pollingIntervalSeconds: 1 }, async ([job]) => {
          if (job) await handler(job.data);
        }),
      );
    }
    return ids[0]!;
  }

  async schedule(name: QueueName, cron: string): Promise<void> {
    await this.boss.schedule(name, cron, {}, { tz: "UTC" });
  }
}
