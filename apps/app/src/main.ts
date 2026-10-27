import { readFileSync } from "node:fs";
import pg from "pg";
import { acquireLeadership, createDb, runMigrations } from "@one-loop/db";
import { createGitHubProvider, createGitLabProvider, type GitHost, type GitProvider } from "@one-loop/git-providers";
import { loadInstallConfig, type InstallConfig } from "./config.js";
import { createCipher, loadMasterKey } from "./crypto.js";
import { DomainEvents } from "./events.js";
import { Orchestrator } from "./orchestrator.js";
import { SecretsStore } from "./secrets/store.js";
import { buildServer } from "./server.js";

const readSecret = (path: string) => readFileSync(path, "utf8").trim();

function buildProviders(config: InstallConfig): Partial<Record<GitHost, GitProvider>> {
  const providers: Partial<Record<GitHost, GitProvider>> = {};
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
  await runMigrations(pool);
  const db = createDb(pool);

  const app = await buildServer({
    webRoot: config.webRoot,
    logger: !config.testMode,
    checkDatabase: async () => (await pool.query("select 1")).rowCount === 1,
    api: { config, pool, db, cipher, providers: buildProviders(config), events: new DomainEvents(), secrets: new SecretsStore(db, cipher) },
  });
  const orchestrator = new Orchestrator({ acquire: () => acquireLeadership(pool), onLead: () => undefined });
  await orchestrator.start();
  await app.listen({ host: config.listen.host, port: config.listen.port });

  const shutdown = async (): Promise<void> => {
    await app.close();
    await orchestrator.stop();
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
