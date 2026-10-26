# The Inbox carries Catalog requests to Builders

When Grilling on the Raise screen drafts a new Loop that needs an Environment deploy, a Contributor can only save it as a Personal Loop, and Personal Loops can never be on an Environment's allow list (ADR 0013). Saving it raises a **Catalog request**: a new kind of Inbox item that goes to every Builder and Admin. The first to act resolves it, either by publishing the Loop to the Catalog (with edits) or by turning it down with a note. Until then, the Brief waits in its Conversation as "Waiting for Catalog". On publication it re-pins to the Catalog version and the Member can raise it. An unanswered request lapses after 7 days, which counts as a turn-down. This widens the Inbox from "items from the Runs you own" to "items that need you". ADR 0012 still holds: every item of a Run goes to its Owner alone.

## Considered Options

- **A Requests tab on the Loops screen, outside the Inbox:** keeps the Inbox for Runs only, but Builders would have a second place to watch, with no notification beyond a badge.
- **Raise now on the Personal Loop and let the deploy step pause the Run:** reuses Run machinery, but every such Run pauses on purpose and waits in its Owner's Inbox for something only a Builder can do.
- **Never draft a deploy step into a Loop the Member can only save as Personal:** simplest, but it leaves Contributors no path to a deploying Loop short of asking a Builder outside one-loop.

## Consequences

- The Inbox has two item kinds: Run items (Owner only, ADR 0012) and Catalog requests (any Builder or Admin, first to act wins). Catalog requests never pause, un-pause, or answer for a Run.
- A Brief can be pending on a Loop that isn't raisable yet. The Member may still change its Loop or discard it.
- The requester sees the outcome on the Brief card and as an Inbox entry about what happened.
