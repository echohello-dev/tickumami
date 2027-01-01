# AI assist

AI assist is an optional, opt-in feature for two jobs in the web app:

- **Capture several tasks** from typed or dictated text.
- **Break a task into subtasks** (or attach new subtasks to an existing task).

It is off by default. The model endpoint, model name and key are server-only configuration; the browser
only learns whether the feature is switched on. Suggestions are never applied automatically: every
run ends in an editable preview, and tasks exist only after you press **Create**.

## Turn it on

Set these environment variables on the tickumami server and restart it:

| Variable | Meaning |
|---|---|
| `TICKUMAMI_AI_ENDPOINT` | Fixed OpenAI-compatible chat completions URL chosen by the server admin, for example `https://api.openai.com/v1/chat/completions` (or a local compatible server). Clients cannot supply or change it. |
| `TICKUMAMI_AI_MODEL` | Model name sent to that endpoint, for example `gpt-4o-mini` or a local model name. |
| `TICKUMAMI_AI_KEY` | API key, if the endpoint needs one. Kept on the server; never sent to the browser or logged. |
| `TICKUMAMI_AI_TIMEOUT_MS` | Optional timeout in milliseconds, clamped to 500–60000. Defaults to 15000. |
| `TICKUMAMI_AI_MOCK` | Set to `1` for the deterministic local mock provider used by tests and manual checks. Makes no network request. |
| `TICKUMAMI_AI_MOCK_DELAY_MS` | Optional artificial delay for the mock provider (tests only). |

If the endpoint or model is missing or invalid, Assist stays disabled and the web app shows a clear
fallback explaining that the server is not configured. Nothing is sent anywhere.

Example:

```sh
TICKUMAMI_AI_ENDPOINT=https://api.openai.com/v1/chat/completions \
TICKUMAMI_AI_MODEL=gpt-4o-mini \
TICKUMAMI_AI_KEY=... \
pnpm start
```

For offline tests or a dry run without any provider:

```sh
TICKUMAMI_AI_MOCK=1 pnpm start
```

## HTTP API

Both routes require the normal tickumami authentication (owner cookie/bearer token or a named
person's token when tokens are configured).

- `GET /api/assist/status` → `{ "enabled": boolean }`. Never returns the endpoint, model or key.
- `POST /api/assist` (JSON, body limit 16 KB)
  - Request: `{ "action": "capture" | "subtasks", "text": string, "today"?: "YYYY-MM-DD" }`.
    `text` is trimmed and limited to 4000 characters. Only those fields are accepted; extra fields
    (including a client-chosen endpoint or model) are rejected with `400`.
  - Response `200`: `{ "action": "...", "items": [{ "title", "description", "dueDate", "dueTime", "priority", "labels" }] }`.
    `dueDate` is `YYYY-MM-DD` or `null`, `dueTime` is `HH:MM` or `null` (only with a date),
    `priority` is `1`–`4` (4 is none), and `labels` are short names without commas.
  - Errors: `400` invalid input, `401` unauthorised, `413` too large, `415` non-JSON,
    `503` not configured, `504` provider timeout, `502` provider failure or invalid model output.
    Error messages are generic and never include provider response bodies, prompts, keys or config.

The model receives the system prompt plus a JSON user payload containing only `action`, `today` and
the user's `text`. It does not receive the workspace, task database, user token or API key (the key
is only in the server-to-provider `Authorization` header). Model output is parsed strictly: one JSON
object with only an `items` array of 1–20 items, exact allowed keys, bounded strings, real calendar
dates, valid times, priorities 1–4 and up to 8 labels per item. Any other shape is rejected.

The server does no task mutations on the model's behalf; it returns validated suggestions. The
browser converts the confirmed preview into normal tickumami commands only after the user presses
Create. Timeouts abort the provider request; the client can stop waiting or cancel at any point.

## Using it in the web app

Click **AI assist** (bottom-right on desktop, above the mobile tab bar on narrow screens). The dialog:

1. Checks `GET /api/assist/status`. If disabled, it shows the unconfigured fallback and sends no
   model request.
2. Lets you type or dictate text and choose **Capture several tasks** or **Break a task into
   subtasks**. Dictation uses the browser's Speech Recognition API when available and falls back to
   typed input with a note when it is not.
3. Shows suggestions in an editable preview: title, description, due date, time, priority and labels
   can be edited per row; rows can be removed or added. For subtasks, the parent title is editable
   (or new subtasks can attach to an existing task via `subtaskParent`).
4. Creates tasks only after an explicit **Create N tasks / subtasks** confirmation. **Cancel** or
   Escape discards everything; **Stop waiting** or **Cancel** while loading aborts the request;
   **Back to edit** returns to the text without saving.

The flow uses the app's Nori Fold colours, native dialog focus handling, labelled controls,
keyboard submit (`Ctrl/Cmd+Enter`), Escape to close, stacked narrow layouts and reduced-motion rules.

## Component integration

`src/web/Assist.tsx` exports:

- `Assist({ context?, initialMode?, initialText?, subtaskParent?, onClose })` — dialog contents; wrap
  it in the app's `Dialog` or use the launcher.
- `AssistLauncher` — floating button plus dialog; already mounted in `src/web/main.tsx`.

Quick Add now accepts optional `aiAction` / `aiSlot` props. An app-level integration can hand the
composer text to Assist without changing Quick Add for other callers:

```tsx
const [assistText, setAssistText] = useState<string | null>(null)

<QuickAdd
  aiAction={{ label: 'AI assist', run: ({ text }) => setAssistText(text) }}
  onDone={close}
/>
{assistText !== null && (
  <Dialog onClose={() => setAssistText(null)}>
    <Assist initialText={assistText} onClose={() => setAssistText(null)} />
  </Dialog>
)}
```

From a task detail view, attach subtasks to the open task:

```tsx
<Dialog onClose={close}>
  <Assist
    subtaskParent={{ id: task.id, title: task.title }}
    context={{ projectId: task.projectId, sectionId: task.sectionId }}
    onClose={close}
  />
</Dialog>
```

## Tests

All automated tests use synthetic fixtures and either an injected fake `fetch` or the deterministic
mock provider — no external AI requests are made.

```sh
pnpm check
pnpm build && node --test test/web-e2e/assist.test.mjs
# optional screenshots:
TICKUMAMI_E2E_SCREENSHOTS=/tmp/tickumami-assist-shots node --test test/web-e2e/assist.test.mjs
```
