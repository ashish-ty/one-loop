import { serviceDataPath } from "@one-loop/domain";
import type { schema } from "@one-loop/db";
import type { Owner } from "@one-loop/protocol";
import type { AppDeps } from "../context.js";

type Workspace = typeof schema.workspaces.$inferSelect;

/** How a Workspace's CPU and memory split between the Run container and its Services. */
export function splitLimits(ws: Pick<Workspace, "cpus" | "memoryMb" | "services">): { cpus: number; memoryMb: number } {
  const parts = ws.services.length + 1;
  return { cpus: Math.max(0.1, Math.round((ws.cpus / parts) * 100) / 100), memoryMb: Math.max(64, Math.floor(ws.memoryMb / parts)) };
}

const probed = new Map<string, string>();

/** The non-root user a Service runs as: its own, or whoever owns its data path in the image. */
async function serviceUser(deps: AppDeps, image: string, dataPath: string | null, explicit: string | null | undefined): Promise<string> {
  if (explicit) return explicit;
  if (!dataPath) return "1000:1000";
  const key = `${image}|${dataPath}`;
  const cached = probed.get(key);
  if (cached) return cached;
  const res = await deps.launcher.runOnce({ owner: { kind: "service", id: "probe" }, role: "probe", image, entrypoint: ["stat"], cmd: ["-c", "%u:%g", dataPath], limits: { cpus: 0.5, memoryMb: 128 }, timeoutSec: 60 });
  const owner = res.logs.trim().split("\n").pop() ?? "";
  const user = /^[1-9][0-9]*:[0-9]+$/.test(owner) ? owner : "1000:1000";
  probed.set(key, user);
  return user;
}

export interface StartedServices {
  ids: string[];
  logs: string;
  healthy: boolean;
}

/**
 * Starts a Workspace's Services on a Run's (or a proving run's) own network, under the
 * hardened template, reachable by their names. Setup secrets they need come as env at
 * create; their data lives on volumes named after the owner, so it survives a pause.
 */
export async function startServices(deps: AppDeps, ws: Workspace, owner: Owner, network: string, volumePrefix: string): Promise<StartedServices> {
  if (!ws.services.length) return { ids: [], logs: "", healthy: true };
  const setup = await deps.secrets.revealAll("setup_secret", ws.id);
  const limits = splitLimits(ws);
  const ids: string[] = [];
  let logs = "";
  for (const svc of ws.services) {
    const dataPath = serviceDataPath(svc);
    const secrets = Object.fromEntries(setup.filter((s) => svc.setupSecrets.includes(s.name)).map((s) => [s.name, s.value]));
    const { id } = await deps.launcher.start({
      owner,
      role: `service-${svc.name}`,
      image: svc.image,
      env: { ...svc.env, ...secrets },
      user: await serviceUser(deps, svc.image, dataPath, svc.user),
      limits,
      volumes: dataPath ? [{ name: `${volumePrefix}-svc-${svc.name}`, mountPath: dataPath }] : [],
      network,
      networkAliases: [svc.name],
    });
    ids.push(id);
  }
  // Wait for each health check, so the Run never starts before its database is up.
  for (const [i, svc] of ws.services.entries()) {
    if (!svc.healthCheck) continue;
    let ok = false;
    for (let attempt = 0; attempt < svc.healthCheck.retries && !ok; attempt++) {
      const res = await deps.launcher.exec({ id: ids[i]!, cmd: ["sh", "-c", svc.healthCheck.cmd], user: (await serviceUser(deps, svc.image, serviceDataPath(svc), svc.user)), timeoutSec: 30 }).catch((e: unknown) => ({ exitCode: 1, output: String(e), timedOut: false }));
      ok = res.exitCode === 0;
      if (!ok) await new Promise((r) => setTimeout(r, svc.healthCheck!.intervalSec * 1000));
    }
    logs += `==> [service ${svc.name}] ${ok ? "healthy" : "never became healthy"}\n`;
    if (!ok) return { ids, logs, healthy: false };
  }
  return { ids, logs, healthy: true };
}
