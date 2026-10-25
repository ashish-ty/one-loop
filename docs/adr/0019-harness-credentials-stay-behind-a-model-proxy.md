# Harness credentials stay behind a model proxy in the app

A Run's Harness never holds a real model credential. Its base URL points at a model proxy in the `app` (reached at host-gateway like the Run gateway), and its "API key" is a short-lived per-Run proxy token. The app adds the Admin-set Harness credential and forwards the stream. A token is issued on each container start, revoked when the container stops, pauses or is cancelled, scoped to that Run's credential and models, and refused once a cost Stop rule trips. We chose this because anything in the container's env can be read and printed by the agent's own commands, and an Instance-wide key leaked that way outlives the Run. Both Harnesses support a custom base URL (Claude Code through `ANTHROPIC_BASE_URL`, opencode through `provider.<id>.options.baseURL`). The cost is that every model request flows through the one Node app.

## Considered Options

- **Real key in the Harness env:** simplest, but any command the agent runs can read the Instance-wide key.
- **Claude subscription OAuth token:** dropped. Anthropic's Agent SDK terms don't allow third-party products to offer claude.ai login, and Claude Code only sends the subscription headers when it believes it is logged in. Admins configure an API key or a custom endpoint (their own LLM gateway, Bedrock or Vertex) instead.

## Consequences

- The proxy is a hard budget stop that doesn't depend on what the Harness reports.
- The proxy must forward `anthropic-beta` and streaming responses verbatim.
