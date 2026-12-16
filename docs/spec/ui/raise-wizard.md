# Raise wizard

Sources: [core flow prototype](https://github.com/ashish-ty/one-loop/issues/18) (C's wizard), [Raise wizard](https://github.com/ashish-ty/one-loop/issues/28), [lead agent](https://github.com/ashish-ty/one-loop/issues/15), [Loop builder](https://github.com/ashish-ty/one-loop/issues/17) (supersedes the side sheet), [ADR 0025](../../adr/0025-inbox-carries-catalog-requests-to-builders.md).

A focused full-screen flow, one Conversation, in four stages: **Pick a Loop → Questions → (New Loop) → Review**. The Workspace is chosen in Questions or on the Review card; choosing it gives Grilling that Workspace's repos read-only and its Run secrets ([security](../security.md)).

## 1. Pick a Loop

- A picker of Catalog, Starter and your Personal Loops. The first card, **Let Grilling choose**, is preselected.
- Picking any other card **pins** that Loop. The Loop page's **Raise** button opens the wizard with it pinned.
- **Pinned:** every Brief uses it. Grilling may split the request or propose a Map, but never swaps the Loop or drafts a new one. Pinning a Loop whose Grilling is `off` never starts a session and goes straight to Review.

## 2. Questions

- Grilling asks **one question at a time**, with suggested answers as chips and free text allowed. The draft Brief fills as answers come in.
- Until a Loop is set, Grilling runs just long enough to choose one. After that each Brief follows its own Loop's Grilling setting:
  - `off`: straight to Review.
  - `optional`: a **Skip to review** button.
  - `required`: Review shows "needs answers" until Grilling marks the Brief sharp.
- **No Loop fits:** Grilling says so and offers **Draft a Loop for this** or **Use *Do a task***. Drafting starts only if the Member picks it.
- **Cap:** at the Grilling cost or time cap, **Keep going (another cap)** or **Go to review**. The extension is allowed once per session, and resuming doesn't reset it. A second cap jumps to Review with the draft kept. Approve & raise is enabled once the Loop's required inputs are filled, even on `required` Loops. Admins see extensions in cost totals.

## 3. New Loop (only when drafting)

- Grilling's draft shows as a summary card: inputs, steps, Proofs, Stop rules. Under it are the newest valid draft's **Draft actions** (ADR 0036), the same ones the Conversation page shows.
- **Open in builder** opens the full-page Loop builder on the **same Conversation**. **Save** there returns to the wizard, with the Brief on the saved version.
- Anyone may **Save as personal Loop**. Builders and Admins may also **Publish to catalog**. Grilling then fills that Loop's inputs, and the Run pins the saved version. A draft that doesn't validate lists its errors and offers **Ask Grilling to fix**.
- A drafted **Environment deploy** step saved as Personal by a Contributor raises a **Catalog request** to every Builder and Admin. The Brief waits as **Waiting for Catalog**; the Member may change its Loop or discard it. Published, it re-pins to the Catalog version. Turned down or lapsed (7 days), the Brief card says so with the note.

## 4. Review

- **Each Brief is a stacked card:** the request restated, the Loop and version, the Workspace, the typed inputs, the decisions and assumptions, and a transcript link. Each has **Edit**, **Discard** and **Approve & raise**. A raised card turns into a live Run card in place (state, current step, Pass, link to the Run). **Raise all pending** raises every ready card.
- **Changing a Brief's Loop** in Edit keeps the request text and decisions, maps inputs that share a name, and leaves the rest empty and required. A `required` Loop sends that Brief back to Questions.
- Raising is refused, with the reason on the card, when the Workspace has no good Snapshot or a Starter Loop needs a Check command it lacks.
- **Proposed Map** replaces Review when Grilling proposes one: the Destination and the first Tickets, with **Edit**, **Not a Map, keep grilling**, or **Create Map**, which opens the new Map page (owned by the Member, linked to the Conversation). One proposal never mixes a Map with Briefs.

## Leaving and resuming

Leaving keeps pending Briefs in the Conversation. Reopening a Conversation from **Conversations** (or a Draft on My work) restores the wizard at its stage and resumes the session.
