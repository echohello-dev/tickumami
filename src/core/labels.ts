// Label naming, conflict checks, impact previews and saved-filter term updates.
import type { Filter, Label, State, Task } from './types.ts'

export const normalizeLabelName = (raw: string) => raw.trim().replace(/\s+/g, '-')

export function findLabelConflict(labels: Record<string, Label>, name: string, exceptId?: string): Label | undefined {
  const wanted = normalizeLabelName(name).toLowerCase()
  return Object.values(labels).find((label) => label.id !== exceptId && label.name.toLowerCase() === wanted)
}

export function labelNameError(labels: Record<string, Label>, raw: string, exceptId?: string): string | null {
  const name = normalizeLabelName(raw)
  if (!name) return 'Label name cannot be empty.'
  const conflict = findLabelConflict(labels, name, exceptId)
  if (conflict) return `A label named "${conflict.name}" already exists. Choose a different name.`
  return null
}

export function openTaskCount(state: State, name: string): number {
  return Object.values(state.tasks).filter((t) => !t.completedAt && !state.projects[t.projectId]?.archived && t.labels.includes(name)).length
}

/** All tasks carrying the label, open first, for the removal preview. */
export function labelTasks(state: State, name: string): Task[] {
  return Object.values(state.tasks)
    .filter((t) => t.labels.includes(name))
    .sort((a, b) => Number(!!a.completedAt) - Number(!!b.completedAt) || a.title.localeCompare(b.title))
}

const exactLabelTerm = /^\s*@(.+?)\s*$/

function exactLabelTermName(term: string): string | null {
  const match = term.match(exactLabelTerm)
  return match ? match[1]!.toLowerCase() : null
}

/** True when a saved filter contains an exact @name term, not a wildcard or longer name. */
export function filterReferencesLabel(query: string, name: string): boolean {
  const wanted = name.toLowerCase()
  return query.split(',').some((part) => (part.match(/[^&|!()]+/g) ?? []).some((term) => exactLabelTermName(term) === wanted))
}

/** Rewrites exact @old terms in every comma-separated filter query, leaving other terms untouched. */
export function renameLabelInQuery(query: string, from: string, to: string): string {
  const wanted = from.toLowerCase()
  return query
    .split(',')
    .map((part) =>
      part.replace(/[^&|!()]+/g, (term) => {
        if (exactLabelTermName(term) !== wanted) return term
        return term.replace(/^(\s*)@(.+?)(\s*)$/, (_match, lead: string, _name: string, trail: string) => `${lead}@${to}${trail}`)
      }),
    )
    .join(',')
}

export function labelFilters(state: State, name: string): Filter[] {
  return Object.values(state.filters)
    .filter((filter) => filterReferencesLabel(filter.query, name))
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
}
