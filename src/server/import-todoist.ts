// Usage: TODOIST_API_TOKEN=... pnpm import:todoist [--completed-days=365]
// Uses the documented API only. The tickumami server must be running.
import { today } from '../core/dates.ts'
import { parseRule } from '../core/recurrence.ts'
import { mapTodoist, type TodoistData } from '../core/todoist-map.ts'
import { client } from './client.ts'

const token = process.env.TODOIST_API_TOKEN
if (!token) {
  console.error('Set TODOIST_API_TOKEN (Todoist: Settings, Integrations, Developer).')
  process.exit(1)
}
const headers = { Authorization: `Bearer ${token}` }
const base = 'https://api.todoist.com/api/v1'

async function get(path: string, init?: RequestInit): Promise<any> {
  const res = await fetch(base + path, { ...init, headers: { ...headers, ...init?.headers } })
  if (!res.ok) throw new Error(`Todoist ${path}: HTTP ${res.status}`)
  return res.json()
}

const data: TodoistData = await get('/sync', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ sync_token: '*', resource_types: '["all"]' }),
})

// Sync only returns open tasks. Completed ones come in windows of up to three months.
const days = Number(process.argv.find((a) => a.startsWith('--completed-days='))?.split('=')[1] ?? 365)
const DAY = 86_400_000
for (let back = 0; back < days; back += 90) {
  const until = new Date(Date.now() - back * DAY).toISOString()
  const since = new Date(Date.now() - Math.min(back + 90, days) * DAY).toISOString()
  let cursor = ''
  do {
    const page = await get(`/tasks/completed/by_completion_date?since=${since}&until=${until}&limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
    data.items = [...(data.items ?? []), ...(page.items ?? [])]
    cursor = page.next_cursor ?? ''
  } while (cursor)
}
data.items = [...new Map((data.items ?? []).map((i) => [i.id, i])).values()]

const commands = mapTodoist(data)
const unsupported = data.items!.filter((i) => i.due?.is_recurring && !parseRule(String(i.due.string), today()))
for (const i of unsupported) console.warn(`Repeat rule not supported, completing will not repeat: "${i.due.string}" on "${i.content}"`)
const api = client()
for (let i = 0; i < commands.length; i += 500) await api.send(commands.slice(i, i + 500))
console.log(`Imported ${data.projects?.length ?? 0} projects, ${data.items.length} tasks, ${data.notes?.length ?? 0} comments. Attachments stay linked to their Todoist files.`)
