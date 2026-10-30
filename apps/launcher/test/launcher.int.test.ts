import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LauncherClient, LauncherError } from "@one-loop/protocol";
import { connectDocker, createLauncherServer, Launcher, LABEL, runPreflight } from "../src/index.js";

const docker = connectDocker();
const instanceId = `t${randomBytes(4).toString("hex")}`;
const IMAGE = "alpine:3.20";
let server: Server;
let client: LauncherClient;
const limits = { cpus: 0.5, memoryMb: 64 };

beforeAll(async () => {
  const launcher = new Launcher(docker, { instanceId, diskQuota: false });
  const socket = join(mkdtempSync(join(tmpdir(), "launcher-")), "l.sock");
  server = createLauncherServer(launcher, () => runPreflight(docker, { gvisorEnabled: false }));
  await new Promise<void>((r) => server.listen(socket, r));
  client = new LauncherClient(socket);
});

afterAll(async () => {
  await client.reconcile([], 0);
  for (const v of await client.listVolumes()) await client.removeVolume(v.name);
  await new Promise<void>((r) => server.close(() => r()));
});

describe("launcher verbs against host Docker", () => {
  it("starts a container from the hardened template", async () => {
    const { id } = await client.start({ owner: { kind: "run", id: "r1" }, role: "run", image: IMAGE, cmd: ["sleep", "60"], limits, network: `ol-${instanceId}-r1`, volumes: [{ name: `ol-${instanceId}-r1-checkout`, mountPath: "/workspace" }] });
    const info = await docker.getContainer(id).inspect();
    expect(info.Config.User).toBe("1000:1000");
    expect(info.HostConfig.Privileged).toBe(false);
    expect(info.HostConfig.CapDrop).toEqual(["ALL"]);
    expect(info.HostConfig.SecurityOpt).toContain("no-new-privileges:true");
    expect(info.HostConfig.Memory).toBe(64 * 1024 * 1024);
    expect(info.HostConfig.MemorySwap).toBe(info.HostConfig.Memory);
    expect(info.HostConfig.PidsLimit).toBe(1024);
    expect(info.HostConfig.Binds ?? []).toEqual([]);
    expect(info.HostConfig.AutoRemove).toBe(false);
    expect(info.Config.Labels).toMatchObject({ [LABEL.instance]: instanceId, [LABEL.ownerKind]: "run", [LABEL.ownerId]: "r1" });
    expect(info.Mounts.every((m) => m.Type === "volume")).toBe(true);
    expect((await client.inspect(id)).running).toBe(true);
    expect(await client.list({ kind: "run", id: "r1" })).toHaveLength(1);
  });

  it("collects the exit code and logs before removing", async () => {
    const r = await client.runOnce({ owner: { kind: "git", id: "g1" }, role: "git", image: IMAGE, cmd: ["sh", "-c", "echo hello from the helper; exit 3"], limits });
    expect(r).toMatchObject({ exitCode: 3, oomKilled: false, timedOut: false });
    expect(r.logs).toContain("hello from the helper");
    expect(await client.list({ kind: "git", id: "g1" })).toHaveLength(0);
  });

  it("reports an OOM kill to its owner", async () => {
    const r = await client.runOnce({ owner: { kind: "run", id: "oom" }, role: "run", image: IMAGE, cmd: ["sh", "-c", "head -c 400m /dev/zero | tail"], limits: { cpus: 0.5, memoryMb: 32 } });
    expect(r.oomKilled).toBe(true);
  });

  it("kills a one-shot container that runs past its timeout", async () => {
    const r = await client.runOnce({ owner: { kind: "git", id: "slow" }, role: "git", image: IMAGE, cmd: ["sleep", "60"], limits, timeoutSec: 1 });
    expect(r.timedOut).toBe(true);
  });

  it("stops and removes, returning the result", async () => {
    const { id } = await client.start({ owner: { kind: "service", id: "s1" }, role: "service-x", image: IMAGE, cmd: ["sh", "-c", "echo up; sleep 60"], limits });
    await new Promise((r) => setTimeout(r, 500));
    await client.stop(id, 1);
    expect((await client.inspect(id)).running).toBe(false);
    const removed = await client.remove(id);
    expect(removed.logs).toContain("up");
    await expect(client.inspect(id)).rejects.toMatchObject({ status: 404 });
  });

  it("won't touch a container that isn't one-loop's", async () => {
    const foreign = await docker.createContainer({ Image: IMAGE, Cmd: ["true"] });
    try {
      await expect(client.stop(foreign.id)).rejects.toMatchObject({ status: 404 });
      await expect(client.remove(foreign.id)).rejects.toMatchObject({ status: 404 });
    } finally {
      await foreign.remove({ force: true });
    }
  });

  it("refuses raw or unsafe specs with a 400", async () => {
    const err = (await client.start({ owner: { kind: "run", id: "x" }, role: "run", image: IMAGE, limits, user: "0" } as never).catch((e: unknown) => e)) as LauncherError;
    expect(err.status).toBe(400);
    const raw = (await client.start({ owner: { kind: "run", id: "x" }, role: "run", image: IMAGE, limits, HostConfig: { Privileged: true } } as never).catch((e: unknown) => e)) as LauncherError;
    expect(raw.status).toBe(400);
  });

  it("removes orphans by label, keeping live owners", async () => {
    await client.start({ owner: { kind: "run", id: "live" }, role: "run", image: IMAGE, cmd: ["sleep", "60"], limits, network: `ol-${instanceId}-live` });
    await client.start({ owner: { kind: "run", id: "dead" }, role: "run", image: IMAGE, cmd: ["sleep", "60"], limits, network: `ol-${instanceId}-dead` });
    expect((await client.reconcile([{ kind: "run", id: "live" }])).removedContainers).toBe(0); // all too young
    const res = await client.reconcile([{ kind: "run", id: "live" }, { kind: "run", id: "r1" }], 0);
    expect(res.removedContainers).toBeGreaterThanOrEqual(1);
    expect(await client.list({ kind: "run", id: "dead" })).toHaveLength(0);
    expect(await client.list({ kind: "run", id: "live" })).toHaveLength(1);
    const nets = await docker.listNetworks({ filters: { name: [`ol-${instanceId}-dead`] } });
    expect(nets).toHaveLength(0);
  });

  it("manages volumes and networks it owns", async () => {
    await client.ensureVolume(`ol-${instanceId}-v1`, { kind: "run", id: "v" });
    expect((await client.listVolumes({ kind: "run", id: "v" })).map((v) => v.name)).toEqual([`ol-${instanceId}-v1`]);
    await client.removeVolume(`ol-${instanceId}-v1`);
    expect(await client.listVolumes({ kind: "run", id: "v" })).toHaveLength(0);
    await client.ensureNetwork(`ol-${instanceId}-env`, { kind: "env", id: "qa" });
    const { id } = await client.start({ owner: { kind: "env", id: "qa" }, role: "probe", image: IMAGE, cmd: ["sleep", "30"], limits, network: `ol-${instanceId}-probe` });
    await client.connectNetwork(`ol-${instanceId}-env`, id, ["probe"]);
    const info = await docker.getContainer(id).inspect();
    expect(Object.keys(info.NetworkSettings.Networks)).toContain(`ol-${instanceId}-env`);
    await client.disconnectNetwork(`ol-${instanceId}-env`, id);
    await client.remove(id);
    await client.removeNetwork(`ol-${instanceId}-env`);
  });

  it("serves the preflight", async () => {
    const p = await client.preflight();
    expect(p.facts.cgroupVersion).toBe("2");
    expect(p.ok).toBe(true);
    expect(await client.health()).toEqual({ ok: true });
  });

  it("reports the host disk and, when asked, the sizes of its own volumes", async () => {
    const quick = await client.disk();
    expect(quick.totalBytes).toBeGreaterThan(0);
    expect(quick.usedPct).toBeGreaterThan(0);
    expect(quick.usedPct).toBeLessThanOrEqual(100);
    expect(quick.volumes).toBeNull();
    await client.ensureVolume(`ol-${instanceId}-dv`, { kind: "run", id: "dv" });
    const full = await client.disk(true);
    expect(full.volumes).toEqual(expect.arrayContaining([expect.objectContaining({ name: `ol-${instanceId}-dv`, owner: { kind: "run", id: "dv" } })]));
    expect(full.volumes!.every((v) => v.name.startsWith(`ol-${instanceId}`))).toBe(true);
    await client.removeVolume(`ol-${instanceId}-dv`);
  });

  it("answers unknown verbs with 404", async () => {
    await expect((client as unknown as { call: (m: string, p: string) => Promise<unknown> }).call("POST", "/v1/containers/attach-raw")).rejects.toMatchObject({ status: 404 });
  });
});

