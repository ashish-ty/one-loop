# Failed start steps get one setup repair turn before the Loop begins

If a Run's start steps fail, one-loop runs a single setup repair turn before the Loop's first step. The turn uses the first step's Harness and model in a session of its own, and its Proof is that the start steps now pass. Its file edits stay in the checkout, and a summary of them goes into the first step's prompt. If the Proof fails, the Run ends as setup failed. This is the one turn one-loop adds outside a Loop's straight line of steps (ADR 0001). We chose it because stale dependencies and drifted setup are common and an agent can usually fix them. Failing outright would waste a Member's request over something routine. The repair is bounded to one go, and its spend counts against the Run's Stop rules. A Workspace whose Snapshot has never built is different: its Runs fail before any agent spend.

## Considered Options

- **Fail with no agent spend:** cheapest and clearest, but every drift in the lockfile becomes a failed Run.
- **Pass the failure into the first step's prompt:** no extra turn, but setup trouble gets tangled into the step's own Proof.
- **Let each Loop choose:** most flexible, but it adds one more builder setting for a rare case.
