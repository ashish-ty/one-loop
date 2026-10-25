# A repeating run of steps shares one Harness session across its Passes

The steps of a repeating run (for example Implement + Verify) run as consecutive prompt turns in one Harness session. Each later Pass resumes that session with the failed Proof's feedback. A step outside a repeating run gets a fresh session. We chose this so the agent remembers what it already tried and why it failed, instead of rebuilding that from the Workspace and a summary. The cost: every step in a repeating run must use the same Harness and model (a Loop may override them only for the run as a whole), and when the session nears its context limit, the Harness's own compaction handles it, so long runs behave somewhat differently per Harness.

## Considered Options

- **Fresh session per Pass:** predictable on every Harness with no context growth, but it loses the agent's memory of earlier attempts.
- **Each step resumes its own session:** keeps per-step Harness overrides, but Verify never sees what Implement was thinking.
