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
const colour = (name: string) => COLORS[[...String(name)].reduce((n, c) => n + c.charCodeAt(0), 0) % COLORS.length]!
const live = <T extends { is_deleted?: boolean }>(items: T[] = []) => items.filter((i) => !i.is_deleted)

export function mapDue(due: any): Due | null {
  if (!due?.date) return null
  let date = String(due.date).slice(0, 10)
  let time: string | null = String(due.date).length > 10 ? String(due.date).slice(11, 16) : null
  if (String(due.date).endsWith('Z')) {
    // Fixed-zone times arrive in UTC; show them in this machine's local time.
    const local = new Date(due.date)
    date = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`
    time = local.toTimeString().slice(0, 5)
  }
  return { date, time, tz: due.timezone ?? null, repeat: due.is_recurring ? String(due.string).toLowerCase() : null }
}

export function mapTodoist(data: TodoistData): Command[] {
  const out: Command[] = []
  const inbox = live(data.projects).find((p) => p.inbox_project)?.id
  const project = (p: string) => (p === inbox ? INBOX : id(p))
  const actor = 'todoist import'

  for (const p of live(data.projects))
    if (p.id !== inbox)
      out.push(add('projects', { id: id(p.id), name: p.name, color: colour(p.color), parentId: p.parent_id ? id(p.parent_id) : null, order: p.child_order ?? 0, favorite: !!p.is_favorite, archived: !!p.is_archived, description: p.description ?? '', layout: ['board', 'calendar'].includes(p.view_style) ? p.view_style : 'list' }, actor))
  for (const s of live(data.sections)) out.push(add('sections', { id: id(s.id), projectId: project(s.project_id), name: s.name, description: s.description ?? '', order: s.section_order ?? 0 }, actor))
  for (const l of live(data.labels)) out.push(add('labels', { id: id(l.id), name: l.name, color: colour(l.color), order: l.item_order ?? 0, favorite: !!l.is_favorite }, actor))
  for (const f of live(data.filters)) out.push(add('filters', { id: id(f.id), name: f.name, query: f.query, color: colour(f.color), order: f.item_order ?? 0, favorite: !!f.is_favorite }, actor))

  // Parents first, so a sub-task can inherit its parent's place.
  const items = live(data.items)
  const byId = new Map(items.map((t) => [t.id, t]))
  const depth = (t: any, n = 0): number => (t?.parent_id && byId.has(t.parent_id) && n < 20 ? depth(byId.get(t.parent_id), n + 1) : n)
  for (const t of [...items].sort((a, b) => depth(a) - depth(b)))
    out.push(add('tasks', {
      id: id(t.id), title: t.content, description: t.description ?? '', projectId: project(t.project_id),
      sectionId: t.section_id ? id(t.section_id) : null, parentId: t.parent_id && byId.has(t.parent_id) ? id(t.parent_id) : null,
      priority: (5 - (t.priority ?? 1)) as Priority, // their API counts 4 as most urgent
      labels: t.labels ?? [], due: mapDue(t.due), deadline: t.deadline?.date ?? null,
      duration: t.duration ? t.duration.amount * (t.duration.unit === 'day' ? 1440 : 1) : null,
      order: t.child_order ?? 0, createdAt: t.added_at, completedAt: t.completed_at ?? (t.checked ? new Date().toISOString() : null),
    }, actor))

  for (const n of [...live(data.notes), ...live(data.project_notes)])
    out.push(add('comments', {
      id: id(n.id), taskId: n.item_id ? id(n.item_id) : null, projectId: n.item_id ? null : project(n.project_id), body: n.content ?? '', createdAt: n.posted_at,
      attachment: n.file_attachment?.file_url ? { name: n.file_attachment.file_name ?? 'file', url: n.file_attachment.file_url, type: n.file_attachment.file_type ?? '', size: n.file_attachment.file_size ?? 0 } : null,
    }, actor))
  for (const r of live(data.reminders)) {
    if (r.type === 'location') continue
    out.push(add('reminders', { id: id(r.id), taskId: id(r.item_id), minutesBefore: r.type === 'relative' ? (r.minute_offset ?? 0) : null, at: r.type === 'absolute' ? (r.due?.date ?? null) : null, urgent: !!r.is_urgent }, actor))
  }
  return out
}
