import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { startPostgres } from "@one-loop/test-support";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

async function waitFor(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${url} did not come up`);
}

/** Starts Postgres and the built app as a host process (the host network, as in production). */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const db = await startPostgres();
  const dir = mkdtempSync(join(tmpdir(), "one-loop-e2e-"));
  writeFileSync(join(dir, "master.key"), Buffer.alloc(32, 7));
  writeFileSync(join(dir, "secret"), "e2e-client-secret");
  const config = {
    appDomain: "one-loop.localhost",
    previewDomain: "preview.oneloop.test",
    tls: { mode: "off" },
    listen: { host: "127.0.0.1", port: 18080 },
    databaseUrl: db.url,
    masterKeyFile: join(dir, "master.key"),
    dataDir: join(dir, "data"),
    webRoot: join(root, "apps/web/dist"),
    firstAdmin: { host: "github", username: "first-admin" },
    portPool: { from: 21000, to: 21099 },
    github: { appId: "1", appSlug: "e2e", clientId: "e2e", clientSecretFile: join(dir, "secret"), privateKeyFile: join(dir, "secret") },
    testMode: true,
  };
  const configPath = join(dir, "one-loop.yaml");
  writeFileSync(configPath, stringify(config));
  const app: ChildProcess = spawn("node", [join(root, "apps/app/dist/main.js")], {
    env: { ...process.env, ONE_LOOP_CONFIG: configPath },
    stdio: "inherit",
  });
  await waitFor("http://127.0.0.1:18080/healthz", 30_000);
  return async () => {
    app.kill("SIGTERM");
    await db.stop();
  };
}
