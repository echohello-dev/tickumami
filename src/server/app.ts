import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { normalizeAssistInput } from '../core/assist.ts'
import { runFilter } from '../core/filter.ts'
import { parseQuickAdd } from '../core/quickadd.ts'
import { defaults, type Command, type EditableKind } from '../core/reducer.ts'
import { KINDS, type Change, type State } from '../core/types.ts'
import { reminderFor, toIcs } from '../core/views.ts'
import { quickAddCommands } from '../core/actions.ts'
import { AiError, createAi, type Ai } from './ai.ts'
import { hostOf, isPublicUrl, safePost } from './net.ts'
import { createPush, dueReminders } from './push.ts'
import type { Store } from './store.ts'

export interface AppOptions {
  store: Store
  dataDir: string
  distDir: string
  token?: string
  people?: Record<string, string> // name -> their token; they share the whole workspace
  push?: ReturnType<typeof createPush>
  allowedHosts?: string[]
  privateWebhooks?: boolean // allow webhooks to reach this machine or the local network
  ai?: Ai // server-only model provider; disabled unless configured
}

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' }
// Only these may render in the page; every other upload is forced to download.
const INLINE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'audio/webm', 'audio/mp4', 'audio/mpeg', 'audio/ogg'])
const MAX_JSON = 20 * 1024 * 1024
const MAX_FILE = 25 * 1024 * 1024

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const hash = (s: string) => createHash('sha256').update(s).digest()
const same = (a: string, b: string) => timingSafeEqual(hash(a), hash(b))
export const feedKey = (token: string) => createHash('sha256').update(`feed:${token}`).digest('hex').slice(0, 32)

async function body(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new HttpError(413, 'Too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function json(req: IncomingMessage, limit = MAX_JSON): Promise<any> {
  // Requiring this content type forces a CORS preflight, which we never approve.
  if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'Send application/json')
  try {
    return JSON.parse((await body(req, limit)).toString('utf8'))
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(400, 'Invalid JSON')
  }
}

function send(res: ServerResponse, status: number, data: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers })
  res.end(JSON.stringify(data))
}

// Four-digit years from 1970: far-off or ancient years format differently and break date maths.
const isDate = (v: unknown) => typeof v === 'string' && /^(19[7-9]\d|[2-9]\d{3})-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))
const isZone = (v: unknown) => {
  try {
    return typeof v === 'string' && !!new Intl.DateTimeFormat('en', { timeZone: v })
  } catch {
    return false
  }
}
const isNumber = (v: unknown, min: number, max: number) => typeof v === 'number' && v >= min && v <= max
const FIELDS: Record<string, (v: unknown) => boolean> = {
  title: (v) => typeof v === 'string',
  description: (v) => typeof v === 'string',
  labels: (v) => Array.isArray(v) && v.every((x) => typeof x === 'string'),
  duration: (v) => v === null || isNumber(v, 0, 525_600),
  order: (v) => isNumber(v, -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER),
  priority: (v) => isNumber(v, 1, 4),
}
/** Task fields feed timers and calendar export, so a malformed one is refused at the door. */
function checkTask(value: any) {
  for (const [field, ok] of Object.entries(FIELDS)) if (value && field in value && !ok(value[field])) throw new HttpError(400, `Invalid ${field}`)
  const due = value?.due
  if (due && (!isDate(due.date) || (due.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(due.time)) || (due.tz && !isZone(due.tz)) || (due.repeat && typeof due.repeat !== 'string')))
    throw new HttpError(400, 'Invalid due date')
  if (value?.deadline && !isDate(value.deadline)) throw new HttpError(400, 'Invalid deadline')
}

const COMMANDS = new Set(['add', 'update', 'remove', 'complete', 'reopen', 'skip', 'duplicate', 'applyTemplate', 'restore'])
function validate(commands: unknown): Command[] {
  if (!Array.isArray(commands)) throw new HttpError(400, '"commands" must be a list')
  for (const c of commands) {
    const kinds = c?.type === 'restore' ? (c.changes ?? []).map((x: Change) => x.kind) : c?.kind ? [c.kind] : []
    if (!c || typeof c.cid !== 'string' || typeof c.at !== 'string' || Number.isNaN(Date.parse(c.at)) || !COMMANDS.has(c.type) || kinds.some((k: string) => !KINDS.includes(k as keyof State)))
      throw new HttpError(400, 'Invalid command')
    if ((c.type === 'add' || c.type === 'update') && (typeof c.id !== 'string' || typeof c.value !== 'object' || !c.value)) throw new HttpError(400, 'Invalid command')
    // The activity log is written by the server's own reducer, never directly.
    if (c.type !== 'restore' && c.kind === 'activity') throw new HttpError(400, 'Invalid command')
    if (c.kind === 'tasks') checkTask(c.value)
    // Restored records are stored as given, so fill in anything missing before checking them.
    if (c.type === 'restore')
      for (const x of c.changes ?? []) {
        if (typeof x.id !== 'string' || (x.value !== null && (typeof x.value !== 'object' || x.value.id !== x.id))) throw new HttpError(400, 'Invalid command')
        if (x.value === null || x.kind === 'activity') continue
        x.value = (defaults[x.kind as EditableKind] as (v: object) => object)(x.value)
        if (x.kind === 'tasks') {
          if (typeof x.value.createdAt !== 'string' || typeof x.value.projectId !== 'string') throw new HttpError(400, 'Invalid command')
          checkTask(x.value)
        }
      }
  }
  return commands as Command[]
}

