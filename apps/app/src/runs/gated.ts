import { and, eq, inArray, schema, sql } from "@one-loop/db";
import { GitProviderError } from "@one-loop/git-providers";
import { publicUrl, type AppDeps } from "../context.js";
import { redact } from "../redact.js";
import { repoRef, runCredential, runNames, runRepos, type RunRepo } from "./container.js";
import { ownerAuth, providerForIssue, runIssueUrl } from "./issues.js";
import { raiseRun, RaiseError } from "./raise.js";
import type { PassRow, RunCtx, RunEngine } from "./engine.js";

type ProposalRow = typeof schema.proposals.$inferSelect;
type RunRow = typeof schema.runs.$inferSelect;
type MemberRow = typeof schema.members.$inferSelect;

/** The order one-loop performs a step's approved Proposals in: the branch is pushed before a PR/MR names it. */
const ORDER = ["push", "open_change_request", "post_reply", "hand_off"] as const;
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
        const result = await perform(ctx, p, owner!, repos);
        await deps.db.update(schema.proposals).set({ state: "performed", result }).where(eq(schema.proposals.id, p.id));
        await engine.log(ctx.run.id, "proposal_performed", { proposalId: p.id, action: p.action, result });
      } catch (error) {
        await failed(ctx, p, owner!, error);
        return "handled";
      }
    }
    return "continue";
  });

  function perform(ctx: RunCtx, p: ProposalRow, owner: MemberRow, repos: RunRepo[]): Promise<Record<string, unknown>> {
    switch (p.action as Performed) {
      case "push":
        return push(ctx.run, owner, repos, p.args);
      case "open_change_request":
        return openChangeRequest(ctx.run, owner, repos, p.args);
      case "post_reply":
        return postReply(ctx, owner, p.args);
      case "hand_off":
        return handOff(ctx, owner, p);
    }
  }

  /** A comment on the Run's issue: by the App on GitHub (crediting the Owner), as the Owner on GitLab. */
  async function postReply(ctx: RunCtx, owner: MemberRow, args: Record<string, unknown>) {
    const url = runIssueUrl(ctx.def, ctx.run.inputs);
    if (!url) throw new GatedActionError("The Run has no issue to reply on.");
    const found = providerForIssue(deps, url);
    if (!found) throw new GatedActionError(`${url} isn't on a git host this Instance is connected to.`);
    const runUrl = `${publicUrl(deps.config)}/runs/${ctx.run.id}`;
    const credit = found.host === "gitlab" ? `From one-loop Run ${runUrl}` : `Posted by one-loop for ${owner.displayName} (@${owner.username}): ${runUrl}`;
    const posted = await found.provider.postIssueComment({ issueUrl: url, body: `${String(args.body ?? "")}\n\n---\n${credit}`, owner: await ownerAuth(deps, found.host, ctx.run.ownerId) });
    return { issueUrl: url, commentUrl: posted.url };
  }

  /** `inputs.x` or `outputs.step.field` of this Run. */
  function resolve(ctx: RunCtx, ref: string): unknown {
    let v: unknown = { inputs: ctx.run.inputs, outputs: ctx.run.outputs };
    for (const k of ref.split(".")) v = v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined;
    return v;
  }

  /** Raises a linked Run of the target Loop for the same Owner, with its own container. */
  async function handOff(ctx: RunCtx, owner: MemberRow, p: ProposalRow) {
    // The step's declaration, as recorded with the Proposal.
    const decl = p.declaration as { loop?: string; mapping?: Record<string, string>; continueOnBranch?: boolean };
    if (!decl.loop) throw new GatedActionError("The Proposal names no Loop to hand off to.");
    const candidates = await deps.db
      .select()
      .from(schema.loops)
      .where(sql`lower(${schema.loops.name}) = lower(${decl.loop})`);
    const target = candidates.find((l) => l.home !== "personal" || l.ownerId === owner.id);
    if (!target) throw new GatedActionError(`There's no Loop called "${decl.loop}" for ${owner.displayName} to run.`);
    const inputs = Object.fromEntries(Object.entries(decl.mapping ?? {}).map(([name, ref]) => [name, resolve(ctx, ref)]).filter(([, v]) => v !== undefined));
    const note = typeof p.args.note === "string" && p.args.note ? p.args.note : null;
    const requestText = typeof inputs.request === "string" && inputs.request ? inputs.request : `${ctx.brief.requestText}${note ? `\n\nHanded off: ${note}` : ""}`;
    try {
      const raised = await raiseRun(deps, owner, {
        loopId: target.id,
        workspaceId: ctx.run.workspaceId,
        requestText,
        inputs,
        handedOffFrom: ctx.run.id,
        baseBranch: ctx.run.baseBranch,
        branch: decl.continueOnBranch ? ctx.run.branch : null,
      });
      return { runId: raised.runId, loop: target.name };
    } catch (error) {
      if (error instanceof RaiseError) throw new GatedActionError(`The hand-off to ${target.name} couldn't be raised: ${error.message}`);
      throw error;
    }
  }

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
      // A local repo has no PR: its pushed branch is the hand-over, reviewed and merged with git (ADR 0032).
      if (r.repo.host === "local") {
        opened.push({ repo: r.repo.fullPath, host: "local", branch: run.branch, base: run.baseBranch ?? r.repo.defaultBranch, number: null, url: null });
        continue;
      }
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
