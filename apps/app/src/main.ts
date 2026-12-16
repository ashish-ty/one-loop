import { readFileSync } from "node:fs";
import pg from "pg";
import { acquireLeadership, pendingMigrations, runMigrations } from "@one-loop/db";
import { createGitHubProvider, createGitLabProvider, createLocalProvider, type GitHost, type GitProvider } from "@one-loop/git-providers";
import { loadInstallConfig, type InstallConfig } from "./config.js";
import { createCipher, loadMasterKey } from "./crypto.js";
import { createDeps } from "./deps.js";
import { databaseHasData, listBackupDirs, preMigrationBackup, restoreBackup, writeBackup } from "./instance/backups.js";
import { seedStarterLoops } from "./loops/starters.js";
import { Orchestrator } from "./orchestrator.js";
import { buildServer } from "./server.js";
import { startSnapshotWorkers } from "./workspaces/routes.js";

const readSecret = (path: string) => readFileSync(path, "utf8").trim();

function buildProviders(config: InstallConfig): Partial<Record<GitHost, GitProvider>> {
  // Local repos need no setup: an Admin connects one by its path (ADR 0032).
  const providers: Partial<Record<GitHost, GitProvider>> = { local: createLocalProvider() };
  if (config.github) {
    const g = config.github;
    providers.github = createGitHubProvider({
      appId: g.appId,
      appSlug: g.appSlug,
      clientId: g.clientId,
      clientSecret: readSecret(g.clientSecretFile),
      privateKey: readFileSync(g.privateKeyFile, "utf8"),
      apiUrl: g.apiUrl,
      webUrl: g.webUrl,
    });
  }
  if (config.gitlab) {
    providers.gitlab = createGitLabProvider({ baseUrl: config.gitlab.baseUrl, clientId: config.gitlab.clientId, clientSecret: readSecret(config.gitlab.clientSecretFile) });
  }
  return providers;
}

async function main(): Promise<void> {
  const config = loadInstallConfig(process.env.ONE_LOOP_CONFIG ?? "/etc/one-loop/one-loop.yaml");
  // Refuse to start without the master key; it is never stored in the DB.
  const cipher = createCipher(loadMasterKey(config.masterKeyFile));
  const pool = new pg.Pool({ connectionString: config.databaseUrl });
  // One-off commands: `backup`, and `restore <dir>` (with the app stopped).
  const [command, arg] = process.argv.slice(2);
  if (command === "backup") {
    console.log((await writeBackup(config, "manual")).path);
    return pool.end();
  }
  if (command === "restore") {
    const dir = arg ?? (await listBackupDirs(config))[0];
    if (!dir) throw new Error("No backup to restore: pass a backup directory.");
    await restoreBackup(config, pool, dir.includes("/") ? dir : `${config.backupDir}/${dir}`);
    console.log(`Restored ${dir}. Start the app: unfinished Runs are reconciled on start.`);
    return pool.end();
  }
  // Migrations go forward only: a dump first, to roll back to.
  const dump = await preMigrationBackup(config, await pendingMigrations(pool), await databaseHasData(pool));
  if (dump) console.log(`pre-migration backup: ${dump}`);
  await runMigrations(pool);

  const deps = createDeps(config, pool, cipher, buildProviders(config));
  await seedStarterLoops(deps.db);
  await deps.jobs.start();
  const app = await buildServer({
    webRoot: config.webRoot,
    logger: !config.testMode,
    checkDatabase: async () => (await pool.query("select 1")).rowCount === 1,
    api: deps,
  });
  const orchestrator = new Orchestrator({
    acquire: () => acquireLeadership(pool),
    onLead: () => {
      void startSnapshotWorkers(deps).catch((e: unknown) => console.error("snapshot workers failed to start", e));
      void deps.engine.startWorkers().catch((e: unknown) => console.error("run workers failed to start", e));
      deps.queue.start();
      return () => deps.queue.stop();
    },
  });
  await orchestrator.start();
  await app.listen({ host: config.listen.host, port: config.listen.port });

  const shutdown = async (): Promise<void> => {
    deps.queue.close();
    await app.close();
    await orchestrator.stop();
    await deps.runEvents.stop();
    await deps.jobs.stop();
    await pool.end();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
