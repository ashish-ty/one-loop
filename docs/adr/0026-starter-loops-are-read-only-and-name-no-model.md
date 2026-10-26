# Starter Loops are read-only and name no Harness or model

v1 ships four Starter Loops: Do a task, Research, Develop, and Triage. They can't be edited in place, only copied into an ordinary Catalog Loop, and each upgrade replaces them with new versions. Runs keep the version they pinned, and an Admin may hide a Starter Loop from the Catalog. They name no Harness or model, so they run on the Instance's default. Their command Proofs run the Workspace's Check command instead of a command of their own. We chose this so that a Starter Loop works on any Instance and any repo with no configuration, and so that upgrades never collide with local edits. one-loop's own Starter Loop evals pin one model instead (`deepseek/deepseek-v4-flash-20260731` on OpenRouter), which is cheap enough to fit the $0.50 per-try cap.

## Considered Options

- **Name a model in each Starter Loop:** evals and real Runs would match, but a Starter Loop would break on any Instance whose Harness credential can't reach that model.
- **Editable in place:** convenient for Builders, but an upgrade would either skip edited Starter Loops, which then silently fall behind, or overwrite the edits.
- **A command per Starter Loop or per Raise:** a Starter Loop can't know a repo's test command, and asking for one at every Raise makes for weak, error-prone Proofs.

## Consequences

- An eval pass shows the Loop works on the pinned eval model, not on whatever model an Instance uses. Instances on weaker models may see Starter Loops fail more often.
- Develop and Triage refuse to Raise on a Workspace with no Check command, before any spend. Do a task and Research don't need one.
- Starter Loops never deploy to an Environment. A Builder copies one and adds a Deploy step, because Environment allow lists hold only Catalog Loops an Admin chose.
