import { eq, schema } from "@one-loop/db";
import type { GitCredential, RepoRef } from "@one-loop/git-providers";
import type { Owner } from "@one-loop/protocol";
import { gatewayUrl, type AppDeps } from "../context.js";
import { getSettings } from "../instance/settings.js";
import { workdirFor } from "../workspaces/builder.js";
import { secretEnv, stepsCmd, stepsScript } from "../workspaces/scripts.js";
import { splitLimits, startServices } from "../workspaces/services.js";
import { leasePorts } from "./ports.js";

type RunRow = typeof schema.runs.$inferSelect;

/** A Run's named Docker objects. Volumes outlive the container and are kept 7 days after the Run ends. */
export function runNames(runId: string) {
  return {
    checkout: `ol-run-${runId}-ws`,
    home: `ol-run-${runId}-home`,
    runner: `ol-run-${runId}-runner`,
    network: `ol-run-${runId}`,
  };
}

export const runOwner = (runId: string): Owner => ({ kind: "run", id: runId });

export interface RunRepo {
  repo: typeof schema.repositories.$inferSelect;
  dir: string;
}

export async function runRepos(deps: AppDeps, workspaceId: string): Promise<RunRepo[]> {
  const rows = await deps.db
    .select({ repo: schema.repositories, dir: schema.workspaceRepositories.dir })
    .from(schema.workspaceRepositories)
    .innerJoin(schema.repositories, eq(schema.repositories.id, schema.workspaceRepositories.repositoryId))
    .where(eq(schema.workspaceRepositories.workspaceId, workspaceId))
    .orderBy(schema.workspaceRepositories.position);
  return rows;
}

/** A Workspace whose repos are all on this host has no git host to open a PR on (ADR 0032). */
export async function localOnly(deps: AppDeps, workspaceId: string): Promise<boolean> {
  const repos = await runRepos(deps, workspaceId);
  return repos.length > 0 && repos.every((r) => r.repo.host === "local");
}

export const repoRef = (repo: RunRepo["repo"]): RepoRef => ({ host: repo.host, externalId: repo.externalId, fullPath: repo.fullPath, defaultBranch: repo.defaultBranch, canPush: true, cloneUrl: repo.cloneUrl });

/** The Run's git credential for one Repository: GitHub App token narrowed to it, or the Owner's GitLab token. */
export async function runCredential(deps: AppDeps, run: RunRow, repo: RunRepo["repo"], access: "read" | "write"): Promise<GitCredential> {
  const provider = deps.providers[repo.host];
  if (!provider) throw new Error(`${repo.host} isn't configured`);
  const ref = repoRef(repo);
  const owner = repo.host === "gitlab" ? ((await deps.memberCredentials.get(run.ownerId)) ?? undefined) : undefined;
  if (repo.host === "gitlab" && !owner) throw new Error("The Run's Owner has no GitLab login to act with.");
  return provider.mintRunCredential({ repos: [ref], access, ttlSeconds: 3600, owner });
}

export interface StartedContainer {
  containerId: string;
  workdir: string;
  servicesLog: string;
}

export class ServicesUnhealthyError extends Error {}

/**
 * Starts the Run container from its Snapshot with the Run's volumes. The checkout volume
 * is filled from the Snapshot image on first mount; a resumed Run gets the same volumes.
 */
