# tickumami design

tickumami is a personal task manager with an optional shared workspace. Owner needs
(#1) take priority over Todoist parity. Follow the clean-room rules in README.md.

## Identity

tickumami's identity is **Nori Fold**: an onigiri with a tick cut into the nori, in deep green
(`#163F37`), orange (`#F36E47`), cream (`#FFFDF0`) and mint (`#DAEDE1`). The canonical geometry,
palette, simplified small mark, wordmark, mascot, app icons and generator live in `brand/` and
are mirrored by the web app, desktop app, phone app and browser extension with platform-sized
copies of the same geometry. The small mark is used for favicons,
PWA icons and toolbars; the mascot is reserved for larger moments such as sign-in and finishing
the last task of the day.

## State and sync

The Node 24+ server in `src/server` owns the workspace. It serves the React app and
an HTTP API backed by built-in SQLite. The TypeScript reducer in `src/core` applies
task commands and produces changes for undo. The server commits changes transactionally
and remembers command IDs so a retry does not apply the same change twice.

Web and phone apply commands immediately and persist an offline queue. On reconnect
they send queued commands, fetch the full state and replay any remaining edits.
Both clients split refused batches to isolate invalid edits. Server-sent events prompt clients to refresh. Concurrent edits to the same field
follow server application order. Full snapshots and in-memory state limit scale.

- **Web** (`src/web`) is an installable React PWA. It keeps state and the queue in
  local storage. The service worker caches HTML and built scripts and styles during
  installation. With notification permission and a subscription, server web push
  can reach the service worker when the page is closed. Push subscriptions retain
  the authenticated identity. Legacy subscriptions receive only unassigned reminders
  until renewed. Use HTTPS off localhost. Nested projects show parent paths in
  search and destination choices, reject moves into themselves or their
  sub-projects, and keep sections, tasks, favourites and child projects attached.
  Archiving explains its impact across the project branch and restores contents
  without deletion. Label names are trimmed and compared case-insensitively;
  names typed in the label manager hyphenate whitespace and reject filter syntax,
  while imported and quick-add names are preserved. Task assignments follow the
  exact label record spelling, falling back to a unique case-insensitive match
  only when no exact record exists. Renaming updates open and completed task
  assignments plus exact saved-filter terms, and removal previews affected tasks
  and filters while never deleting tasks. Open label counts use the shared
  open-task list so archived project ancestry is respected. Quick Add starts from
  the current project or section and offers keyboard and pointer controls for
  task details. Inline `#`, `/` and `@` searches separate existing matches from
  explicit creation, keep typed and selected values in sync, and let Escape close
  suggestions before cancelling. The web shell uses a crisp white canvas with a
  very light warm-neutral sidebar, charcoal text, neutral grey secondary text and
  fine neutral separators, while retaining the green Nori Fold lockup and semantic
  success green. One warm vermilion/coral accent drives Add task, active navigation,
  focus rings and primary actions at accessible contrast, alongside preserved
  priority colours and stored label dot colours; label text uses same-hue theme tones
  that reach 4.5:1 on white and graphite. The dark theme is neutral graphite. It keeps centered
  readable lists, priority rings and metadata chips, bordered project boards,
  responsive drawer navigation on narrow screens, and accessible dialogs that return
  focus. Animations stay subtle and respect reduced-motion preferences. Reporting reads only active project
  branches, hiding archived projects and all descendants from progress, completed,
  activity and filter choices. Settings exposes an explicit notification opt-in with
  honest background-push versus foreground-only state, and keyboard shortcuts are
  documented in a discoverable guide. Optional AI assist is off unless the server sets a
  fixed OpenAI-compatible endpoint, model and optional key. Only the user's text and
  today's date are sent; the browser only reads an enabled flag. Strictly validated
  suggestions open in an editable preview, new subtasks can attach to an existing task,
  and nothing is saved until explicit confirmation; cancel or Escape discards, and
  timeouts or provider failures return safe errors. Quick Add and task details open the
  same preview, with only one floating launcher. Tests use a deterministic mock
  provider with no external requests.
- **Phone** (`mobile/`) uses Expo and React Native on iOS and Android. AsyncStorage
  holds the cache and queue. Switching servers clears unsent edits, so sync first.
  Each sync pins the address and token and ignores responses after reconfiguration.
  The foreground app follows events. It schedules the next 60 eligible reminders
  locally so scheduled notifications can arrive offline.
- **Desktop** (`desktop/`) uses Rust and GPUI on macOS and Windows. It needs a
  reachable server for commands, quick add and saved filters. It follows events
  and provides a tray or menu bar item, launch at login and a global shortcut
  (Cmd+Shift+Space on macOS, Ctrl+Shift+Space on Windows).

Board, calendar and table layouts, attachments, voice notes and reporting remain
web features. Server reminders use the server time zone unless a task specifies
one. Set `TZ` accordingly. Floating times on devices follow local time. Web and phone cache the last confirmed
identity for offline reminders. They include unassigned tasks and tasks assigned
to that person.

## Access and integrations

Bind to loopback by default. Set an owner token (`TICKUMAMI_TOKEN`) before binding
to the network or adding named tokens via `TICKUMAMI_PEOPLE`. Use HTTPS remotely.
The name `owner` is reserved. Everyone can see and edit shared tasks and assign work with `+name`. Settings
changes are owner-only. There are no private projects, teams or role hierarchy.

Web login sets an HttpOnly, SameSite=Strict cookie. API clients use bearer tokens.
Phone addresses and tokens share one SecureStore record. Editing the address clears
the token. Users upgrading from separate storage must re-enter their token. The phone address validator allows plain HTTP
only for recognised local or VPN addresses. Desktop reads `desktop.json` in the
tickumami config directory (mode 0600 on Unix). Environment variables
`TICKUMAMI_URL` and `TICKUMAMI_TOKEN` override saved values independently.
When changing servers, supply the matching token too.

- The Manifest V3 extension in `extension/` captures pages and selected text. It
  stores the address and token in extension-local storage and requests permission
  for the configured HTTPS origin. Loopback HTTP hosts are predeclared.
- The stdio MCP server and Todoist importer use the HTTP client. Run the importer
  against a running server with `TODOIST_API_TOKEN` for the documented Todoist API.
  Keep this credential separate from the destination token.
- Webhooks target public addresses by default. Enable `TICKUMAMI_PRIVATE_WEBHOOKS=1`
  only when private destinations are intended.

Location reminders, two-way calendar sync, widgets and watch apps remain out of
scope for this build. CI produces test builds. The Android APK uses the public
debug key. Do not distribute it. Store releases and notarisation are pending.

## Releases

Release Please manages stable `vYYYY.M.MICRO` tags on `main`; daily nightlies use
`YYYY.MM.DD-nightly` prereleases. Both channels and artifact rebuilds require a
successful CI `push` run for the exact released commit SHA before creating tags,
GitHub Releases, assets or GHCR images. Stable tagging is bound to the triggering
CI `workflow_run.head_sha`, which must equal the single merged Release PR merge
commit; tagging is skipped when no verified match exists, and CI-triggered
Release Please concurrency is keyed by that commit SHA so unrelated newer runs
cannot cancel a pending verified release (manual runs still serialize by ref).
Release PR lookups
avoid search-index label filtering, and Release PR CI is checked by explicitly
dispatching `ci.yml` on the PR branch with the built-in `GITHUB_TOKEN` (no extra
PAT secret, bounded retries, explicit failure when the PR is missing); required
`all checks pass` checks are never bypassed. See `docs/releases.md`.
