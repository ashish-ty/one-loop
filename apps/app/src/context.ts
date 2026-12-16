import type pg from "pg";
import type { Db } from "@one-loop/db";
import type { GitHost, GitProvider } from "@one-loop/git-providers";
import type { LauncherClient } from "@one-loop/protocol";
import type { InstallConfig } from "./config.js";
import type { Cipher } from "./crypto.js";
import type { DomainEvents } from "./events.js";
import type { Gateway } from "./gateway/gateway.js";
import type { InboxService } from "./inbox/service.js";
import type { Jobs } from "./jobs.js";
import type { CostMeter } from "./proxy/cost-meter.js";
import type { ProxyMetrics } from "./proxy/proxy.js";
import type { RunEngine } from "./runs/engine.js";
import type { RunEventHub } from "./runs/live.js";
import type { RunQueue } from "./runs/queue.js";
import type { EnvironmentService } from "./environments/service.js";
import type { GrillingService } from "./grilling/service.js";
import type { RunControl } from "./runs/control.js";
import type { DiskWatch } from "./instance/disk.js";
import type { Backups } from "./instance/backups.js";
import type { Retention } from "./instance/retention.js";
import type { Deploys } from "./runs/deploys.js";
import type { EnvOps } from "./runs/env-ops.js";
import type { MapService } from "./maps/service.js";
import type { TicketWorkApi } from "./maps/work.js";
import type { Steering } from "./runs/steering.js";
import type { TokenStore } from "./tokens.js";
import type { SnapshotBuilder } from "./workspaces/builder.js";
import type { MemberCredentials } from "./members/credentials.js";
import type { RepoCredentials } from "./repositories/credentials.js";
import type { RunSecrets } from "./runs/secrets.js";
import type { SecretsStore } from "./secrets/store.js";

/** Everything the API needs, built once in main.ts (or a test harness). */
export interface AppDeps {
  config: InstallConfig;
  pool: pg.Pool;
  db: Db;
  cipher: Cipher;
  providers: Partial<Record<GitHost, GitProvider>>;
  events: DomainEvents;
  secrets: SecretsStore;
  memberCredentials: MemberCredentials;
  repoCredentials: RepoCredentials;
  launcher: LauncherClient;
  jobs: Jobs;
  snapshots: SnapshotBuilder;
  tokens: TokenStore;
  runSecrets: RunSecrets;
  gateway: Gateway;
  proxyMetrics: ProxyMetrics;
  /** What the model proxy measured each response to cost, handed to whoever owns the token. */
  costMeter: CostMeter;
  queue: RunQueue;
  engine: RunEngine;
  runEvents: RunEventHub;
  inbox: InboxService;
  steering: Steering;
  runControl: RunControl;
  disk: DiskWatch;
  backups: Backups;
  retention: Retention;
  grilling: GrillingService;
  environments: EnvironmentService;
  maps: MapService;
  ticketWork: TicketWorkApi;
  deploys: Deploys;
  envOps: EnvOps;
  catalog: { lapse: (now?: Date) => Promise<number> };
}

export function publicUrl(config: InstallConfig): string {
  return (config.publicUrl ?? `https://${config.appDomain}`).replace(/\/$/, "");
}

/** Where a runner in a Run container dials the gateway: host-gateway, on the app's port. */
export function gatewayUrl(config: InstallConfig): string {
  return `ws://${config.gatewayHost}:${config.listen.port}/gateway`;
}
