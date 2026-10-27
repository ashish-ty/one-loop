# Runs

Sources: [Run lifecycle](https://github.com/ashish-ty/one-loop/issues/11), [Workspaces and host resources](https://github.com/ashish-ty/one-loop/issues/14), [Environments](https://github.com/ashish-ty/one-loop/issues/13), [lead agent](https://github.com/ashish-ty/one-loop/issues/15), ADRs [0007](../adr/0007-paused-runs-release-their-container.md), [0008](../adr/0008-services-not-docker-inside-runs.md), [0010](../adr/0010-setup-repair-before-the-first-step.md), [0011](../adr/0011-environments-are-compose-stacks-one-loop-runs.md), [0012](../adr/0012-one-owner-answers-for-a-run.md). The [containers and pauses diagrams](../diagrams/run-containers-and-pauses.md) draw this whole page.

## States

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Queued: raised from an approved Brief
  Queued --> Starting: admitted
  Starting --> Running: start steps pass (Setup repair if needed)
  Running --> Paused: inbox / environment / pause-all
  Paused --> Queued: answered, deploy live, or Resume all
  Running --> Queued: host disk at 95%
  Running --> Done: last Proof passes
  Starting --> Failed: setup
  Running --> Failed: proof, stop-rule, error
  Paused --> Failed: Give up, or expired
  Queued --> Cancelled
  Starting --> Cancelled
  Running --> Cancelled
  Paused --> Cancelled
```

- **Live:** `Queued`, `Starting`, `Running`, `Paused` (reason `inbox`, `environment` or `pause-all`).
- **Ended:** `Done`; `Failed` (reason `setup`, `proof`, `stop-rule`, `error`, `expired`, `lost in restore`, or runner `too old`); `Cancelled`. An ended Run never reopens.
- A Queued Run carries a wait reason when it isn't simply waiting its turn: `host disk low`, `pause-all`.
- Time spent Paused doesn't count as running time.
- **Overlap** is always allowed: no dedupe and no concurrency key. Each Run has its own branch.
- **Retry** raises a new linked Run from the same Brief, on the pinned Loop version or the latest (the Member chooses), fresh from the Snapshot. The Owner may Retry their own Failed or Cancelled Runs, and any Member may Retry a Cancelled Run, as when its Owner was removed ([ADR 0013](../adr/0013-fixed-roles-assigned-in-one-loop.md)). Whoever retries becomes the new Owner.

## From raise to Done

1. **Raise.** A Member approves a Brief. The Run pins the Loop version and the Workspace's current good Snapshot. If the Workspace has never built a good Snapshot, the Run fails `setup` with no agent spend. If a Starter Loop needs a Check command the Workspace lacks, the Raise is refused.
2. **Queued.** The Run waits in the **Run queue** for a CPU and memory reservation.
3. **Starting.** The launcher creates the Run container from the Snapshot and the Services on the Run's network, mounts the volumes, and leases ports. The git helper fetches and checks out `one-loop/<short-run-id>-<slug>` from the base branch, the same in every repo. Start steps run with Setup secrets.
4. **Setup repair**, only if start steps fail: one agent turn on the first step's Harness and model, in its own session, whose Proof is that the start steps now pass. Its edits stay, a summary goes into step one's prompt, and its spend counts. Failure ends the Run `setup`.
5. **Running.** Steps run in order ([Loops](loops.md)). Each Pass records Proof results; Proposals are performed after Proof.
6. **Done** when the last step's Proof passes. Containers are removed, ports released, logs collected, and volumes kept 7 days.

## Pauses and the Inbox

Each `inbox` pause makes **exactly one** Needs-you item for the **Owner alone**, so a Run never has two open ([ADR 0012](../adr/0012-one-owner-answers-for-a-run.md)).

| Cause | Item | Answers |
| --- | --- | --- |
| Step output needs approval and/or Proposals need a yes (an Environment deploy included) | **Approve**, one line per output and Proposal | Approve each line. Rejecting any line is a failed Proof: the note is feedback, the step's Proposals are dropped |
| `ask_member` or ACP `elicitation/create` | **Answer** | The answer goes to the resumed session |
| Cost Stop rule | **Raise budget** | A bigger budget |
| Passes, failed Proofs, or running time | **Stop rule hit** | **Continue** (same allowance once more) or **Give up** (Failed `stop-rule`); a second hit fails |

- **Pause** always means the same thing: the Harness turn ends, the session is saved on the Run's volume, the containers stop, and the reservation and ports are released. A running process doesn't survive ([ADR 0007](../adr/0007-paused-runs-release-their-container.md)).
- **Resume** always goes Paused → Queued → admission, which recreates the containers on the same volumes and resumes the same session.
- **Expiry:** a Needs-you item unanswered for 7 days (admin setting, Loop override) ends the Run Failed `expired`. An FYI warning goes out on day 6.
- **FYI** items: Run done, failed or cancelled; the expiry warning; Environment force-released or repaired. The badge counts Needs-you only. No re-notify, no escalation.
- Admins cancel but never answer.

## Steering notes

Only the Owner steers, from the Run page. A note reaches the Harness exactly as written, at the Run's next turn (step or Pass). **Interrupt current turn** cancels the turn and re-prompts the same step with the note, dropping that turn's Proposals. A note sent while the Run is Queued or Paused waits for its next turn; it never answers an Inbox item or un-pauses the Run. Several waiting notes are delivered in order ([ADR 0015](../adr/0015-the-lead-agent-is-grilling.md)).

## Ending from outside

- **Cancel** (Owner or Admin, from any live state): `session/cancel`, 30 s grace for the final usage and transcript, SIGTERM, stop containers. Unperformed Proposals, any Deploy request and any Lease are dropped. Volumes follow retention.
- **Pause-all** (Admin): the Run queue stops admitting and resuming. Running Runs pause `pause-all` when their current turn ends; after 5 minutes, `session/cancel`, and the turn is redone on resume. **Resume all** sends them back through admission. An Admin-wide banner shows while it is on.
- **Removing a Member** cancels their live Runs, which releases their Leases and queue places.

## Run queue and admission

- An Admin sets **allocatable CPU and memory** for Runs (default: the host minus headroom for one-loop), an optional cap on concurrent Runs, and a separate small slice for Grilling containers, so chat never waits behind Runs.
- A Run's reservation is its Workspace's limits, covering the Run container and its Services. A Workspace bigger than allocatable capacity is refused when saved or raised.
- **FIFO with backfill:** smaller Runs may start while a large one waits. Once the head has waited past 10 minutes (configurable), backfill stops and freed capacity is held for it.
- Snapshot builds go through admission one at a time, behind Runs.
- Host disk at **85%** stops admission and Snapshot builds (Runs wait `host disk low`) and prunes ended-Run volumes and unused Snapshots early. At **95%**, running Runs are stopped with volumes kept and go back to the Run queue with no Inbox item ([operations](operations.md)).

## Workspaces, Snapshots and Services

- **Snapshot:** `run-base` plus the Workspace's repos cloned at their default branch (by the git helper, with a build credential, [ADR 0029](../adr/0029-git-identity-for-builds-and-pull-requests.md)) and the setup steps run on top, keyed by the definition hash. It is `good` only after a proving run of the start steps and the Check command passes on it ([Workspace editor](ui/workspace-editor.md)). It rebuilds when the definition changes, nightly, on demand, and when `run-base` changes. Runs already started keep their Snapshot. A failed rebuild of an unchanged definition leaves Runs on the last good Snapshot and shows the failure on the Workspace.
- **Services:** CI-style containers (Postgres, Redis, ...) on the Run's network under the same template and admission, data on Run volumes. No Docker inside a Run ([ADR 0008](../adr/0008-services-not-docker-inside-runs.md)).
- **Limits** come from the Workspace only; Loops and Runs can't change them.

## Ports and Previews

A Workspace declares named ports (`web: 3000`). While the container runs, each gets a host port from the pool (leased in the DB, bound to loopback) and a Preview URL `https://<run>-<port>.<preview-domain>`. Every Member may open any Run's Previews, read-only. Ports and Preview URLs are released on pause and leased again on resume.

## Environments

A shared Environment is a long-lived Compose project the launcher runs on the host, with its own network and leased ports, running one deployed version at a time and held by at most one Run ([ADR 0011](../adr/0011-environments-are-compose-stacks-one-loop-runs.md)).

```mermaid
sequenceDiagram
  participant R as Run
  participant O as one-loop
  participant E as Environment qa
  R->>O: deploy Proposal (commit per repo from the checkout)
  O-->>R: Approve item first, if the Environment needs a yes
  O->>O: Deploy request joins qa's FIFO (by approval time)
  Note over R: Paused (environment): "Waiting for qa (3rd)"
  O->>E: build from the checkout volume, compose up, health check
  E-->>O: live: Lease starts
  O->>R: back through admission, joins qa's network
  R->>E: steps in the span run against qa
  R-->>O: span finishes, fails or is cancelled, or max hold runs out
  O->>E: release, redeploy Baseline, serve next request
```

- **Definition** (Admin): compose file by Repository, path and pinned ref; the Repositories it builds; a Baseline per Repository; port count; health check and timeout; max hold time; whether a deploy needs a yes; the Loop allow list; Environment secrets. Edits during a Lease apply at the next reset and show as "pending change".
- **Deploy request:** a span names one Environment. The Proposal names a commit for each listed Repository the Run's Workspace has, taken straight from the checkout volume with no push; the others use their Baseline (`web feat-x@62774cb7, api main (baseline)`). A yes is asked **before** the request joins the queue, so the head can always be served at once.
- **Queue:** strict FIFO by approval time. While waiting, the Run is Paused `environment` (shown in live activity, not the Inbox), and the wait doesn't count as running time. Admins can cancel a request, move one to the front, force-release a Lease (the step gets a failed Proof), and set **maintenance** (the queue holds).
- **Lease:** starts when the deploy is live (build succeeds, compose is up, the health check passes in time). The max-hold clock starts once the Run is running again. It ends when the span ends or max hold runs out (warned first in live activity); an expired hold is a failed Proof. During a Lease the Run is connected to the Environment's network and reaches services by name. Every release redeploys the Baseline before the next request is served.
- **Failure:** a failed build or health check ends the Lease, resets to Baseline, and gives the step the build and health logs as failed-Proof feedback.
- **Repair:** a reconcile loop checks labelled containers and health on a timer. A lost deploy marks the Environment **Being repaired** and redeploys the holder's commit once, with the hold clock paused; a second failure is a failed deploy. Repairs are logged to the Run and the admin view.
- **Secrets:** Environment secrets go only to the launcher's compose verb, and the compose file is read from the pinned ref, never the Run's checkout. Deployed code can read its own env, so the UI says they must be qa-grade.
