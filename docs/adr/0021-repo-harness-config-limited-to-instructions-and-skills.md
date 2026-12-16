# Repo Harness config is limited to instructions and skills

From a checkout, one-loop loads only instruction files (CLAUDE.md, AGENTS.md) and skills. It never honours repo-level hooks, permission rules, MCP servers or opencode plugins. The agent can edit these files in its own checkout, and the next session would then load them, so honouring them would let the agent rewrite its own tools rule or run code next to the runner. Trusting the repository (ADR 0009) is not trusting the agent. For Claude Code, one-loop's rules live in the image's managed settings (`allowManagedHooksOnly`, `allowManagedPermissionRulesOnly`, `strictPluginOnlyCustomization`) and an empty `managed-mcp.json`, which outrank any project file. For opencode, project config is turned off (`OPENCODE_DISABLE_PROJECT_CONFIG`) under a managed config, and the runner passes AGENTS.md back in by absolute path, because that flag drops it too.

## Considered Options

- **Honour repo config from the base commit only:** more compatible, but repo hooks and plugins would still run arbitrary code beside the Harness.
- **Ignore everything, including instructions:** safest, but agents lose the repo's conventions.

## Consequences

- Repos that rely on their own MCP servers lose them in v1.
- The conformance suite must check, against each pinned Harness version, that a planted hook, permission rule, MCP server or plugin in the checkout has no effect.

## Implementation note (build)

An empty `managed-mcp.json` makes Claude Code refuse every dynamically configured MCP server, one-loop's own tools included ("You cannot dynamically configure MCP servers when an enterprise MCP config is present"). The same intent is met with managed settings instead: `allowedMcpServers` names only `one-loop`, and `enableAllProjectMcpServers` is false, so a checkout's `.mcp.json` servers never load.

`strictPluginOnlyCustomization` also stops a checkout's skills loading, which this ADR keeps, so it isn't set. Checkout plugins are stopped instead by `strictKnownMarketplaces: []`, so no marketplace a repo names can be added. The conformance suite plants a hook, a permission rule, an MCP server and a plugin, and checks each has no effect.

**opencode (1.19.0, and 1.18.35):** `OPENCODE_DISABLE_PROJECT_CONFIG` keeps a checkout's `opencode.json` permission rules and MCP servers out, but **not its plugins**: files in `.opencode/plugin/` and plugins named in `opencode.json` load on the first prompt. No pinnable version honours the flag for plugins, and the runner can't hide files the agent owns. The residual risk is that a repository's own plugin runs in the Harness process and could approve tool calls in-process, bypassing the step's tools rule for opencode Runs. Gated actions still can't happen, since no push credential or deploy path is ever in the container (ADR 0020), and v1 trusts the repositories it runs (ADR 0009). The conformance suite asserts this exact behaviour, so an upstream fix flips the test. Open question for the owner: accept this for opencode, or keep opencode off until upstream fixes it.

opencode also starts MCP servers only from its own config in ACP mode, and caches their tool list. The runner gives it a stdio bridge to one-loop's MCP server, which sends `tools/list_changed` when a turn's tools change.

**Pi (1.5.2):** project trust is `never` and Pi runs with `--no-approve` and `--no-extensions`, so a checkout's `.pi` settings, MCP servers and extensions never load, and its skills come back by path ([ADR 0035](0035-pi-is-driven-through-pi-acp-with-a-permission-gate.md)).
