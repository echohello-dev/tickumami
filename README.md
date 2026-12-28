# tickumami

A task manager built my way.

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

| Piece | How |
|---|---|
| Phone and desktop | Install the web app from the browser |
| Global quick add, menu bar | `cd desktop && pnpm install && pnpm start` (Cmd+Shift+Space) |
| Browser capture | Load `extension/` as an unpacked extension |
| AI agents | `claude mcp add tickumami -- node $PWD/src/server/mcp.ts` |
| Move from Todoist | `TODOIST_API_TOKEN=... pnpm import:todoist` while the server runs |

## What works

Tasks and nested sub-tasks, priorities, labels, dates, times, time zones, deadlines, durations,
repeating tasks, natural-language quick add, projects and sections, Inbox, Today, Upcoming,
list, board, calendar and table layouts, saved filters, search, keyboard shortcuts, multi-select,
drag and drop, swipe actions, comments, attachments, voice notes, reminders, undo, activity log,
goals and streaks, templates (CSV), calendar feed, backup download, webhooks, offline queue,
background reminders (web push), and sharing with assignees.

**Sharing:** set `TICKUMAMI_PEOPLE="sam:token"`. Each person signs in with their own token and
can assign with `+sam`. Everyone sees and can change everything; there are no private projects
or roles. Reminder times use the server's time zone unless a task has its own, so set `TZ`.

## What does not yet

- Separate teams, private projects and roles
- Native iPhone, Android and watch apps, home screen widgets, Siri
- Location reminders
- Email forwarding, AI extraction from images or documents
- Two-way calendar sync and third-party integrations
- Languages other than English

Not yet verified: the desktop shell, the browser extension, the Docker image, the Todoist
importer against a real account, push delivery through a real browser, and installation on a phone.