describe("exec and commit", () => {
  it("execs as a non-root user with exec-only env, and commits a snapshot image without it", async () => {
    const { id } = await client.start({ owner: { kind: "build", id: "b1" }, role: "setup", image: IMAGE, cmd: ["sleep", "60"], limits, tmpfs: [{ mountPath: "/run/one-loop/secrets", sizeMb: 1 }] });
    const r = await client.exec({ id, cmd: ["sh", "-c", 'echo "$SECRET_X" > /run/one-loop/secrets/x && mkdir -p /tmp/w && echo built > /tmp/w/out && id -u && cat /run/one-loop/secrets/x'], env: { SECRET_X: "s3cr3t-value" } });
    expect(r).toMatchObject({ exitCode: 0, timedOut: false });
    expect(r.output).toContain("1000");
    expect(r.output).toContain("s3cr3t-value");
    const fail = await client.exec({ id, cmd: ["sh", "-c", "exit 7"] });
    expect(fail.exitCode).toBe(7);
    const slow = await client.exec({ id, cmd: ["sleep", "30"], timeoutSec: 1 });
    expect(slow.timedOut).toBe(true);

    const tag = `one-loop-snapshot/${instanceId}:s1`;
    await client.stop(id, 1);
    await client.commit({ id, tag, labels: { "one-loop.snapshot": "s1" } });
    await client.remove(id);
    expect(await client.imageExists(tag)).toEqual({ exists: true });
    const img = await docker.getImage(tag).inspect();
    expect(JSON.stringify(img.Config.Env)).not.toContain("s3cr3t-value");
    expect(img.Config.WorkingDir).toBe("/workspace");
    const check = await client.runOnce({ owner: { kind: "proving", id: "p1" }, role: "prove", image: tag, cmd: ["sh", "-c", "cat /tmp/w/out; ls /run/one-loop/secrets 2>&1; grep -rs s3cr3t-value /tmp /workspace /etc /home /run /var /usr 2>/dev/null; echo done"], limits });
    expect(check.logs).toContain("built");
    expect(check.logs).not.toContain("s3cr3t-value");
    await client.removeImage(tag);
    expect(await client.imageExists(tag)).toEqual({ exists: false });
  });

  it("refuses an exec as root, a foreign tag, or a foreign container", async () => {
    await expect(client.exec({ id: "a".repeat(64), cmd: ["true"], user: "0" } as never)).rejects.toMatchObject({ status: 400 });
    await expect(client.commit({ id: "a".repeat(64), tag: "alpine:latest" })).rejects.toMatchObject({ status: 400 });
    await expect(client.exec({ id: "a".repeat(64), cmd: ["true"] })).rejects.toMatchObject({ status: 404 });
    await expect(client.removeImage("alpine:3.20")).rejects.toMatchObject({ status: 400 });
  });
});
