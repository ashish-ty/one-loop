import type { AppDeps } from "../context.js";

/** Harnesses whose model names carry their provider as a prefix. */
const PREFIXED_MODELS = new Set(["opencode", "pi"]);

/** The model provider a Harness calls for a model; null for the test-only fake agent, which calls none. */
export function modelProvider(harness: string, model: string | null): string | null {
  if (harness === "fake") return null;
  // opencode and Pi name models `provider/id`; a bare id, like Claude Code's, is Anthropic's.
  const slash = PREFIXED_MODELS.has(harness) && model ? model.indexOf("/") : -1;
  return slash > 0 && model ? model.slice(0, slash) : "anthropic";
}

export function missingCredentialMessage(provider: string): string {
  return `no ${provider} credential. An Admin sets it under Admin → Harnesses and models.`;
}

/** Why a Harness can't reach its model through the proxy yet, or null when it can. */
export async function missingCredential(deps: AppDeps, harness: string, model: string | null): Promise<string | null> {
  const provider = modelProvider(harness, model);
  if (!provider) return null;
  const creds = await deps.secrets.list("harness_credential", null);
  return creds.some((c) => c.name === provider) ? null : missingCredentialMessage(provider);
}
