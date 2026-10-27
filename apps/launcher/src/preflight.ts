import type Docker from "dockerode";
import type { Preflight } from "@one-loop/protocol";

export const MIN_DOCKER_MAJOR = 24;

interface DockerInfo {
  ServerVersion?: string;
  CgroupVersion?: string;
  Driver?: string;
  DriverStatus?: Array<[string, string]>;
  Runtimes?: Record<string, unknown>;
  NCPU?: number;
  MemTotal?: number;
}

/** Hard failures stop startup; soft ones are warnings on the status page. */
export function evaluatePreflight(info: DockerInfo, opts: { gvisorEnabled: boolean }): Preflight {
  const hard: string[] = [];
  const soft: string[] = [];
  const version = info.ServerVersion ?? "unknown";
  const major = Number.parseInt(version.split(".")[0] ?? "", 10);
  if (!Number.isFinite(major) || major < MIN_DOCKER_MAJOR) hard.push(`Docker ${version} is too old; one-loop needs ${MIN_DOCKER_MAJOR} or newer.`);
  if (info.CgroupVersion !== "2") hard.push(`The host uses cgroup v${info.CgroupVersion ?? "?"}; one-loop needs cgroup v2 so CPU, memory and pids limits hold.`);

  const backing = info.DriverStatus?.find(([k]) => k === "Backing Filesystem")?.[1] ?? "";
  const diskQuota = info.Driver === "overlay2" && backing === "xfs";
  if (!diskQuota) soft.push(`Disk limits can't be enforced (storage ${info.Driver ?? "?"} on ${backing || "unknown filesystem"}, not overlay2 on xfs with pquota); disk use is watched instead.`);

  const gvisor = Boolean(info.Runtimes && "runsc" in info.Runtimes);
  if (opts.gvisorEnabled && !gvisor) soft.push("gVisor is turned on, but the runsc runtime isn't installed; Runs would fail to start.");

  return {
    ok: hard.length === 0,
    hard,
    soft,
    facts: {
      dockerVersion: version,
      cgroupVersion: info.CgroupVersion ?? "unknown",
      storageDriver: info.Driver ?? "unknown",
      diskQuota,
      gvisor,
      cpus: info.NCPU ?? 0,
      memoryMb: Math.floor((info.MemTotal ?? 0) / 1024 / 1024),
    },
  };
}

export async function runPreflight(docker: Docker, opts: { gvisorEnabled: boolean }): Promise<Preflight> {
  return evaluatePreflight((await docker.info()) as DockerInfo, opts);
}
