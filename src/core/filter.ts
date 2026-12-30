// Filter queries: terms joined with & | ! and parentheses; commas make separate lists.
import { addDays, today } from './dates.ts'
import { parseDate } from './parse-date.ts'
import { isProjectArchived } from './projects.ts'
import type { State, Task } from './types.ts'

export type Predicate = (task: Task) => boolean

const wildcard = (pattern: string) => new RegExp(`^${pattern.trim().split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i')

function projectIds(state: State, name: string, withChildren: boolean): Set<string> {
  const re = wildcard(name)
  const ids = new Set(Object.values(state.projects).filter((p) => re.test(p.name)).map((p) => p.id))
  if (withChildren)
    for (let grew = true; grew; ) {
      grew = false
      for (const p of Object.values(state.projects))
        if (p.parentId && ids.has(p.parentId) && !ids.has(p.id)) {
          ids.add(p.id)
          grew = true
        }
    }
  return ids
}

function term(raw: string, state: State, now: string): Predicate {
  const s = raw.trim()
  const l = s.toLowerCase()
  let m: RegExpMatchArray | null
  const date = (text: string) => {
    const d = parseDate(text, now)
    if (!d) throw new Error(`Unrecognised date "${text.trim()}"`)
    return d
  }
  if (l === 'view all' || l === 'all') return () => true
  if (l === 'today' || l === 'tomorrow' || l === 'yesterday') return (t) => t.due?.date === date(l)
  if (l === 'overdue' || l === 'od') return (t) => !!t.due && t.due.date < now
  if (l === 'no date') return (t) => !t.due
  if (l === 'no time') return (t) => !t.due?.time
  if (l === 'no deadline') return (t) => !t.deadline
  if (l === 'deadline') return (t) => !!t.deadline
  if (l === 'recurring') return (t) => !!t.due?.repeat
  if (l === 'unassigned') return (t) => !t.assignee
  if (l === 'assigned') return (t) => !!t.assignee
  if ((m = s.match(/^assigned to\s*:\s*(.+)$/i))) {
    const re = wildcard(m[1]!)
    return (t) => !!t.assignee && re.test(t.assignee)
  }
  if (l === 'subtask') return (t) => !!t.parentId
  if (l === 'no priority') return (t) => t.priority === 4
  if (l === 'no labels') return (t) => t.labels.length === 0
  if (l === 'created today') return (t) => today(new Date(t.createdAt)) === now
  if ((m = l.match(/^p([1-4])$/))) return (t) => t.priority === Number(m![1])
  if ((m = l.match(/^(?:next )?(\d+) days?$/))) {
    const end = addDays(now, Number(m[1]) - 1)
    return (t) => !!t.due && t.due.date >= now && t.due.date <= end
  }
  if ((m = s.match(/^(due|date|deadline)(?: (before|after))?\s*:\s*(.+)$/i))) {
    const d = date(m[3]!)
    const pick = (t: Task) => (m![1]!.toLowerCase() === 'deadline' ? t.deadline : t.due?.date) ?? null
    const op = m[2]?.toLowerCase()
    return (t) => {
      const v = pick(t)
      return v !== null && (op === 'before' ? v < d : op === 'after' ? v > d : v === d)
    }
  }
  if ((m = s.match(/^search\s*:\s*(.+)$/i))) {
    const q = m[1]!.trim().toLowerCase()
    return (t) => `${t.title}\n${t.description}`.toLowerCase().includes(q)
  }
  if (s.startsWith('@')) {
    const re = wildcard(s.slice(1))
    return (t) => t.labels.some((x) => re.test(x))
  }
  if (s.startsWith('#')) {
    const deep = s.startsWith('##')
    const ids = projectIds(state, s.slice(deep ? 2 : 1), deep)
    return (t) => ids.has(t.projectId)
  }
  if (s.startsWith('/')) {
    const re = wildcard(s.slice(1))
    return (t) => !!t.sectionId && re.test(state.sections[t.sectionId]?.name ?? '')
  }
  throw new Error(`Unrecognised filter term "${s}"`)
}

function compile(query: string, state: State, now: string): Predicate {
  const tokens = query.match(/[&|!()]|[^&|!()]+/g)?.map((t) => t.trim()).filter(Boolean) ?? []
  let i = 0
  const or = (): Predicate => {
    let left = and()
    while (tokens[i] === '|') {
      i++
      const a = left
      const b = and()
      left = (t) => a(t) || b(t)
    }
    return left
  }
  const and = (): Predicate => {
    let left = not()
    while (tokens[i] === '&') {
      i++
      const a = left
      const b = not()
      left = (t) => a(t) && b(t)
    }
    return left
  }
  const not = (): Predicate => {
    const tok = tokens[i++]
    if (tok === '!') {
      const p = not()
      return (t) => !p(t)
    }
    if (tok === '(') {
      const p = or()
      if (tokens[i++] !== ')') throw new Error('Missing ")"')
      return p
    }
    if (!tok || '&|)'.includes(tok)) throw new Error('Filter is incomplete')
    return term(tok, state, now)
  }
  const result = or()
  if (i < tokens.length) throw new Error(`Unexpected "${tokens[i]}"`)
  return result
}

/** Runs a query over open tasks, one result list per comma-separated part. */
export function runFilter(query: string, state: State, now = today()): { query: string; tasks: Task[] }[] {
  const open = Object.values(state.tasks).filter((t) => !t.completedAt && !isProjectArchived(state, t.projectId))
  return query.split(',').map((q) => ({ query: q.trim(), tasks: open.filter(compile(q, state, now)) }))
}
