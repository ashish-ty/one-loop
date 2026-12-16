# Draft actions let a Member act on a Grilling draft from chat, and Grilling stays read-only

A Member who grilled a Loop design in a Conversation had no way to keep the result. The Conversation page showed a `loop_draft` as read-only YAML, and only the Raise wizard had Save buttons, through its own `save-loop` endpoint. Typing "add this to my Loops" did nothing, because Grilling can't create anything (ADR 0015). Now one-loop offers **Draft actions** on Grilling's drafts. A Draft action is an operation one-loop carries out itself, and only after the Member clicks it. one-loop decides which Draft actions a draft gets from a server-side registry keyed by the reply's kind. Grilling never names them. In v1 only `loop_draft` has Draft actions: **Save as personal Loop**, **Publish to catalog** (Builders only) and **Open in builder** (the Loop builder, prefilled). The Conversation page and the Raise wizard both show the same card and call one endpoint, `POST /api/conversations/:id/messages/:messageId/actions/:action`.

## Considered Options

- **Give Grilling a tool that creates the Loop:** fewest clicks, but chat would then change shared configuration without anyone saying yes, against ADR 0015.
- **Let Grilling list the actions in an `actions` field of `submit_output`:** more flexible, but it adds another typed field that weaker models get wrong (see the ADR 0034 addendum), and the server would have to check every action anyway.
- **A purpose-built "Add to Loops" button:** fastest to build, but the next action would need its own plumbing.
- **Spot phrases like "save this loop" in the Member's message:** saves a turn, but phrase matching is brittle. Instead, Grilling's skill tells it to answer such a request by sending the latest `loop_draft` again, so a fresh card appears under the request.

## Consequences

- Only the newest valid draft in a Conversation has live Draft actions. Older drafts show as superseded. A draft that fails validation lists its errors and offers **Ask Grilling to fix**.
- When the Member confirms, one-loop checks the draft and the Member's permissions again before carrying out the action.
- Once a Conversation has saved a Loop, a later draft's card asks each time: **Update ‹Loop›**, which adds a Loop version, or **Save as new**.
- After an action runs, the card shows its result with a link ("Saved as ‹Loop› v2 · Open"), and a system message records it in the Conversation, so Grilling sees it on its next turn.
- The Loop builder's Grilling pane keeps filling the form with each draft and shows no card. A screen never has two Save buttons.
- `save-loop` becomes an alias of the Draft action endpoint, or is removed.
- A Grilling turn that ends without calling `submit_output` is now treated as a bad reply. It is sent back to Grilling once, as the ADR 0034 addendum already does for a reply missing its data. If it still fails, the Conversation gets a visible error note. Before this change such a turn was saved silently as plain text, so its draft was lost.
- Adding another Draft action means adding a registry entry and its handler. The card, the endpoint and the outcome message need no change.
