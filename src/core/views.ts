// Read-side helpers: ordering, grouping, search, productivity numbers, reminders and calendar export.
import { addDays, describeDate, instant, startOfWeek, today } from './dates.ts'
import { isProjectArchived } from './projects.ts'
import type { GroupKey, Reminder, SortKey, State, Task } from './types.ts'

const byOrder = (a: Task, b: Task) => a.order - b.order || a.createdAt.localeCompare(b.createdAt)
const dueKey = (t: Task) => (t.due ? `${t.due.date} ${t.due.time ?? '99'}` : '9999')

export const sorters: Record<SortKey, (a: Task, b: Task) => number> = {
  manual: byOrder,
  date: (a, b) => dueKey(a).localeCompare(dueKey(b)) || a.priority - b.priority || byOrder(a, b),
  priority: (a, b) => a.priority - b.priority || byOrder(a, b),
  title: (a, b) => a.title.localeCompare(b.title),
  created: (a, b) => a.createdAt.localeCompare(b.createdAt),
}

export const openTasks = (state: State) => Object.values(state.tasks).filter((t) => !t.completedAt && !isProjectArchived(state, t.projectId))

export function groupTasks(state: State, tasks: Task[], by: GroupKey, now = today()): { key: string; label: string; tasks: Task[] }[] {
  if (by === 'none') return [{ key: 'all', label: '', tasks }]
  const groups = new Map<string, { key: string; label: string; tasks: Task[] }>()
  const add = (key: string, label: string, t: Task) => {
    if (!groups.has(key)) groups.set(key, { key, label, tasks: [] })
    groups.get(key)!.tasks.push(t)
  }
  for (const t of tasks) {
    if (by === 'priority') add(String(t.priority), t.priority === 4 ? 'No priority' : `Priority ${t.priority}`, t)
    else if (by === 'project') add(t.projectId, state.projects[t.projectId]?.name ?? 'Inbox', t)
    else if (by === 'label') for (const l of t.labels.length ? t.labels : ['']) add(l || '~', l || 'No label', t)
    else if (!t.due) add('~', 'No date', t)
    else if (t.due.date < now) add('0', 'Overdue', t)
    else add(t.due.date, describeDate(t.due.date, now), t)
  }
  return [...groups.values()].sort((a, b) => a.key.localeCompare(b.key))
}

export function search(state: State, query: string) {
  const q = query.trim().toLowerCase()
  if (!q) return { tasks: [], projects: [], labels: [], filters: [] }
  const has = (...s: string[]) => s.some((x) => x.toLowerCase().includes(q))
  const commented = new Set(Object.values(state.comments).filter((c) => has(c.body)).map((c) => c.taskId))
  return {
    tasks: Object.values(state.tasks).filter((t) => has(t.title, t.description) || commented.has(t.id)).sort((a, b) => Number(!!a.completedAt) - Number(!!b.completedAt) || byOrder(a, b)),
    projects: Object.values(state.projects).filter((p) => has(p.name)),
    labels: Object.values(state.labels).filter((l) => has(l.name)),
    filters: Object.values(state.filters).filter((f) => has(f.name)),
  }
}

export function stats(state: State, now = today()) {
  const { dailyGoal, weeklyGoal, weekStart } = state.settings.settings!
  const perDay = new Map<string, number>()
  // Activity counts each round of a repeating task, which completedAt cannot.
  for (const a of Object.values(state.activity)) {
    if (a.action !== 'completed') continue
    const d = today(new Date(a.at))
    perDay.set(d, (perDay.get(d) ?? 0) + 1)
  }
  const week = startOfWeek(now, weekStart)
  const sum = (from: string, days: number) => Array.from({ length: days }, (_, i) => perDay.get(addDays(from, i)) ?? 0).reduce((a, b) => a + b, 0)
  let streak = 0
  // Today only breaks a streak once it is over.
  for (let d = (perDay.get(now) ?? 0) >= dailyGoal ? now : addDays(now, -1); dailyGoal > 0 && (perDay.get(d) ?? 0) >= dailyGoal; d = addDays(d, -1)) streak++
  return {
    today: perDay.get(now) ?? 0,
    thisWeek: sum(week, 7),
    dailyGoal,
    weeklyGoal,
    streak,
    total: [...perDay.values()].reduce((a, b) => a + b, 0),
    lastDays: Array.from({ length: 14 }, (_, i) => ({ date: addDays(now, i - 13), count: perDay.get(addDays(now, i - 13)) ?? 0 })),
  }
}

export const reminderFor = (assignee: string | null, me: string) => !assignee || assignee === me

/** When a reminder should fire, in local time, or null if it cannot. */
export function reminderTime(state: State, r: Reminder): Date | null {
  if (r.at) return new Date(r.at)
  const due = state.tasks[r.taskId]?.due
  if (!due?.time || r.minutesBefore === null) return null
  const at = new Date(instant(due.date, due.time, due.tz).getTime() - r.minutesBefore * 60_000)
  return Number.isNaN(at.getTime()) ? null : at
}

const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1')
const compact = (date: string) => date.replace(/-/g, '')

export function toIcs(state: State, stamp = new Date()): string {
  const dtstamp = stamp.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
  const event = (t: Task) => {
    const { date, time } = t.due!
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return []
    let when: string[]
    if (time) {
      const tz = t.due!.tz
      // Fixed-zone tasks are written in UTC; floating ones carry no zone at all.
      const start = tz ? instant(date, time, tz) : new Date(`${date}T${time}:00Z`)
      const end = new Date(start.getTime() + (t.duration ?? 30) * 60_000)
      const fmt = (d: Date) => d.toISOString().slice(0, 19).replace(/[-:]/g, '') + (tz ? 'Z' : '')
      when = [`DTSTART:${fmt(start)}`, `DTEND:${fmt(end)}`]
    } else when = [`DTSTART;VALUE=DATE:${compact(date)}`, `DTEND;VALUE=DATE:${compact(addDays(date, 1))}`]
    return ['BEGIN:VEVENT', `UID:${t.id}@tickumami`, `DTSTAMP:${dtstamp}`, ...when, `SUMMARY:${icsText(t.title)}`, 'END:VEVENT']
  }
  // One record we cannot read must not break the whole feed.
  const events = openTasks(state).filter((t) => t.due).map((t) => {
    try {
      return event(t)
    } catch {
      return []
    }
  })
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//tickumami//EN', ...events.flat(), 'END:VCALENDAR', ''].join('\r\n')
}
