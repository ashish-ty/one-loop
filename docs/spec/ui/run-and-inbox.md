# Run page and Inbox

Sources: [core flow prototype](https://github.com/ashish-ty/one-loop/issues/18) (B's Run page, live activity and Inbox), [Run lifecycle](https://github.com/ashish-ty/one-loop/issues/11), [lead agent](https://github.com/ashish-ty/one-loop/issues/15), [ADR 0012](../../adr/0012-one-owner-answers-for-a-run.md), [ADR 0025](../../adr/0025-inbox-carries-catalog-requests-to-builders.md).

## Run page

Every Member can open any Run, read-only. Owner-only controls are hidden for everyone else; Admins also see Cancel.

- **Header:** the Run's id and title, state and reason ("Paused · inbox", "Waiting for qa (3rd)", "Failed · stop-rule"), Loop and version, Workspace, Owner, and **Cancel** (Owner or Admin) or **Retry** (ended Runs; pinned or latest version). Links to the Conversation, the Map, the Run it was retried from or handed off from, and Runs handed off from it.
- **Left, step tree:** each step with its Proofs and repeat limit, then its Passes with status and event count. The Setup repair turn and Judges show as their own rows.
- **Middle, activity log:** the raw tool calls, messages, Proof results, Gated actions and Steering notes, grouped by step and Pass. It **follows live** by default, can be pinned to any Pass, and **Follow live** returns. No plain-language narration layer. Long payloads expand on demand.
- **Right rail,** top to bottom:
  1. The open **Inbox item** for this Run, answerable in place (Owner only).
  2. **Meters** for cost, running time and failed Proofs against the Stop rules.
  3. Pending **Proposals** ("If you approve, one-loop will…").
  4. The **PR/MR** once opened.
  5. **Previews**, one link per named port while the Run is running.
  6. The **Steering note** box with **Interrupt current turn** (Owner only), and the notes sent, with delivered state.
  7. The **Brief**.
- **Diffs:** one-loop has **no diff view** in v1. Members see a Run's changes through the PR/MR card, which links to the git host, and through the tool calls in the activity log. A Run that never opens a PR shows no diff. Decided while assembling this spec, in [Assemble the v1 spec](https://github.com/ashish-ty/one-loop/issues/29).
- Live over SSE, replayed by sequence number, so a reload or reconnect resumes where it left off.

## Inbox

A screen of its own. A **list** on the left in two sections, **Needs you** and **FYI**, and the selected item on the right.

- **Needs-you items** of a Run (Owner only): **Approve** (one line per output and Proposal, each approved or rejected, with a feedback box required for a rejection), **Answer**, **Raise budget** (a new amount), **Stop rule hit** (**Continue** or **Give up**). Each links to its Run and shows its expiry date.
- **Catalog requests** (every Builder and Admin): the Personal Loop and its requester, **Open in builder**, **Publish (with my edits)** and **Turn down** (note required). The first to act resolves it for everyone.
- **FYI items:** Run done, failed or cancelled; the day-6 expiry warning; Environment force-released or repaired; a Catalog request's outcome. Marked read once opened or dismissed.
- The badge counts Needs-you items only. No email, no re-notify.
- The same Run item appears in the Run page's right rail and on My work; answering in any place answers it everywhere.
