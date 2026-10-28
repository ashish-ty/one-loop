import { and, eq, inArray, schema } from "@one-loop/db";
import { GitProviderError } from "@one-loop/git-providers";
import { publicUrl, type AppDeps } from "../context.js";
import { redact } from "../redact.js";
import { repoRef, runCredential, runNames, runRepos, type RunRepo } from "./container.js";
import type { PassRow, RunCtx, RunEngine } from "./engine.js";

type ProposalRow = typeof schema.proposals.$inferSelect;
type RunRow = typeof schema.runs.$inferSelect;
type MemberRow = typeof schema.members.$inferSelect;

/** The order one-loop performs a step's approved Proposals in: the branch is pushed before a PR/MR names it. */
const ORDER = ["push", "open_change_request"] as const;
type Performed = (typeof ORDER)[number];

class GatedActionError extends Error {
  constructor(
    message: string,
    readonly logs = "",
  ) {
    super(message);
  }
}

/**
 * Performs a step's approved push and open_change_request Proposals once its Proof
 * has passed (ADR 0002). Commits are authored as the Owner with one-loop as committer;
 * GitHub PRs are opened by the App, GitLab MRs by the Owner (ADR 0029).
 */
export function registerGatedActions(deps: AppDeps, engine: RunEngine): void {
  engine.onPassed.push(async (ctx: RunCtx, pass: PassRow) => {
    const approved = await deps.db
      .select()
      .from(schema.proposals)
      .where(and(eq(schema.proposals.passId, pass.id), eq(schema.proposals.state, "approved"), inArray(schema.proposals.action, [...ORDER])));
    if (!approved.length) return "continue";
    approved.sort((a, b) => ORDER.indexOf(a.action as Performed) - ORDER.indexOf(b.action as Performed));
    const [owner] = await deps.db.select().from(schema.members).where(eq(schema.members.id, ctx.run.ownerId));
    const repos = await runRepos(deps, ctx.ws.id);
    for (const p of approved) {
      try {
        const result = p.action === "push" ? await push(ctx.run, owner!, repos, p.args) : await openChangeRequest(ctx.run, owner!, repos, p.args);
        await deps.db.update(schema.proposals).set({ state: "performed", result }).where(eq(schema.proposals.id, p.id));
        await engine.log(ctx.run.id, "proposal_performed", { proposalId: p.id, action: p.action, result });
      } catch (error) {
        await failed(ctx, p, owner!, error);
        return "handled";
      }
    }
    return "continue";
  });

  function identity(owner: MemberRow) {
    return { authorName: owner.displayName, authorEmail: owner.noreplyEmail, committerName: "one-loop", committerEmail: `one-loop@${deps.config.appDomain}` };
  }

  async function pushRepo(run: RunRow, owner: MemberRow, { repo, dir }: RunRepo, message: string | undefined): Promise<string> {
    const names = runNames(run.id);
    const cred = await runCredential(deps, run, repo, "write");
    try {
      const res = await deps.launcher.git({
        owner: { kind: "git", id: run.id },
        op: "push",
        volume: names.checkout,
        network: names.network,
        hostGateway: true,
        repos: [{ url: repo.cloneUrl, dir, branch: run.branch, message: message || undefined }],
        credential: { username: cred.gitUsername, token: cred.token },
        identity: identity(owner),
      });
      const logs = redact(res.logs, [cred.token]);
      if (!res.ok) throw new GatedActionError(`Pushing ${run.branch} to ${repo.fullPath} failed.`, logs);
      return logs;
    } finally {
      await cred.revoke().catch(() => undefined);
    }
  }

  async function push(run: RunRow, owner: MemberRow, repos: RunRepo[], args: Record<string, unknown>) {
    const pushed = [];
    for (const r of repos) pushed.push({ repo: r.repo.fullPath, branch: run.branch, log: (await pushRepo(run, owner, r, args.message as string | undefined)).trim().split("\n").pop() });
    return { pushed };
  }

  async function openChangeRequest(run: RunRow, owner: MemberRow, repos: RunRepo[], args: Record<string, unknown>) {
    const runUrl = `${publicUrl(deps.config)}/runs/${run.id}`;
    const opened = [];
    for (const r of repos) {
      // A PR/MR needs the branch on the host; pushing again is a no-op when nothing changed.
      await pushRepo(run, owner, r, undefined);
      const provider = deps.providers[r.repo.host];
      if (!provider) throw new GatedActionError(`${r.repo.host} isn't configured.`);
      const gitlab = r.repo.host === "gitlab";
      const credit = gitlab ? `From one-loop Run ${runUrl}` : `Raised by ${owner.displayName} (@${owner.username}) in one-loop: ${runUrl}`;
      const cr = await provider.openChangeRequest({
        repo: repoRef(r.repo),
        head: run.branch,
        base: run.baseBranch ?? r.repo.defaultBranch,
        title: String(args.title ?? run.title),
        body: `${String(args.body ?? "")}\n\n---\n${credit}`,
        owner: gitlab ? ((await deps.memberCredentials.get(run.ownerId)) ?? undefined) : undefined,
      });
      opened.push({ repo: r.repo.fullPath, host: r.repo.host, number: cr.number, url: cr.url });
    }
    return { changeRequests: opened };
  }

  /** A failed push or PR/MR fails the Proposal and the Run, with the reason in the log. */
  async function failed(ctx: RunCtx, p: ProposalRow, owner: MemberRow, error: unknown): Promise<void> {
    const logs = error instanceof GatedActionError ? error.logs : "";
    const gitlabRepos = (await runRepos(deps, ctx.ws.id)).filter((r) => r.repo.host === "gitlab").map((r) => r.repo.fullPath);
    // A refused token sends git back to a username prompt, which the helper disables.
    const refused = (error instanceof GitProviderError && error.host === "gitlab" && [401, 403].includes(error.status)) || /GitLab login|HTTP Basic: Access denied|Authentication failed|could not read Username|\b40[13]\b/.test(`${String(error)} ${logs}`);
    const message =
      gitlabRepos.length && refused
        ? `The Run's Owner, @${owner.username}, can't ${p.action === "push" ? "push to" : "open a merge request on"} ${gitlabRepos.join(", ")} on GitLab. A maintainer must give them Developer access, then Retry.`
        : error instanceof Error
          ? error.message
          : String(error);
    await deps.db.update(schema.proposals).set({ state: "failed", result: { error: message } }).where(eq(schema.proposals.id, p.id));
    await engine.log(ctx.run.id, "proposal_failed", { proposalId: p.id, action: p.action, error: message, logs });
    await engine.end(ctx.run, "failed", "gated_action", message);
  }
}
