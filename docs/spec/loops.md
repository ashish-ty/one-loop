# Loops

Sources: [What is a Loop](https://github.com/ashish-ty/one-loop/issues/8), [Adapter contract](https://github.com/ashish-ty/one-loop/issues/10), [Loop builder](https://github.com/ashish-ty/one-loop/issues/17), [Starter Loops](https://github.com/ashish-ty/one-loop/issues/21), ADRs [0001](../adr/0001-straight-line-loops-no-kinds.md), [0002](../adr/0002-one-loop-performs-gated-actions.md), [0005](../adr/0005-repeating-run-shares-one-session.md), [0026](../adr/0026-starter-loops-are-read-only-and-name-no-model.md), [0027](../adr/0027-a-judge-is-a-fresh-session-in-the-run-container.md).

## Shape

- A Loop is a **straight line of steps**, with no kind field and no branches.
- A step, or a run of adjacent steps, may **repeat in Passes** until its Proof passes, bounded by Stop rules. A failed Proof's output is the next Pass's feedback.
- A step may be **skipped** by a deterministic condition on the Run's inputs or an earlier step's outputs. A different path is a different Loop, reached by a hand-off.

## Inputs

- Every Run carries the request text that Grilling sharpened.
- A Loop may declare typed inputs: `string`, `repo`, `branch`, `issue_url`, `choice`. Grilling or the Review card fills them.
- An `issue_url` input is fetched by one-loop through the provider interface when the Run starts (title, body, comments), as a snapshot. The Harness never fetches it, because it holds no git credential ([ADR 0020](../adr/0020-no-git-credentials-in-the-run-container.md)).
- The base branch is a Run input that defaults to the repo's default branch.

## Steps

- A step is **one prompt turn** to a Harness. It has a prompt, a tools rule, an output schema, and the Gated actions it may propose. Outputs pass forward to later steps by name.
- The Loop sets a default Harness and model, or names none and follows the Instance default. A step may override them, except inside a repeating run, which shares **one Harness session** across its steps and Passes, so only the run as a whole may override them ([ADR 0005](../adr/0005-repeating-run-shares-one-session.md)). The Member raising a Run can't change them.
- `ask_member` is on for every step by default; a Loop can turn it off.
- A Loop has a **Grilling setting**: `required`, `optional` (the default) or `off`.

## Proof

One or more of, checked in this order:

1. **Command:** a command in the Workspace passes. It may be the Workspace's Check command by reference.
2. **Schema:** the step's `submit_output` call matches its output schema. A turn that ends without a valid call gets one nudge with the validation error; a second miss is a failed schema Proof.
3. **Approval:** the Owner approves the output in the Inbox. A rejection is a failed Proof, and its note is feedback.
4. **Judge:** a fresh, read-only session checks the output against the step's criteria ([ADR 0027](../adr/0027-a-judge-is-a-fresh-session-in-the-run-container.md)). It is given the Brief, the output, the criteria and the diff of the step's changes, and returns `{verdict, reasons}`. It runs only if a command or schema Proof ran first and passed. **A Judge never stands alone.**

## Gated actions

- `push`, `open_change_request` (PR on GitHub, MR on GitLab), `deploy` (to one named Environment), `post_reply` (a comment on the issue), and `hand_off` (raise a linked Run of another Loop with an output-to-input mapping).
- one-loop performs them itself; the Harness is denied them ([ADR 0002](../adr/0002-one-loop-performs-gated-actions.md)). The Harness asks through a **Proposal** tool, and one-loop performs Proposals only after the step's Proof passes, with the Owner's yes where the Loop requires it (the default). A failed or cancelled step drops its Proposals.
- A `deploy` names an Environment for a **span** (one step or a repeating run). A Run holds at most one Lease at a time. Only Catalog Loops on that Environment's allow list may deploy there.
- A hand-off Run gets its own container and may continue on the parent's branch.

## Stop rules

| Rule | Default | On hit |
| --- | --- | --- |
| `maxPasses` | 10 | Pause, Stop rule hit item |
| `maxCost` | 25 USD | Pause, Raise budget item (session kept) |
| Failed Proofs on a step that doesn't repeat | 2 | Pause, Stop rule hit item |
| `maxRunningTime` | admin default; excludes paused time | Pause, Stop rule hit item |

Every one can be overridden per Loop. A Stop rule **always pauses**, never ends a Run. **Continue** grants the same allowance once more; a second hit, or **Give up**, ends the Run as Failed, reason `stop-rule`. The Setup repair turn's and Judges' spend count too. The model proxy is the hard cost stop ([ADR 0019](../adr/0019-harness-credentials-stay-behind-a-model-proxy.md)).

## Saving and validation

The builder refuses to save a Loop with:

- no steps;
- a step with no Proof, except a non-last step inside a repeating run;
- a Judge with no command or schema Proof before it;
- a schema Proof with no output fields;
- an empty command;
- a hand-off missing a required target input;
- a step needing a Harness capability that can't be emulated (also refused at Run start, before spend).

It **warns** when a Gated action is set not to ask the Owner. Every save is a new **Loop version** that records who saved it. History shows each version and how many Runs pin it.

## Catalog, Personal and Starter Loops

- **Personal Loops:** any Member saves them; only they see and raise them. They can never be on an allow list.
- **Catalog:** Builders and Admins publish and edit Catalog Loops, set the Grilling setting, and import and export YAML. Builders may edit allow-listed Loops without an Admin.
- **Catalog request:** saving a deploying Loop as Personal raises one to every Builder and Admin; the first to act publishes it (with edits) or turns it down with a note ([ADR 0025](../adr/0025-inbox-carries-catalog-requests-to-builders.md)).
- **Starter Loops** are read-only. **Copy to edit** makes an ordinary Loop noted "copied from Develop v3". Upgrades replace them with new versions, Runs keep their pin, and an Admin can hide one.

## YAML export shape

One file carries one Loop version. Field names are indicative; the zod schema in `packages/domain` is the source of truth, and import validates against it with the save rules above.

```yaml
oneLoop: 1
name: Develop
grilling: optional            # required | optional | off
harness: null                 # null = Instance default
model: null
askMember: true
inputs:
  - { name: request, type: string, required: true }
  - { name: repo, type: repo, required: true }
  - { name: base, type: branch, default: "@default" }
  - { name: issue, type: issue_url, required: false }
stopRules: { maxPasses: 10, maxCostUsd: 25, maxFailedProofs: 2, maxRunningTime: 4h }
steps:
  - id: plan
    prompt: "Plan the change described in the Brief..."
    tools: { allow: ["Read", "Grep", "Bash(git diff*)"], deny: [] }
    output: { steps: string[], files: string[], risks: string[] }
    proof: [ { schema: true }, { approval: true } ]
  - repeat:
      until: verify
      maxPasses: 10
      steps:
        - id: implement
          prompt: "Implement the plan..."
        - id: verify
          prompt: "Run the checks and fix what fails..."
          proof:
            - { command: "@check" }       # the Workspace's Check command
            - { judge: { criteria: "The change meets the Brief", model: null } }
  - id: open-pr
    skipIf: null                  # e.g. "outputs.triage.verdict != 'bug'"
    gated:
      - { action: push, ask: true }
      - { action: open_change_request, ask: true }
    proof: [ { schema: true } ]
```

## Starter Loops

Four ship ([ADR 0026](../adr/0026-starter-loops-are-read-only-and-name-no-model.md)). They name no Harness or model, use the Workspace's Check command for command Proofs, and never deploy. Develop and Triage refuse to Raise on a Workspace with no Check command, before any spend.

| Loop | Inputs | Steps | Grilling | Stop rules |
| --- | --- | --- | --- | --- |
| **Do a task** | request, repo | 1. *Do it*: output `{summary, changed}`. Proof: schema, plus the Check command when the Workspace has one and files changed. May propose push + open PR/MR (yes) | optional | $10, 2 failed Proofs |
| **Research** | question, repos (optional, read-only), web access (yes/no; Admin may forbid) | 1. *Investigate*: output `{answer, findings[{claim, source_url \| file:line}], open_questions[]}`. Proof: schema (≥1 finding, each with a source), then a Judge that the answer follows from the findings. AFK, no Gated actions | optional | $5, 2 failed Proofs |
| **Develop** | request, repo, base branch, issue URL (optional) | 1. *Plan* `{steps, files, risks}`: schema + approval. 2–3. *Implement* + *Verify*, repeating in one session: Check command, then a Judge that the change meets the Brief; maxPasses 10. 4. *Open PR*: Gated push + open PR/MR (yes) | optional | $25 |
| **Triage** | issue URL, repo | 1. *Investigate* `{verdict: bug \| not-a-bug \| needs-info \| duplicate, evidence, repro_command?}`: schema; a `repro_command` must fail on base; then a Judge that the evidence supports the verdict. A repro test is never pushed. 2. *Reply*: Gated post reply (yes). 3. *Hand off*: skipped unless `bug`; Gated hand-off to Develop (yes), mapping issue URL, repo and evidence | off | default |

A Research Run raised by a Map Ticket attaches its findings to that Ticket.
