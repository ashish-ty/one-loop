import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { FakeModel, Reply } from "@one-loop/fake-model";
import { startFakeModel } from "@one-loop/fake-model";
import type { Owner, TurnEnded } from "@one-loop/protocol";
import { as, startHarness, type Harness } from "./harness.js";

/**
 * Drives a real Harness in a Run container through the runner and the generic ACP
 * Adapter, with the scripted fake model behind one-loop's model proxy.
 */
export interface Conformance {
  h: Harness;
  model: FakeModel;
  port: number;
  /** Starts a runner container; returns its owner and a stop function. */
  runner(opts?: { volume?: string; files?: Record<string, string> }): Promise<{ owner: Owner; containerId: string; stop: () => Promise<void> }>;
  turn(owner: Owner, turn: Record<string, unknown>, timeoutMs?: number): Promise<{ ended: TurnEnded; events: Array<{ kind: string; payload: Record<string, unknown> }> }>;
  script(replies: Reply[]): void;
  stop(): Promise<void>;
}

/** Live mode (the nightly smoke) talks to OpenRouter for real instead of the fake model. */
export async function startConformance(opts: { liveKey?: string } = {}): Promise<Conformance> {
  const h = await startHarness({}, { launcher: true });
  const model = await startFakeModel({ host: "0.0.0.0" });
  const admin = await h.login("github", "first-admin");
  if (opts.liveKey) {
    await h.app.inject({ method: "PUT", url: "/api/admin/harness/credentials/anthropic", ...as(admin), payload: { key: opts.liveKey, baseUrl: "https://openrouter.ai/api" } });
    await h.app.inject({ method: "PUT", url: "/api/admin/harness/credentials/openrouter", ...as(admin), payload: { key: opts.liveKey } });
  } else {
    await h.app.inject({ method: "PUT", url: "/api/admin/harness/credentials/anthropic", ...as(admin), payload: { key: "sk-ant-conformance-key", baseUrl: model.url } });
    await h.app.inject({ method: "PUT", url: "/api/admin/harness/credentials/openai", ...as(admin), payload: { key: "sk-openai-conformance", baseUrl: `${model.url}/v1` } });
  }
  await h.app.listen({ host: "0.0.0.0", port: 0 });
  const port = (h.app.server.address() as AddressInfo).port;

  async function runner(opts: { volume?: string; files?: Record<string, string> } = {}) {
    const owner: Owner = { kind: "run", id: randomUUID() };
    const gatewayToken = await h.deps.tokens.issue(owner, "gateway");
    const proxyToken = await h.deps.tokens.issue(owner, "proxy", { providers: ["anthropic", "openai", "openrouter"] });
    const volume = opts.volume ?? `ol-conf-${owner.id}`;
    if (opts.files) {
      const script = Object.entries(opts.files)
        .map(([p, c]) => `mkdir -p "$(dirname '/workspace/${p}')" && printf '%s' '${c.replace(/'/g, `'\\''`)}' > '/workspace/${p}'`)
        .join(" && ");
      await h.deps.launcher.runOnce({ owner, role: "seed", image: h.deps.config.runBaseImage, entrypoint: ["sh", "-c"], cmd: [`${script} && cd /workspace && git init -q && git add -A && git -c user.name=t -c user.email=t@e commit -qm seed`], limits: { cpus: 0.5, memoryMb: 256 }, volumes: [{ name: volume, mountPath: "/workspace" }] });
    }
    const { id } = await h.deps.launcher.start({
      owner,
      role: "run",
      image: h.deps.config.runBaseImage,
      entrypoint: ["/opt/one-loop/runner-entry.sh"],
      env: {
        ONE_LOOP_GATEWAY_TOKEN: gatewayToken,
        ONE_LOOP_GATEWAY_URL: `ws://host.docker.internal:${port}/gateway`,
        ONE_LOOP_OWNER: `run:${owner.id}`,
        ONE_LOOP_PROXY_URL: `http://host.docker.internal:${port}/proxy`,
        ONE_LOOP_PROXY_TOKEN: proxyToken,
        ...(process.env.CONFORMANCE_DEBUG ? { ONE_LOOP_HARNESS_DEBUG: "1" } : {}),
      },
      limits: { cpus: 2, memoryMb: 2048 },
      volumes: [
        { name: volume, mountPath: "/workspace" },
        { name: `${volume}-home`, mountPath: "/home/agent" },
      ],
      network: `ol-conf-${owner.id.slice(0, 8)}`,
      uidSplit: true,
      hostGateway: true,
    });
    await h.deps.gateway.waitForRunner(owner, 60_000);
    return {
      owner,
      containerId: id,
      stop: async () => {
        const removed = await h.deps.launcher.remove(id);
        if (process.env.CONFORMANCE_DEBUG) console.log(removed.logs.slice(-4000));
      },
    };
  }

  async function turn(owner: Owner, spec: Record<string, unknown>, timeoutMs = 120_000) {
    const turnId = String(spec.turnId ?? randomUUID());
    await h.deps.gateway.control(owner, { op: "prompt", turn: { turnId, sessionKey: "step:a", cwd: "/workspace", ...spec } });
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const rows = (await h.pool.query("select kind, payload from run_events where run_id = $1 order by seq", [owner.id])).rows as Array<{ kind: string; payload: Record<string, unknown> }>;
      const ended = rows.find((r) => r.kind === "turn_ended" && r.payload.turnId === turnId);
      if (ended) return { ended: ended.payload as unknown as TurnEnded, events: rows };
      if (Date.now() > deadline) throw new Error(`turn ${turnId} didn't end; events: ${rows.map((r) => r.kind).join(",")}`);
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  return {
    h,
    model,
    port,
    runner,
    turn,
    script: (r) => model.script(r),
    stop: async () => {
      await model.stop();
      await h.stop();
    },
  };
}
