# Runs: containers, pauses, and resumes

This page shows, as diagrams, the decisions made so far on the [v1 map](https://github.com/ashish-ty/one-loop/issues/3): how many containers a Run gets, and how a Run stops, pauses and resumes. Each decision lives in its ticket or ADR, which are linked from each section, and those win if this page disagrees.

> **Still open:** where a Judge's session runs. Everything else on this page is decided, including the Run lifecycle, settled in [What is a Run's lifecycle, and how does the Inbox gate it?](https://github.com/ashish-ty/one-loop/issues/11) and [ADR 0012](../adr/0012-one-owner-answers-for-a-run.md).

## 1. What runs on the host

One host runs one-loop's own services, plus containers that come and go per Run. Only the launcher holds the Docker socket. The runner inside each Run container dials out to the Run gateway, so no one-loop service joins a Run's network.

Sources: [per-Run containers research](https://github.com/ashish-ty/one-loop/issues/5), [ADR 0004](../adr/0004-one-acp-adapter-in-a-run-runner.md), [ADR 0008](../adr/0008-services-not-docker-inside-runs.md), [ADR 0011](../adr/0011-environments-are-compose-stacks-one-loop-runs.md).

```mermaid
flowchart LR
  subgraph CP["one-loop services (always on)"]
    UI["Web UI + API"]
    GW["Run gateway"]
    L["Launcher<br/>only holder of the Docker socket"]
    DB[("DB<br/>Runs, sessions, port leases")]
  end

  subgraph RunA["Run A: its own network"]
    RC["Run container<br/>runner + Adapter + Harness<br/>built from the Workspace Snapshot"]
    S1["Service: postgres"]
    S2["Service: redis"]
  end

  subgraph Env["Environment qa: Compose stack, long-lived"]
    E1["web"]
    E2["api"]
  end

  VOL[("Run A volumes<br/>checkout · Harness session · Service data")]

  L -->|creates / stops| RC
  L -->|creates / stops| S1
  L -->|creates / stops| S2
  L -->|deploys / resets to Baseline| Env
  RC -->|dials out, per-Run token| GW
  RC --- S1
  RC --- S2
  RC -.joins only while holding the Lease.-> Env
  RC --- VOL
  S1 --- VOL
```

## 2. How many containers a Run gets

**While running: one Run container, plus one container per Service the Workspace declares.** A Workspace with Postgres and Redis gives 3 containers. Every step, Pass and the Setup repair turn runs inside that one Run container, as Harness sessions. (Where a Judge's session runs isn't decided yet.) **While queued or paused, a Run has none**: only its volumes remain.

Things that are *not* per-Run containers:

| What | Containers | Why |
| --- | --- | --- |
| Grilling before Raise | 1, separate, repos read-only, no Gated actions | Runs before the Run exists ([Grilling and Maps](https://github.com/ashish-ty/one-loop/issues/9)) |
| Shared Environment | Its Compose services, long-lived, shared by all Runs | A Run *joins* its network during a Lease, it doesn't start it ([Environments](https://github.com/ashish-ty/one-loop/issues/13)) |
| Snapshot build | Build-time only, per Workspace definition | A Run starts *from* the Snapshot ([Workspace containers](https://github.com/ashish-ty/one-loop/issues/14)) |
| Hand-off | A new Run with its own set | Each Run is counted on its own ([What is a Loop](https://github.com/ashish-ty/one-loop/issues/8)) |
| Docker inside a Run | 0: not allowed in v1 | Services replace it ([ADR 0008](../adr/0008-services-not-docker-inside-runs.md)) |

```mermaid
flowchart TD
  R(["Member raises a Run"]) --> G{"Loop's Grilling setting<br/>required / optional / off"}
  G -->|grilled| GC["Grilling container: 1<br/>read-only repos<br/>stops after an idle timeout, resumable"]
  G -->|off or skipped| Q
  GC --> Q["Run queue: 0 containers<br/>waits for a CPU + memory reservation"]
  Q -->|admitted| UP["Run container: 1<br/>+ Services: N<br/>ports leased from the pool"]
  UP --> W["Running steps: still 1 + N<br/>each step or Pass is a Harness session<br/>inside the same Run container"]
  W -->|pause or Environment wait| P["Paused: 0 containers<br/>volumes kept, reservation and ports released"]
  P -->|resume| Q
  W -->|Run ends| X["Ended: 0 containers<br/>volumes kept 7 days, then deleted"]
  W -->|hand-off approved| H(["New linked Run<br/>gets its own 1 + N"])
```

## 3. One Run, start to finish

The containers over a Run's life. Note that they stop on every pause, and that resume goes back through admission.

Sources: [ADR 0007](../adr/0007-paused-runs-release-their-container.md), [ADR 0010](../adr/0010-setup-repair-before-the-first-step.md), [Environments](https://github.com/ashish-ty/one-loop/issues/13).

```mermaid
sequenceDiagram
  autonumber
  actor M as Member
  participant OL as one-loop<br/>(API, queue, gateway)
  participant L as Launcher
  participant RC as Run container<br/>+ Services
  participant E as Environment qa

  M->>OL: Raise Run from the Brief
  OL->>OL: Run queue: wait for a reservation
  OL->>L: Admitted: Starting
  L->>RC: Create from Snapshot, mount volumes, lease ports
  RC->>RC: Fetch, check out the Run's branch, run start steps
  opt start steps fail
    RC->>RC: One Setup repair turn, else "setup failed"
  end
  RC->>OL: Runner dials the gateway, step 1 runs
  RC->>OL: ask_member (or a gated Proposal needs a yes)
  OL->>L: Paused (inbox): end the turn, save the session
  L->>RC: Stop containers (volumes kept, reservation released)
  OL-->>M: One Needs-you Inbox item, to the Owner only
  M->>OL: Answer / approve
  OL->>OL: Queued: back through the Run queue
  L->>RC: Recreate containers on the same volumes
  RC->>OL: Adapter resumes the session with the answer
  RC->>OL: Deploy Proposal for qa
  OL->>L: Paused (environment): wait in qa's FIFO queue, containers stop again
  L->>E: Deploy the Run's commits, health check passes: Lease starts
  OL->>L: Run admitted again
  L->>RC: Recreate containers, join qa's network
  RC->>E: Tests against qa
  RC->>OL: Span done: Lease released
  L->>E: Reset to Baseline
  RC->>OL: Last step's Proof passes
  L->>RC: Collect logs, remove containers, release ports
  OL-->>M: Done (FYI Inbox item)
  Note over RC: Volumes kept 7 days
```

## 4. Run states

A Run has a few states, each with a reason. **Paused always means the same thing:** the Harness turn ends, the session is saved on the Run's volume, the containers stop and the reservation is released. A resume always goes Paused → Queued → back through admission, which recreates the containers on the same volumes and resumes the same session. Time spent paused doesn't count as running time. A Run that has ended never reopens: **Retry** raises a new, linked Run from the same Brief.

Sources: [Run lifecycle](https://github.com/ashish-ty/one-loop/issues/11), [ADR 0007](../adr/0007-paused-runs-release-their-container.md), [ADR 0012](../adr/0012-one-owner-answers-for-a-run.md).

```mermaid
stateDiagram-v2
  direction LR
  state Live {
    direction LR
    [*] --> WaitingForBrief: webhook Run, Loop requires Grilling
    [*] --> Queued: raised
    WaitingForBrief --> Queued: Owner approves the Brief
    Queued --> Starting: admitted (reservation fits)
    Starting --> Running: start steps pass (Setup repair if needed)
    Running --> Paused: inbox / environment / pause-all
    Paused --> Queued: answered, deploy live, or resume all
  }
  [*] --> Live
  Live --> Cancelled: Owner or admin, from any live state
  Running --> Done: last Proof passes
  Starting --> Failed: setup
  Running --> Failed: proof, stop-rule, error
  Paused --> Failed: Give up, or 7 days unanswered (expired)
  WaitingForBrief --> Failed: 7 days (expired)
  Done --> [*]
  Failed --> [*]
  Cancelled --> [*]

  note right of Paused
    0 containers.
    Volumes + session kept.
  end note
```

| Paused reason | Where it shows | What ends the pause |
| --- | --- | --- |
| `inbox` | One Needs-you item in the Owner's Inbox | The Owner answers it |
| `environment` | Live activity: "Waiting for qa (3rd)", not the Inbox | The deploy goes live and the Lease starts |
| `pause-all` | Admin's pause-all banner | An admin presses Resume all |

## 5. What pauses a Run for its Owner

Each `inbox` pause makes exactly **one** Needs-you item, so a Run never has two open at once. Only the **Owner** (the Member who raised it) sees and answers it. There are no approver Roles and no escalation, and admins can cancel a Run but can't answer its items.

```mermaid
flowchart TD
  subgraph Causes["What paused the Run"]
    A["Step output needs a yes (Proof approval)<br/>and/or Proposals need a yes<br/>(incl. Environment deploy)"]
    B["ask_member / ACP elicitation"]
    C["Cost Stop rule hit"]
    D["Passes, failed-Proof or<br/>running-time Stop rule hit"]
    E["Webhook Run, Loop requires Grilling"]
  end
  A --> IA["Approve<br/>one line per output / Proposal"]
  B --> IB["Answer"]
  C --> IC["Raise budget"]
  D --> ID["Stop rule hit"]
  E --> IE["Finish Grilling"]

  IA -->|all approved| Q(["Queued → resume"])
  IA -->|any line rejected| RJ["Counts as a failed Proof<br/>note = feedback, Proposals dropped"] --> Q
  IB --> Q
  IC -->|budget raised| Q
  ID -->|Continue: same allowance once more| Q
  ID -->|Give up, or hit a second time| F(["Failed: stop-rule"])
  IE -->|Brief approved| Q
  XX["Any item unanswered for 7 days<br/>FYI warning on day 6"] --> X(["Failed: expired"])
```

## 6. What survives a pause

```mermaid
flowchart LR
  P(["Run pauses"]) --> K["Kept on volumes"]
  P --> G["Released or lost"]
  K --> K1["Checkout, with uncommitted edits"]
  K --> K2["Harness session ID + state"]
  K --> K3["Service data, e.g. the Postgres files"]
  K --> K4["Event log and transcript, in the DB"]
  G --> G1["CPU + memory reservation"]
  G --> G2["Leased host ports and Preview URLs"]
  G --> G3["Running processes: dev servers, watch builds"]
  G --> G4["No Harness process: nothing live while paused"]
```

## 7. Ending or halting a Run from outside

A Stop rule **never ends a Run by itself**: it pauses the Run and asks the Owner (section 5). Only these three halt a Run from outside its steps.

Sources: [Adapter contract](https://github.com/ashish-ty/one-loop/issues/10), [Run lifecycle](https://github.com/ashish-ty/one-loop/issues/11).

```mermaid
flowchart TD
  C1(["Cancel: Owner or admin,<br/>from any live state"]) --> CX["session/cancel<br/>30 s grace for final usage + transcript"]
  CX --> CS["SIGTERM, stop containers"]
  CS --> CD["Drop unperformed Proposals,<br/>any Deploy request or Lease"]
  CD --> CE(["Cancelled. Volumes kept until retention"])

  P1(["Pause-all: admin"]) --> PQ["Run queue stops admitting and resuming"]
  PQ --> PT["Running Runs pause when the current turn ends"]
  PT -->|turn still going after 5 min| PC["session/cancel,<br/>turn is redone on resume"]
  PT --> PP(["Paused: pause-all"])
  PC --> PP
  PP -->|Resume all| PR(["Queued: back through admission"])

  T1(["Running-time Stop rule hit"]) --> TP(["Paused: inbox,<br/>Stop rule hit item"])
```

## 8. Sessions inside one Run container

A step outside a repeating run gets a fresh Harness session. A repeating run (e.g. Implement + Verify) shares **one** session across all its steps and Passes, and each new Pass resumes it with the failed Proof's feedback. That is why resume is a capability every Adapter must have.

Source: [ADR 0005](../adr/0005-repeating-run-shares-one-session.md).

```mermaid
flowchart LR
  subgraph RC["One Run container"]
    direction LR
    S1["Plan<br/>session A"] --> RR
    subgraph RR["Repeating run: session B, shared"]
      direction LR
      I["Implement"] --> V["Verify<br/>Proof: tests pass"]
      V -->|failed: feedback| I
    end
    RR -->|Proof passes| S4["Open PR<br/>session C<br/>Proposal → one-loop performs it"]
  end
```
