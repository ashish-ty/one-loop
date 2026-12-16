import type pg from "pg";
import { createDb } from "@one-loop/db";
import type { GitHost, GitProvider } from "@one-loop/git-providers";
import { LauncherClient } from "@one-loop/protocol";
import type { InstallConfig } from "./config.js";
import type { AppDeps } from "./context.js";
import type { Cipher } from "./crypto.js";
import { DomainEvents } from "./events.js";
import { Jobs } from "./jobs.js";
import { MemberCredentials } from "./members/credentials.js";
import { RepoCredentials } from "./repositories/credentials.js";
import { SecretsStore } from "./secrets/store.js";
import { SnapshotBuilder } from "./workspaces/builder.js";
import { Gateway } from "./gateway/gateway.js";
import { DbEventSink } from "./gateway/sink.js";
import { EnvironmentService } from "./environments/service.js";
import { GrillingService } from "./grilling/service.js";
import { registerCatalogRequests } from "./loops/catalog.js";
import { registerRunControl } from "./runs/control.js";
import { registerDiskWatch } from "./instance/disk.js";
import { registerBackups } from "./instance/backups.js";
import { registerRetention } from "./instance/retention.js";
import { registerDeploys } from "./runs/deploys.js";
import { registerEnvOps } from "./runs/env-ops.js";
import { MapService } from "./maps/service.js";
import { registerTicketWork } from "./maps/work.js";
import { registerGatedActions } from "./runs/gated.js";
import { registerJudges } from "./runs/judges.js";
import { registerSetupRepair } from "./runs/repair.js";
import { RunSecrets } from "./runs/secrets.js";
import { TokenStore } from "./tokens.js";
import { CostMeter } from "./proxy/cost-meter.js";
import { ProxyMetrics } from "./proxy/proxy.js";
import { registerApprovals } from "./runs/approvals.js";
import { RunEngine } from "./runs/engine.js";
import { registerSteering } from "./runs/steering.js";
import { registerStopRules } from "./runs/stop-rules.js";
import { InboxService } from "./inbox/service.js";
import { RunEventHub } from "./runs/live.js";
import { RunQueue } from "./runs/queue.js";

/** Wires the services every API route shares. One place, for main.ts and the test harness alike. */
export function createDeps(config: InstallConfig, pool: pg.Pool, cipher: Cipher, providers: Partial<Record<GitHost, GitProvider>>): AppDeps {
  const db = createDb(pool);
  const secrets = new SecretsStore(db, cipher);
  const tokens = new TokenStore(db);
  const runSecrets = new RunSecrets(db, secrets);
  const deps = {
    config,
    pool,
    db,
    cipher,
    providers,
    events: new DomainEvents(),
    secrets,
    memberCredentials: new MemberCredentials(db, cipher, providers),
    repoCredentials: new RepoCredentials(db, secrets, providers.gitlab),
    launcher: new LauncherClient(config.launcherSocket),
    jobs: new Jobs(config.databaseUrl),
    tokens,
    runSecrets,
    gateway: new Gateway(
      tokens,
      new DbEventSink(db, config.dataDir, async (owner) => (owner.kind === "run" ? runSecrets.values(owner.id) : owner.kind === "grilling" ? Object.values(await runSecrets.env(owner)) : [])),
      (owner) => runSecrets.env(owner),
    ),
    runEvents: new RunEventHub(pool),
    inbox: new InboxService(db),
    proxyMetrics: new ProxyMetrics(),
    costMeter: new CostMeter(),
  } as AppDeps;
  deps.snapshots = new SnapshotBuilder(deps);
  deps.queue = new RunQueue(deps);
  deps.engine = new RunEngine(deps);
  deps.engine.attach();
  registerApprovals(deps, deps.engine);
  registerGatedActions(deps, deps.engine);
  registerJudges(deps, deps.engine);
  registerStopRules(deps, deps.engine);
  deps.steering = registerSteering(deps, deps.engine);
  deps.runControl = registerRunControl(deps, deps.engine);
  deps.disk = registerDiskWatch(deps, deps.engine);
  deps.backups = registerBackups(deps, deps.engine);
  deps.retention = registerRetention(deps, deps.engine);
  registerSetupRepair(deps, deps.engine);
  deps.catalog = registerCatalogRequests(deps);
  deps.environments = new EnvironmentService(deps);
  deps.maps = new MapService(deps);
  deps.ticketWork = registerTicketWork(deps);
  deps.engine.workers.push(() => deps.environments.startWorkers());
  deps.deploys = registerDeploys(deps, deps.engine);
  deps.envOps = registerEnvOps(deps, deps.engine, deps.deploys);
  deps.grilling = new GrillingService(deps);
  deps.grilling.attach();
  deps.engine.workers.push(() => deps.grilling.startWorkers());
  return deps;
}
