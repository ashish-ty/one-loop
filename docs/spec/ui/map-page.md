# Map page

Sources: [Map UI](https://github.com/ashish-ty/one-loop/issues/22) (C's Graph), [Grilling and Maps](https://github.com/ashish-ty/one-loop/issues/9), [Raise wizard](https://github.com/ashish-ty/one-loop/issues/28) (charting: the Proposed Map stage), [ADR 0006](../../adr/0006-maps-live-inside-one-loop.md). Behaviour is in [Agents](../agents.md#maps).

## The graph

- **Header:** the Map's title, state, owner, and a link to the Conversation that proposed it.
- The Map is drawn as its **blocking graph**, left to right into a **Destination** node. Each Ticket is a node placed by how deep its blockers go, showing its type tag, the claimer's avatar, and, for a Research Ticket, its Run's state.
- **Node styles:** frontier nodes outlined in blue, blocked ones greyed, resolved ones green.
- **Edges:** orange while the blocker is open, green once closed. Tickets nothing depends on lead to the Destination with a dashed line.
- **Not yet specified** patches are dashed fog clouds beside the Destination. **Raised Runs** are nodes past it.
- Live: claims, Research Run states and resolutions update over SSE.

## The details panel

A collapsible right panel shows the selected Ticket or the Destination. **Hide** gives the graph the full width; **Details** (naming the selected Ticket) or clicking any node reopens it.

- **Destination panel:** the Destination text, Decisions so far (gists linking to their Tickets), Out of scope, and the Briefs.
- **Unclaimed frontier Ticket:** **Claim**.
  - **Grilling:** claiming starts a Grilling session in the panel, given the Map's Destination and Decisions so far.
  - **Research:** claiming raises a Research Starter Loop Run, shows its live log, then its findings.
  - **Task:** claiming gives a checklist plus a box for facts later Tickets need.
- **Blocked Ticket:** says which Tickets it waits on, and can't be claimed.
- **Any open, unclaimed Ticket:** **Rule out of scope**, with a reason.
- **Claimed by someone else:** shows who holds it, read-only.
- **Claimer:** **Release claim**, which ends the session or drops the Run.

## Resolving

Every type ends in the same **Resolution card**: the answer, a one-line gist for Decisions so far, what resolving will unblock, and the **Map changes** Grilling proposes, each with its own checkbox:

- add a new Ticket (with its type and blockers), which clears the matching fog patch;
- rule something out of scope.

The claimer ticks or unticks each, then **Resolve & close**. Only the claimer resolves, for every type, Research included.

## End of a Map

Once every Ticket is closed, the Destination panel offers **Draft Briefs**. The Briefs are stacked cards, as in the wizard's Review stage, each listing the Tickets its decisions came from, with **Edit**, **Discard** and **Approve & raise**, plus **Raise all pending**. When no Brief is pending, the Map closes, and its Runs link back to it.

## Maps list

Every Member's Maps, filterable to yours, with Destination, open and ready Ticket counts, and state. **New Map** starts one directly (title and Destination), without the wizard.
