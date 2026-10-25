# one-loop performs gated actions, not the Harness

Pushing, opening a pull/merge request, deploying to an Environment, posting a reply, and handing off to another Loop are Gated actions. The Harness is denied them inside the Run's container. A step declares which ones it uses, and one-loop carries them out itself, after a Member's yes where the Loop requires one. We chose this because Harnesses can't pause the same way: Claude Code can defer a tool call and resume later, but `opencode run` auto-rejects every approval request and only `opencode serve` can wait, with a live process. Having one-loop own the actions gives every Harness the same approval behaviour, and agent output can't skip the gate.

## Consequences

- The Adapter contract must deny these actions inside the Harness and hand their requests back to one-loop.
- A Run waiting on an approval doesn't need a live Harness process.
- The agent's Harness need not hold credentials that can push. How credentials reach a Run is decided under secrets inside Runs.
