# Build plan

The v1 build as 49 vertical slices, each sized for one agent session, filed as sub-issues of [Build one-loop v1](https://github.com/ashish-ty/one-loop/issues/30) with blocking wired as native GitHub dependencies. A slice is takeable once every slice blocking it is closed. The GitHub issues are the live record; this page is the order they were filed in.

Every slice is test-first at the layers it touches ([testing](testing.md)), and links the spec sections it builds. Anything a slice finds undecided goes back to the user as a question.

The critical path runs Walking skeleton → Launcher → Runner and Run gateway → Generic ACP Adapter → Raise a one-step Loop → Pause and the Inbox → Stop rules → the Starter Loops → the Raise wizard. Foundation, Agents and the Loop schema can proceed in parallel.

## Foundation

| # | Slice | Blocked by |
| --- | --- | --- |
| 31 | [Walking skeleton: monorepo, compose Instance, migrations, CI](https://github.com/ashish-ty/one-loop/issues/31) | nothing |
| 32 | [Git provider interface with GitHub and GitLab, against a fake git host](https://github.com/ashish-ty/one-loop/issues/32) | [Walking skeleton: monorepo, compose Instance, migrations, CI](https://github.com/ashish-ty/one-loop/issues/31) |
| 33 | [Invite-only login through GitHub and GitLab, and the app shell](https://github.com/ashish-ty/one-loop/issues/33) | [Git provider interface with GitHub and GitLab, against a fake git host](https://github.com/ashish-ty/one-loop/issues/32) |
| 34 | [Members and Invites admin page, with audit events](https://github.com/ashish-ty/one-loop/issues/34) | [Invite-only login through GitHub and GitLab, and the app shell](https://github.com/ashish-ty/one-loop/issues/33) |
| 35 | [Encrypted secrets store and the Harnesses and models admin page](https://github.com/ashish-ty/one-loop/issues/35) | [Invite-only login through GitHub and GitLab, and the app shell](https://github.com/ashish-ty/one-loop/issues/33) |
| 36 | [Connect Repositories from GitHub and GitLab](https://github.com/ashish-ty/one-loop/issues/36) | [Git provider interface with GitHub and GitLab, against a fake git host](https://github.com/ashish-ty/one-loop/issues/32), [Encrypted secrets store and the Harnesses and models admin page](https://github.com/ashish-ty/one-loop/issues/35), [Members and Invites admin page, with audit events](https://github.com/ashish-ty/one-loop/issues/34) |
| 37 | [Launcher: typed verbs on a unix socket, hardened template, preflight](https://github.com/ashish-ty/one-loop/issues/37) | [Walking skeleton: monorepo, compose Instance, migrations, CI](https://github.com/ashish-ty/one-loop/issues/31) |
| 38 | [Git helper: clone, fetch and push in a one-shot container](https://github.com/ashish-ty/one-loop/issues/38) | [Launcher: typed verbs on a unix socket, hardened template, preflight](https://github.com/ashish-ty/one-loop/issues/37), [Git provider interface with GitHub and GitLab, against a fake git host](https://github.com/ashish-ty/one-loop/issues/32) |
| 39 | [Workspaces and Snapshot builds, proved by start steps and the Check command](https://github.com/ashish-ty/one-loop/issues/39) | [Connect Repositories from GitHub and GitLab](https://github.com/ashish-ty/one-loop/issues/36), [Git helper: clone, fetch and push in a one-shot container](https://github.com/ashish-ty/one-loop/issues/38), [Encrypted secrets store and the Harnesses and models admin page](https://github.com/ashish-ty/one-loop/issues/35) |

## Agents

| # | Slice | Blocked by |
| --- | --- | --- |
| 40 | [Runner and Run gateway: WebSocket JSON-RPC with replay](https://github.com/ashish-ty/one-loop/issues/40) | [Launcher: typed verbs on a unix socket, hardened template, preflight](https://github.com/ashish-ty/one-loop/issues/37) |
| 41 | [Generic ACP Adapter and the scripted fake agent](https://github.com/ashish-ty/one-loop/issues/41) | [Runner and Run gateway: WebSocket JSON-RPC with replay](https://github.com/ashish-ty/one-loop/issues/40) |
| 42 | [Model proxy with per-Run tokens, and the scripted fake model](https://github.com/ashish-ty/one-loop/issues/42) | [Encrypted secrets store and the Harnesses and models admin page](https://github.com/ashish-ty/one-loop/issues/35) |
| 43 | [Claude Code profile and the Adapter conformance suite](https://github.com/ashish-ty/one-loop/issues/43) | [Generic ACP Adapter and the scripted fake agent](https://github.com/ashish-ty/one-loop/issues/41), [Model proxy with per-Run tokens, and the scripted fake model](https://github.com/ashish-ty/one-loop/issues/42) |
| 44 | [opencode profile passes the conformance suite](https://github.com/ashish-ty/one-loop/issues/44) | [Claude Code profile and the Adapter conformance suite](https://github.com/ashish-ty/one-loop/issues/43) |

## Loops and Runs

| # | Slice | Blocked by |
| --- | --- | --- |
| 45 | [Loop schema, validation, versions and YAML import and export](https://github.com/ashish-ty/one-loop/issues/45) | [Invite-only login through GitHub and GitLab, and the app shell](https://github.com/ashish-ty/one-loop/issues/33) |
| 46 | [Run queue and admission: reservations, FIFO with backfill](https://github.com/ashish-ty/one-loop/issues/46) | [Workspaces and Snapshot builds, proved by start steps and the Check command](https://github.com/ashish-ty/one-loop/issues/39) |
| 47 | [Raise a one-step Loop and run it to Done](https://github.com/ashish-ty/one-loop/issues/47) | [Run queue and admission: reservations, FIFO with backfill](https://github.com/ashish-ty/one-loop/issues/46), [Generic ACP Adapter and the scripted fake agent](https://github.com/ashish-ty/one-loop/issues/41), [Loop schema, validation, versions and YAML import and export](https://github.com/ashish-ty/one-loop/issues/45), [Git helper: clone, fetch and push in a one-shot container](https://github.com/ashish-ty/one-loop/issues/38) |
| 48 | [Live Run page and the Runs list](https://github.com/ashish-ty/one-loop/issues/48) | [Raise a one-step Loop and run it to Done](https://github.com/ashish-ty/one-loop/issues/47) |
| 49 | [Pause, resume and the Inbox, starting with ask_member](https://github.com/ashish-ty/one-loop/issues/49) | [Live Run page and the Runs list](https://github.com/ashish-ty/one-loop/issues/48) |
| 50 | [Approve items: Proof approvals and Proposals](https://github.com/ashish-ty/one-loop/issues/50) | [Pause, resume and the Inbox, starting with ask_member](https://github.com/ashish-ty/one-loop/issues/49) |
| 51 | [Repeating runs, Passes, skip conditions and Stop rules](https://github.com/ashish-ty/one-loop/issues/51) | [Pause, resume and the Inbox, starting with ask_member](https://github.com/ashish-ty/one-loop/issues/49), [Model proxy with per-Run tokens, and the scripted fake model](https://github.com/ashish-ty/one-loop/issues/42) |
| 52 | [Push and open PR/MR as Gated actions](https://github.com/ashish-ty/one-loop/issues/52) | [Approve items: Proof approvals and Proposals](https://github.com/ashish-ty/one-loop/issues/50), [Git helper: clone, fetch and push in a one-shot container](https://github.com/ashish-ty/one-loop/issues/38) |
| 53 | [Post reply and hand-off Gated actions, Retry, and linked Runs](https://github.com/ashish-ty/one-loop/issues/53) | [Push and open PR/MR as Gated actions](https://github.com/ashish-ty/one-loop/issues/52) |
| 54 | [Setup repair turn when start steps fail](https://github.com/ashish-ty/one-loop/issues/54) | [Repeating runs, Passes, skip conditions and Stop rules](https://github.com/ashish-ty/one-loop/issues/51) |
| 55 | [Judge Proofs in a fresh read-only session](https://github.com/ashish-ty/one-loop/issues/55) | [Repeating runs, Passes, skip conditions and Stop rules](https://github.com/ashish-ty/one-loop/issues/51) |
| 56 | [Steering notes and Interrupt current turn](https://github.com/ashish-ty/one-loop/issues/56) | [Pause, resume and the Inbox, starting with ask_member](https://github.com/ashish-ty/one-loop/issues/49) |
| 57 | [Workspace Services on the Run's network](https://github.com/ashish-ty/one-loop/issues/57) | [Raise a one-step Loop and run it to Done](https://github.com/ashish-ty/one-loop/issues/47) |
| 58 | [Port leases and login-protected Previews on the preview domain](https://github.com/ashish-ty/one-loop/issues/58) | [Raise a one-step Loop and run it to Done](https://github.com/ashish-ty/one-loop/issues/47) |
| 59 | [Workspace secrets inside Runs, and redaction](https://github.com/ashish-ty/one-loop/issues/59) | [Raise a one-step Loop and run it to Done](https://github.com/ashish-ty/one-loop/issues/47), [Encrypted secrets store and the Harnesses and models admin page](https://github.com/ashish-ty/one-loop/issues/35) |
| 60 | [Cancel, pause-all, and cancelling a removed Member's Runs](https://github.com/ashish-ty/one-loop/issues/60) | [Pause, resume and the Inbox, starting with ask_member](https://github.com/ashish-ty/one-loop/issues/49), [Members and Invites admin page, with audit events](https://github.com/ashish-ty/one-loop/issues/34) |

## Grilling, Raise and the builders

| # | Slice | Blocked by |
| --- | --- | --- |
| 61 | [Grilling sessions and Conversations](https://github.com/ashish-ty/one-loop/issues/61) | [Run queue and admission: reservations, FIFO with backfill](https://github.com/ashish-ty/one-loop/issues/46), [Generic ACP Adapter and the scripted fake agent](https://github.com/ashish-ty/one-loop/issues/41), [Model proxy with per-Run tokens, and the scripted fake model](https://github.com/ashish-ty/one-loop/issues/42) |
| 62 | [Ship the four Starter Loops](https://github.com/ashish-ty/one-loop/issues/62) | [Post reply and hand-off Gated actions, Retry, and linked Runs](https://github.com/ashish-ty/one-loop/issues/53), [Judge Proofs in a fresh read-only session](https://github.com/ashish-ty/one-loop/issues/55), [Setup repair turn when start steps fail](https://github.com/ashish-ty/one-loop/issues/54) |
| 63 | [Raise wizard: pick a Loop, Questions, Review, Approve & raise](https://github.com/ashish-ty/one-loop/issues/63) | [Grilling sessions and Conversations](https://github.com/ashish-ty/one-loop/issues/61), [Ship the four Starter Loops](https://github.com/ashish-ty/one-loop/issues/62) |
| 64 | [Several Briefs, changing a Brief's Loop, and Conversations](https://github.com/ashish-ty/one-loop/issues/64) | [Raise wizard: pick a Loop, Questions, Review, Approve & raise](https://github.com/ashish-ty/one-loop/issues/63) |
| 65 | [Loop builder page, the Loops list and Loop pages](https://github.com/ashish-ty/one-loop/issues/65) | [Loop schema, validation, versions and YAML import and export](https://github.com/ashish-ty/one-loop/issues/45), [Ship the four Starter Loops](https://github.com/ashish-ty/one-loop/issues/62) |
| 66 | [Grilling in the Loop builder, and drafting a Loop from the wizard](https://github.com/ashish-ty/one-loop/issues/66) | [Loop builder page, the Loops list and Loop pages](https://github.com/ashish-ty/one-loop/issues/65), [Several Briefs, changing a Brief's Loop, and Conversations](https://github.com/ashish-ty/one-loop/issues/64) |
| 67 | [Catalog requests for Personal Loops that deploy](https://github.com/ashish-ty/one-loop/issues/67) | [Grilling in the Loop builder, and drafting a Loop from the wizard](https://github.com/ashish-ty/one-loop/issues/66), [Pause, resume and the Inbox, starting with ask_member](https://github.com/ashish-ty/one-loop/issues/49) |
| 68 | [Grilling-first Workspace editor](https://github.com/ashish-ty/one-loop/issues/68) | [Grilling sessions and Conversations](https://github.com/ashish-ty/one-loop/issues/61), [Workspaces and Snapshot builds, proved by start steps and the Check command](https://github.com/ashish-ty/one-loop/issues/39), [Workspace Services on the Run's network](https://github.com/ashish-ty/one-loop/issues/57) |

## Environments

| # | Slice | Blocked by |
| --- | --- | --- |
| 69 | [Environments: definition, Baseline deploy and the Environment page](https://github.com/ashish-ty/one-loop/issues/69) | [Launcher: typed verbs on a unix socket, hardened template, preflight](https://github.com/ashish-ty/one-loop/issues/37), [Connect Repositories from GitHub and GitLab](https://github.com/ashish-ty/one-loop/issues/36), [Encrypted secrets store and the Harnesses and models admin page](https://github.com/ashish-ty/one-loop/issues/35) |
| 70 | [Deploy requests, the Environment queue and Leases](https://github.com/ashish-ty/one-loop/issues/70) | [Environments: definition, Baseline deploy and the Environment page](https://github.com/ashish-ty/one-loop/issues/69), [Approve items: Proof approvals and Proposals](https://github.com/ashish-ty/one-loop/issues/50) |
| 71 | [Environment failures, repair and Admin queue controls](https://github.com/ashish-ty/one-loop/issues/71) | [Deploy requests, the Environment queue and Leases](https://github.com/ashish-ty/one-loop/issues/70) |

## Maps

| # | Slice | Blocked by |
| --- | --- | --- |
| 72 | [Maps: records, the graph page, Task Tickets and Create Map](https://github.com/ashish-ty/one-loop/issues/72) | [Several Briefs, changing a Brief's Loop, and Conversations](https://github.com/ashish-ty/one-loop/issues/64) |
| 73 | [Grilling and Research Tickets, and Map changes on resolution](https://github.com/ashish-ty/one-loop/issues/73) | [Maps: records, the graph page, Task Tickets and Create Map](https://github.com/ashish-ty/one-loop/issues/72), [Ship the four Starter Loops](https://github.com/ashish-ty/one-loop/issues/62) |
| 74 | [End of a Map: Draft Briefs and raise them](https://github.com/ashish-ty/one-loop/issues/74) | [Grilling and Research Tickets, and Map changes on resolution](https://github.com/ashish-ty/one-loop/issues/73) |

## Home and operations

| # | Slice | Blocked by |
| --- | --- | --- |
| 75 | [My work home page and nav counts](https://github.com/ashish-ty/one-loop/issues/75) | [Maps: records, the graph page, Task Tickets and Create Map](https://github.com/ashish-ty/one-loop/issues/72), [Catalog requests for Personal Loops that deploy](https://github.com/ashish-ty/one-loop/issues/67) |
| 76 | [Admin status page, alert banner and disk watermarks](https://github.com/ashish-ty/one-loop/issues/76) | [Run queue and admission: reservations, FIFO with backfill](https://github.com/ashish-ty/one-loop/issues/46), [Cancel, pause-all, and cancelling a removed Member's Runs](https://github.com/ashish-ty/one-loop/issues/60) |
| 77 | [Nightly backups, pre-migration dumps, restore, and retention jobs](https://github.com/ashish-ty/one-loop/issues/77) | [Pause, resume and the Inbox, starting with ask_member](https://github.com/ashish-ty/one-loop/issues/49), [Deploy requests, the Environment queue and Leases](https://github.com/ashish-ty/one-loop/issues/70) |
| 78 | [Upgrades that keep Runs running](https://github.com/ashish-ty/one-loop/issues/78) | [Runner and Run gateway: WebSocket JSON-RPC with replay](https://github.com/ashish-ty/one-loop/issues/40), [Workspaces and Snapshot builds, proved by start steps and the Check command](https://github.com/ashish-ty/one-loop/issues/39), [Nightly backups, pre-migration dumps, restore, and retention jobs](https://github.com/ashish-ty/one-loop/issues/77) |
| 79 | [Live-model smoke, Starter Loop evals and Harness bump gating](https://github.com/ashish-ty/one-loop/issues/79) | [Ship the four Starter Loops](https://github.com/ashish-ty/one-loop/issues/62), [opencode profile passes the conformance suite](https://github.com/ashish-ty/one-loop/issues/44) |
