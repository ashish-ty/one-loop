import { eq, inArray, schema } from "@one-loop/db";
import type { Owner } from "@one-loop/protocol";
import { gatewayUrl, type AppDeps } from "../context.js";
import { getSettings } from "../instance/settings.js";
import { repoRef, runRepos, type RunRepo } from "../runs/container.js";
import { installSkillsScript } from "./skills.js";

type ConversationRow = typeof schema.conversations.$inferSelect;

/** A Grilling container's fixed size, from the Grilling slice of capacity. */
export const GRILLING_SIZE = { cpus: 0.5, memoryMb: 1024 };
const AGENT_HOME = "/home/agent";
const RUNNER_CONNECT_MS = 90_000;

export const grillingOwner = (conversationId: string): Owner => ({ kind: "grilling", id: conversationId });

export function grillingNames(conversationId: string) {
  return {
    checkout: `ol-grill-${conversationId}-ws`,
    home: `ol-grill-${conversationId}-home`,
    runner: `ol-grill-${conversationId}-runner`,
    network: `ol-grill-${conversationId}`,
  };
}

export class GrillingCapacityError extends Error {}

/** A Workspace editor's draft Repositories, else the chosen Workspace's. */
async function reposFor(deps: AppDeps, conv: ConversationRow): Promise<RunRepo[]> {
  if (conv.repos?.length) {
    const rows = await deps.db.select().from(schema.repositories).where(inArray(schema.repositories.id, conv.repos.map((r) => r.repositoryId)));
    return conv.repos.flatMap((r) => {
      const repo = rows.find((x) => x.id === r.repositoryId);
      return repo ? [{ repo, dir: r.dir }] : [];
    });
  }
  return conv.workspaceId ? runRepos(deps, conv.workspaceId) : [];
}

/** Clones the chosen Workspace's repos into the checkout volume with a read credential the container never sees. */
async function cloneRepos(deps: AppDeps, conv: ConversationRow): Promise<string> {
  const names = grillingNames(conv.id);
  await deps.launcher.removeVolume(names.checkout).catch(() => undefined);
  await deps.launcher.ensureVolume(names.checkout, grillingOwner(conv.id));
  const repos = await reposFor(deps, conv);
  let logs = "";
  for (const { repo, dir } of repos) {
    const provider = deps.providers[repo.host];
    if (!provider) continue;
    const owner = repo.host === "gitlab" ? ((await deps.memberCredentials.get(conv.memberId)) ?? undefined) : undefined;
    if (repo.host === "gitlab" && !owner) continue;
    const cred = await provider.mintRunCredential({ repos: [repoRef(repo)], access: "read", ttlSeconds: 600, owner });
    try {
      const res = await deps.launcher.git({
        owner: { kind: "git", id: `grill-${conv.id}`.slice(0, 64) },
        op: "clone",
        volume: names.checkout,
        network: names.network,
        hostGateway: true,
        repos: [{ url: repo.cloneUrl, dir, base: repo.defaultBranch }],
        credential: { username: cred.gitUsername, token: cred.token },
      });
      logs += res.logs;
    } finally {
      await cred.revoke().catch(() => undefined);
    }
  }
  return logs;
}

/**
 * Starts a Conversation's Grilling container: the runner and the Grilling Harness, the
 * Workspace's repos mounted read-only, its own proxy token, and one-loop's skill files.
 */
export async function startGrillingContainer(deps: AppDeps, conv: ConversationRow): Promise<string> {
  const owner = grillingOwner(conv.id);
  const names = grillingNames(conv.id);
  if (!(await deps.queue.reserveGrilling(conv.id, GRILLING_SIZE))) throw new GrillingCapacityError("Grilling is busy right now: every Grilling slot is in use. Try again in a minute.");
  const settings = await getSettings(deps.db);
  await deps.launcher.ensureNetwork(names.network, owner);
  // The repos come fresh from their default branch each time the container starts.
  await cloneRepos(deps, conv);
  await deps.tokens.revoke(owner, "all", "Grilling container restarted");
  const gatewayToken = await deps.tokens.issue(owner, "gateway");
  const proxyToken = await deps.tokens.issue(owner, "proxy", { providers: ["anthropic", "openai", "openrouter", "bedrock", "vertex"], models: null });
  const { id } = await deps.launcher.start({
    owner,
    role: "grilling",
    image: deps.config.runBaseImage,
    entrypoint: ["/opt/one-loop/runner-entry.sh"],
    env: {
      ONE_LOOP_GATEWAY_URL: gatewayUrl(deps.config),
      ONE_LOOP_GATEWAY_TOKEN: gatewayToken,
      ONE_LOOP_OWNER: `grilling:${conv.id}`,
      ONE_LOOP_PROXY_URL: `http://${deps.config.gatewayHost}:${deps.config.listen.port}/proxy`,
      ONE_LOOP_PROXY_TOKEN: proxyToken,
      ONE_LOOP_AGENT_HOME: AGENT_HOME,
      ONE_LOOP_RUNNER_STATE: "/var/lib/one-loop-runner/state.json",
      ONE_LOOP_WEB_TOOLS: settings.webToolsEnabled ? "1" : "0",
    },
    limits: { cpus: GRILLING_SIZE.cpus, memoryMb: GRILLING_SIZE.memoryMb, diskGb: 5 },
    volumes: [
      // Read-only: Grilling plans, it never writes to the repos.
      { name: names.checkout, mountPath: "/workspace", readOnly: true },
      { name: names.home, mountPath: AGENT_HOME },
      { name: names.runner, mountPath: "/var/lib/one-loop-runner" },
    ],
    network: names.network,
    uidSplit: true,
    hostGateway: true,
    isolation: settings.gvisor ? "gvisor" : "runc",
  });
  await deps.db.update(schema.conversations).set({ containerId: id }).where(eq(schema.conversations.id, conv.id));
  await deps.launcher.exec({ id, cmd: ["bash", "-c", installSkillsScript(AGENT_HOME)], user: "1000:1000", timeoutSec: 60 });
  await deps.gateway.waitForRunner(owner, RUNNER_CONNECT_MS);
  return id;
}

/** Stops the container, keeping its volumes so the Harness session resumes later. */
export async function stopGrillingContainer(deps: AppDeps, conversationId: string): Promise<void> {
  const owner = grillingOwner(conversationId);
  for (const c of await deps.launcher.list(owner).catch(() => [])) await deps.launcher.remove(c.id).catch(() => undefined);
  await deps.tokens.revoke(owner, "all", "Grilling container stopped");
  await deps.queue.release("grilling", conversationId);
  await deps.db.update(schema.conversations).set({ containerId: null, status: "idle", turnStartedAt: null }).where(eq(schema.conversations.id, conversationId));
  await deps.launcher.removeNetwork(grillingNames(conversationId).network).catch(() => undefined);
}

/** Everything a deleted Conversation left behind. */
export async function removeGrillingVolumes(deps: AppDeps, conversationId: string): Promise<void> {
  const names = grillingNames(conversationId);
  for (const v of [names.checkout, names.home, names.runner]) await deps.launcher.removeVolume(v).catch(() => undefined);
}
