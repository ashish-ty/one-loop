# Harnesses are driven through one ACP Adapter, hosted by a runner inside each Run container

one-loop defines its own Adapter contract (start a session, prompt a turn, stream events, cancel, resume, and a declared capability matrix). In v1 it is met by a single generic ACP Adapter. Claude Code (through claude-agent-acp) and opencode (through `opencode acp`) are thin profiles of that Adapter, not separate Adapters. The Adapter runs inside a small one-loop runner baked into every Run image. The runner spawns the Harness over stdio and dials out to a Run gateway with a per-Run token, so neither the control plane nor the root-equivalent launcher relays Harness streams. Both Harnesses report cumulative cost through ACP's stable `usage_update`, which is enough for one-loop to enforce budgets itself. Step output and Gated actions go through the runner's own MCP tools (`submit_output`, one Proposal tool per declared Gated action), because neither Harness returns schema output over ACP.

## Considered Options

- **Native Adapter per Harness** (Agent SDK / stream-json for Claude, `opencode run`/`serve`): this gives Claude's native budget cap and `structured_output`, but it means two Adapters in v1 and a full Adapter for every future Harness.
- **Adapter in the control plane, stdio relayed by the launcher:** nothing extra in the image, but the launcher grows into a stream relay.
- **Control plane joins each Run's network:** this breaks Run isolation.

## Consequences

- Session resume is a required capability. Passes, Inbox pauses and bigger-budget resumes all depend on it, and the conformance suite checks it.
- A new Harness is an in-tree profile that passes the conformance suite against a pinned Harness version. There's no runtime plugin loading in v1, and a native Adapter is allowed only where ACP can't do the job.
- The runner ↔ gateway protocol belongs to the system architecture.
