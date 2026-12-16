# Loop builder

Sources: [Loop builder](https://github.com/ashish-ty/one-loop/issues/17) (variant C, "Chat-first track"), [Loops](https://github.com/ashish-ty/one-loop/issues/8), [Roles](https://github.com/ashish-ty/one-loop/issues/12), [Starter Loops](https://github.com/ashish-ty/one-loop/issues/21), [ADR 0025](../../adr/0025-inbox-carries-catalog-requests-to-builders.md). Rules it enforces are in [Loops](../loops.md#saving-and-validation).

**Grilling-first, full page only.** Reached from the Loops list, a Loop's page, a Catalog request, and the **Open in builder** Draft action on a Grilling draft (which carries the Conversation; on save it returns to the Raise wizard, or from any other Conversation opens the saved Loop).

## Layout

- **Top bar:** Loop name; Personal, Catalog or Starter, and version; an unsaved marker; an **"N to fix"** count that opens the issue list; **Settings**; **History**; the save actions.
- **Track:** a horizontal row of stations across the top.
  - A **Raise** terminal shows the inputs and the Grilling setting.
  - Each step is a numbered station listing its Proofs (✓) and Gated actions (⚑). A skip condition gives a dashed outline; errors turn it red.
  - A repeating run is an **arc** over its stations ("↻ until Verify passes · ≤6").
  - A **Stop rules** terminal sits at the end.
  - Hovering between stations shows **+** to insert a step.
- **Grilling** fills the rest of the page and is the main way to build. On a new Loop it asks one question at a time and writes each answer into the draft, highlighting what changed. On an existing Loop it takes change requests ("add a deploy to qa before the PR").
- **Hand edits** happen in a **modal**: click a station for the step form, or the Raise or Stop terminals (or Settings) for the Loop form. No permanent form on screen.
  - **Step form:** prompt, Harness and model override, repeat and max Passes, output fields, Proofs (command or `@check`, schema, approval, Judge with criteria and optional model), Gated actions (ask first, Environment, hand-off target and mapping), skip condition, tools rule.
  - **Loop form:** name, inputs, default Harness and model, Grilling setting, `ask_member`, Stop rules, Inbox expiry override.

## Saving and Roles

- **Contributors:** **Save as Personal**. Saving a Loop with a deploy step as Personal raises a Catalog request.
- **Builders and Admins:** also **Publish to Catalog**, YAML **Export** and **Import**, and the Grilling setting. A Builder opening someone else's Personal Loop can't save over it as Personal.
- **Catalog request banner:** a Builder opening a requested Loop sees **Publish (with my edits)** and **Turn down** (note required). Publishing through the normal button also answers the request.
- **Starter Loops:** read-only, with **Copy to edit**, which creates an ordinary draft noted "copied from Develop v3". Admins also get **Hide from Catalog**. Grilling tells you to copy first.
- **History:** every version, who saved it, and how many Runs pin it.
- Save refuses while "N to fix" is above zero, and warns when a Gated action doesn't ask the Owner.
