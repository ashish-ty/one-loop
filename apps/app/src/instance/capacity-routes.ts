import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { audit } from "../audit.js";
import { member } from "../auth/plugin.js";
import type { AppDeps } from "../context.js";
import { fail, typed } from "../http.js";
import { allocatableCapacity, HEADROOM } from "./capacity.js";
import { getSettings, updateSettings } from "./settings.js";
import { statusView } from "./status.js";

const patch = z
  .object({
    runCpus: z.number().positive().max(1024).nullable(),
    runMemoryMb: z.number().int().min(512).max(4 * 1024 * 1024).nullable(),
    grillingCpus: z.number().positive().max(256),
    grillingMemoryMb: z.number().int().min(256).max(1024 * 1024),
    maxConcurrentRuns: z.number().int().min(1).max(10_000).nullable(),
    backfillWaitMinutes: z.number().int().min(0).max(24 * 60),
    gvisor: z.boolean(),
    diskLowPct: z.number().int().min(50).max(99),
    diskStopPct: z.number().int().min(51).max(100),
  })
  .partial();

export async function capacityRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const r = typed(app);

  async function view() {
    const s = await getSettings(deps.db);
    const facts = await deps.launcher.preflight().then((p) => p.facts).catch(() => null);
    return {
      settings: { runCpus: s.runCpus, runMemoryMb: s.runMemoryMb, grillingCpus: s.grillingCpus, grillingMemoryMb: s.grillingMemoryMb, maxConcurrentRuns: s.maxConcurrentRuns, backfillWaitMinutes: s.backfillWaitMinutes, gvisor: s.gvisor, diskLowPct: s.diskLowPct, diskStopPct: s.diskStopPct },
      allocatable: await allocatableCapacity(deps),
      host: facts ? { cpus: facts.cpus, memoryMb: facts.memoryMb, gvisorInstalled: facts.gvisor, diskQuota: facts.diskQuota } : null,
      headroom: HEADROOM,
      used: { runs: await deps.queue.usage("runs"), grilling: await deps.queue.usage("grilling") },
      queue: await deps.queue.depth(),
    };
  }

  r.get("/api/admin/capacity", { config: { access: "instance.capacity" } }, async () => view());

  r.get("/api/admin/status", { config: { access: "status.read" } }, async () => statusView(deps));

  r.patch("/api/admin/capacity", { config: { access: "instance.capacity" }, schema: { body: patch } }, async (req, reply) => {
    const s = await getSettings(deps.db);
    if ((req.body.diskLowPct ?? s.diskLowPct) >= (req.body.diskStopPct ?? s.diskStopPct)) return fail(reply, 400, "invalid", "The low disk mark must be below the stop mark.");
    await updateSettings(deps.db, req.body);
    await audit(deps.db, { actorId: member(req).id, action: "instance.capacity_changed", recordType: "instance", recordId: "1", details: req.body });
    deps.queue.kick();
    return view();
  });
}
