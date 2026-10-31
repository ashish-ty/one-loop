import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { startFakeGitHost } from "@one-loop/fake-git-host";
import { buildTestRunBase, pgToolShim, startPostgres } from "@one-loop/test-support";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const APP_PORT = 18080;
export const FAKE_PORT = 18090;
const RUN_BASE = "one-loop/run-base:test";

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

/**
 * Starts Postgres, the fake git host and the built app as a host process (the
 * host network, as in production). Tests seed the fake through its control API.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const db = await startPostgres();
  const fake = await startFakeGitHost({ port: FAKE_PORT, host: "0.0.0.0", publicHost: "host.docker.internal" });
  const dir = mkdtempSync(join(tmpdir(), "one-loop-e2e-"));
  const instanceId = `e2e${Date.now().toString(36)}`;
  buildTestRunBase();
  const launcherSocket = join(dir, "launcher.sock");
  const launcher: ChildProcess = spawn("node", [join(root, "apps/launcher/dist/main.js")], {
    env: { ...process.env, LAUNCHER_SOCKET: launcherSocket, ONE_LOOP_INSTANCE_ID: instanceId, ONE_LOOP_RUN_BASE_IMAGE: RUN_BASE },
    stdio: "inherit",
  });
  writeFileSync(join(dir, "master.key"), Buffer.alloc(32, 7));
  writeFileSync(join(dir, "gh-secret"), fake.github.clientSecret);
  writeFileSync(join(dir, "gh-key.pem"), fake.github.privateKeyPem);
  writeFileSync(join(dir, "gl-secret"), fake.gitlab.clientSecret);
  const gh = fake.github.config;
  const config = {
    appDomain: "one-loop.localhost",
    previewDomain: "preview.oneloop.test",
    publicUrl: `http://127.0.0.1:${APP_PORT}`,
    tls: { mode: "off" },
    listen: { host: "0.0.0.0", port: APP_PORT },
    databaseUrl: db.url,
    masterKeyFile: join(dir, "master.key"),
    dataDir: join(dir, "data"),
    backupDir: join(dir, "backups"),
    pgDump: pgToolShim("pg_dump", dir),
    pgRestore: pgToolShim("pg_restore", dir),
    webRoot: join(root, "apps/web/dist"),
    firstAdmin: { host: "github", username: "first-admin" },
    portPool: { from: 21100, to: 21199 },
    github: { appId: gh.appId, appSlug: gh.appSlug, clientId: gh.clientId, clientSecretFile: join(dir, "gh-secret"), privateKeyFile: join(dir, "gh-key.pem"), apiUrl: gh.apiUrl, webUrl: gh.webUrl },
    gitlab: { baseUrl: fake.gitlab.config.baseUrl, clientId: fake.gitlab.config.clientId, clientSecretFile: join(dir, "gl-secret") },
    testMode: true,
    instanceId,
    launcherSocket,
    runBaseImage: RUN_BASE,
  };
  const configPath = join(dir, "one-loop.yaml");
  writeFileSync(configPath, stringify(config));
  process.env.ONE_LOOP_E2E_DB = db.url;
  const app: ChildProcess = spawn("node", [join(root, "apps/app/dist/main.js")], {
    env: { ...process.env, ONE_LOOP_CONFIG: configPath },
    stdio: "inherit",
  });
  await waitFor(`http://127.0.0.1:${APP_PORT}/healthz`, 30_000);
  return async () => {
    app.kill("SIGTERM");
    launcher.kill("SIGTERM");
    // Our labelled containers first (Compose helpers among them), so nothing starts more.
    const ours = execFileSync("docker", ["ps", "-aq", "--filter", `label=one-loop.instance=${instanceId}`], { encoding: "utf8" }).split("\n").filter(Boolean);
    if (ours.length) execFileSync("docker", ["rm", "-f", ...ours], { stdio: "ignore" });
    // Environments' Compose containers carry Compose's labels, not ours: find them by our networks.
    const networks = execFileSync("docker", ["network", "ls", "-q", "--filter", `label=one-loop.instance=${instanceId}`], { encoding: "utf8" }).split("\n").filter(Boolean);
    for (const n of networks) {
      const attached = execFileSync("docker", ["ps", "-aq", "--filter", `network=${n}`], { encoding: "utf8" }).split("\n").filter(Boolean);
      if (attached.length) execFileSync("docker", ["rm", "-f", ...attached], { stdio: "ignore" });
    }
    for (const kind of ["container", "volume", "network"]) {
      const ids = execFileSync("docker", [kind, "ls", "-q", ...(kind === "container" ? ["-a"] : []), "--filter", `label=one-loop.instance=${instanceId}`], { encoding: "utf8" }).split("\n").filter(Boolean);
      if (ids.length) execFileSync("docker", [kind, "rm", "-f", ...ids].filter((a) => !(kind === "network" && a === "-f")), { stdio: "ignore" });
    }
    const images = execFileSync("docker", ["image", "ls", "-q", "--filter", `label=one-loop.instance=${instanceId}`], { encoding: "utf8" }).split("\n").filter(Boolean);
    if (images.length) execFileSync("docker", ["image", "rm", "-f", ...images], { stdio: "ignore" });
    await fake.stop();
    await db.stop();
  };
}
