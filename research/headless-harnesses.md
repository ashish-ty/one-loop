# Driving Claude Code and opencode headlessly

Research for issue #4. Question: how can each v1 **Harness** run non-interactively inside a per-**Run** container, and what can a common **Adapter** contract rely on?

Researched 2026-10-25 against Claude Code docs (they cite versions up to v2.1.302) and opencode `dev` (latest release v1.19.4, 2026-10-22). Sources are listed at the end and cited inline as [n].

## TL;DR

- **Both Harnesses have a one-shot CLI mode that emits newline-delimited JSON (NDJSON) events.** Claude Code uses `claude -p --output-format stream-json`. opencode uses `opencode run --format json`. Both can also be driven as a long-lived process: Claude Code through the Agent SDK or `--input-format stream-json`, and opencode through the `opencode serve` HTTP + SSE API.
- **Cost and token figures are reported by both.** Claude Code sends them on a final `result` event. opencode sends them on every `step_finish` event.
- **Session resume works in both,** by session ID.
- **Human approval mid-Run (for example, a yes before `git push`) works in both, but in different ways:**
  - Claude Code can **pause and exit** with nothing kept running. A `PreToolUse` hook returns `defer`, the Run ends with `stop_reason: "tool_deferred"`, and we resume it later with the person's decision. It can also wait in-process, through `--permission-prompt-tool` or the SDK `canUseTool` callback.
  - opencode `run` **cannot** wait for a person. It auto-rejects any `ask`. To pause for approval we must use `opencode serve`, which emits a `permission.asked` event, and the Run waits until we reply through the API. The server process has to stay up for the whole wait.
- **Config injection is file- and env-based for both.** Skills use the same `SKILL.md` format, and opencode also reads `.claude/skills`. Rules come from `CLAUDE.md` / `AGENTS.md`. MCP servers are set with `--mcp-config` (Claude Code) or the `mcp` key in opencode config.

## Side-by-side

