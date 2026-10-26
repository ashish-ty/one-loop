# Agents are faked at two seams, never by recorded sessions

one-loop's deterministic tests fake the agent at two seams. Everything above the Adapter (orchestrator, Run lifecycle, Inbox, Proofs, UI) runs against a scripted fake ACP agent, a test-only Harness profile that plays a script of events, `usage_update`s, `submit_output` and Proposal calls, pauses, failures and hangs. The Adapter conformance suite runs the real pinned Harness binary against a scripted fake model, reached through the same base URL the model proxy uses (ADR 0019). Both seams are free and deterministic, so every PR runs them. Live models are used only in scheduled and release-gate runs: a nightly conformance smoke, and Starter Loop evals that run weekly and before each release. We chose this because a coding agent's output can't be asserted on, and PR suites must not depend on a model's mood or a provider's bill.

## Considered Options

- **Record/replay real Harness ↔ model sessions:** realistic, but the Harness's own prompts change with every version bump, so the recordings go stale and need re-recording on each one.
- **Live model in PR tests:** most faithful, but it costs money per PR, needs model keys in PR jobs, and turns model variance into flaky CI.

## Consequences

- The fake agent and fake model live in a test-only image, which production can't select.
- A Harness bump only merges after a live smoke and that Harness's Starter Loop evals pass, because the fake model can't catch provider wire-format drift.
