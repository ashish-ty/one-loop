# Domain model

Every record one-loop keeps, grouped by the glossary's headings. Postgres holds all of them ([ADR 0016](../adr/0016-one-app-process-and-postgres-for-everything.md)). Field lists name what the product needs; column names and types are the builder's call. A decision lives in its source, linked under each group.

```mermaid
erDiagram
  MEMBER ||--o{ RUN : owns
  MEMBER ||--o{ CONVERSATION : has
  MEMBER ||--o{ LOOP : "saves (Personal)"
  LOOP ||--|{ LOOP_VERSION : "every save"
  LOOP_VERSION ||--o{ RUN : "pinned by"
  WORKSPACE }o--|{ REPOSITORY : uses
  WORKSPACE ||--o{ SNAPSHOT : builds
  SNAPSHOT ||--o{ RUN : "started from"
  CONVERSATION ||--o{ BRIEF : produces
  BRIEF ||--o| RUN : "raised as"
  RUN ||--o{ PASS : runs
  RUN ||--o{ PROPOSAL : records
  RUN ||--o{ INBOX_ITEM : "pauses with"
  RUN ||--o{ RUN_EVENT : streams
  RUN ||--o{ STEERING_NOTE : receives
  RUN ||--o| RUN : "retry of / handed off from"
  ENVIRONMENT ||--o{ DEPLOY_REQUEST : queues
  DEPLOY_REQUEST ||--o| LEASE : "served as"
  MAP ||--|{ TICKET : charts
  TICKET }o--o{ TICKET : blocks
  MAP ||--o{ BRIEF : "ends in"
```

## People

