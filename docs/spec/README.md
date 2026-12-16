# one-loop v1 (on-prem): the spec

one-loop is a self-hosted, single-company platform. Its Members raise Runs of no-code Loops against the company's GitHub and GitLab repositories, and coding-agent Harnesses carry the Runs out. This spec gathers what the [v1 map](https://github.com/ashish-ty/one-loop/issues/3) decided, so the build can start with nothing left to decide. It decides nothing new by itself: each section links to the ticket or ADR that holds the decision, and **those win if this spec disagrees with them**.

Vocabulary is [`GLOSSARY.md`](../../GLOSSARY.md). Use its terms in code, UI copy and tickets, and avoid the words it lists under _Avoid_.

## Reading order

| Section | Covers |
| --- | --- |
| [Domain model](domain-model.md) | Every record, what it owns, and how records relate |
| [Loops](loops.md) | Steps, Passes, Proofs, Gated actions, Stop rules, versions, YAML, the four Starter Loops |
| [Architecture](architecture.md) | Containers, processes, protocols, repo layout, Docker packaging |
| [Runs](runs.md) | Lifecycle, Run queue and admission, Workspaces and Snapshots, Previews, Environments |
| [Agents](agents.md) | The Adapter contract, sessions, Judges, Grilling, Conversations, Maps |
| [Security](security.md) | Roles and login, secrets, git credentials, repo Harness config, egress |
| [Operations](operations.md) | Install, upgrade, backup and restore, retention, monitoring, host limits |
| [Testing](testing.md) | Test layers, fakes, conformance, Starter Loop evals, CI |
| [UI](ui/README.md) | Every screen, with links to the prototypes |
| [Build plan](build-plan.md) | The build tickets, in dependency order |

## Scope

v1 is one Instance per company, on one Docker host, built in TypeScript end to end. It includes:

- **The Loop builder and Catalog.** Loops are built without code, Grilling-first, stored in the DB, and exportable and importable as YAML. Four read-only Starter Loops ship with it.
- **Runs and live activity.** One container per Run, plus its Services, with CPU and memory limits, a Run queue, and ports from a pool.
- **The Inbox,** in-app only.
- **Grilling,** the agent behind chat. It sharpens a request into Briefs, chooses or drafts the Loop, and proposes Maps. There is no separate lead agent.
- **Maps,** one-loop's own records for work too big or unclear for one Run.
- **Repositories and Workspaces** on GitHub and GitLab, with OAuth login through the same hosts.
- **Shared Environments,** Compose stacks one-loop runs, with a deploy queue.
- **Three Harnesses,** Claude Code, opencode and Pi, through one ACP Adapter.

Runs start **by hand in the UI only**.

## Out of scope for v1

From the map's _Out of scope_ section. None of these come back without redrawing the destination.

- Memory, the code graph, and a per-Loop cost overview dashboard.
- Running Runs on cloud machines (planned for v2, behind the same launcher API).
- Git-host event triggers, schedules, and inbound webhooks ([webhooks ruling](https://github.com/ashish-ty/one-loop/issues/26)). With no webhook Runs there is no `Waiting for Brief` state and no Finish Grilling item.
- Email, Slack and git-comment notifications.
- Local accounts, OIDC SSO and multi-tenancy.
- Per-Run clusters and external deploy targets.
- Harnesses beyond Claude Code, opencode and Pi (Codex CLI, Gemini CLI).
- Prototype-type Map Tickets ([Grilling and Maps](https://github.com/ashish-ty/one-loop/issues/9)).
- Docker inside a Run ([ADR 0008](../adr/0008-services-not-docker-inside-runs.md)), untrusted repositories ([ADR 0009](../adr/0009-v1-trusts-the-repositories-it-runs.md)), HA ([ADR 0016](../adr/0016-one-app-process-and-postgres-for-everything.md)), Prometheus metrics ([operations](https://github.com/ashish-ty/one-loop/issues/24)), repo-level MCP servers and hooks ([ADR 0021](../adr/0021-repo-harness-config-limited-to-instructions-and-skills.md)), and a Claude subscription login ([ADR 0019](../adr/0019-harness-credentials-stay-behind-a-model-proxy.md)).

## Decided while assembling this spec

Seven gaps turned up that no ticket had decided. The user decided each one, in [Assemble the v1 spec and break it into build tickets](https://github.com/ashish-ty/one-loop/issues/29):

| Gap | Decision | Record |
| --- | --- | --- |
| Where a Judge runs, on what model | A fresh read-only session in the Run container, on the step's Harness and model unless the step names a Judge model | [ADR 0027](../adr/0027-a-judge-is-a-fresh-session-in-the-run-container.md) |
| Run container egress | Open egress. "Web access" only allows or denies the Harness's web tools; an Admin can deny them Instance-wide | [ADR 0028](../adr/0028-run-containers-have-open-egress.md) |
| Whose GitLab token builds Snapshots | The connecting Admin's refreshed token, stored as the Repository's credential | [ADR 0029](../adr/0029-git-identity-for-builds-and-pull-requests.md) |
| Who authors commits and PRs | Commits authored as the Owner. GitHub PRs opened by the App bot and naming the Owner; GitLab MRs opened by the Owner | [ADR 0029](../adr/0029-git-identity-for-builds-and-pull-requests.md) |
| How a Workspace draft is proved | Save, then the Snapshot build and one proving run of start steps and the Check command stream into the editor. Grilling reads a failure on the Builder's next message and proposes a fix | [Workspace editor](ui/workspace-editor.md) |
| A Check command that fails on the default branch | A failed build: the Snapshot isn't good, and Runs stay on the last good one | [Workspace editor](ui/workspace-editor.md) |
| Where a Run's diffs show | No diff view in v1: the PR/MR card links to the git host | [Run page](ui/run-and-inbox.md) |

## Primary sources

- **Prototypes** (throwaway, never merged; open `index.html` on the branch): [`prototype/run-flow`](https://github.com/ashish-ty/one-loop/tree/prototype/run-flow/docs/prototypes/run-flow-prototype), [`prototype/loop-builder`](https://github.com/ashish-ty/one-loop/tree/prototype/loop-builder/docs/prototypes/loop-builder-prototype), [`prototype/map-ui`](https://github.com/ashish-ty/one-loop/tree/prototype/map-ui/docs/prototypes/map-prototype), [`prototype/home-nav`](https://github.com/ashish-ty/one-loop/tree/prototype/home-nav/docs/prototypes/home-nav-prototype).
- **Research** (never merged): [headless Harnesses](https://github.com/ashish-ty/one-loop/blob/research/headless-harnesses/research/headless-harnesses.md), [Docker Run containers](https://github.com/ashish-ty/one-loop/blob/research/docker-run-containers/research/docker-run-containers.md), [git providers](https://github.com/ashish-ty/one-loop/blob/research/git-providers/research/git-providers.md), [orchestration prior art](https://github.com/ashish-ty/one-loop/blob/research/orchestration-prior-art/research/orchestration-prior-art.md), [Archon gap](https://github.com/ashish-ty/one-loop/blob/research/archon-gap/research/archon-gap.md).
- **Diagrams:** [Runs: containers, pauses, and resumes](../diagrams/run-containers-and-pauses.md).
- **Prior art to borrow from (MIT):** Archon's Loop node kinds, its ACP provider wire and conformance tests, attention items and durable pause/resume, resource slots for Environment queues, and its GitHub App per-user token handling ([Archon gap](https://github.com/ashish-ty/one-loop/issues/19)). Borrow pieces; don't fork.
