import { desc, eq, inArray, schema } from "@one-loop/db";
import { validateWorkspace, workspaceInputSchema } from "@one-loop/domain";
import type { AppDeps } from "../context.js";
import { allocatableCapacity } from "../instance/capacity.js";

const LOG_TAIL = 8_000;

/** The Repositories a Workspace editor's draft names, which Grilling checks out read-only. */
export function draftRepos(draft: unknown): Array<{ repositoryId: string; dir: string }> | null {
  const repos = (draft as { repositories?: unknown } | null)?.repositories;
  if (!Array.isArray(repos)) return null;
  return repos.flatMap((r) => (r && typeof r === "object" && typeof (r as { repositoryId?: unknown }).repositoryId === "string" ? [{ repositoryId: (r as { repositoryId: string }).repositoryId, dir: String((r as { dir?: unknown }).dir ?? "") }] : []));
}

export const sameRepos = (a: Array<{ repositoryId: string; dir: string }> | null, b: Array<{ repositoryId: string; dir: string }> | null) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

/**
 * A Workspace draft from Grilling, checked like a save. Secrets come by name and scope only:
 * a value never travels through the chat, so any that does is dropped.
 */
export async function checkWorkspaceDraft(deps: AppDeps, data: Record<string, unknown>): Promise<Record<string, unknown>> {
  const raw = (data.definition ?? {}) as Record<string, unknown>;
  const secrets = Array.isArray(raw.secrets)
    ? raw.secrets.flatMap((s) => (s && typeof s === "object" && typeof (s as { name?: unknown }).name === "string" ? [{ name: (s as { name: string }).name, scope: (s as { scope?: unknown }).scope === "run" ? "run" : "setup" }] : []))
    : [];
  const parsed = workspaceInputSchema.safeParse({ name: "draft", cpus: 2, memoryMb: 4096, diskGb: 20, ...raw });
  if (!parsed.success) return { definition: null, secrets, problems: parsed.error.issues.map((i) => `${i.path.join(".") || "draft"}: ${i.message}`) };
  const problems = validateWorkspace(parsed.data, await allocatableCapacity(deps));
  const ids = parsed.data.repositories.map((r) => r.repositoryId);
  if (ids.length) {
    const found = await deps.db.select({ id: schema.repositories.id }).from(schema.repositories).where(inArray(schema.repositories.id, ids));
    if (found.length !== new Set(ids).size) problems.push("A drafted Repository isn't connected.");
  }
  return { definition: parsed.data, secrets, problems };
}

/** The latest build's log when it failed, scrubbed, for the Builder's next message to carry. */
export async function failedBuildLog(deps: AppDeps, workspaceId: string): Promise<string | null> {
  const [snap] = await deps.db.select().from(schema.snapshots).where(eq(schema.snapshots.workspaceId, workspaceId)).orderBy(desc(schema.snapshots.createdAt)).limit(1);
  if (!snap || snap.state !== "failed") return null;
  const log = `${snap.buildLog}\n${snap.provingLog}`.trim();
  const scrubbed = await deps.engine.scrub(workspaceId, log);
  const tail = scrubbed.length > LOG_TAIL ? `…${scrubbed.slice(-LOG_TAIL)}` : scrubbed;
  return `The last Snapshot build failed at ${snap.failedStation ?? "an unknown station"}. Its log:\n\`\`\`\n${tail}\n\`\`\``;
}