Sources: [Roles](https://github.com/ashish-ty/one-loop/issues/12), [ADR 0013](../adr/0013-fixed-roles-assigned-in-one-loop.md).

- **Instance settings:** one row. The git hosts in use (GitHub App id and keys, GitLab base URL and OAuth app), the default Harness and model, the Grilling Harness, model, and per-session cost and time cap, allocatable CPU and memory for Runs and for Grilling, an optional concurrent-Run cap, retention limits, Inbox expiry (7 days), the disk watermarks, gVisor on or off, and Instance-wide web tools on or off ([ADR 0028](../adr/0028-run-containers-have-open-egress.md)).
- **Member:** git host, host user id and username, display name, noreply email, exactly one **Role** (Admin, Builder or Contributor), and `removed_at`. The first Admin comes from the install config. Removal cancels the Member's live Runs, keeps their Catalog Loops, and hides their Personal Loops.
- **Invite:** git host, username, Role, invited by, and accepted or revoked. No one logs in without one.
- **Audit event:** who, what, when, on which record. Never holds a secret value. Kept forever.

## Setup

Sources: [git providers](https://github.com/ashish-ty/one-loop/issues/6), [Workspaces](https://github.com/ashish-ty/one-loop/issues/14), [secrets](https://github.com/ashish-ty/one-loop/issues/23), [ADR 0029](../adr/0029-git-identity-for-builds-and-pull-requests.md).

- **Repository:** git host, external id, full path, default branch, and who connected it. On GitLab it also carries a credential: the connecting Admin's refreshed OAuth token, used only for Snapshot builds. State `ok` or `needs reconnecting`.
- **Workspace:** name, its Repositories, **setup steps**, **start steps**, **Services** (image, env, Setup secrets it needs, health check), named **ports** (`web: 3000`), CPU, memory and disk limits for the Run and its Services together, and an optional **Check command**. Its definition hash keys its Snapshots. A Workspace larger than allocatable capacity can't be saved.
- **Snapshot:** Workspace, definition hash, `run-base` version, state (`building`, `good`, `failed`), build log, and when. Each Workspace keeps its current Snapshot, its last good one, and any Snapshot an unfinished Run started from; the rest are pruned.
- **Secret:** name, scope, encrypted value (AES-256-GCM under the master key), last 4 characters, and who changed it when. Values are write-only and at least 8 characters. Scopes: **Harness credential** (Instance), **Setup secret** and **Run secret** (Workspace), **Environment secret** (Environment), and system secrets (GitHub App private key, GitLab refresh tokens).

## Work

Sources: [Loops](https://github.com/ashish-ty/one-loop/issues/8), [Run lifecycle](https://github.com/ashish-ty/one-loop/issues/11), [Adapter contract](https://github.com/ashish-ty/one-loop/issues/10), [Starter Loops](https://github.com/ashish-ty/one-loop/issues/21), [ADR 0025](../adr/0025-inbox-carries-catalog-requests-to-builders.md).

- **Loop:** name, kind of home (`starter`, `catalog`, `personal`), owner (Personal only), hidden (Starter only, set by an Admin), and `copied_from` (a Loop version, when copied).
- **Loop version:** the full definition ([Loops](loops.md)), saved by, saved at, and a version number. Every save makes one; versions are never edited. Runs pin one.
- **Catalog request:** the Personal Loop version, the requester, state (`open`, `published`, `turned down`, `lapsed`), the Builder or Admin who acted, their note, and the Brief waiting on it. Lapses after 7 days.
- **Run:** Owner, Loop version, Workspace, Snapshot, Brief, branch (`one-loop/<short-run-id>-<slug>`), base branch, state and reason ([Runs](runs.md)), reserved CPU and memory, cost so far, running time so far (excluding paused time), Stop rule allowances granted, and links: Conversation, Map, `retry_of`, `handed_off_from`.
- **Pass:** Run, step (or repeating run), number, state, Harness session id, the feedback it was given, and Proof results. A step outside a repeating run has Passes too, one per try.
- **Proof result:** Pass, kind (`command`, `schema`, `approval`, `judge`), pass or fail, and its output or reasons.
- **Proposal:** Run, Pass, Gated action kind (`push`, `open_change_request`, `deploy`, `post_reply`, `hand_off`), its typed arguments, whether it needs the Owner's yes, and state (`recorded`, `approved`, `rejected`, `performed`, `dropped`, `failed`).
- **Inbox item:** recipient, tier (`needs_you`, `fyi`), kind, the Run or Catalog request it is about, state, and when it expires. Needs-you kinds: **Approve** (one line per output and per Proposal), **Answer**, **Raise budget**, **Stop rule hit**, and **Catalog request**. FYI kinds: Run done, failed or cancelled; expiry warning; Environment force-released or repaired; Catalog request outcome. A Run has at most one open Needs-you item ([ADR 0012](../adr/0012-one-owner-answers-for-a-run.md)).
- **Steering note:** Run, text, interrupt or not, sent at, and delivered at. Only the Owner sends them; waiting notes are delivered in order.
- **Run event:** `(run_id, seq)`, kind, payload (capped; overflow on the app data volume), and time. Append-only, written in the same transaction as the Run state change it describes.

## Planning

Sources: [Grilling and Maps](https://github.com/ashish-ty/one-loop/issues/9), [lead agent](https://github.com/ashish-ty/one-loop/issues/15), [Raise wizard](https://github.com/ashish-ty/one-loop/issues/28), [Map UI](https://github.com/ashish-ty/one-loop/issues/22), [ADR 0006](../adr/0006-maps-live-inside-one-loop.md).

- **Conversation:** Member, where it lives (`raise`, `loop_builder`, `workspace_editor`, `ticket`), transcript, Harness session id, the pinned Loop if any, the chosen Workspace if any, Grilling cost so far, whether its one cap extension is used, the wizard stage, and links to its Briefs, Runs and Map. "Drafts" is a filter: Conversations with pending Briefs or unfinished Grilling.
- **Brief:** Conversation (or Map), Loop version, the request restated, typed inputs filled, decisions and assumptions, Grilling sharpness (`needs answers` or `sharp`), the Map Tickets its decisions came from, and state (`pending`, `waiting for catalog`, `discarded`, `raised`). A raised Brief belongs to its Run and outlives its Conversation.
- **Map:** owner, title, **Destination**, state (`open`, `closed`), the Conversation that proposed it, its **Not yet specified** patches, and its **Out of scope** entries.
- **Ticket:** Map, question, type (`grilling`, `research`, `task`), claimer, state (`open`, `resolved`, `out_of_scope`), and its resolution: the answer, a one-line gist, and the Research Run, Task checklist and facts, or Grilling Conversation behind it. Blocking edges are Ticket-to-Ticket. The **frontier** is the open, unblocked, unclaimed Tickets.

## Environments

Sources: [Environments](https://github.com/ashish-ty/one-loop/issues/13), [ADR 0011](../adr/0011-environments-are-compose-stacks-one-loop-runs.md).

- **Environment:** name, compose file (Repository, path, Admin-pinned ref), the Repositories it builds services from, a **Baseline** per Repository, port count, health check and timeout, max hold time, whether a deploy needs a yes, a **Loop allow list** (Catalog Loops only, all versions), state (`baseline`, `deploying`, `leased`, `being repaired`, `maintenance`), a pending definition change, and its Environment secrets.
- **Deploy request:** Environment, Run, the commit per Repository (or Baseline), approved at, queue position, and state (`queued`, `deploying`, `served`, `failed`, `cancelled`).
- **Lease:** Environment, Run, Loop version, started at, hold clock (paused while the Run waits or the Environment is being repaired), ended at, and why it ended.

## Host resources

Sources: [Workspaces](https://github.com/ashish-ty/one-loop/issues/14), [Docker Run containers](https://github.com/ashish-ty/one-loop/issues/5).

- **Reservation:** Run or Grilling container, CPU, memory, granted at, released at. Admission sums them against allocatable capacity.
- **Port lease:** host port from the configured pool, the Run or Environment and named port holding it, and when. Leased in a transaction so two launches can't race.