| Capability | Claude Code | opencode |
|---|---|---|
| One-shot headless | `claude -p "<prompt>"`. Prompt as an argument or on stdin (stdin capped at 10MB) [1] | `opencode run "<msg>"`. Piped stdin is appended to the message [3][8] |
| Long-lived / programmatic | Agent SDK (TS/Python), or `--input-format stream-json` for multi-turn over stdin [1][2] | `opencode serve` HTTP server with an OpenAPI 3.1 spec at `/doc` and a generated SDK. `run --attach <url>` reuses a running server [3][4] |
| Event stream | `--output-format stream-json --verbose` (plus `--include-partial-messages` for token deltas). Event types: `system/init` (model, tools, `mcp_servers`, `mcp_server_errors`, plugins), `assistant`, `user` (tool_use / tool_result blocks), `stream_event`, `system/api_retry`, `permission_denied`, then a final `result` [1] | `--format json` writes NDJSON lines `{type, timestamp, sessionID, ...}` with `type` one of `step_start`, `text`, `reasoning`, `tool_use`, `step_finish`, `error` [8]. The server exposes SSE at `GET /event` and `GET /global/event` [4] |
| Cost / tokens | `result` carries `total_cost_usd`, `usage`, `modelUsage` (per model, subagents included), `num_turns`, and `permission_denials`. Figures are client-side estimates [1][2] | `step_finish` carries `cost` and `tokens` for each step [8]. There is no single final total, so the Adapter must add them up |
| Subagent attribution | `parent_tool_use_id` on messages [1] | Subagents run in child sessions, and `run` treats their asks as part of the Run [8] |
| Structured final output | `--json-schema` puts the result in `structured_output` [1] | No equivalent found |
| Permission baseline | `--permission-mode` (`default`/`manual`, `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions`), `--allowedTools` / `--disallowedTools` with patterns such as `Bash(git push *)`. From v2.1.302, `-p` starts in Manual mode, and anything that needs approval is denied unless something approves it [1][5] | `permission` config with `allow` / `ask` / `deny` per tool, bash glob patterns where the last match wins (for example `"git push *": "ask"`), and per-agent overrides. Also the `OPENCODE_PERMISSION` env var (inline JSON) and the `--auto` flag, which approves everything not explicitly denied [3][6] |
| Human approval: wait in-process | `--permission-prompt-tool mcp__srv__tool` (an MCP tool decides), the SDK `canUseTool` callback (can stay pending indefinitely), or a `PermissionRequest` hook [5][7] | Only in server mode: a `permission.asked` event, answered by `POST /session/:id/permissions/:permissionID` with `{response, remember?}` (`once` / `always` / `reject`) [4][6][8] |
| Human approval: pause and exit | **Yes.** A `PreToolUse` hook returns `permissionDecision: "defer"`. The result has `stop_reason: "tool_deferred"` and `deferred_tool_use {id, name, input}`. Later, `claude -p --resume <id>` fires the hook again, and it returns allow or deny. No timeout. Only works when Claude makes a single tool call in the turn [7] | **No.** In `run`, any `ask` is auto-rejected with a message the model can see ("cannot ask the user for permission… Continue without this action"), and questions are cancelled [8] |
| Unattended lockdown | `--permission-prompts none` denies anything that would prompt and removes `AskUserQuestion` (v2.1.259+) [1] | `run` without `--auto` already behaves this way [8] |
| Session resume | `--resume <id \| path to .jsonl>`, `--continue`, `--session-id <uuid>` (we choose the ID), `--fork-session`, `--no-session-persistence`. Transcripts are stored under `~/.claude` [1][5] | `--session <id>`, `--continue`, `--fork`. Server: `POST /session`, `/session/:id/fork` [3][4] |
| Interrupt | SIGINT or SDK `interrupt()` ends the turn cleanly. SIGTERM exits 143 and leaves the turn unfinished [1] | Server `POST /session/:id/abort`. In `run`, a user interrupt exits 130 [4][8] |
| Limits | `--max-turns`, `--max-budget-usd` (print mode) [5] | No CLI turn or budget cap found. The Adapter must enforce limits itself, for example by summing `step_finish.cost` and calling abort |
| Auth | Precedence order: cloud provider (`CLAUDE_CODE_USE_BEDROCK` / `_VERTEX` / `_FOUNDRY`) > `ANTHROPIC_AUTH_TOKEN` > `ANTHROPIC_API_KEY` > `apiKeyHelper` > `CLAUDE_CODE_OAUTH_TOKEN` (one-year subscription token from `claude setup-token`) > profiles > `/login`. `--bare` reads only the API key or `apiKeyHelper`, not the OAuth token [9] | Provider env vars from models.dev (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `AWS_*`, …) [10], `options.apiKey: "{env:VAR}"` in config, `~/.local/share/opencode/auth.json`, or server `PUT /auth/:id`. Claude Pro/Max subscriptions are **not** supported [3][4][11] |
| Rules | `CLAUDE.md` discovery, `--append-system-prompt[-file]`, `--system-prompt` [1] | `AGENTS.md` (falls back to `CLAUDE.md`), `~/.config/opencode/AGENTS.md`, and the `instructions` array in config (paths, globs, URLs) [12] |
| Skills | `.claude/skills/<name>/SKILL.md`. With `--bare`, skills load only from `--add-dir` folders or from `--plugin-dir` [1] | `.opencode/skills`, `.claude/skills`, `.agents/skills` (project and global). Same `SKILL.md` frontmatter (`name`, `description`). `permission.skill` controls access [13] |
| MCP | `--mcp-config <file\|json>` (`-p` waits for servers up to `MCP_TIMEOUT`), `--strict-mcp-config`. `system/init` reports `mcp_server_errors` [1][5] | `mcp` key in config: `local` (`command`, `environment`) or `remote` (`url`, `headers`, `oauth`), with `enabled`. Server `POST /mcp` adds servers at runtime [4][14] |
| Config injection | `--settings <file\|json>`, `--setting-sources`, `--agents`, `--plugin-dir`, `CLAUDE_CONFIG_DIR`. `--bare` skips auto-discovery and makes Runs reproducible [1][5][9] | `OPENCODE_CONFIG`, `OPENCODE_CONFIG_DIR`, `OPENCODE_CONFIG_CONTENT` (inline JSON, high precedence), `OPENCODE_DISABLE_PROJECT_CONFIG`, `OPENCODE_PURE`, `OPENCODE_DISABLE_CLAUDE_CODE*` [3][12][15] |
| Exit / result signal | Exit 0 on success, non-zero on failure, 143 on SIGTERM. `result.subtype` is `success`, `error_max_turns`, `error_during_execution`, `error_max_budget_usd`, or `error_max_structured_output_retries`, and `is_error` / `stop_reason` give more detail. Failures inside the Run are printed as the result on stdout [1][2] | `process.exitCode` is 1 on any error, a rejected permission, or a cancelled question, and 130 on user interrupt. In JSON mode errors appear as `{"type":"error","error":{type,message}}` [8] |

