import type Docker from "dockerode";
import type { ComposeResult } from "@one-loop/protocol";
import { LABEL, type TemplateContext } from "./template.js";

export const COMPOSE_IMAGE = "docker:27-cli";
const DOCKER_SOCKET = "/var/run/docker.sock";

/** What `docker compose config --format json` gives us, as much as the checks read. */
interface ComposeConfig {
  services?: Record<string, ComposeService>;
}
interface ComposeService {
  privileged?: boolean;
  network_mode?: string;
  pid?: string;
  ipc?: string;
  userns_mode?: string;
  cap_add?: string[];
  devices?: unknown[];
  security_opt?: string[];
  volumes?: Array<{ type?: string; source?: string; target?: string }>;
  ports?: Array<{ host_ip?: string; published?: string | number; target?: number }>;
}

/**
 * The checks an Environment's compose file must pass before one-loop runs it on the host:
 * nothing that reaches past the hardened boundary, and only loopback ports from its lease.
 */
export function composeProblems(config: ComposeConfig, allowedPorts: number[]): string[] {
  const problems: string[] = [];
  for (const [name, s] of Object.entries(config.services ?? {})) {
    const at = (what: string) => problems.push(`Service ${name}: ${what}`);
    if (s.privileged) at("privileged containers aren't allowed.");
    if (s.network_mode && !s.network_mode.startsWith("service:")) at(`network_mode ${s.network_mode} isn't allowed; Environments use their own network.`);
    if (s.pid === "host" || s.ipc === "host" || s.userns_mode === "host") at("host PID, IPC or user namespaces aren't allowed.");
    if (s.cap_add?.length) at("added capabilities aren't allowed.");
    if (s.devices?.length) at("devices aren't allowed.");
    if (s.security_opt?.some((o) => /unconfined|disable/i.test(o))) at("loosened security options aren't allowed.");
    for (const v of s.volumes ?? []) {
      if (v.type === "bind") at(`host path ${v.source ?? ""} can't be mounted; use a named volume.`);
      if (v.source?.includes("docker.sock")) at("the Docker socket can't be mounted.");
    }
    for (const p of s.ports ?? []) {
      const published = Number(p.published);
      if (!published) at(`port ${p.target ?? ""} must name its host port from \${ONE_LOOP_PORT_n}.`);
      else if (!allowedPorts.includes(published)) at(`host port ${published} isn't one of this Environment's leased ports.`);
      if (p.host_ip !== "127.0.0.1") at(`host port ${p.published ?? ""} must be bound to 127.0.0.1.`);
    }
  }
  return problems;
}

const scrubber = (env: Record<string, string>) => {
  const secrets = Object.entries(env)
    .filter(([k, v]) => !k.startsWith("ONE_LOOP_PORT_") && v.length >= 8)
    .map(([, v]) => v);
  return (text: string) => secrets.reduce((t, s) => t.split(s).join("[redacted]"), text);
};

export interface ComposeJob {
  owner: { kind: string; id: string };
  project: string;
  volume: string;
  composeFile: string;
  network: string;
  env: Record<string, string>;
  ports: number[];
  timeoutSec: number;
}

/**
 * Runs `docker compose` in a one-shot helper the launcher creates itself: the Docker socket
 * and the source volume, nothing else. The helper never exists outside a compose verb.
 */
export class ComposeRunner {
  constructor(
    private readonly docker: Docker,
    private readonly ctx: TemplateContext,
    private readonly image = COMPOSE_IMAGE,
  ) {}

  private async helper(job: ComposeJob, script: string, timeoutSec: number): Promise<{ exitCode: number | null; timedOut: boolean; logs: string }> {
    const container = await this.docker.createContainer({
      Image: this.image,
      Entrypoint: ["sh", "-c"],
      Cmd: [script],
      Env: Object.entries({ ...job.env, COMPOSE_PROJECT_NAME: job.project }).map(([k, v]) => `${k}=${v}`),
      WorkingDir: "/src",
      Labels: { [LABEL.instance]: this.ctx.instanceId, [LABEL.ownerKind]: job.owner.kind, [LABEL.ownerId]: job.owner.id, [LABEL.role]: "compose" },
      HostConfig: {
        Mounts: [
          { Type: "bind", Source: DOCKER_SOCKET, Target: DOCKER_SOCKET },
          { Type: "volume", Source: job.volume, Target: "/src", ReadOnly: true },
        ],
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges"],
        Memory: 1024 * 1024 * 1024,
      },
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      void container.kill().catch(() => undefined);
    }, timeoutSec * 1000);
    try {
      await container.start();
      const res = (await container.wait()) as { StatusCode: number };
      const raw = await container.logs({ stdout: true, stderr: true, tail: 4000 });
      return { exitCode: timedOut ? null : res.StatusCode, timedOut, logs: demux(raw as unknown as Buffer) };
    } finally {
      clearTimeout(timer);
      await container.remove({ force: true }).catch(() => undefined);
    }
  }

  private async pullOnce(): Promise<void> {
    const images = await this.docker.listImages({ filters: { reference: [this.image] } });
    if (images.length) return;
    const stream = await this.docker.pull(this.image);
    await new Promise<void>((resolve, reject) => this.docker.modem.followProgress(stream, (err) => (err ? reject(err) : resolve())));
  }

  async up(job: ComposeJob): Promise<ComposeResult> {
    await this.pullOnce();
    const scrub = scrubber(job.env);
    const file = `/src/${job.composeFile}`;
    const config = await this.helper(job, `docker compose -f "${file}" config --format json`, 120);
    if (config.exitCode !== 0) return { ok: false, problems: ["The compose file doesn't parse."], logs: scrub(config.logs) };
    let parsed: ComposeConfig;
    try {
      parsed = JSON.parse(config.logs.slice(config.logs.indexOf("{"))) as ComposeConfig;
    } catch {
      return { ok: false, problems: ["The compose file doesn't parse."], logs: scrub(config.logs) };
    }
    const problems = composeProblems(parsed, job.ports);
    if (problems.length) return { ok: false, problems, logs: "" };
    // The project joins the Environment's own network, which Runs join while they hold it.
    const override = `networks:\n  default:\n    name: ${job.network}\n    external: true\n`;
    const script = `printf '%s' "$ONE_LOOP_OVERRIDE" > /tmp/override.yml && docker compose -f "${file}" -f /tmp/override.yml up -d --build --remove-orphans`;
    const up = await this.helper({ ...job, env: { ...job.env, ONE_LOOP_OVERRIDE: override } }, script, job.timeoutSec);
    return { ok: up.exitCode === 0 && !up.timedOut, problems: up.timedOut ? ["The deploy timed out."] : [], logs: scrub(up.logs) };
  }

  async down(job: Pick<ComposeJob, "owner" | "project" | "volume">): Promise<ComposeResult> {
    await this.pullOnce();
    const res = await this.helper({ ...job, composeFile: "", network: "", env: {}, ports: [], timeoutSec: 300 }, "docker compose down --remove-orphans --volumes", 300);
    return { ok: res.exitCode === 0, problems: [], logs: res.logs };
  }
}

/** Docker's multiplexed log stream to text. */
function demux(buf: Buffer): string {
  let out = "";
  let i = 0;
  while (i + 8 <= buf.length) {
    const size = buf.readUInt32BE(i + 4);
    out += buf.subarray(i + 8, i + 8 + size).toString("utf8");
    i += 8 + size;
  }
  return out || buf.toString("utf8");
}
