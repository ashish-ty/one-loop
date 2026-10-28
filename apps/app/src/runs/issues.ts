import { eq, schema } from "@one-loop/db";
import type { GitHost, GitProvider, IssueSnapshot } from "@one-loop/git-providers";
import type { LoopDefinition } from "@one-loop/domain";
import type { AppDeps } from "../context.js";

type RunRow = typeof schema.runs.$inferSelect;

export class IssueError extends Error {}

/** The configured host an issue URL belongs to, by its web address. */
export function providerForIssue(deps: AppDeps, url: string): { host: GitHost; provider: GitProvider } | null {
  const bases: Array<[GitHost, string | undefined]> = [
    ["github", deps.config.github?.webUrl],
    ["gitlab", deps.config.gitlab?.baseUrl],
  ];
  for (const [host, base] of bases) {
    const provider = deps.providers[host];
    if (base && provider && url.startsWith(`${base.replace(/\/$/, "")}/`)) return { host, provider };
  }
  return null;
}

/** GitLab acts as the Run's Owner; GitHub uses the App. */
export async function ownerAuth(deps: AppDeps, host: GitHost, ownerId: string) {
  return host === "gitlab" ? ((await deps.memberCredentials.get(ownerId)) ?? undefined) : undefined;
}

/** The Run's first issue_url input that has a value, for post_reply. */
export function runIssueUrl(def: LoopDefinition, inputs: Record<string, unknown>): string | null {
  const input = def.inputs.find((i) => i.type === "issue_url" && typeof inputs[i.name] === "string" && inputs[i.name] !== "");
  return input ? (inputs[input.name] as string) : null;
}

/** Fetches every issue_url input once, as a snapshot kept on the Run (ADR 0020). */
export async function snapshotIssues(deps: AppDeps, run: RunRow, def: LoopDefinition): Promise<Record<string, IssueSnapshot>> {
  const out: Record<string, IssueSnapshot> = {};
  for (const input of def.inputs.filter((i) => i.type === "issue_url")) {
    const url = run.inputs[input.name];
    if (typeof url !== "string" || !url) continue;
    const found = providerForIssue(deps, url);
    if (!found) throw new IssueError(`${url} isn't an issue on a git host this Instance is connected to.`);
    try {
      out[input.name] = await found.provider.fetchIssue({ issueUrl: url, owner: await ownerAuth(deps, found.host, run.ownerId) });
    } catch (error) {
      throw new IssueError(`Couldn't read the issue ${url}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (Object.keys(out).length) await deps.db.update(schema.runs).set({ issues: out }).where(eq(schema.runs.id, run.id));
  return out;
}