## What a common Adapter contract can rely on

1. **Start:** a prompt, a working directory, a model, and a session ID. Resuming by an ID the Adapter has stored works in both (`--resume` / `--session`). Only Claude Code lets the caller pick a new session's ID upfront, with `--session-id`. For opencode, read `sessionID` from the first event.
2. **Events:** NDJSON on stdout, normalised into a common set: text/message, reasoning, tool call (name + input), tool result, step boundary, error, and final result. The Claude Code `assistant` / `user` content blocks and the opencode `text` / `tool_use` / `step_*` events both map onto these.
3. **Usage:** cost (USD) and tokens are both available. Claude Code reports cumulative totals, while opencode reports per step, so the Adapter must add them up. Treat both as estimates.
4. **Config injection:** write files into the container before start (skills under `.claude/skills/`, which **both** read; rules in `AGENTS.md` / `CLAUDE.md`; MCP JSON) and pass env vars and flags. Prefer reproducible modes: `--bare` plus explicit flags for Claude Code, and `OPENCODE_CONFIG_CONTENT` / `OPENCODE_DISABLE_PROJECT_CONFIG` for opencode.
5. **Policy:** express permissions as allow/ask/deny with tool and command patterns. Both Harnesses support this natively, so the Adapter only translates syntax.
6. **Termination:** exit code (0 means success), plus a final result or error event, plus interrupt by signal or API.
7. **Credentials:** API keys as env vars work for both. Subscription OAuth (`CLAUDE_CODE_OAUTH_TOKEN`) is Claude Code only.

## Notable gaps and risks

- **Approval gates are asymmetric.** Claude Code can stop the Run and release the container while a request waits in the Inbox (the `defer` round trip). opencode needs `opencode serve` kept alive for the whole wait, unless the Adapter does one of the following:
  - (a) denies the action and re-raises the step after approval;
  - (b) sets the gated command to `deny` and lets one-loop perform the gated action itself (for example, one-loop runs `git push` after the person approves).
  
  Option (b) is the Harness-independent design and may be the cleanest fit for the contract.
- **`defer` has limits:** it only works when Claude makes a single tool call in the turn (with parallel calls it is ignored and the normal flow applies), it needs `-p`, and it needs a permission host for `AskUserQuestion`.
- **Default permission behaviour in `-p` changed in v2.1.302** (Manual mode). Pin Harness versions in the container image and feature-detect through the `system/init` `capabilities` field.
- **opencode has no built-in turn or budget limit,** so the Adapter must enforce stop rules itself, for example by aborting via the server.
- **The opencode JSON event schema is documented only in source** (`packages/cli/src/run/noninteractive.ts`), and the repo moved from `sst/opencode` to `anomalyco/opencode`. Expect churn. Pin the version and keep a contract test.
- **Untrusted repo config runs under `claude -p` without `--bare`:** project hooks and `.mcp.json` run with no trust prompt [1]. Use `--bare`, or control the settings sources.
- **opencode cannot use Claude subscriptions.** It needs API keys or other providers.

## Sources

1. Claude Code, "Run Claude Code programmatically" — https://code.claude.com/docs/en/headless
2. Claude Agent SDK TypeScript reference (`SDKResultMessage`) — https://code.claude.com/docs/en/agent-sdk/typescript
3. opencode CLI docs — https://opencode.ai/docs/cli/
4. opencode server docs — https://opencode.ai/docs/server/
5. Claude Code CLI reference — https://code.claude.com/docs/en/cli-reference
6. opencode permissions docs — https://opencode.ai/docs/permissions/
7. Claude Code hooks ("Defer a tool call for later", `PermissionRequest`) — https://code.claude.com/docs/en/hooks ; Agent SDK "Handle approvals and user input" — https://code.claude.com/docs/en/agent-sdk/user-input
8. opencode source, `packages/cli/src/run/noninteractive.ts` and `run.ts` (branch `dev`) — https://github.com/anomalyco/opencode/tree/dev/packages/cli/src/run
9. Claude Code authentication — https://code.claude.com/docs/en/authentication
10. models.dev provider registry (`env` per provider) — https://models.dev/api.json
11. opencode providers docs — https://opencode.ai/docs/providers/
12. opencode rules docs — https://opencode.ai/docs/rules/
13. opencode skills docs — https://opencode.ai/docs/skills/
14. opencode MCP servers docs — https://opencode.ai/docs/mcp-servers/
15. opencode config docs — https://opencode.ai/docs/config/
