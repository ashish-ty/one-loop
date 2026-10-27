# UI

The SPA's screens. Each page says what the screen holds and what it does, and links the prototype that settled it. The prototypes are throwaway HTML on never-merged branches: use them for layout and feel, and this spec for behaviour. Copy uses glossary terms.

| Screen | Page | Prototype |
| --- | --- | --- |
| Shell, nav and **My work** (home) | this page | [`prototype/home-nav`](https://github.com/ashish-ty/one-loop/tree/prototype/home-nav/docs/prototypes/home-nav-prototype) `?variant=A` |
| **Raise wizard** | [raise-wizard.md](raise-wizard.md) | [`prototype/run-flow`](https://github.com/ashish-ty/one-loop/tree/prototype/run-flow/docs/prototypes/run-flow-prototype) `?variant=C` (raise only) |
| **Run page** and **Inbox** | [run-and-inbox.md](run-and-inbox.md) | [`prototype/run-flow`](https://github.com/ashish-ty/one-loop/tree/prototype/run-flow/docs/prototypes/run-flow-prototype) `?variant=B` |
| **Loop builder** | [loop-builder.md](loop-builder.md) | [`prototype/loop-builder`](https://github.com/ashish-ty/one-loop/tree/prototype/loop-builder/docs/prototypes/loop-builder-prototype) `?variant=C` |
| **Workspace editor** | [workspace-editor.md](workspace-editor.md) | none: takes the Loop builder's layout |
| **Map page** | [map-page.md](map-page.md) | [`prototype/map-ui`](https://github.com/ashish-ty/one-loop/tree/prototype/map-ui/docs/prototypes/map-prototype) `?variant=C` |
| Lists, Environments, Repositories and **Admin** | [lists-and-admin.md](lists-and-admin.md) | none: forms and tables over decided records |

## Shell and navigation

Source: [home page and navigation](https://github.com/ashish-ty/one-loop/issues/27).

A **left rail** on every screen:

1. **＋ Raise**, always visible at the top, opens the Raise wizard.
2. **My work** (home).
3. **Inbox**, with a red badge counting Needs-you items only.
4. **Runs**, **Conversations**, **Maps**: each with a quiet count of your own live or open items.
5. **Loops**, **Environments**.
6. **Workspaces**, for Builders and Admins.
7. **Admin**, for Admins.

Admins also see a banner across the top while an alert is open (pause-all on, disk watermark, backup stale, preflight warning), linking to the status page.

## My work (home)

One list of everything **you** own, ordered by what it needs from you, not grouped by type:

1. **Needs you:** your open Needs-you Inbox items, answerable in place with their first options, plus a link into the Inbox. Builders and Admins also see Catalog requests here.
2. **Running:** your Queued, Starting and Running Runs, and Runs paused for an Environment, each with its Loop, current step and Pass, state and cost. Runs paused for the Inbox appear only under Needs you.
3. **Pick up where you left off:** your unfinished Conversations (Drafts) and the Maps you own, with how many Tickets are ready.
4. **Finished lately:** your recent Done, Failed and Cancelled Runs.

A footer points to **Runs** for everyone else's work. A **new Member** sees one "Raise your first Run" box and the Starter Loops as starting points.

Rows update live over SSE.