export function createApp({ store, dataDir, distDir, token, people = {}, push, allowedHosts = [], privateWebhooks = false, ai = createAi() }: AppOptions) {
  if (Object.hasOwn(people, 'owner')) throw new Error('The name owner is reserved in TICKUMAMI_PEOPLE')
  const files = join(dataDir, 'files')
  mkdirSync(files, { recursive: true })
  const listeners = new Set<ServerResponse>()
  const hosts = new Set(['localhost', '127.0.0.1', '[::1]', ...allowedHosts])

  async function deliver(url: string, body: string) {
    try {
      if (!privateWebhooks && !(await isPublicUrl(url))) return console.warn(`webhook to ${hostOf(url)} refused: not a public address`)
      await safePost(url, { headers: { 'Content-Type': 'application/json' }, body, timeout: 5000, allowPrivate: privateWebhooks })
    } catch {
      console.warn(`webhook to ${hostOf(url)} failed`)
    }
  }

  function commit(commands: Command[]) {
    const changes = store.apply(commands)
    if (!changes.length) return changes
    for (const res of listeners) res.write(`data: ${store.rev}\n\n`)
    const body = JSON.stringify({ rev: store.rev, changes })
    for (const url of (store.state.settings.settings?.webhooks ?? []).slice(0, 10)) void deliver(url, body)
    return changes
  }

  const names = Object.keys(people)
  const holder = (given: string) => (token && same(given, token) ? 'owner' : (names.find((n) => same(given, people[n]!)) ?? null))
  /** Who is calling: "owner", a named person, or null. */
  function caller(req: IncomingMessage): string | null {
    if (!token) return 'owner'
    const bearer = req.headers.authorization?.replace(/^Bearer /, '')
    const cookie = req.headers.cookie?.match(/(?:^|; )tk=([^;]+)/)?.[1]
    const given = bearer ?? (cookie ? decodeURIComponent(cookie) : null)
    return given === null ? null : holder(given)
  }

  async function api(req: IncomingMessage, res: ServerResponse, url: URL) {
    const route = `${req.method} ${url.pathname}`
    if (route === 'POST /api/login') {
      const given = String((await json(req)).token ?? '')
      if (token && !holder(given)) throw new HttpError(401, 'Wrong token')
      return send(res, 200, { ok: true }, { 'Set-Cookie': `tk=${encodeURIComponent(given)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` })
    }
    if (route === 'GET /api/calendar.ics') {
      // Each person has their own feed address, so removing them revokes it.
      const key = url.searchParams.get('key') ?? ''
      if (token && ![token, ...Object.values(people)].some((t) => same(key, feedKey(t)))) throw new HttpError(401, 'Unauthorised')
      const feed = toIcs(store.state)
      res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8' })
      return res.end(feed)
    }
    const who = caller(req)
    if (!who) throw new HttpError(401, 'Unauthorised')

    if (route === 'GET /api/state') return send(res, 200, { rev: store.rev, state: store.state, me: who, people: names.length ? ['owner', ...names] : [], feed: token ? `/api/calendar.ics?key=${feedKey(who === 'owner' ? token : people[who]!)}` : '/api/calendar.ics' })
    // Assist is opt-in server config: the client only learns whether it is on, never the endpoint, model or key.
    if (route === 'GET /api/assist/status') return send(res, 200, { enabled: ai.enabled })
    if (route === 'POST /api/assist') {
      if (!ai.enabled) throw new HttpError(503, 'AI assistance is not configured on this server.')
      const payload = await json(req, 16 * 1024)
      let input
      try {
        input = normalizeAssistInput(payload)
      } catch (error) {
        throw new HttpError(400, (error as Error).message)
      }
      try {
        return send(res, 200, await ai.assist(input))
      } catch (error) {
        if (error instanceof AiError) throw new HttpError(error.code === 'disabled' ? 503 : error.code === 'timeout' ? 504 : 502, error.message)
        throw error
      }
    }
    if (route === 'GET /api/reminders/due') return send(res, 200, { reminders: dueReminders(store.state, Date.now() - 120_000, Date.now()).filter((r) => reminderFor(r.assignee, who)) })
    if (route === 'GET /api/push/key') return send(res, 200, { key: push?.publicKey ?? null })
    if (route === 'POST /api/push/subscribe') {
      const { endpoint } = await json(req)
      if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || !(await isPublicUrl(endpoint))) throw new HttpError(400, 'Invalid subscription')
      push?.subscribe(endpoint, who)
      return send(res, 200, { ok: true })
    }
    if (route === 'GET /api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' })
      res.write(`data: ${store.rev}\n\n`)
      listeners.add(res)
      const beat = setInterval(() => res.write(': ping\n\n'), 25_000)
      return void req.on('close', () => (clearInterval(beat), listeners.delete(res)))
    }
    if (route === 'POST /api/commands') {
      const commands = validate((await json(req)).commands)
      // People other than the owner cannot sign their changes as someone else.
      if (who !== 'owner') {
        if (commands.some((c) => (c.type === 'restore' ? c.changes.some((x) => x.kind === 'settings') : 'kind' in c && c.kind === 'settings'))) throw new HttpError(403, 'Only the owner can change settings')
        // Undo may remove your own log entries; nobody else may rewrite history.
        const forged = commands.some((c) => c.type === 'restore' && c.changes.some((x) => x.kind === 'activity' && (x.value !== null || (store.state.activity[x.id] && store.state.activity[x.id]!.actor !== who))))
        if (forged) throw new HttpError(403, 'Activity cannot be edited')
        for (const c of commands) c.actor = who
      }
      commit(commands)
      return send(res, 200, { rev: store.rev })
    }
    if (route === 'GET /api/tasks') {
      try {
        return send(res, 200, { lists: runFilter(url.searchParams.get('filter') || 'view all', store.state) })
      } catch (error) {
        throw new HttpError(400, (error as Error).message)
      }
    }
    if (route === 'POST /api/quickadd') {
      const { text, actor, title, description } = await json(req)
      if (typeof text !== 'string' || !parseQuickAdd(text).title) throw new HttpError(400, 'Task needs a title')
      const { commands, taskId } = quickAddCommands(store.state, text, { actor: who !== 'owner' ? who : (actor ?? 'api'), people: names, description: typeof description === 'string' ? description : undefined })
      // "title" is stored verbatim, for callers whose titles must not be read as dates or tags.
      if (typeof title === 'string' && title) for (const c of commands) if (c.type === 'add' && c.id === taskId) Object.assign(c.value, { title: title.slice(0, 500) })
      commit(commands)
      return send(res, 201, { task: store.state.tasks[taskId] })
    }
    if (route === 'GET /api/export') return send(res, 200, store.state, { 'Content-Disposition': 'attachment; filename="tickumami-backup.json"' })
    if (route === 'POST /api/files') {
      const data = await body(req, MAX_FILE)
      const id = randomUUID()
      const name = (url.searchParams.get('name') || 'file').replace(/[\\/\r\n"]/g, '_').slice(0, 200)
      const type = url.searchParams.get('type') || 'application/octet-stream'
      await writeFile(join(files, id), data)
      return send(res, 201, { name, type, size: data.length, url: `/files/${id}?type=${encodeURIComponent(type)}&name=${encodeURIComponent(name)}` })
    }
    throw new HttpError(404, 'Not found')
  }

  function file(res: ServerResponse, url: URL) {
    const id = url.pathname.slice('/files/'.length)
    const path = join(files, id)
    if (!/^[0-9a-f-]{36}$/.test(id) || !existsSync(path)) throw new HttpError(404, 'Not found')
    const type = url.searchParams.get('type') ?? ''
    const inline = INLINE.has(type)
    const name = encodeURIComponent(url.searchParams.get('name') ?? 'file')
    res.writeHead(200, { 'Content-Type': inline ? type : 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${name}` })
    createReadStream(path).pipe(res)
  }

  function page(res: ServerResponse, url: URL) {
    const root = resolve(distDir)
    let path = join(root, normalize(url.pathname))
    if (path !== root && !path.startsWith(root + sep)) throw new HttpError(404, 'Not found')
    if (!existsSync(path) || !statSync(path).isFile()) path = join(root, 'index.html')
    if (!existsSync(path)) throw new HttpError(404, 'Web app not built. Run: pnpm build')
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': path.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache' })
    createReadStream(path).pipe(res)
  }

  const server = createServer(async (req, res) => {
    try {
      // Rejecting unknown Host headers stops DNS rebinding against a local, tokenless server.
      const host = (req.headers.host ?? '').replace(/:\d+$/, '')
      if (!token && !hosts.has(host)) throw new HttpError(403, 'Unknown host')
      // Another website must not be able to write here, even with a simple request that skips preflight.
      const origin = req.headers.origin
      if (origin && req.method !== 'GET' && !/^(chrome|moz|safari-web)-extension:/.test(origin)) {
        const from = URL.canParse(origin) ? new URL(origin).hostname : ''
        if (from !== host && !hosts.has(from)) throw new HttpError(403, 'Cross-site request')
      }
      const url = new URL(req.url ?? '/', 'http://local')
      if (url.pathname.startsWith('/api/')) return await api(req, res, url)
      if (url.pathname.startsWith('/files/')) {
        if (!caller(req)) throw new HttpError(401, 'Unauthorised')
        return file(res, url)
      }
      page(res, url)
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500
      if (status === 500) console.error(error)
      if (!res.headersSent) send(res, status, { error: status === 500 ? 'Server error' : (error as Error).message })
    }
  })
  return { server, commit, close: () => listeners.forEach((r) => r.end()) }
}
