import { readFileSync } from "node:fs";
import pg from "pg";
import { acquireLeadership, runMigrations } from "@one-loop/db";
import { loadInstallConfig } from "./config.js";
import { Orchestrator } from "./orchestrator.js";
import { buildServer } from "./server.js";

async function main(): Promise<void> {
  const config = loadInstallConfig(process.env.ONE_LOOP_CONFIG ?? "/etc/one-loop/one-loop.yaml");
  readFileSync(config.masterKeyFile); // refuse to start without the master key
  const pool = new pg.Pool({ connectionString: config.databaseUrl });
  await runMigrations(pool);

  const app = await buildServer({
    webRoot: config.webRoot,
    logger: !config.testMode,
    checkDatabase: async () => (await pool.query("select 1")).rowCount === 1,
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
