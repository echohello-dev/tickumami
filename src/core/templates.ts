// Project templates travel as CSV: type,title,description,priority,indent,date,labels
import { today } from './dates.ts'
import { parseQuickAdd } from './quickadd.ts'
import type { Change, ID, State } from './types.ts'

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') cell += text[++i]
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',') (row.push(cell), (cell = ''))
    else if (c === '\n') (row.push(cell), rows.push(row), (row = []), (cell = ''))
    else if (c !== '\r') cell += c
  }
  if (cell || row.length) (row.push(cell), rows.push(row))
  return rows.filter((r) => r.some(Boolean))
}

const quote = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

export function projectToCsv(state: State, projectId: ID): string {
  const rows = [['type', 'title', 'description', 'priority', 'indent', 'date', 'labels']]
  const tasks = Object.values(state.tasks).filter((t) => t.projectId === projectId && !t.completedAt).sort((a, b) => a.order - b.order)
  const emit = (sectionId: ID | null, parentId: ID | null, indent: number) => {
    for (const t of tasks.filter((t) => t.parentId === parentId && t.sectionId === sectionId)) {
      rows.push(['task', t.title, t.description, String(t.priority), String(indent), t.due?.repeat ?? t.due?.date ?? '', t.labels.join(' ')])
      emit(sectionId, t.id, indent + 1)
    }
  }
  emit(null, null, 1)
  for (const s of Object.values(state.sections).filter((s) => s.projectId === projectId).sort((a, b) => a.order - b.order)) {
    rows.push(['section', s.name, s.description, '', '', '', ''])
    emit(s.id, null, 1)
  }
  return rows.map((r) => r.map(quote).join(',')).join('\n') + '\n'
}

export function csvToTasks(csv: string, seed: string, projectId: ID, state: State, at: string): ({ kind: 'tasks'; value: State['tasks'][string] } | { kind: 'sections'; value: State['sections'][string] })[] {
  const out: Extract<Change, { value: unknown }>[] = []
  const stack: ID[] = []
  let sectionId: ID | null = null
  let order = Math.max(0, ...Object.values(state.tasks).map((t) => t.order))
  parseCsv(csv).slice(1).forEach(([type, title = '', description = '', priority, indent, date = '', labels = ''], i) => {
    const id = `${seed}-${i}`
    if (type === 'section') {
      sectionId = id
      stack.length = 0
      out.push({ kind: 'sections', id, value: { id, projectId, name: title, description, order: ++order, collapsed: false } })
    } else if (type === 'task') {
      const depth = Math.max(1, Math.min(Number(indent) || 1, stack.length + 1))
      stack.length = depth - 1
      const due = date ? parseQuickAdd(date, { now: today(new Date(at)) }).due : null
      out.push({
        kind: 'tasks',
        id,
        value: { id, projectId, sectionId, parentId: stack[depth - 2] ?? null, title, description, priority: ([1, 2, 3, 4].includes(Number(priority)) ? Number(priority) : 4) as 1, labels: labels.split(' ').filter(Boolean), due, deadline: null, duration: null, order: ++order, createdAt: at, completedAt: null, uncompletable: false, collapsed: false, assignee: null },
      })
      stack.push(id)
    }
  })
  return out as ReturnType<typeof csvToTasks>
}
