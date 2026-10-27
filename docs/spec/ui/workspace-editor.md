# Workspace editor

Sources: [Starter Loops](https://github.com/ashish-ty/one-loop/issues/21) (the editor gets a Grilling pane), [Workspaces and host resources](https://github.com/ashish-ty/one-loop/issues/14), [secrets](https://github.com/ashish-ty/one-loop/issues/23), [Loop builder](https://github.com/ashish-ty/one-loop/issues/17) (the layout it takes), ADRs [0008](../../adr/0008-services-not-docker-inside-runs.md), [0010](../../adr/0010-setup-repair-before-the-first-step.md), [0029](../../adr/0029-git-identity-for-builds-and-pull-requests.md). How a draft is proved was decided while assembling this spec, in [Assemble the v1 spec](https://github.com/ashish-ty/one-loop/issues/29).

Builders and Admins only. It was not prototyped: it takes the [Loop builder](loop-builder.md)'s **Grilling-first** layout, with a track across the top, Grilling filling the page, and hand edits in modals.

## Layout

- **Top bar:** Workspace name, Snapshot state (`building`, `good` with its age, `failed`, or `never built`), an "N to fix" count, **History** (definition changes and Snapshot builds), **Rebuild**, and **Save**.
- **Track,** in the order a Run meets them:
  1. **Repositories:** the connected Repositories it checks out. A Repository that needs reconnecting is red.
  2. **Setup steps:** run once per Snapshot build.
  3. **Services:** one chip each (image, health check).
  4. **Start steps:** run in every Run after checkout.
  5. **Check command:** one shell line, or "none" (Develop and Triage won't Raise without it).
  6. **Limits and ports:** CPU, memory and disk for the Run and its Services together; named ports.
  7. **Secrets:** Setup secrets and Run secrets by name, write-only.
- **Hand edits** open in a modal per station. The secrets modal shows name, scope, last 4 characters and who changed it, with replace and delete only, and the Run secret warning that the agent can read it and it may reach the model provider.
- Save refuses limits bigger than allocatable capacity, an empty step, a port name used twice, or a secret under 8 characters.

## How Grilling drafts it

The session is the read-only Grilling container with the chosen Repositories checked out read-only at their default branch. Editing an existing Workspace gives it that Workspace's Run secrets, as in any Grilling session; a new one has none yet, and Setup secrets never reach Grilling. It replies with *question* or *Workspace draft* updates, and each change highlights on the track.

- **Repositories first.** Grilling asks which connected Repositories the Workspace is for, then reads them: lockfiles, package manifests, `Dockerfile`s and compose files, CI config (`.github/workflows`, `.gitlab-ci.yml`), `Makefile`s, READMEs, and AGENTS.md/CLAUDE.md.
- **Setup steps** come from the install commands (`pnpm install --frozen-lockfile`, `pip install -r ...`, a build), the slow, once-per-Snapshot part.
- **Start steps** are the short commands that bring a Snapshot up to date on a new branch, usually the same install in its fast form, plus migrations against a Service.
- **Services** come from the CI file's `services:` and from compose files: Postgres, Redis and the like, with their env. Grilling never proposes Docker inside the Run, and says a test suite that starts its own containers (testcontainers, compose) won't run in v1 ([ADR 0008](../../adr/0008-services-not-docker-inside-runs.md)).
- **Check command** comes from what CI runs for tests and linters, as one line (`pnpm lint && pnpm test`). Grilling asks before including slow suites.
- **Limits and ports:** a starting size from the stack, and the dev server's port as a named port (`web: 3000`).
- **Secrets:** Grilling names the secrets the setup needs (a private registry token, say) and whether each is a Setup secret or a Run secret, but never asks for a value in chat. The Builder enters values in the secrets modal.

## How the first Snapshot build proves it

Grilling can't run anything, so the build is the proof.

1. **Save** stores the definition and starts a **Snapshot build**, which goes through admission behind Runs. The git helper clones each Repository with a build credential ([ADR 0029](../../adr/0029-git-identity-for-builds-and-pull-requests.md)), then the setup steps run, with Setup secrets as tmpfs files.
2. If the setup steps succeed, one **proving run** of the start steps and the Check command (start steps only, if there is none) runs from the new Snapshot on the default branch, with its Services up. It is not a Run of a Loop: it has no Owner, no agent turn and no Inbox item, and it shows only in the editor. **The Snapshot is `good` only if the proving run passes**, Check command included.
3. Build and proving logs **stream into the editor**, beside the track, with the failing station marked red.
4. **On failure,** the Builder's next message to Grilling carries the failing log (scrubbed of secrets). Grilling reads it and proposes a change to the definition, which the Builder accepts or edits, then saves again. Grilling never edits files in the repos; repo fixes are a Run.
5. **States:**
   - A Check command that fails on the default branch is a **failed build**, like a failed setup step. Runs keep starting from the last good Snapshot, or can't start if there is none. The editor shows the Check output so the Builder can tell a red default branch from a wrong command.
   - A Workspace whose Snapshot has **never built good** refuses every Raise, with the reason on the Brief card.
   - A **failed rebuild** of an unchanged definition (nightly, `run-base` change, or **Rebuild**) leaves Runs on the last good Snapshot and shows the failure here.
   - A failed **start step** in a real Run is not the editor's business: that Run gets its Setup repair turn ([ADR 0010](../../adr/0010-setup-repair-before-the-first-step.md)).

## Elsewhere

- The **Workspaces** list shows each Workspace's Snapshot state, last build, Repositories, and how many Runs use it now.
- A Conversation in the Workspace editor is an ordinary Conversation, listed under Conversations and kept by the same retention rules.
