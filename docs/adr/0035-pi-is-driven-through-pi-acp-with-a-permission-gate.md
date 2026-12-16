# Pi is driven through pi-acp, with a gate extension that asks the runner about every tool call

Pi (`@earendil-works/pi-coding-agent`, pinned at 1.5.2) is a third Harness. It speaks no ACP itself, so it is reached through the community adapter `pi-acp` (pinned at 0.0.36), which starts one `pi --mode rpc` per session. That keeps Pi a thin profile of the one ACP Adapter (ADR 0004) and not an Adapter of its own. Two of Pi's choices need more than a profile. Pi asks no one before a tool runs, and one-loop enforces a step's tools rule by answering ACP permission requests (Gated-action commands denied, Judges and Grilling read-only). So one-loop loads its own Pi extension, a `tool_call` hook that calls `ctx.ui.confirm` for every tool except one-loop's own MCP tools. pi-acp turns that dialog into `session/request_permission`, and the runner reads the tool call back out of the dialog and decides it with the same rule as every other Harness. A refusal blocks the call, and a dialog without the gate's marker is refused. Second, the runner can't write into the agent's home. So a root-owned wrapper in `run-base`, `/opt/one-loop/pi/pi-one-loop`, which pi-acp runs in place of `pi`, rewrites Pi's `models.json`, `settings.json` and `mcp.json` from its environment on every start. It then runs Pi with `--no-approve` and `--no-extensions`, loading only `builtin:mcp` and the gate, and leaving out `codemode` and `tool_search`.

## Considered Options

- **Native Adapter over Pi's RPC mode:** no third-party bridge, but a second Adapter to keep, which ADR 0004 allows only where ACP can't do the job, and it can here.
- **Restrict Pi's tools per step with `--tools` instead of a gate:** no dialog round trip, but a tools rule is globs over shell commands, not tool names. `--tools` can't deny `git push` while allowing `git status`, and the tools rule is per turn while the flag is per process.
- **Write Pi's config through the profile's `files`:** no wrapper, but the runner (uid 1001) can't write the agent's home, and a wrapper in the agent's home could be changed by the agent between sessions.

## Consequences

- Repo config: project trust is `never` and `--no-approve`, so a checkout's `.pi/settings.json`, `.pi/mcp.json` and `.pi/extensions` never load (ADR 0021). AGENTS.md and CLAUDE.md load as context files. A checkout's `.agents/skills` and `.pi/skills` are passed back with `--skill`, since trust would otherwise drop them.
- one-loop's MCP server is set to `direct` exposure: Pi's default, `codemode`, never declares MCP tools to the model. Pi re-lists tools on `tools/list_changed`, so the runner waits for the re-list before a turn, as it does for opencode.
- Pi has no web tools, so its capability matrix has no `web_tools`, and a step that needs them is refused before spend.
- Models come from Pi's own catalog, named `provider/id` like opencode's, with a bare id meaning Anthropic's. one-loop adds no prices, so Pi's cost estimate stays correct where the proxy can't meter (ADR 0033). A model Pi doesn't list fails at session start.
- The gate's refusal reason is generic, because `confirm` returns only yes or no. The runner's own reason is still recorded in the step's events.
- Pi has no budget cap. Cost Stop rules rest on summed `usage_update` cost plus cancel, and the proxy refusing the token.
- A pi-acp or Pi bump is its own PR and must pass the conformance suite, like any Harness bump.
