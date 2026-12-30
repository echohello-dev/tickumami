// Label naming, conflict checks, impact previews and saved-filter term updates.
import type { Filter, Label, State, Task } from './types.ts'
import { openTasks } from './views.ts'

const FILTER_SYNTAX = /[&|!(),*]/

export const normalizeLabelName = (raw: string) => raw.trim()

/** Names typed in the label manager hyphenate whitespace so quick add and templates can reference them. */
export const labelManagerName = (raw: string) => normalizeLabelName(raw).replace(/\s+/g, '-')

export const hasLabelSyntax = (name: string) => FILTER_SYNTAX.test(name)

export function findLabelConflict(labels: Record<string, Label>, name: string, exceptId?: string): Label | undefined {
  const wanted = normalizeLabelName(name).toLowerCase()
  return Object.values(labels).find((label) => label.id !== exceptId && label.name.toLowerCase() === wanted)
}

export function labelNameError(labels: Record<string, Label>, raw: string, exceptId?: string): string | null {
  const name = labelManagerName(raw)
  if (!name) return 'Label name cannot be empty.'
  if (hasLabelSyntax(name)) return 'Label names cannot contain & | ! ( ) , or *.'
  const conflict = findLabelConflict(labels, name, exceptId)
  if (conflict) return `A label named "${conflict.name}" already exists. Choose a different name.`
  return null
}

/** Matches an assignment spelling to the named record, preferring an exact record spelling over case. */
function assignmentMatchesLabel(assignment: string, name: string, records?: Record<string, Label>): boolean {
  const all = records ? Object.values(records) : []
  if (!all.length) return assignment.toLowerCase() === name.toLowerCase()
  const exact = all.find((label) => label.name === assignment)
  if (exact) return exact.name === name
  const matches = all.filter((label) => label.name.toLowerCase() === assignment.toLowerCase())
  return matches.length === 1 && matches[0]!.name === name
}

export function hasLabelAssignment(labels: string[], name: string, records?: Record<string, Label>): boolean {
  return labels.some((label) => assignmentMatchesLabel(label, name, records))
}

/** Trims assignments, preserves exact record spellings and falls back to a unique case-insensitive record. */
export function canonicalTaskLabels(labels: string[], records: Record<string, Label>): string[] {
  const all = Object.values(records)
  const exact = new Set(all.map((label) => label.name))
  const result: string[] = []
  const seen = new Set<string>()
  for (const raw of labels) {
    const trimmed = normalizeLabelName(raw)
    if (!trimmed) continue
    let canonical = trimmed
    if (!exact.has(trimmed)) {
      const matches = all.filter((label) => label.name.toLowerCase() === trimmed.toLowerCase())
      if (matches.length === 1) canonical = matches[0]!.name
    }
    if (seen.has(canonical)) continue
    seen.add(canonical)
    result.push(canonical)
  }
  return result
}

export function replaceLabelAssignment(labels: string[], from: string, to: string, records?: Record<string, Label>): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const label of labels) {
    const next = assignmentMatchesLabel(label, from, records) ? to : label
    if (seen.has(next)) continue
    seen.add(next)
    result.push(next)
  }
  return result
}

export function removeLabelAssignment(labels: string[], name: string, records?: Record<string, Label>): string[] {
  return labels.filter((label) => !assignmentMatchesLabel(label, name, records))
}

export function openTaskCount(state: State, name: string): number {
  return openTasks(state).filter((t) => hasLabelAssignment(t.labels, name, state.labels)).length
}

/** All tasks carrying the label, open first, for the removal preview. */
export function labelTasks(state: State, name: string): Task[] {
  return Object.values(state.tasks)
    .filter((t) => hasLabelAssignment(t.labels, name, state.labels))
    .sort((a, b) => Number(!!a.completedAt) - Number(!!b.completedAt) || a.title.localeCompare(b.title))
}

const exactLabelTerm = /^\s*@(.+?)\s*$/

function exactLabelTermSpelling(term: string): string | null {
  const match = term.match(exactLabelTerm)
  return match ? match[1]! : null
}

function termReferencesLabel(term: string, name: string, records?: Record<string, Label>): boolean {
  const spelling = exactLabelTermSpelling(term)
  if (spelling === null) return false
  const all = records ? Object.values(records) : []
  if (!all.length) return spelling.toLowerCase() === name.toLowerCase()
  const exact = all.find((label) => label.name === spelling)
  if (exact) return exact.name === name
  const matches = all.filter((label) => label.name.toLowerCase() === spelling.toLowerCase())
  return matches.length === 1 && matches[0]!.name === name
}

/** True when a saved filter contains an exact @name term, not a wildcard or longer name. */
export function filterReferencesLabel(query: string, name: string, records?: Record<string, Label>): boolean {
  return query.split(',').some((part) => (part.match(/[^&|!()]+/g) ?? []).some((term) => termReferencesLabel(term, name, records)))
}

/** Rewrites exact @old terms in every comma-separated filter query, leaving other terms untouched. */
export function renameLabelInQuery(query: string, from: string, to: string, records?: Record<string, Label>): string {
  return query
    .split(',')
    .map((part) =>
      part.replace(/[^&|!()]+/g, (term) => {
        if (!termReferencesLabel(term, from, records)) return term
        return term.replace(/^(\s*)@(.+?)(\s*)$/, (_match, lead: string, _name: string, trail: string) => `${lead}@${to}${trail}`)
      }),
    )
    .join(',')
}

export function labelFilters(state: State, name: string): Filter[] {
  return Object.values(state.filters)
    .filter((filter) => filterReferencesLabel(filter.query, name, state.labels))
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
}
