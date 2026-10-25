# The lead agent behind chat is Grilling, and every piece of work is a Run

one-loop has no separate "lead agent" like the reference product's Engineer. Chat is the Raise screen, and the agent behind it is the same read-only Grilling session used everywhere else. It can choose the Loop, split one request into several Briefs, or propose a Map, but it never edits code, holds credentials, or performs Gated actions. Work it can't sharpen into a Brief for an existing Loop goes to a one-step Starter Loop ("Do a task"). That way even a single-agent task is a Run, with an Owner, a Proof, Stop rules, and the Inbox. The agent takes a turn only when the Member writes; Run events update the chat but never wake it. A Member changes a running Run's direction with a Steering note, which is a control on the Run itself and not something the agent relays.

## Considered Options

- **Long-lived worker session that does small work itself and delegates the rest:** closest to Engineer, but work done in chat would skip Proof, Stop rules, and the Inbox, and the session would need write access and push credentials.
- **A special built-in "lead" Loop:** reuses Run machinery, but a Loop is a straight line of steps (ADR 0001) and an open-ended conversation doesn't fit one.
- **Agent reacts to Run events (summarise, propose Retry):** more autonomous, but every event costs a turn and competes with the Inbox as the thing that asks the Member for something.
- **Chat routes steering to Runs:** friendlier, but it puts an agent between the Owner and their Run (against ADR 0012), and webhook-raised Runs would need another path.

## Consequences

- A **Conversation** is a stored record, and Raise chats, Map Grilling Tickets, and the Loop builder all use it. Retention is bounded by two admin-set limits, a count per Member and an idle age, whichever is hit first. A Conversation with an open Run or Map is never deleted, and Briefs live on their Runs, not the Conversation.
- Several Briefs from one Conversation are approved one at a time, with no ordering between them. Ordered work belongs to a Loop's steps, a hand-off, or a Map.
- Steering notes go from the Owner to the Harness exactly as written, at the next turn. **Interrupt** cancels the current turn and re-prompts the same step, dropping that turn's Proposals. A note sent while the Run is waiting in the Run queue or paused waits for its next turn and never answers an Inbox item.
- Conversations have no spend cap in v1. Runs keep their Stop rules.
