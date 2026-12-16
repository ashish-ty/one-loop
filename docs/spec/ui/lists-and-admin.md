# Lists, Environments, Repositories and Admin

These screens were not prototyped. They are tables and forms over records whose behaviour is decided; follow the shell and components of the prototyped screens. Sources are linked per screen.

## Runs

Every Run on the Instance ([Roles](https://github.com/ashish-ty/one-loop/issues/12): every Member sees every Run). Columns: title, state and reason, Loop and version, Workspace, Owner, cost, started, and current step. Filters: mine, state, Loop, Workspace, Owner. Rows open the Run page.

## Conversations

Your Conversations, newest first, with where each lives (Raise, Loop builder, Workspace editor, Ticket), its pending Briefs, and the Runs and Map it raised. **Drafts** is a filter: pending Briefs or unfinished Grilling ([Raise wizard](https://github.com/ashish-ty/one-loop/issues/28)). Opening one restores it where it lives. Rows say when idle retention will delete them, unless an open Run or Map holds them.

In a Conversation, the newest valid Loop draft carries its **Draft actions** (ADR 0036): **Save as personal Loop**, **Publish to catalog** (Builders and Admins) and **Open in builder**. Once the Conversation has saved a Loop, a later draft asks **Update ‹Loop›** or **Save as new**. Older drafts show as superseded. What was saved shows on the card with a link, and as a note in the transcript.

## Loops

The Catalog (Starter Loops first, hidden ones only for Admins) and your Personal Loops. Each Loop has a page: description, inputs, the track read-only, versions, recent Runs, and **Raise** (opens the wizard pinned), **Open in builder** and, for Starter Loops, **Copy to edit**. Builders and Admins also get **New Loop** and **Import YAML** ([Loop builder](https://github.com/ashish-ty/one-loop/issues/17)).

## Environments

Source: [Environments](https://github.com/ashish-ty/one-loop/issues/13).

- **List:** each Environment's state (`baseline`, `deploying`, `leased`, `being repaired`, `maintenance`), who holds it, and queue length.
- **Environment page** (every Member): its URLs on the leased host ports, the current holder (Run, Owner, Loop version, commits per Repository, hold time left), the FIFO queue, recent Leases with the Loop version each ran, and the repair log. A pending definition change shows as "pending change".
- **Admins** also: **Cancel request**, **Move to front**, **Force-release** (the step gets a failed Proof), **Maintenance** on and off, and the definition form (compose file Repository, path and ref; Repositories built; Baseline per Repository; port count; health check and timeout; max hold time; deploy needs a yes; Loop allow list of Catalog Loops; Environment secrets, write-only, with the "must be qa-grade" note).

## Workspaces

Builders and Admins. The list and the [Workspace editor](workspace-editor.md).

## Admin

Admins only. Source: [Roles](https://github.com/ashish-ty/one-loop/issues/12) for who, and each row's source for what.

| Page | Holds | Source |
| --- | --- | --- |
| **Members** | Members with Role and last seen; change Role; **Remove** (warns it cancels their live Runs); Invites by git-host username with a Role; revoke | [ADR 0013](../../adr/0013-fixed-roles-assigned-in-one-loop.md) |
| **Repositories** | Connected Repositories by host; **Connect** (GitHub: from the App installation's repositories, with a link to change the installation on GitHub; GitLab: from projects the Admin can push to, authorising their token as the Repository's credential); state and "needs reconnecting"; which Workspaces use each | [git providers](https://github.com/ashish-ty/one-loop/issues/6), [ADR 0029](../../adr/0029-git-identity-for-builds-and-pull-requests.md) |
| **Harnesses and models** | Harness credentials (API key, or base URL plus key for an LLM gateway, Bedrock or Vertex), write-only; the default Harness and model; the Grilling Harness, model, and cost and time cap; Instance-wide web tools on or off | [ADR 0019](../../adr/0019-harness-credentials-stay-behind-a-model-proxy.md), [ADR 0028](../../adr/0028-run-containers-have-open-egress.md) |
| **Capacity** | Allocatable CPU and memory for Runs and for Grilling; concurrent-Run cap; backfill wait; gVisor; disk watermarks | [Workspaces](https://github.com/ashish-ty/one-loop/issues/14), [operations](https://github.com/ashish-ty/one-loop/issues/24) |
| **Runs control** | **Pause all** and **Resume all**, with the count of Runs affected | [Run lifecycle](https://github.com/ashish-ty/one-loop/issues/11) |
| **Retention** | Every limit in [operations](../operations.md#retention), plus Inbox expiry | [operations](https://github.com/ashish-ty/one-loop/issues/24) |
| **Status** | The status page: component health, capacity, Run queue depth and head wait, disk per volume, Snapshot builds, backup age, model proxy errors, preflight warnings; the master key warning | [operations](https://github.com/ashish-ty/one-loop/issues/24) |
| **Audit** | Audit events, filterable by Member and record | [secrets](https://github.com/ashish-ty/one-loop/issues/23) |
| **Starter Loops** | Hide or show each in the Catalog | [ADR 0026](../../adr/0026-starter-loops-are-read-only-and-name-no-model.md) |
