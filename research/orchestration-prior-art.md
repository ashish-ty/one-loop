# Open-source prior art for agent loop orchestration

Ticket: [#7](https://github.com/ashish-ty/one-loop/issues/7). Researched 2026-10-25 against project repos, official docs and the ACP spec. Repo metadata (licence, stars, last push, releases) comes from the GitHub API on that date.

Terms follow `GLOSSARY.md`: Loop, Run, Proof, Inbox, Harness, Adapter, Workspace.

## Answer in brief

- **Closest prior art: Archon** (MIT, TypeScript, very active). It is almost one-loop's shape already: YAML workflows (our Loop) with gates checked by code (our Proof), waits for a person (our Inbox), self-hosted, and it drives Claude Code, Codex and Pi through pluggable "providers" (our Adapters). Study it closely before building. Fork it only if its single-operator model can grow into Members, Roles and a no-code builder.
- **Best execution-layer candidate: Rivet Sandbox Agent** (Apache-2.0, Rust server with a TS SDK, 0.5.x). It runs inside a sandbox and gives one HTTP/SSE API over Claude Code, Codex, OpenCode, Cursor, Amp and Pi. It has rebuilt itself to be ACP-native. It could sit inside each Workspace container.
- **ACP verdict: use ACP as the wire under the Adapter contract, not as the whole contract.** ACP v1 is stable for stdio and covers sessions, streaming, permission requests, elicitation and cancel. opencode supports it natively. Claude Code and Codex reach it through maintained Apache-2.0 adapters. ACP does not cover cost, budget, usage, model lists or structured output. Both Archon and Sandbox Agent filled those gaps with extensions.
- **What this changes in the "Adapters over CLIs" baseline:** keep Adapters, but (1) drive each Harness through a structured protocol (ACP, an SDK, an app-server), never a TTY; and (2) build one generic ACP Adapter plus thin per-Harness profiles instead of N full adapters. Keep an escape hatch for native protocols where ACP lacks a feature one-loop needs (for example the Claude budget cap).

## Agent Client Protocol (ACP)

| Fact | Value | Source |
|---|---|---|
| Licence | Apache-2.0, no CLA | [repo README](https://github.com/agentclientprotocol/agent-client-protocol) |
| Activity | 4.5k stars; v1.12.0 released 2026-10-16, about weekly releases | GitHub API / [releases](https://github.com/agentclientprotocol/agent-client-protocol/releases) |
| Maturity | "The current stable ACP protocol version is `1`." Schema v2 is in alpha (`schema-v2.0.0-alpha.9`) | README, releases |
| Official SDKs | TypeScript (`@agentclientprotocol/sdk`), Rust, Python, Kotlin, Java | README |
| Transport | stdio is fully specified. Streamable HTTP is "In discussion, draft proposal in progress" | [transports](https://agentclientprotocol.com/protocol/transports) |

**Methods** ([protocol overview](https://agentclientprotocol.com/protocol/overview)):

- Agent side: `initialize`, `authenticate`, `session/new` (takes `cwd` and `mcpServers`) and `session/prompt`. Optional methods are `session/load`, `session/resume` and `session/set_mode`. The `session/cancel` notification stops a turn.
- Client side: `session/request_permission` is baseline. Optional methods are `fs/*`, `terminal/*` and `elicitation/create`. Progress streams through `session/update`. Each turn ends with a stop reason.

**Mapping to one-loop:**

- `session/request_permission` maps to an Inbox approval.
- `elicitation/create` maps to an Inbox answer.
- `session/cancel` with a stop reason maps to stop rules.
- `session/new` with `cwd` maps to a Workspace checkout.
- `session/resume` maps to a Run resume.
- ACP has nothing for "a bigger budget" (cost or spend limits), for Proof as structured output, or for usage and turn counts.

**Which Harnesses implement it** ([agents list](https://agentclientprotocol.com/overview/agents)):

| Harness | How | Licence / activity |
|---|---|---|
| opencode | Native: `opencode acp`. Tools, MCP, `AGENTS.md`, agents and permissions all work over ACP. `/undo` and `/redo` do not ([docs](https://opencode.ai/docs/acp/)) | MIT, very active |
| Claude Code | Adapter [`agentclientprotocol/claude-agent-acp`](https://github.com/agentclientprotocol/claude-agent-acp). It wraps the **Claude Agent SDK**, not the TUI. Supports permission requests, terminals, subagents and MCP | Apache-2.0, 2.7k stars, v0.95.0 on 2026-10-23 (several releases a week) |
| Codex | Adapter [`agentclientprotocol/codex-acp`](https://github.com/agentclientprotocol/codex-acp), copyright JetBrains. The old `zed-industries/codex-acp` is archived | Apache-2.0, v2.2.2 on 2026-10-10 |
| Also native | Gemini CLI, Goose, GitHub Copilot (preview), Cursor, Cline, Junie, Kiro, Qwen Code, OpenHands and more than 30 others | per the agents list |

Claude Code itself has no native ACP mode. Its first-party programmatic surface is `claude -p` with `--output-format stream-json`, `--json-schema`, `--permission-prompt-tool`, `--resume` and `--max-budget-usd`, plus the Agent SDK ([headless docs](https://code.claude.com/docs/en/headless)).

**Evidence from implementers that ACP needs extensions for orchestration:**

- Archon's provider plugin wire uses ACP v1 `initialize`, `session/new`, `session/prompt` and `session/cancel`, plus custom `_archon/*` methods (`_archon/chunk`, `_archon/tool_call`, `_archon/diagnose`, `_archon/list_models`). The docs call it "an Archon provider protocol, not a generic plain-ACP adapter" ([Archon docs](https://archon.diy/contributing/adding-a-community-provider/)).
- Sandbox Agent's migration notes list the gaps it covered with `_sandboxagent/*` and `_meta` while it waits on ACP RFDs ([rfds-vs-extensions.md](https://github.com/rivet-dev/agents/blob/main/sandbox-agent/research/acp/rfds-vs-extensions.md)). The gaps are:
  - questions to a person that are not permission requests (since partly met by `elicitation/create`)
  - model listing
  - stable `session/list`, `session/fork` and `session/resume`
  - session metadata

**Verdict.** Make one-loop's Adapter contract its own TypeScript interface that declares capabilities, in the style of Archon's `ProviderCapabilities`, where a step that needs a missing capability fails before it spends. Ship a **generic ACP Adapter** on `@agentclientprotocol/sdk` as the default implementation. Each Harness then becomes a profile: launch command, auth, capability overrides and known `_meta` extensions. Allow a native Adapter where ACP falls short, for example Claude through `stream-json` or the Agent SDK for `--max-budget-usd` and cost reporting. Rely on stdio only. Treat HTTP transport as draft.

## Candidates

| Project | Licence | Activity / maturity | Relevance | Recommendation |
|---|---|---|---|---|
| [coleam00/Archon](https://github.com/coleam00/Archon) | MIT | 23.8k stars, 76 contributors, v0.12.1 on 2026-10-17, pushed daily. Mostly TypeScript | YAML node graph with `loop` + `until_bash` (Proof), `max_iterations` (stop rule), `wait` attention items (Inbox), approval gates, event log, per-Run cost, a git worktree per Run, SQLite or Postgres, triggers, and plugins for providers, forges (GitHub only) and chat. Providers are Claude (SDK), Codex (`codex app-server` JSON-RPC) and Pi. opencode and Copilot are deprecated. Capability matrix: [provider-capabilities](https://archon.diy/reference/provider-capabilities/) | **Learn from first, consider forking.** It is the reference design for Loop, Proof, Inbox and Adapter. Gaps for one-loop that we did not verify: multi-Member Instance with Roles, a no-code builder, GitLab, and Environment queues |
| [rivet-dev/agents → sandbox-agent](https://github.com/rivet-dev/agents/tree/main/sandbox-agent) | Apache-2.0 | 1.6k stars (monorepo), pushed daily, SDK `0.5.x` (pre-1.0) | Static binary inside the sandbox (Docker, E2B, Daytona and others). HTTP+SSE and a TS SDK over 6 Harnesses, a universal session schema for persistence and replay, permission handling. Rebuilt as ACP-native, with `/v1/acp` endpoints | **Reuse candidate** for the in-Workspace runner, or copy its ACP-over-HTTP design. Pre-1.0 risk |
| [github/gh-aw](https://github.com/github/gh-aw) (GitHub Agentic Workflows) | MIT | 5.5k stars, v0.93.3 on 2026-10-24 | Markdown + YAML frontmatter compiled to Actions. Engines: Copilot, Claude Code, Codex, Gemini, Pi. Read-only agent job plus sanitised **safe-outputs** for issues, comments and PRs ([overview](https://github.github.com/gh-aw/introduction/overview/)) | **Learn from** the safe-outputs pattern: the Harness proposes writes and one-loop performs them. Tied to Actions, so not reusable as a platform |
| [anthropics/claude-code-action](https://github.com/anthropics/claude-code-action) | MIT | 9.6k stars, active | Claude Code in CI from issue or PR triggers | Reference for Triggers on GitHub events only |
| [BloopAI/vibe-kanban](https://github.com/BloopAI/vibe-kanban) | Apache-2.0 | 28k stars, but **Bloop shut down on 2026-04-10** and the project is now community-maintained ([announcement](https://www.vibekanban.com/blog/shutdown)). Last release April 2026. Rust + TS | Kanban to a per-task workspace (branch, terminal, dev server). 10+ Harness executors, diff review, PRs | Learn from its executor list and diff-review UX. Do not depend on it |
| [OpenHands/OpenHands](https://github.com/OpenHands/OpenHands) | MIT | 92k stars, very active | It is its own Harness and runs as an ACP agent (`openhands acp`, [docs](https://docs.openhands.dev/openhands/usage/run-openhands/acp)) | A possible extra Harness through the generic ACP Adapter. Not an orchestrator to reuse |
| [langchain-ai/open-swe](https://github.com/langchain-ai/open-swe) | MIT | 11k stars. README warns "Expect breaking changes", accepts no contributions, and needs Managed Deep Agents to deploy as is | Issue to sandbox to PR "software factory" on LangGraph (Python) | Ideas only |
| [smtg-ai/claude-squad](https://github.com/smtg-ai/claude-squad) | **AGPL-3.0** | 8.7k stars, last push 2026-08 | tmux and worktree manager for several terminal agents | Do not copy code (AGPL). UX reference only |
| [coder/agentapi](https://github.com/coder/agentapi) | MIT | **Archived**: "deprecated and no longer maintained" | HTTP API that drove 11 CLIs by emulating a terminal | **Cautionary**: TTY scraping per CLI did not last. Use structured protocols |
| [temporalio/temporal](https://github.com/temporalio/temporal) | MIT | 24k stars, mature | Durable workflow engine | An option for the Run state machine (pause, resume, retries) if a home-grown queue proves weak. Heavy to operate |
| [mastra-ai/mastra](https://github.com/mastra-ai/mastra) | Apache-2.0 except `ee/` directories (separate licence) | 29k stars, active | TS agent and workflow framework | Learn from it only. Mind the `ee/` licence boundary |

## Open points for later tickets

- Claude through the ACP adapter runs on the Agent SDK. Check auth (subscription or API key) and whether `--max-budget-usd` and cost reporting come through ACP or need `_meta`.
- Decide whether one-loop forks Archon or builds clean-room with Archon as the reference. This needs a closer look at Archon's data model for multi-user and Roles.
- If Workspaces run remotely, ACP over HTTP is still draft. Sandbox Agent's shim is the working example.
