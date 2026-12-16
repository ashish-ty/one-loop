# Agents: the Adapter, Grilling and Maps

Sources: [headless Harnesses](https://github.com/ashish-ty/one-loop/issues/4), [prior art](https://github.com/ashish-ty/one-loop/issues/7), [Adapter contract](https://github.com/ashish-ty/one-loop/issues/10), [Grilling and Maps](https://github.com/ashish-ty/one-loop/issues/9), [lead agent](https://github.com/ashish-ty/one-loop/issues/15), [Raise wizard](https://github.com/ashish-ty/one-loop/issues/28), [Map UI](https://github.com/ashish-ty/one-loop/issues/22), ADRs [0004](../adr/0004-one-acp-adapter-in-a-run-runner.md), [0005](../adr/0005-repeating-run-shares-one-session.md), [0006](../adr/0006-maps-live-inside-one-loop.md), [0015](../adr/0015-the-lead-agent-is-grilling.md), [0021](../adr/0021-repo-harness-config-limited-to-instructions-and-skills.md), [0027](../adr/0027-a-judge-is-a-fresh-session-in-the-run-container.md).

## The Adapter contract

one-loop's own TypeScript interface, in `packages/adapter-acp`:

```ts
interface Adapter {
  capabilities: CapabilityMatrix;            // declared per profile
  startSession(opts: SessionOpts): Promise<SessionId>;  // cwd, model, tools rule, MCP tools, skills, instructions
  resumeSession(id: SessionId): Promise<void>;          // required capability
  prompt(id: SessionId, turn: TurnInput): AsyncIterable<AdapterEvent>; // ends at end of turn
  cancel(id: SessionId): Promise<void>;                 // session/cancel
}
```

- **One generic ACP Adapter** (`@agentclientprotocol/sdk`) serves every Harness. Each Harness is a thin **profile**: launch command, auth env, injected config, capability matrix, `_meta` quirks.
  - **Claude Code** through `claude-agent-acp`. Gets `maxBudgetUsd` through `_meta` as a backstop, for Claude models only (ADR 0033).
  - **opencode** through `opencode acp`.
  - **Pi** through `pi-acp`, which starts `pi --mode rpc` through one-loop's root-owned wrapper. Pi asks before no tool call, so a one-loop extension asks for it through an ACP permission request ([ADR 0035](../adr/0035-pi-is-driven-through-pi-acp-with-a-permission-gate.md)).
  - **fake** (test-only image): plays a script ([testing](testing.md)).
- The Adapter runs **inside the runner**, in the Run container. Neither the app nor the launcher relays Harness streams.
- **Output** comes only through the runner's MCP `submit_output` tool, typed from the step's schema. **Gated actions** come only through one typed Proposal tool per declared action; a call records the Proposal and returns at once.
- **Tools rule:** allow and deny globs over tools and shell commands, written into each Harness's native permission config. The runner answers every ACP `session/request_permission` from the rule and never asks a person. Gated-action commands (`git push`, `gh`/`glab` PR commands, deploy CLIs) are always denied. Web fetch and search tools follow "web access" and the Instance switch ([ADR 0028](../adr/0028-run-containers-have-open-egress.md)).
- **Events:** ACP `session/update` payloads (messages, thoughts, tool calls, plans, `usage_update`) are stored as they arrive, plus one-loop events (step started and ended, Proof result, Proposal recorded, paused and resumed, Stop rule hit, Steering note delivered). Live activity renders ACP update kinds directly.
- **Cost:** every Harness reports cumulative cost through ACP `usage_update`. Where the provider reports its own charge (OpenRouter's `usage.cost`), the model proxy meters it and that outranks the Harness's estimate ([ADR 0033](../adr/0033-the-model-proxy-meters-the-providers-own-charge.md)). one-loop enforces the cost Stop rule from the cost of record, plus `session/cancel`. The model proxy refuses the token once the rule trips.
- **Pauses:** a pause ends the turn and resumes later; nothing is live while paused. A cost Stop rule saves the session so a bigger budget can resume it.
- **Missing capabilities:** emulate where possible (schema output via `submit_output`, budget via summed cost plus cancel, questions via `ask_member` plus end-and-resume). A step that needs one that can't be emulated is refused in the builder and at Run start, before spend.
- **Repo config:** only CLAUDE.md, AGENTS.md and skills load from a checkout. Claude Code runs under managed settings (`allowManagedHooksOnly`, `allowManagedPermissionRulesOnly`, `strictPluginOnlyCustomization`) and an empty `managed-mcp.json`. opencode runs with `OPENCODE_DISABLE_PROJECT_CONFIG` under a managed `/etc/opencode` config, and the runner passes AGENTS.md back through `instructions` by absolute path ([ADR 0021](../adr/0021-repo-harness-config-limited-to-instructions-and-skills.md)). Pi runs with project trust off and no discovered extensions, and its wrapper passes a checkout's skills back with `--skill` ([ADR 0035](../adr/0035-pi-is-driven-through-pi-acp-with-a-permission-gate.md)). Verify the opencode path against the pinned version.
- **Adding a Harness:** an in-tree profile that passes the conformance suite against a pinned version baked into `run-base`. No runtime plugin loading.

## Sessions in a Run

- A step outside a repeating run gets its own session. A repeating run shares **one** session across its steps and Passes; each new Pass resumes it with the failed Proof's feedback. Context limits are left to the Harness's own compaction.
- The **Setup repair** turn gets its own session.
- A **Judge** gets a fresh, read-only session each time it runs, on the step's Harness and model unless the step names a Judge model. It has no Gated actions and no `ask_member`, sees the Brief, the output, the criteria and the step's diff, and returns `{verdict, reasons}` through `submit_output`. The runner checks the checkout is unchanged after the Judge's turn and fails the Proof with an error if it isn't ([ADR 0027](../adr/0027-a-judge-is-a-fresh-session-in-the-run-container.md)).

## Grilling

**There is no separate lead agent.** Chat is Grilling: a read-only Harness session that plans and raises but never edits code, holds git credentials, or performs Gated actions ([ADR 0015](../adr/0015-the-lead-agent-is-grilling.md)).

- **Where it runs:** a Grilling container, through the same launcher and template, drawing from the Grilling slice of capacity at a small fixed size. The target repos are checked out **read-only**. It gets its own model proxy token. Once its Conversation picks a Workspace, it also gets that Workspace's Run secrets (never Setup secrets), and choosing a Workspace mid-chat restarts the session with them.
- **Instructions:** built-in skill files shipped with one-loop, injected in each Harness's native way. Admins can't edit them in v1.
- **Replies** are structured, one of: *question* (with suggested answers), *Brief update*, *Loop draft*, *Workspace draft*, *Map proposal*, or *Map change* (inside a Ticket). The agent takes a turn only when the Member writes; Run events never wake it.
- **Harness, model and cap:** the Admin sets the Instance's Grilling Harness and model, and a cost and time cap per session. A Loop may override the Harness. At the cap the Member may **Keep going** once per session; a second cap ends Grilling with the draft kept.
- **Idle:** after an idle timeout the container stops. Reopening the Conversation resumes from stored state, using the Harness's own resume.
- **Where Grilling appears:** the Raise wizard, the Loop builder, the Workspace editor, and Grilling Tickets on a Map. Each is a **Conversation**.

## Conversations

- One Member's saved Grilling chat: transcript, Briefs, and links to the Runs and Map it raised. It can be reopened to continue.
- **Retention:** two admin limits, 50 per Member and 90 days idle; whichever is hit first deletes the oldest idle Conversation. One with an open Run or Map is never deleted. Briefs live on their Runs.
- **No spend cap** on Conversations as a whole in v1; each Grilling session has its cap.
- **Drafts** is a filter of Conversations with pending Briefs or unfinished Grilling.

## Briefs

The request restated, the Loop's typed inputs filled, and the decisions and assumptions made, with a link to the transcript. The Member reviews and edits it, then approves it, which raises the Run. Every step sees the text and decisions; the transcript isn't fed to agents. Several Briefs from one Conversation are approved one at a time, with no ordering between them.

## Maps

- **Records:** a Map and its Tickets are one-loop's own, never git-host issues ([ADR 0006](../adr/0006-maps-live-inside-one-loop.md)). A Map has a Destination, Decisions so far (the resolved Tickets' gists), Not yet specified patches, and Out of scope entries.
- **Starting one:** Grilling may propose a Map when a request is too big or unclear for one Run, and the Member decides. A Member can also start one directly. The Member who starts it owns it.
- **Tickets:** types **Grilling** (HITL), **Research** (an AFK Run of the Research Starter Loop), and **Task** (a manual checklist). Blocking edges decide the **frontier**: open, unblocked, unclaimed Tickets.
- **Claims:** any Member may claim a frontier Ticket. **Only the claimer resolves it**, for every type. A claimer can release a claim, which ends the session or drops the Run.
- **Working a Ticket:** Grilling Tickets start a Conversation given the Map's Destination and Decisions so far. Research Tickets raise a Research Run whose findings attach to the Ticket. Task Tickets give a checklist and a box for facts later Tickets need.
- **Resolution:** the answer, a one-line gist for Decisions so far, and the Map changes Grilling proposes (new Tickets that clear a fog patch, out-of-scope rulings), each ticked or unticked by the claimer. Any open, unclaimed Ticket can be ruled out of scope with a reason.
- **End:** once every Ticket is closed, **Draft Briefs** makes one Brief per piece of work, each listing the Tickets its decisions came from. When no Brief is pending, the Map closes, and its Runs link back to it.
