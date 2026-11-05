# Grilling asks a batch of questions per turn, and a request's Brief sharpens as they are answered

Grilling used to ask one question per turn, with a few suggested answers. A request took many round trips to become sharp, and the Member could not see the Brief taking shape until Grilling stopped asking. Now a `question` reply carries up to four questions in `data.questions`: every question Grilling can ask now without guessing at an answer it hasn't heard. Each has a short header, two to four options with a line on what each implies, and the option Grilling would pick. The web app shows the batch as a card docked where the message box was, one question at a time, and sends every answer back as one message: a line per question, `<header>: <answer>` or `skipped`. When Grilling is grilling a request to raise, a question may also carry `data.brief`, in the `brief_update` shape and needing answers unless it says otherwise. The app files it as the pending Brief. The chat fills the screen, and a "Brief · N decisions" button in its header opens the Brief, read-only, in a drawer. A panel always beside the chat was tried first and dropped: it squeezed the conversation.

## Considered Options

- **Keep one question per turn and only restyle the chat:** no prompt or reply-format change, but each answer still costs a full Grilling turn.
- **Always ask exactly three or four:** fastest on paper, but Grilling would pad the batch or guess at questions that depend on answers it hasn't heard.
- **Send each answer as it is given:** simpler state, but every answer is a turn again, which defeats the batch.
- **Let question turns in the Loop builder, Workspace editor and Map Tickets carry their drafts too:** there a draft is a proposal the Member accepts or turns down, so re-proposing a half-finished one with every batch would interrupt the questions. Only Briefs, which stay read-only until Review, ride along.

## Consequences

- Every surface that shows Grilling (Raise, Conversations, and through `GrillingPanel` the Loop builder, Workspace editor and Map Tickets) shows the card. The message box returns once the Member answers, or when they choose to type a reply instead.
- Questions in the old format (`suggestions` only) still show as chips above the message box, so existing transcripts read as before.
- The app checks the batch: at most four questions, each with at least one option. A pick past the options is dropped. A malformed batch falls back to Grilling's text and says what was wrong, like any other bad reply.
- A Brief carried on a question in a Loop builder, Workspace editor or Ticket Conversation is ignored.

## Addendum: the questions are their own typed field of submit_output

Writing the batch as a string of JSON in `data` worked for Claude, but weaker models (DeepSeek v4 Flash, through OpenRouter) wrote the questions as prose or sent a kind without its data, so the card never showed. Now the questions are their own `questions` field of `submit_output`, of the Grilling-only output type `question[]`. Its JSON Schema spells out every part of a question, as an ask-the-user tool's does. The runner checks it inside the tool call, so a bad batch is refused while the model can still fix it. `data.questions` is still read, and the typed field wins when both are given. A reply that still comes back without the data its kind needs is sent back to Grilling once, in the same session, before its text is shown. Changing the field's type means rebuilding run-base, whose runner builds the tool's schema.
