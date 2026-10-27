# Testing

Sources: [testing against non-deterministic agents](https://github.com/ashish-ty/one-loop/issues/25), [Starter Loops](https://github.com/ashish-ty/one-loop/issues/21), ADRs [0022](../adr/0022-agents-faked-at-two-seams-no-recorded-sessions.md), [0026](../adr/0026-starter-loops-are-read-only-and-name-no-model.md).

Agents are faked at **two deterministic seams**; live models run only on a schedule or as a release gate. No recorded sessions.

## Layers

| Layer | What runs | Fakes |
| --- | --- | --- |
| **Unit** | The pure `domain` package: Loop validation, Run states, Stop rules, admission, the frontier | None needed; no IO |
| **Integration** | Real Postgres, the real launcher against host Docker, Run containers | The **fake ACP agent**, the **fake git host** |
| **E2E** | Playwright through the UI on a full Compose Instance | The fake ACP agent, the fake git host |
| **Conformance** | The real pinned Harness binary in `run-base` through the generic ACP Adapter | The **fake model** |

## Fakes

- **Fake ACP agent:** a test-only Harness profile that plays a script: events, `usage_update`, `submit_output` and Proposal calls, `ask_member`, pauses, failures and hangs. It stands in for the Harness in every test above the Adapter.
- **Fake model:** a scripted Anthropic- and OpenAI-compatible endpoint, reached through the same base URL the model proxy uses.
- **Fake git host:** an in-tree real git HTTP server plus fakes of the OAuth, App, PR/MR and issue APIs one-loop calls, behind the shared provider interface, so the git helper really clones and pushes.
- All three live in a **test-only image**; production can't select them.

## Conformance suite

Runs on every PR, against each pinned Harness, with the fake model. It checks resume, `submit_output` (including the one nudge), Proposals, `usage_update`, cancel, permission answers from the tools rule, and that a planted repo hook, permission rule, MCP server or plugin has no effect ([ADR 0021](../adr/0021-repo-harness-config-limited-to-instructions-and-skills.md)). A nightly live-model smoke subset catches provider wire drift.

## Starter Loop evals

- Each Starter Loop × each Harness, on small in-tree fixture repos (a task, its Proof commands, and an expected-outcome check), pushed fresh to a test org for each run.
- Evals pin `deepseek/deepseek-v4-flash-20260731` on OpenRouter, through one-loop's own model proxy, so cost Stop rules apply.
- 3 tries per pair; a pair passes at ≥ 2/3. A **$0.50** cost Stop rule per try; a tripped cap is a failed try. A Loop that can't fit may raise its own per-try cap in eval config with the reason beside it.
- A **$50/month** provider-side ceiling is hard: cut tries or cadence before raising it.
- Weekly and before each release. A failing pair blocks the release. Never on PRs.

## What runs where

| When | Suites |
| --- | --- |
| Every PR | Unit, integration, E2E, fake-model conformance. No auto-retries: a flaky test is a bug, fixed or quarantined with an issue |
| Nightly | Live-model conformance smoke |
| Scheduled | Git-host contract tests against a real GitHub test org and a gitlab.com test group |
| Weekly and pre-release | Starter Loop evals (release gate) |

- **Live keys:** one dedicated CI-only key per provider with a provider-side spend limit, available only to scheduled and manual workflows on `main`, never to PR or fork jobs.
- **Harness bumps:** versions are always pinned. A bot opens one bump PR per Harness; it merges only after the PR suites, a manually triggered live smoke, and that Harness's Starter Loop evals pass.
- **Coverage:** every build ticket carries its own unit, integration and E2E tests, test-first, with the user's 80% coverage floor.
