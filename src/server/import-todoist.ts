// Usage: TODOIST_API_TOKEN=... pnpm import:todoist [--completed-days=365]
// Uses the documented API only. The tickumami server must be running.
import { resolve } from 'node:path'
import { today } from '../core/dates.ts'
import { parseRule } from '../core/recurrence.ts'
import { mapTodoist, type TodoistData } from '../core/todoist-map.ts'
import { client } from './client.ts'

const DEFAULT_TODOIST_BASE = 'https://api.todoist.com/api/v1'
const DAY = 86_400_000
const BATCH_SIZE = 500

export interface ImportTodoistOptions {
  token: string
  todoistBaseUrl?: string
  tickumamiUrl?: string
  tickumamiToken?: string
  completedDays?: number
  fetchImpl?: typeof fetch
  now?: () => number
  warn?: (message: string) => void
  log?: (message: string) => void
}

export interface ImportTodoistResult {
  projects: number
  sections: number
  tasks: number
  labels: number
  filters: number
  comments: number
  reminders: number
  commandsSent: number
  unsupportedRepeats: string[]
}

export function parseCompletedDays(argv: string[]): number {
  const arg = argv.find((a) => a.startsWith('--completed-days='))
  if (!arg) return 365
  const raw = arg.slice('--completed-days='.length).trim()
  if (!raw) throw new Error('Invalid --completed-days value: expected a non-negative number.')
  const days = Number(raw)
  if (!Number.isFinite(days) || days < 0) throw new Error(`Invalid --completed-days value "${raw}": expected a non-negative number.`)
  return days
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function hasItemId(item: unknown): item is { id: string | number; [key: string]: any } {
  if (!isPlainObject(item)) return false
  const id = item.id
  return (typeof id === 'string' && id.length > 0) || (typeof id === 'number' && Number.isFinite(id))
}

export async function importTodoist(options: ImportTodoistOptions): Promise<ImportTodoistResult> {
  const token = options.token.trim()
  if (!token) throw new Error('Set TODOIST_API_TOKEN (Todoist: Settings, Integrations, Developer).')
  const days = options.completedDays ?? 365
  if (!Number.isFinite(days) || days < 0) throw new Error(`Invalid completedDays "${days}": expected a non-negative number.`)

  const base = (options.todoistBaseUrl ?? DEFAULT_TODOIST_BASE).replace(/\/+$/, '')
  const doFetch = options.fetchImpl ?? fetch
  const now = options.now ?? Date.now
  const warn = options.warn ?? console.warn
  const log = options.log ?? console.log
  const headers = { Authorization: `Bearer ${token}` }

  async function requestJson(path: string, init?: RequestInit): Promise<Record<string, unknown>> {
    const res = await doFetch(base + path, { ...init, headers: { ...headers, ...init?.headers } })
    if (!res.ok) throw new Error(`Todoist ${path}: HTTP ${res.status}`)
    let parsed: unknown
    try {
      parsed = await res.json()
    } catch {
      throw new Error(`Todoist ${path}: invalid JSON response`)
    }
    if (!isPlainObject(parsed)) throw new Error(`Todoist ${path}: unexpected response shape`)
    return parsed
  }

  const syncPayload = await requestJson('/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ sync_token: '*', resource_types: '["all"]' }),
  })
  const data: TodoistData = { ...syncPayload }
  const openItems = Array.isArray(data.items) ? data.items : []
  if (data.items !== undefined && !Array.isArray(data.items)) throw new Error('Todoist /sync: expected "items" to be an array')

  // Sync only returns open tasks. Completed ones come in windows of up to three months.
  const combinedItems: any[] = [...openItems]
  const anchorMs = now()
  for (let back = 0; back < days; back += 90) {
    const until = new Date(anchorMs - back * DAY).toISOString()
    const since = new Date(anchorMs - Math.min(back + 90, days) * DAY).toISOString()
    let cursor = ''
    const seenCursors = new Set<string>()
    do {
      const qs = `since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}&limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
      const page = await requestJson(`/tasks/completed/by_completion_date?${qs}`)
      if (page.items !== undefined && !Array.isArray(page.items)) throw new Error('Todoist /tasks/completed/by_completion_date: expected "items" to be an array')
      if (Array.isArray(page.items)) combinedItems.push(...page.items)
      const next = typeof page.next_cursor === 'string' ? page.next_cursor : ''
      if (next && seenCursors.has(next)) throw new Error(`Todoist /tasks/completed/by_completion_date: repeated pagination cursor "${next}"`)
      if (next) seenCursors.add(next)
      cursor = next
    } while (cursor)
  }

  // Keep the first occurrence of each id so open tasks from /sync are never overwritten by
  // historical completions of the same recurring task, and newer completion windows win.
  const deduped = new Map<string, any>()
  for (const item of combinedItems) {
    if (!hasItemId(item)) continue
    const key = String(item.id)
    if (!deduped.has(key)) deduped.set(key, item)
  }
  data.items = [...deduped.values()]

  const commands = mapTodoist(data)
  const todayStr = today(new Date(anchorMs))
  const unsupportedRepeats: string[] = []
  for (const item of data.items) {
    if (item.is_deleted || !item.due?.is_recurring) continue
    const rule = typeof item.due.string === 'string' ? item.due.string : ''
    if (!rule || !parseRule(rule, todayStr)) {
      const message = `Repeat rule not supported, completing will not repeat: "${rule}" on "${item.content ?? 'Untitled'}"`
      unsupportedRepeats.push(message)
      warn(message)
    }
  }

  const api = client(options.tickumamiUrl, options.tickumamiToken)
  for (let i = 0; i < commands.length; i += BATCH_SIZE) await api.send(commands.slice(i, i + BATCH_SIZE))

  const count = (kind: string) => commands.filter((c) => c.type === 'add' && c.kind === kind).length
  const result: ImportTodoistResult = {
    projects: count('projects'),
    sections: count('sections'),
    tasks: count('tasks'),
    labels: count('labels'),
    filters: count('filters'),
    comments: count('comments'),
    reminders: count('reminders'),
    commandsSent: commands.length,
    unsupportedRepeats,
  }
  log(`Imported ${result.projects} projects, ${result.tasks} tasks, ${result.comments} comments. Attachments stay linked to their Todoist files.`)
  return result
}

const isMain = Boolean(process.argv[1] && resolve(process.argv[1]) === import.meta.filename)
if (isMain) {
  const token = process.env.TODOIST_API_TOKEN ?? ''
  if (!token.trim()) {
    console.error('Set TODOIST_API_TOKEN (Todoist: Settings, Integrations, Developer).')
    process.exit(1)
  }
  try {
    const completedDays = parseCompletedDays(process.argv.slice(2))
    await importTodoist({ token, completedDays })
  } catch (error) {
    console.error((error as Error).message)
    process.exit(1)
  }
}
