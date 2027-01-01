<img src="brand/nori-fold-mark-48.png" alt="Nori Fold mark" width="48" height="48" align="right" />

# tickumami

A task manager built my way, wrapped in **Nori Fold**: deep green, warm cream and a tick cut into
the nori. Reusable marks, app icons, the mascot and the generator live in [`brand/`](brand/).

## Clean-room rules

tickumami solves the same problem as existing task apps, Todoist included, and is written from scratch.

- **Requirements come from needs.** Describe what a user wants to do, in our own words.
- **Nothing of theirs comes in.** No code, decompiled output, icons, artwork, sounds, fonts or interface text from another product.
- **Our own identity.** Name, logo, colours, layout and wording are original.
- **No reverse engineering.** Do not inspect another app's binaries, bundles or private APIs.
- **Public sources only for interoperability.** Data import uses documented APIs or the user's own exports.

## Run it

Needs Node 24 or newer and pnpm.

```sh
pnpm install
pnpm build && pnpm start      # http://127.0.0.1:4747
pnpm check                    # types, tests, build
```

It listens on localhost only. To reach it from a phone, set `TICKUMAMI_TOKEN`, `HOST=0.0.0.0`
and put it behind HTTPS (a private network such as Tailscale works). Installing to the home
screen, offline use and notifications all need HTTPS. `TICKUMAMI_DATA` moves the database,
which defaults to `./data`. A `Dockerfile` is included.

Webhooks can only reach public addresses unless you set `TICKUMAMI_PRIVATE_WEBHOOKS=1`.

AI assist is off by default and only runs when the server has an OpenAI-compatible endpoint
configured with `TICKUMAMI_AI_ENDPOINT`, `TICKUMAMI_AI_MODEL` and optional `TICKUMAMI_AI_KEY`.
Set `TICKUMAMI_AI_MOCK=1` for a local deterministic provider in tests. See [`docs/ai-assist.md`](docs/ai-assist.md)
for setup, privacy and the confirmation flow.

| Piece | How |
|---|---|
| macOS and Windows | Native app (GPUI). `cd desktop && cargo run`, or `desktop/scripts/bundle-macos.sh` for `tickumami.app` |
| iOS and Android | Native app (Expo). `cd mobile && pnpm install && pnpm ios` or `pnpm android` |
| Any browser | The web app, which installs to the home screen |
| Browser capture | Load `extension/` as an unpacked extension |
| AI agents | `claude mcp add tickumami -- node $PWD/src/server/mcp.ts` |
| Move from Todoist | `TODOIST_API_TOKEN=... pnpm import:todoist` while the server runs |

## Using it

- Add a task with **+ Add task** or press `q`. Natural language works, for example
  `Plan Friday lunch today #Kitchen p1`.
- Move between Inbox, Today, Upcoming, labels, filters and reporting in the sidebar. Press `?`
  for every keyboard shortcut.
- Tick the circle to complete a task or press `e`; undo with `Cmd/Ctrl+Z`. Completed tasks show
  under **completed** on Today.
- Install the web app to your home screen, or connect the desktop, phone or browser extension to
  the same server. They share tasks and changes.
- When the server has AI assist configured, **AI assist** captures several tasks from typed or
  dictated text and breaks a task into subtasks. Suggestions always open in an editable preview and
  are only added after you confirm. Without configuration it shows a clear fallback and sends
  nothing.

## What works

Tasks and nested sub-tasks, priorities, labels, dates, times, time zones, deadlines, durations,
repeating tasks, natural-language quick add, projects and sections, Inbox, Today, Upcoming,
list, board, calendar and table layouts, saved filters, search, keyboard shortcuts, multi-select,
drag and drop, swipe actions, comments, attachments, voice notes, reminders, undo, activity log,
goals and streaks, templates (CSV), calendar feed, backup download, webhooks, offline queue,
background reminders (web push), sharing with assignees, and opt-in AI assist for multi-task capture
and subtask breakdown.

**Sharing:** set `TICKUMAMI_PEOPLE="sam:token"`. Each person signs in with their own token and
can assign with `+sam`. Everyone sees and can change everything; there are no private projects
or roles. Reminder times use the server's time zone unless a task has its own, so set `TZ`.

## The native apps

**Desktop** has a sidebar, task list and detail panel, quick add, undo, a tray or menu bar item,
launch at login and a global quick add shortcut (Cmd+Shift+Space, Ctrl+Shift+Space on Windows).
It needs the server to be reachable. It takes `TICKUMAMI_URL` and `TICKUMAMI_TOKEN`, or asks.

**Phone** works offline: it shares the task logic in `src/core`, queues changes and syncs them.
It has Today, Inbox, Upcoming and Browse tabs, swipe to complete or move, and reminders
scheduled on the device. Point it at your server under Browse, then Server.

Neither yet has the board, calendar or table layouts, attachments, voice notes or reporting
that the web app has.

## What does not yet

- Separate teams, private projects and roles
- Watch apps, home screen widgets, Siri
- Location reminders
- Email forwarding, AI extraction from images or documents
- Two-way calendar sync and third-party integrations
- Languages other than English
- Signed or notarised builds, and app store releases

Not yet verified: the Todoist importer against a real account, push delivery through a real
browser, and installation on physical phones.
