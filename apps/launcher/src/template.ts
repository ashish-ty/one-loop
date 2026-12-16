import type Docker from "dockerode";
import type { StartContainerParsed } from "@one-loop/protocol";

export const LABEL = {
  instance: "one-loop.instance",
  ownerKind: "one-loop.owner-kind",
  ownerId: "one-loop.owner-id",
  role: "one-loop.role",
} as const;

export interface TemplateContext {
  instanceId: string;
  /** xfs with pquota: disk limits are enforced. Elsewhere they are watched instead. */
  diskQuota: boolean;
}

/**
 * The one hardened template every launcher container comes from. Callers choose
 * only the validated fields of StartContainer; everything here is fixed.
 */
/** A host directory bind-mounted at the same path; only the git helper gets these, for local repos (ADR 0032). */
export interface HostBind {
  path: string;
  readOnly: boolean;
}

export function buildCreateOptions(spec: StartContainerParsed, ctx: TemplateContext, binds: HostBind[] = []): Docker.ContainerCreateOptions {
  const memory = spec.limits.memoryMb * 1024 * 1024;
  const portBindings = Object.fromEntries(spec.ports.map((p) => [`${p.container}/tcp`, [{ HostIp: "127.0.0.1", HostPort: String(p.host) }]]));
  const exposed = Object.fromEntries(spec.ports.map((p) => [`${p.container}/tcp`, {}]));
  return {
    Image: spec.image,
    Cmd: spec.cmd,
    Entrypoint: spec.entrypoint,
    Env: Object.entries(spec.env).map(([k, v]) => `${k}=${v}`),
    User: spec.uidSplit ? "0:0" : spec.user,
    WorkingDir: spec.workdir,
    ExposedPorts: spec.ports.length ? exposed : undefined,
    Labels: {
      [LABEL.instance]: ctx.instanceId,
      [LABEL.ownerKind]: spec.owner.kind,
      [LABEL.ownerId]: spec.owner.id,
      [LABEL.role]: spec.role,
    },
    HostConfig: {
      Privileged: false,
      CapDrop: ["ALL"],
      CapAdd: spec.uidSplit ? ["SETUID", "SETGID"] : undefined,
      SecurityOpt: ["no-new-privileges:true"],
      AutoRemove: false,
      Init: true,
      NanoCpus: Math.round(spec.limits.cpus * 1e9),
      Memory: memory,
      MemorySwap: memory,
      PidsLimit: spec.limits.pids,
      Ulimits: [{ Name: "core", Soft: 0, Hard: 0 }],
      Mounts: [
        ...spec.volumes.map((v) => ({ Type: "volume" as const, Source: v.name, Target: v.mountPath, ReadOnly: v.readOnly })),
        ...binds.map((b) => ({ Type: "bind" as const, Source: b.path, Target: b.path, ReadOnly: b.readOnly })),
      ],
      Tmpfs: spec.tmpfs.length ? Object.fromEntries(spec.tmpfs.map((t) => [t.mountPath, `rw,noexec,nosuid,size=${t.sizeMb}m,mode=1777`])) : undefined,
      PortBindings: spec.ports.length ? portBindings : undefined,
      NetworkMode: spec.network ?? "none",
      Runtime: spec.isolation === "gvisor" ? "runsc" : undefined,
      StorageOpt: ctx.diskQuota && spec.limits.diskGb ? { size: `${spec.limits.diskGb}G` } : undefined,
      ExtraHosts: spec.hostGateway ? ["host.docker.internal:host-gateway"] : undefined,
      RestartPolicy: { Name: "no" },
    },
    NetworkingConfig: spec.network && spec.networkAliases.length ? { EndpointsConfig: { [spec.network]: { Aliases: spec.networkAliases } } } : undefined,
  };
}
