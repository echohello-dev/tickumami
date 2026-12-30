// Maps the documented Todoist API v1 responses onto our model. Ids are derived from theirs,
// and "add" ignores existing ids, so importing twice never duplicates or overwrites.
import { add } from './actions.ts'
import type { Command } from './reducer.ts'
import { COLORS, INBOX, type Due, type Priority } from './types.ts'

export interface TodoistData {
  projects?: any[]
  sections?: any[]
  items?: any[]
  labels?: any[]
  filters?: any[]
  notes?: any[]
  project_notes?: any[]
  reminders?: any[]
}

const id = (x: string | number) => `td-${x}`
const colour = (name: unknown) => COLORS[[...String(name ?? '')].reduce((n, c) => n + c.charCodeAt(0), 0) % COLORS.length]!
const hasId = (x: unknown): x is string | number => (typeof x === 'string' && x.length > 0) || (typeof x === 'number' && Number.isFinite(x))
const live = <T extends { id?: unknown; is_deleted?: boolean }>(items: unknown): T[] =>
  Array.isArray(items) ? items.filter((i): i is T => Boolean(i && typeof i === 'object' && hasId((i as T).id) && !(i as T).is_deleted)) : []

const isValidDate = (v: unknown): v is string => typeof v === 'string' && /^(19[7-9]\d|[2-9]\d{3})-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))
const isValidTime = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)
const isValidTimestamp = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && !Number.isNaN(Date.parse(v))
const isValidZone = (v: unknown): v is string => {
  if (typeof v !== 'string' || !v) return false
  try {
    return !!new Intl.DateTimeFormat('en', { timeZone: v })
  } catch {
    return false
  }
}

function formatInZone(instant: Date, tz: string | null): { date: string; time: string } | null {
  if (!Number.isFinite(instant.getTime())) return null
  if (tz) {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', {
        timeZone: tz,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
        .formatToParts(instant)
        .map((p) => [p.type, p.value]),
    )
    const hour = parts.hour === '24' ? '00' : parts.hour
    const date = `${parts.year!.padStart(4, '0')}-${parts.month}-${parts.day}`
    const time = `${hour}:${parts.minute}`
    return isValidDate(date) && isValidTime(time) ? { date, time } : null
  }
  const date = `${instant.getFullYear()}-${String(instant.getMonth() + 1).padStart(2, '0')}-${String(instant.getDate()).padStart(2, '0')}`
  const time = `${String(instant.getHours()).padStart(2, '0')}:${String(instant.getMinutes()).padStart(2, '0')}`
  return isValidDate(date) && isValidTime(time) ? { date, time } : null
}

export function mapDue(due: any): Due | null {
  if (!due || typeof due !== 'object' || typeof due.date !== 'string' || !due.date.trim()) return null
  const raw = due.date.trim()
  let tz = isValidZone(due.timezone) ? due.timezone : null
  const repeat = due.is_recurring && typeof due.string === 'string' && due.string.trim() ? due.string.trim().toLowerCase() : null

  let date: string
  let time: string | null = null
  if (/(?:Z|[+-]\d{2}:?\d{2})$/.test(raw)) {
    // The wall clock and the retained zone must describe the same instant.
    if (!tz && typeof due.timezone === 'string' && due.timezone.trim()) tz = 'UTC'
    const formatted = formatInZone(new Date(raw), tz)
    if (!formatted) return null
    date = formatted.date
    time = formatted.time
  } else {
    date = raw.slice(0, 10)
    if (!isValidDate(date)) return null
    if (raw.length > 10) {
      const candidate = raw.slice(11, 16)
      time = isValidTime(candidate) ? candidate : null
    }
  }
  return { date, time, tz, repeat }
}

function mapDeadline(deadline: any): string | null {
  if (!deadline || typeof deadline !== 'object' || typeof deadline.date !== 'string') return null
  const date = deadline.date.trim().slice(0, 10)
  return isValidDate(date) ? date : null
}

function mapPriority(raw: unknown): Priority {
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (Number.isInteger(n) && n >= 1 && n <= 4) return (5 - n) as Priority // Todoist counts 4 as most urgent
  return 4
}

function mapDuration(duration: any): number | null {
  if (!duration || typeof duration !== 'object') return null
  const amount = typeof duration.amount === 'number' ? duration.amount : Number(duration.amount)
  if (!Number.isFinite(amount) || amount < 0) return null
  const minutes = amount * (duration.unit === 'day' ? 1440 : 1)
  return minutes <= 525_600 ? minutes : null
}

const safeOrder = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

