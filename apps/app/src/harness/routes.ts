import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { audit } from "../audit.js";
import { member } from "../auth/plugin.js";
import type { AppDeps } from "../context.js";
import { fail, typed } from "../http.js";
import { getSettings, updateSettings } from "../instance/settings.js";
import { MIN_SECRET_LENGTH } from "../secrets/store.js";

export const HARNESSES = ["claude-code", "opencode", "pi"] as const;
/** Model providers a Harness credential can be for. The model proxy routes by them. */
export const MODEL_PROVIDERS = ["anthropic", "openai", "openrouter", "bedrock", "vertex"] as const;

const settingsPatch = z
  .object({
    defaultHarness: z.enum([...HARNESSES, "fake"]),
    defaultModel: z.string().trim().min(1).max(200),
    grillingHarness: z.enum([...HARNESSES, "fake"]),
    grillingModel: z.string().trim().min(1).max(200),
    grillingCostCapUsd: z.number().positive().max(1000),
    grillingTimeCapMinutes: z.number().int().min(1).max(24 * 60),
    webToolsEnabled: z.boolean(),
  })
  .partial();

function settingsView(s: Awaited<ReturnType<typeof getSettings>>) {
  return {
    defaultHarness: s.defaultHarness,
    defaultModel: s.defaultModel,
    grillingHarness: s.grillingHarness,
    grillingModel: s.grillingModel,
    grillingCostCapUsd: s.grillingCostCapUsd,
    grillingTimeCapMinutes: s.grillingTimeCapMinutes,
    webToolsEnabled: s.webToolsEnabled,
  };
}

export async function harnessRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const r = typed(app);
  const provider = z.object({ provider: z.enum(MODEL_PROVIDERS) });

  r.get("/api/admin/harness", { config: { access: "harness.manage" } }, async () => {
    const creds = await deps.secrets.list("harness_credential", null);
    return {
      settings: settingsView(await getSettings(deps.db)),
      credentials: creds.map((c) => ({ id: c.id, provider: c.name, baseUrl: c.meta.baseUrl ?? null, last4: c.last4, updatedAt: c.updatedAt, updatedByUsername: c.updatedByUsername })),
      harnesses: HARNESSES,
      providers: MODEL_PROVIDERS,
    };
  });

  r.patch("/api/admin/harness/settings", { config: { access: "harness.manage" }, schema: { body: settingsPatch } }, async (req, reply) => {
    // The fake agent exists only in test images.
    if (!deps.config.testMode && (req.body.defaultHarness === "fake" || req.body.grillingHarness === "fake")) return fail(reply, 400, "unknown_harness", "No such Harness.");
    const before = settingsView(await getSettings(deps.db));
    const after = settingsView(await updateSettings(deps.db, req.body));
    const changed = Object.fromEntries(Object.entries(req.body).map(([k, v]) => [k, { from: before[k as keyof typeof before], to: v }]));
    await audit(deps.db, { actorId: member(req).id, action: "instance.harness_settings_changed", recordType: "instance", recordId: "1", details: changed });
    return { settings: after };
  });

  r.put(
    "/api/admin/harness/credentials/:provider",
    {
      config: { access: "harness.manage" },
      schema: { params: provider, body: z.object({ key: z.string().min(MIN_SECRET_LENGTH, `must be at least ${MIN_SECRET_LENGTH} characters`), baseUrl: z.string().url().nullish() }) },
    },
    async (req) => {
      await deps.secrets.set({ scope: "harness_credential", ownerId: null, name: req.params.provider }, req.body.key, member(req).id, { baseUrl: req.body.baseUrl ?? null });
      return { ok: true };
    },
  );

  r.delete("/api/admin/harness/credentials/:provider", { config: { access: "harness.manage" }, schema: { params: provider } }, async (req, reply) => {
    const deleted = await deps.secrets.delete({ scope: "harness_credential", ownerId: null, name: req.params.provider }, member(req).id);
    if (!deleted) return fail(reply, 404, "not_found", "No credential for that provider.");
    return { ok: true };
  });
}
