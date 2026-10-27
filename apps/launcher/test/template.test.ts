import { describe, expect, it } from "vitest";
import { startContainerSchema } from "@one-loop/protocol";
import { buildCreateOptions, LABEL } from "../src/template.js";

const base = startContainerSchema.parse({
  owner: { kind: "run", id: "run-123" },
  role: "run",
  image: "one-loop/snapshot:abc",
  limits: { cpus: 2, memoryMb: 4096 },
  volumes: [{ name: "ol-run-123-checkout", mountPath: "/workspace" }],
  network: "ol-run-123",
  ports: [{ container: 3000, host: 21001 }],
});

describe("buildCreateOptions", () => {
  const opts = buildCreateOptions(base, { instanceId: "acme", diskQuota: false });

  it("drops every privilege", () => {
    expect(opts.HostConfig?.Privileged).toBe(false);
    expect(opts.HostConfig?.CapDrop).toEqual(["ALL"]);
    expect(opts.HostConfig?.CapAdd).toBeUndefined();
    expect(opts.HostConfig?.SecurityOpt).toContain("no-new-privileges:true");
    expect(opts.User).toBe("1000:1000");
  });

  it("mounts only one-loop volumes, never host paths or the Docker socket", () => {
    expect(opts.HostConfig?.Binds).toBeUndefined();
    expect(opts.HostConfig?.Mounts).toEqual([{ Type: "volume", Source: "ol-run-123-checkout", Target: "/workspace", ReadOnly: false }]);
    expect(JSON.stringify(opts)).not.toContain("docker.sock");
  });

  it("sets cpus, memory = memory-swap, and a pids limit", () => {
    expect(opts.HostConfig?.NanoCpus).toBe(2_000_000_000);
    expect(opts.HostConfig?.Memory).toBe(4096 * 1024 * 1024);
    expect(opts.HostConfig?.MemorySwap).toBe(opts.HostConfig?.Memory);
    expect(opts.HostConfig?.PidsLimit).toBe(1024);
  });

  it("labels the Instance and the owner, and never auto-removes", () => {
    expect(opts.Labels).toMatchObject({ [LABEL.instance]: "acme", [LABEL.ownerKind]: "run", [LABEL.ownerId]: "run-123", [LABEL.role]: "run" });
    expect(opts.HostConfig?.AutoRemove).toBe(false);
  });

  it("publishes ports on loopback only and joins only its own network", () => {
    expect(opts.HostConfig?.PortBindings).toEqual({ "3000/tcp": [{ HostIp: "127.0.0.1", HostPort: "21001" }] });
    expect(opts.HostConfig?.NetworkMode).toBe("ol-run-123");
  });

  it("uses gVisor when asked, and a disk quota only where the host supports it", () => {
    const g = buildCreateOptions({ ...base, isolation: "gvisor", limits: { ...base.limits, diskGb: 20 } }, { instanceId: "acme", diskQuota: true });
    expect(g.HostConfig?.Runtime).toBe("runsc");
    expect(g.HostConfig?.StorageOpt).toEqual({ size: "20G" });
    expect(opts.HostConfig?.Runtime).toBeUndefined();
    const noQuota = buildCreateOptions({ ...base, limits: { ...base.limits, diskGb: 20 } }, { instanceId: "acme", diskQuota: false });
    expect(noQuota.HostConfig?.StorageOpt).toBeUndefined();
  });

  it("starts uid-split containers as root holding only SETUID and SETGID", () => {
    const split = buildCreateOptions({ ...base, uidSplit: true }, { instanceId: "acme", diskQuota: false });
    expect(split.User).toBe("0:0");
    expect(split.HostConfig?.CapDrop).toEqual(["ALL"]);
    expect(split.HostConfig?.CapAdd).toEqual(["SETUID", "SETGID"]);
    expect(split.HostConfig?.SecurityOpt).toContain("no-new-privileges:true");
    expect(split.HostConfig?.Privileged).toBe(false);
  });

  it("adds host-gateway only when asked", () => {
    expect(opts.HostConfig?.ExtraHosts).toBeUndefined();
    const gw = buildCreateOptions({ ...base, hostGateway: true }, { instanceId: "acme", diskQuota: false });
    expect(gw.HostConfig?.ExtraHosts).toEqual(["host.docker.internal:host-gateway"]);
  });

  it("mounts tmpfs paths for secret files", () => {
    const t = buildCreateOptions({ ...base, tmpfs: [{ mountPath: "/run/one-loop/secrets", sizeMb: 8 }] }, { instanceId: "acme", diskQuota: false });
    expect(t.HostConfig?.Tmpfs).toEqual({ "/run/one-loop/secrets": "rw,noexec,nosuid,size=8m,mode=1777" });
  });
});

describe("startContainerSchema refuses what the template must never take", () => {
  const ok = { owner: { kind: "run", id: "r1" }, role: "run", image: "alpine:3", limits: { cpus: 1, memoryMb: 128 } };

  it.each([
    ["a root user", { user: "0" }],
    ["root with a group", { user: "0:0" }],
    ["a named user", { user: "root" }],
    ["a host path volume", { volumes: [{ name: "/var/run/docker.sock", mountPath: "/x" }] }],
    ["an unmanaged volume", { volumes: [{ name: "pgdata", mountPath: "/x" }] }],
    ["a relative mount path", { volumes: [{ name: "ol-x", mountPath: "x" }] }],
    ["a .. mount path", { volumes: [{ name: "ol-x", mountPath: "/a/../etc" }] }],
    ["an unmanaged network", { network: "host" }],
    ["a privileged low host port", { ports: [{ container: 80, host: 80 }] }],
    ["an unknown field", { privileged: true }],
  ])("refuses %s", (_label, extra) => {
    expect(startContainerSchema.strict().safeParse({ ...ok, ...extra }).success).toBe(false);
  });
});
