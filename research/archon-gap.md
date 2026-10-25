# How far is Archon from one-loop v1, and could one-loop extend it?

Ticket: [#19](https://github.com/ashish-ty/one-loop/issues/19). Baseline: the Notes of map [#3](https://github.com/ashish-ty/one-loop/issues/3). Terms follow `GLOSSARY.md`.

Sources: the [coleam00/Archon](https://github.com/coleam00/Archon) repo at commit
[`63a5247`](https://github.com/coleam00/Archon/tree/63a5247f1bd1a51024f1f5d4e06be0a9a732760c) (2026-10-24, release line v0.12.1),
its in-repo docs (`packages/docs-web/src/content/docs/`, published at archon.diy), its schema
(`migrations/000_combined.sql`), its code, and GitHub API stats read on 2026-10-25.
`[A]` below is short for `https://github.com/coleam00/Archon/blob/63a5247f1bd1a51024f1f5d4e06be0a9a732760c/`.

## Verdict

**Borrow pieces and learn; do not extend or fork.** Archon's engine (Loop language, Proof via
`until_bash`, durable pauses, an attention queue that is close to our Inbox) is excellent, but most of
the one-loop v1 baseline is either missing or built on the opposite assumption: Archon is a
single-operator, CLI-first, YAML-in-the-repo tool on Bun, with Runs in git worktrees on the host. The
v1 parts that make one-loop a *company platform* (OAuth login through GitHub/GitLab, Roles, Loops in
the DB with a no-code builder, one container per Run with a port pool, Environments, GitLab, opencode)
would all be new work on a ~290k-line codebase moving at ~25 merged PRs a day that we do not control.

## Gap table

Effort is to close the gap *inside Archon* (S = days, M = 1-3 weeks, L = a month or more, or a
redesign against Archon's grain).

| Baseline item (map #3) | Archon today | Effort to close |
|---|---|---|
| **Members and Roles** | Users exist (`remote_agent_users`, per-platform identities). Two fixed roles, `admin` and `member`, set from the CLI; only a Run's starter or an admin can act on it; "named gate approvers are not supported". Identities are per platform, so one person on Slack and web is two users. [A]`packages/docs-web/src/content/docs/reference/security.md` | **M-L**. Real Roles (who may build, raise, approve) and one Member per person need a new permission model threaded through every action. |
| **GitHub + GitLab OAuth login** | Web login is Better Auth **email/password only** (PostgreSQL only), or Caddy basic auth / a form-login sidecar. No OAuth sign-in. GitHub "connect" via App device flow is for repo identity, not login. [A]`packages/server/src/auth/instance.ts` (`emailAndPassword: { enabled: true }`), [A]`packages/docs-web/src/content/docs/deployment/docker.md` | **M**. Better Auth has social providers, but login, Member identity and Roles must be unified. |
| **GitHub repos (App, short-lived Run tokens)** | Strong. GitHub App mode with multi-installation routing, per-user identity via device flow, tokens encrypted at rest, unconnected users' tokens scrubbed. Maintained `forge-github` plugin. [A]`packages/docs-web/src/content/docs/adapters/github-app-setup.md` | **S**. Close to decision #6 already. |
| **GitLab repos** | Community chat/webhook adapter with a PAT or Project Access Token (`api` scope); no OAuth, no forge plugin. Forge plugins maintained: GitHub only. [A]`packages/docs-web/src/content/docs/adapters/community/gitlab.md`, README plugin table | **M**. Write a GitLab forge plugin plus per-Member OAuth tokens. |
| **No-code Loop builder** | "Experimental workflow builder" in the console: canvas, inspector, YAML preview for *new* workflows. Editing existing ones is unsupported (round trip pending PRs #3378/#3379); no include, loop groups or sub-runs. "Workflow YAML remains the authoritative artifact." [A]`packages/docs-web/src/content/docs/adapters/web.md` | **L**. Needs round-trip editing and a DB-backed model; the YAML-first stance runs the other way. |
| **Loops stored in the DB, YAML export/import** | Workflows are files: `.archon/workflows/<pack>/<workflow>/` in the repo, or global under `~/.archon`; packs shared through GitHub. No workflow table in the schema. [A]`packages/docs-web/src/content/docs/reference/workflow-language.md`, [A]`migrations/000_combined.sql` | **L**. Against the grain: loader, packs, telemetry and resume all assume file sources. |
| **Harness: Claude Code** | First-class, maintained provider plugin (SDK-driven), runs in containers too. [A]`plugins/provider-claude` | **None**. |
| **Harness: opencode** | Community provider via `@opencode-ai/sdk` embedded server, **deprecated and removed in 0.13.0** (no maintainer, issue #4641). Not container-capable. [A]`packages/docs-web/src/content/docs/getting-started/ai-assistants.md` | **M**. We would own an out-of-tree provider plugin. |
| **Adapter contract over ACP** | Provider plugin wire is ACP v1 (`initialize`, `session/new`, `session/prompt`, `session/cancel`) plus `_archon/*` extensions, with a conformance suite. [A]`packages/provider-contract/README.md` | **Borrow**. Same direction as decision #7. |
| **One Docker container per Run, CPU/memory limits** | Repo Runs use **git worktrees on the host** by default. Container isolation exists only for *folder projects* (overlay over a read-only mount, approval-gated write-back), Claude only, resumable only from the CLI. Config has image, network, memory, pids. [A]`packages/docs-web/src/content/docs/guides/container-isolation.md` | **L**. Needs repo Runs in containers, a launcher (decision #5), and every Harness container-capable. |
| **Port pool** | None found. No port leasing in isolation code or docs; only a dev-tooling note on worktree ports. | **M**. New. |
| **Workspaces** (repos to check out, prep, CPU/memory) | Partly: projects/codebases with env vars, multi-repo "folder projects", worktree setup commands. No per-Workspace resource limits for repo Runs. [A]`packages/docs-web/src/content/docs/guides/worktrees.md`, `multi-repo-projects.md` | **M**. |
| **Shared Environments with a deploy queue** | Nearest thing: **resource admission**. Named resources with a capacity and `queue`/`skip` overlap, FIFO queue in DB (`remote_agent_resource_slots`, `..._start_requests`). But it is taken at Run start by triggers, released at pauses, and has no deploy target concept or per-step request. [A]`packages/docs-web/src/content/docs/guides/workflow-triggers.md` | **M**. Good pattern to borrow for an Environment lease; the Environment itself is new. |
| **Runs + live activity** | Strong: event log, live streaming (SSE), run graph, transcripts, cost per Run, artifacts. [A]`packages/docs-web/src/content/docs/adapters/web.md` | **None-S**. |
| **Inbox (in-app)** | Strong: "attention items" from `wait:` nodes with forms, approvals, budget/resume, browser alerts; durable across restarts. [A]`packages/docs-web/src/content/docs/reference/workflow-language.md` | **S**. Closest match to our Inbox. |
| **Loop semantics: steps, Proof, stop rules** | Strong: DAG nodes, `loop` with `until_bash`, `max_iterations`, `when`, `cancel`, retries, child workflows, fan-out, structured output. | **None**. Learn from its language. |
| **Lead-agent chat** | Project chat in the console; Claude/Codex/Pi get native tools (`invoke_workflow`, `manage_run`). opencode gets none. | **S-M**. |
| **Grilling and Maps** | Not as product features. Nearest: the SDLC pack's `archon-intake` and attention items. | **M**. New. |
| **Triggers: manual + inbound webhook** | Strong: UI/CLI starts, signed GitHub and Standard Webhooks sources with bindings (workflow, run-as user, inputs, resource). | **S**. |
| **Agent credentials set by admin** | Per-user provider keys and AI prefs tables plus install-wide env; Settings has an Agents panel. | **S**. |
| **Stack: TypeScript, Node backend, React** | TypeScript and React, but the runtime is **Bun 1.4.2** (`engines.bun`), SQLite default or PostgreSQL. | **M** to port to Node; or accept Bun. |
| **Everything Dockerized** | Docker Compose deploy exists (app, Postgres, Caddy, auth sidecar). | **S**. |

## Code quality and extension points

- **Size:** ~2,900 TS/TSX files, ~290k non-test lines, ~850 test files, conformance suites for provider and forge contracts. Biome lint with a complexity ceiling (recent commits refactor functions "below the complexity ceiling").
- **Extension points:** four plugin kinds with published contracts: workflow pack, provider (ACP-based wire), forge (code host), chat. GitHub is the registry (`archon plugin add owner/repo`). Engine reaches providers and storage only through injected dependencies. [A]`packages/docs-web/src/content/docs/reference/architecture.md`
- **Caveat:** docs are very dense and full of edge-case recovery rules (see the triggers guide). The engine is careful but heavy; it is not a small core to bend.
- **Roles, login, Loops in DB, containers per Run** are not extension points. They are core changes.

## Maintenance

- 23.8k stars, 3.5k forks, MIT. Last push 2026-10-25.
- 863 PRs merged since 2026-09-25; README says Archon's own runs built 363 of 524 PRs merged 1-19 Oct 2026.
- Releases about every 2-4 weeks (v0.10.1 Aug 30, v0.11 Sep 25, v0.12.1 Oct 17).
- Bus factor is low: one maintainer (Wirasm) has ~3,400 commits, next is coleam00 with ~430, of 76 contributors. 135 open issues.
- Velocity cuts both ways: a fork would drift in days; upstreaming a multi-tenant/company model is unlikely to fit their single-operator direction (e.g. dropping unowned providers like opencode).

## Recommendation: borrow pieces, learn the rest

Do not extend or fork. Build one-loop on its own TypeScript/Node core, and borrow from Archon:

1. **Loop language:** node kinds (prompt, bash, script, loop with `until_bash`, wait/attention, cancel, `when`, child, fan-out) as the model for our Loop schema and its YAML export.
2. **Adapter contract:** its ACP v1 provider wire, event schema (`ProviderEvent`, `result`, `settled`) and conformance-test idea, for our Adapter over Harnesses.
3. **Inbox:** attention items (what, why, recommendation, choices) and durable pause/resume semantics.
4. **Environment queue:** resource slots with capacity and FIFO queued requests as the starting design for Environment leases.
5. **GitHub App flow:** per-user identity, token scrubbing for unconnected Members, encrypted token storage.

Why not extend: closing the gap means L-sized work in four core areas (Roles/login, Loops in DB +
builder, containers per Run, Node runtime) plus owning opencode, all against a fast-moving upstream
that is YAML-first and single-operator by design. Borrowing (MIT) gets the best ideas without that drag.
