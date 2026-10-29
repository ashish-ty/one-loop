import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import type { Server } from "node:http";
import { createServer as netServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LauncherClient } from "@one-loop/protocol";
import { connectDocker, createLauncherServer, Launcher, runPreflight } from "../src/index.js";

const docker = connectDocker();
const instanceId = `t${randomBytes(4).toString("hex")}`;
const owner = { kind: "env" as const, id: "qa" };
const volume = `ol-${instanceId}-env-src`;
const network = `ol-${instanceId}-env`;
const project = `ol-env-${instanceId}`;
const SECRET = "env-secret-value-77";
let server: Server;
let client: LauncherClient;
let port: number;

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = netServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });

/** Writes files into a volume as root, the way the git helper would have filled it. */
async function fill(files: Record<string, string>): Promise<void> {
  const script = Object.entries(files)
    .map(([path, content]) => `mkdir -p "$(dirname /src/${path})" && printf '%s' '${content.replace(/'/g, "'\\''")}' > /src/${path}`)
    .join(" && ");
  const c = await docker.createContainer({ Image: "alpine:3.20", Cmd: ["sh", "-c", script], HostConfig: { Mounts: [{ Type: "volume", Source: volume, Target: "/src" }] } });
  await c.start();
  await c.wait();
  await c.remove();
}

beforeAll(async () => {
  const launcher = new Launcher(docker, { instanceId, diskQuota: false });
  const socket = join(mkdtempSync(join(tmpdir(), "launcher-")), "l.sock");
  server = createLauncherServer(launcher, () => runPreflight(docker, { gvisorEnabled: false }));
  await new Promise<void>((r) => server.listen(socket, r));
  client = new LauncherClient(socket);
  await client.ensureVolume(volume, owner);
  await client.ensureNetwork(network, owner);
  port = await freePort();
}, 300_000);

afterAll(async () => {
  await client.composeDown({ owner, project, volume }).catch(() => undefined);
  await client.reconcile([], 0);
  await client.removeVolume(volume).catch(() => undefined);
  await new Promise<void>((r) => server.close(() => r()));
});

describe("Environment Compose projects", () => {
  it("refuses a compose file that reaches past the boundary, before running anything", async () => {
    await fill({ "app/compose.yaml": "services:\n  web:\n    image: alpine:3.20\n    privileged: true\n    command: sleep 60\n" });
    const res = await client.composeUp({ owner, project, volume, composeFile: "app/compose.yaml", network, ports: [port] });
    expect(res.ok).toBe(false);
    expect(res.problems.join(" ")).toMatch(/privileged/);
    expect(await docker.listContainers({ filters: { label: [`com.docker.compose.project=${project}`] } })).toEqual([]);
  });

  it("builds and starts the project on its own network, with secrets only in the compose verb's env", async () => {
    await fill({
      "app/compose.yaml": `services:\n  web:\n    build: .\n    environment:\n      SECRET: \${APP_SECRET}\n    ports:\n      - "127.0.0.1:\${ONE_LOOP_PORT_1}:8080"\n`,
      "app/Dockerfile": `FROM busybox:1.36\nCMD ["sh", "-c", "mkdir -p /www && echo \\"$SECRET\\" > /www/index.html && httpd -f -p 8080 -h /www"]\n`,
    });
    const res = await client.composeUp({ owner, project, volume, composeFile: "app/compose.yaml", network, ports: [port], env: { APP_SECRET: SECRET, ONE_LOOP_PORT_1: String(port) }, timeoutSec: 600 });
    expect(res.problems).toEqual([]);
    expect(res.ok, res.logs).toBe(true);
    expect(res.logs).not.toContain(SECRET);
    await expect.poll(async () => (await fetch(`http://127.0.0.1:${port}/`).then((r) => r.text()).catch(() => "")).trim(), { timeout: 30_000 }).toBe(SECRET);
    const [c] = await docker.listContainers({ filters: { label: [`com.docker.compose.project=${project}`] } });
    expect(Object.keys(c!.NetworkSettings.Networks)).toEqual([network]);
    const down = await client.composeDown({ owner, project, volume });
    expect(down.ok, down.logs).toBe(true);
    expect(await docker.listContainers({ filters: { label: [`com.docker.compose.project=${project}`] } })).toEqual([]);
  });
});