export async function startRunContainer(deps: AppDeps, run: RunRow, snapshotTag: string, repos: RunRepo[], ws: typeof schema.workspaces.$inferSelect): Promise<StartedContainer> {
  const names = runNames(run.id);
  const owner = runOwner(run.id);
  const settings = await getSettings(deps.db);
  await deps.tokens.revoke(owner, "all", "container restarted");
  const gatewayToken = await deps.tokens.issue(owner, "gateway");
  const proxyToken = await deps.tokens.issue(owner, "proxy", { providers: ["anthropic", "openai", "openrouter", "bedrock", "vertex"], models: null });
  const port = deps.config.listen.port;
  // Services first, on the Run's own network, so the Run reaches them by name from its first command.
  const services = await startServices(deps, ws, owner, names.network, `ol-run-${run.id}`);
  if (!services.healthy) throw new ServicesUnhealthyError(services.logs);
  // Named ports get host ports from the pool, bound to loopback, while the container runs.
  const ports = await leasePorts(deps, owner, ws.ports);
  const { id } = await deps.launcher.start({
    owner,
    role: "run",
    ports: ports.map((p) => ({ container: p.containerPort, host: p.hostPort })),
    image: snapshotTag,
    entrypoint: ["/opt/one-loop/runner-entry.sh"],
    env: {
      ONE_LOOP_GATEWAY_URL: gatewayUrl(deps.config),
      ONE_LOOP_GATEWAY_TOKEN: gatewayToken,
      ONE_LOOP_OWNER: `run:${run.id}`,
      ONE_LOOP_PROXY_URL: `http://${deps.config.gatewayHost}:${port}/proxy`,
      ONE_LOOP_PROXY_TOKEN: proxyToken,
      ONE_LOOP_AGENT_HOME: "/home/agent",
      ONE_LOOP_RUNNER_STATE: "/var/lib/one-loop-runner/state.json",
      ONE_LOOP_WEB_TOOLS: settings.webToolsEnabled ? "1" : "0",
      // Commits the agent makes are authored as the Owner (ADR 0029).
      ...(await authorEnv(deps, run.ownerId)),
    },
    limits: { ...splitLimits(ws), diskGb: ws.diskGb },
    volumes: [
      { name: names.checkout, mountPath: "/workspace" },
      { name: names.home, mountPath: "/home/agent" },
      { name: names.runner, mountPath: "/var/lib/one-loop-runner" },
    ],
    tmpfs: [{ mountPath: "/run/one-loop/secrets", sizeMb: 8 }],
    network: names.network,
    uidSplit: true,
    hostGateway: true,
    isolation: settings.gvisor ? "gvisor" : "runc",
  });
  await deps.db.update(schema.runs).set({ containerId: id }).where(eq(schema.runs.id, run.id));
  return { containerId: id, workdir: workdirFor(repos.map((r) => r.dir)), servicesLog: services.logs };
}

async function authorEnv(deps: AppDeps, ownerId: string): Promise<Record<string, string>> {
  const [m] = await deps.db.select().from(schema.members).where(eq(schema.members.id, ownerId));
  if (!m) return {};
  return { GIT_AUTHOR_NAME: m.displayName, GIT_AUTHOR_EMAIL: m.noreplyEmail, GIT_COMMITTER_NAME: "one-loop", GIT_COMMITTER_EMAIL: `one-loop@${deps.config.appDomain}` };
}

/** Fetches each repo's base branch and checks out the Run's branch, through the git helper. */
export async function checkoutRunBranch(deps: AppDeps, run: RunRow, repos: RunRepo[]): Promise<{ ok: boolean; logs: string }> {
  const names = runNames(run.id);
  let logs = "";
  for (const { repo, dir } of repos) {
    const cred = await runCredential(deps, run, repo, "read");
    try {
      const res = await deps.launcher.git({
        owner: { kind: "git", id: run.id },
        op: "checkout",
        volume: names.checkout,
        network: names.network,
        hostGateway: true,
        repos: [{ url: repo.cloneUrl, dir, base: run.baseBranch ?? repo.defaultBranch, branch: run.branch }],
        credential: { username: cred.gitUsername, token: cred.token },
      });
      logs += res.logs;
      if (!res.ok) return { ok: false, logs };
    } finally {
      await cred.revoke().catch(() => undefined);
    }
  }
  return { ok: true, logs };
}

/** Runs the Workspace's start steps in the Run container, with Setup secrets as tmpfs files only. */
export async function runStartSteps(deps: AppDeps, ws: typeof schema.workspaces.$inferSelect, containerId: string, workdir: string): Promise<{ ok: boolean; output: string }> {
  if (!ws.startSteps.length) return { ok: true, output: "" };
  const setup = await deps.secrets.revealAll("setup_secret", ws.id);
  const res = await deps.launcher.exec({ id: containerId, cmd: stepsCmd(stepsScript("start", ws.startSteps, workdir, setup.map((s) => s.name), { secretsAsEnv: false })), env: secretEnv(setup), timeoutSec: 900 });
  return { ok: res.exitCode === 0, output: res.output };
}