export function mapTodoist(data: TodoistData): Command[] {
  if (!data || typeof data !== 'object') return []
  const out: Command[] = []
  const projects = live<any>(data.projects)
  const inbox = projects.find((p) => p.inbox_project)?.id
  const project = (p: unknown) => (!hasId(p) || p === inbox ? INBOX : id(p))
  const actor = 'todoist import'

  // Parents first, so nested projects exist before their children on import or replay.
  const importableProjects = projects.filter((p) => p.id !== inbox)
  const projectById = new Map(importableProjects.map((p) => [p.id, p]))
  const projectDepth = (p: any, n = 0): number => (hasId(p?.parent_id) && projectById.has(p.parent_id) && n < 20 ? projectDepth(projectById.get(p.parent_id), n + 1) : n)
  for (const p of [...importableProjects].sort((a, b) => projectDepth(a) - projectDepth(b)))
    out.push(add('projects', {
      id: id(p.id),
      name: typeof p.name === 'string' && p.name ? p.name : 'Untitled',
      color: colour(p.color),
      parentId: hasId(p.parent_id) && p.parent_id !== p.id && projectById.has(p.parent_id) ? id(p.parent_id) : null,
      order: safeOrder(p.child_order),
      favorite: !!p.is_favorite,
      archived: !!p.is_archived,
      description: typeof p.description === 'string' ? p.description : '',
      layout: ['board', 'calendar'].includes(p.view_style) ? p.view_style : 'list',
    }, actor))

  for (const s of live<any>(data.sections))
    out.push(add('sections', {
      id: id(s.id),
      projectId: project(s.project_id),
      name: typeof s.name === 'string' && s.name ? s.name : 'Untitled',
      description: typeof s.description === 'string' ? s.description : '',
      order: safeOrder(s.section_order),
    }, actor))

  for (const l of live<any>(data.labels))
    out.push(add('labels', {
      id: id(l.id),
      name: typeof l.name === 'string' && l.name ? l.name : 'label',
      color: colour(l.color),
      order: safeOrder(l.item_order),
      favorite: !!l.is_favorite,
    }, actor))

  for (const f of live<any>(data.filters))
    out.push(add('filters', {
      id: id(f.id),
      name: typeof f.name === 'string' && f.name ? f.name : 'Filter',
      query: typeof f.query === 'string' ? f.query : '',
      color: colour(f.color),
      order: safeOrder(f.item_order),
      favorite: !!f.is_favorite,
    }, actor))

  // Parents first, so a sub-task can inherit its parent's place.
  const items = live<any>(data.items)
  const byId = new Map(items.map((t) => [t.id, t]))
  const depth = (t: any, n = 0): number => (hasId(t?.parent_id) && byId.has(t.parent_id) && n < 20 ? depth(byId.get(t.parent_id), n + 1) : n)
  for (const t of [...items].sort((a, b) => depth(a) - depth(b))) {
    const taskValue: Record<string, unknown> = {
      id: id(t.id),
      title: typeof t.content === 'string' && t.content ? t.content : t.content != null ? String(t.content) : 'Untitled',
      description: typeof t.description === 'string' ? t.description : '',
      projectId: project(t.project_id),
      sectionId: hasId(t.section_id) ? id(t.section_id) : null,
      parentId: hasId(t.parent_id) && t.parent_id !== t.id && byId.has(t.parent_id) ? id(t.parent_id) : null,
      priority: mapPriority(t.priority),
      labels: Array.isArray(t.labels) ? t.labels.filter((x: unknown): x is string => typeof x === 'string') : [],
      due: mapDue(t.due),
      deadline: mapDeadline(t.deadline),
      duration: mapDuration(t.duration),
      order: safeOrder(t.child_order),
      completedAt: isValidTimestamp(t.completed_at) ? t.completed_at : t.checked ? new Date().toISOString() : null,
    }
    if (isValidTimestamp(t.added_at)) taskValue.createdAt = t.added_at
    out.push(add('tasks', taskValue, actor))
  }

  for (const n of [...live<any>(data.notes), ...live<any>(data.project_notes)]) {
    const commentValue: Record<string, unknown> = {
      id: id(n.id),
      taskId: hasId(n.item_id) ? id(n.item_id) : null,
      projectId: hasId(n.item_id) ? null : project(n.project_id),
      body: typeof n.content === 'string' ? n.content : '',
      attachment: n.file_attachment?.file_url && typeof n.file_attachment.file_url === 'string'
        ? {
            name: typeof n.file_attachment.file_name === 'string' && n.file_attachment.file_name ? n.file_attachment.file_name : 'file',
            url: n.file_attachment.file_url,
            type: typeof n.file_attachment.file_type === 'string' ? n.file_attachment.file_type : '',
            size: typeof n.file_attachment.file_size === 'number' && Number.isFinite(n.file_attachment.file_size) && n.file_attachment.file_size >= 0 ? n.file_attachment.file_size : 0,
          }
        : null,
    }
    if (isValidTimestamp(n.posted_at)) commentValue.createdAt = n.posted_at
    out.push(add('comments', commentValue, actor))
  }

  for (const r of live<any>(data.reminders)) {
    if (r.type === 'location' || !hasId(r.item_id)) continue
    const offset = typeof r.minute_offset === 'number' && Number.isFinite(r.minute_offset) ? r.minute_offset : 0
    out.push(add('reminders', {
      id: id(r.id),
      taskId: id(r.item_id),
      minutesBefore: r.type === 'relative' ? offset : null,
      at: r.type === 'absolute' && typeof r.due?.date === 'string' ? r.due.date : null,
      urgent: !!r.is_urgent,
    }, actor))
  }
  return out
}
