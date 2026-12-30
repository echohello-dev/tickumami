// Pure helpers for the Quick Add composer: inline token sync, suggestions and a merged draft view.
// Kept free of React so the rules can be unit tested without a browser.
import type { Match, Parsed } from '../core/quickadd.ts'
import { today } from '../core/dates.ts'
import { isProjectArchived, taskProjectDestinations } from '../core/projects.ts'
import { firstOccurrence } from '../core/recurrence.ts'
import { INBOX, type ID, type Priority, type Project, type State, type Task } from '../core/types.ts'

/** The subset of a task that supplies starting context for a new entry. */
export type ComposerBase = Pick<
  Partial<Task>,
  'projectId' | 'sectionId' | 'parentId' | 'priority' | 'labels' | 'due' | 'deadline' | 'duration' | 'assignee'
>

export function normalizeContext(context?: Partial<Task>): ComposerBase {
  if (!context) return {}
  const base: ComposerBase = {}
  if (context.projectId !== undefined) base.projectId = context.projectId
  if (context.sectionId !== undefined) base.sectionId = context.sectionId
  if (context.parentId !== undefined) base.parentId = context.parentId
  if (context.priority !== undefined) base.priority = context.priority
  if (context.labels !== undefined) base.labels = [...context.labels]
  if (context.due !== undefined) base.due = context.due ? { ...context.due } : null
  if (context.deadline !== undefined) base.deadline = context.deadline
  if (context.duration !== undefined) base.duration = context.duration
  if (context.assignee !== undefined) base.assignee = context.assignee
  return base
}

/** Omits undefined keys so properties do not overwrite reducer defaults with undefined. */
export function contextForCommands(base: ComposerBase): Partial<Task> {
  const out: Partial<Task> = {}
  if (base.projectId !== undefined) out.projectId = base.projectId
  if (base.sectionId !== undefined) out.sectionId = base.sectionId
  if (base.parentId !== undefined) out.parentId = base.parentId
  if (base.priority !== undefined) out.priority = base.priority
  if (base.labels !== undefined) out.labels = [...base.labels]
  if (base.due !== undefined) out.due = base.due ? { ...base.due } : null
  if (base.deadline !== undefined) out.deadline = base.deadline
  if (base.duration !== undefined) out.duration = base.duration
  if (base.assignee !== undefined) out.assignee = base.assignee
  return out
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const tidy = (s: string) => s.replace(/[ \t]{2,}/g, ' ').replace(/^ +| +$/g, '')
const boundedRegExp = (phrase: string) => new RegExp(`(^|\\s)${escapeRegExp(phrase)}(?=$|[\\s,.;])`, 'i')

export function hasPhrase(text: string, phrase: string): boolean {
  return phrase.length > 0 && boundedRegExp(phrase).test(text)
}

/** Removes the first bounded occurrence of `phrase`; returns the text unchanged when absent. */
export function removePhrase(text: string, phrase: string): string {
  if (!phrase) return text
  const match = boundedRegExp(phrase).exec(text)
  if (!match) return text
  const start = match.index + match[1]!.length
  return tidy(text.slice(0, start) + text.slice(start + phrase.length))
}

/** Replaces the first bounded occurrence of `phrase`, or appends `replacement` when absent. */
export function replacePhrase(text: string, phrase: string, replacement: string): string {
  const next = replacement.trim()
  if (phrase) {
    const match = boundedRegExp(phrase).exec(text)
    if (match) {
      const start = match.index + match[1]!.length
      const end = start + phrase.length
      if (!next) return tidy(text.slice(0, start) + text.slice(end))
      return tidy(text.slice(0, start) + next + text.slice(end))
    }
  }
  if (!next) return text
  return appendPhrase(text, next)
}

export function appendPhrase(text: string, phrase: string): string {
  const p = phrase.trim()
  if (!p) return text
  const t = text.replace(/\s+$/, '')
  return t ? `${t} ${p}` : p
}

export function removeMatch(text: string, match: Match | undefined): string {
  return match ? removePhrase(text, match.text) : text
}

export function removeMatchesKind(text: string, parsed: Parsed, kind: Match['kind']): string {
  let next = text
  for (const match of parsed.matches.filter((m) => m.kind === kind)) next = removePhrase(next, match.text)
  return next
}

export function firstMatch(parsed: Parsed, kind: Match['kind']): Match | undefined {
  return parsed.matches.find((m) => m.kind === kind)
}

export function removeLabelToken(text: string, parsed: Parsed, name: string): string {
  let next = text
  for (const match of parsed.matches) {
    if (match.kind === 'label' && match.text.slice(1).toLowerCase() === name.toLowerCase()) next = removePhrase(next, match.text)
  }
  return next
}

export interface ActiveToken {
  sigil: '#' | '/' | '@'
  query: string
  start: number
  end: number
}

/** The `#`, `/` or `@` token under the caret, including text on either side of the caret. */
export function activeTokenAt(text: string, caret: number | null | undefined): ActiveToken | null {
  if (caret === null || caret === undefined) return null
  const pos = Math.max(0, Math.min(caret, text.length))
  let start = pos
  while (start > 0 && !/\s/.test(text[start - 1]!)) start--
  let end = pos
  while (end < text.length && !/\s/.test(text[end]!)) end++
  const raw = text.slice(start, end)
  const match = raw.match(/^([#/@])([^\s#/@,.;]*)$/)
  if (!match) return null
  return { sigil: match[1] as ActiveToken['sigil'], query: match[2]!, start, end }
}

/** Replaces the active token with a completed one and a trailing space so typing can continue. */
export function commitActiveToken(text: string, token: ActiveToken, insert: string): { text: string; caret: number } {
  const replacement = `${token.sigil}${insert.trim()}`
  const before = text.slice(0, token.start)
  const after = text.slice(token.end).replace(/^\s+/, '')
  const next = `${before}${replacement}${after ? ` ${after}` : ' '}`
  return { text: next, caret: before.length + replacement.length + 1 }
}

export interface Suggestion {
  key: string
  kind: 'existing' | 'create'
  label: string
  insert: string
  id?: ID
  detail?: string
  selected?: boolean
}

export interface SuggestionSet {
  existingTitle: string
  createTitle: string
  existing: Suggestion[]
  create: Suggestion | null
}

export type SuggestionKind = 'project' | 'section' | 'label'

/** Full parent path for a project, safe even if parent links are malformed. */
export function projectPath(state: State, project: Project): string {
  const names: string[] = []
  const seen = new Set<ID>()
  let current: Project | undefined = project
  while (current && !seen.has(current.id)) {
    seen.add(current.id)
    names.unshift(current.name)
    current = current.parentId ? state.projects[current.parentId] : undefined
  }
  return names.join(' / ')
}

export function buildSuggestions(
  kind: SuggestionKind,
  state: State,
  opts: { query: string; projectId?: ID | null; projectName?: string; sectionId?: ID | null; selectedLabels?: string[] } = { query: '' },
): SuggestionSet {
  const query = opts.query.trim()
  const q = query.toLowerCase()
  const selectedLabels = new Set((opts.selectedLabels ?? []).map((l) => l.toLowerCase()))

  const exactFirst = <T extends { name: string }>(items: T[]) =>
    items.sort((a, b) => Number(b.name.toLowerCase() === q) - Number(a.name.toLowerCase() === q))
  // Explicit creation is only offered when the parser can round-trip the new name as one token.
  const canCreate = query.length > 0 && !/\s/.test(query)

  if (kind === 'project') {
    // Destinations follow the same archive-aware rule as the sidebar and move pickers.
    const projects = [...taskProjectDestinations(state)]
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
    const matches = projects
      .map((p) => ({ project: p, path: projectPath(state, p) }))
      .filter(({ project, path }) => !q || project.name.toLowerCase().includes(q) || path.toLowerCase().includes(q))
      .sort((a, b) => Number(b.project.name.toLowerCase() === q) - Number(a.project.name.toLowerCase() === q))
    const existing = matches.map(({ project, path }): Suggestion => ({
      key: `project:${project.id}`,
      kind: 'existing',
      id: project.id,
      label: path,
      insert: project.name,
      detail: path !== project.name ? 'Project' : undefined,
      selected: opts.projectId === project.id,
    }))
    const exact = projects.some((p) => p.name.toLowerCase() === q)
    const create = canCreate && !exact
      ? { key: 'project:create', kind: 'create' as const, label: `Create project "${query}"`, insert: query, detail: 'New project' }
      : null
    return { existingTitle: 'Existing projects', createTitle: 'Create', existing, create }
  }

  if (kind === 'section') {
    const projectId = opts.projectId ?? null
    const sections = projectId && state.projects[projectId] && !isProjectArchived(state, projectId)
      ? Object.values(state.sections)
          .filter((s) => s.projectId === projectId)
          .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
      : []
    const existing = exactFirst(sections.filter((s) => !q || s.name.toLowerCase().includes(q))).map((s): Suggestion => ({
      key: `section:${s.id}`,
      kind: 'existing',
      id: s.id,
      label: s.name,
      insert: s.name,
      selected: opts.sectionId === s.id,
    }))
    const exact = sections.some((s) => s.name.toLowerCase() === q)
    const create = canCreate && !exact
      ? { key: 'section:create', kind: 'create' as const, label: `Create section "${query}"`, insert: query, detail: opts.projectName ? `New section in ${opts.projectName}` : 'New section' }
      : null
    return {
      existingTitle: opts.projectName ? `Existing sections in ${opts.projectName}` : 'Existing sections',
      createTitle: 'Create',
      existing,
      create,
    }
  }

  const labels = Object.values(state.labels).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
  const existing = exactFirst(labels.filter((l) => !q || l.name.toLowerCase().includes(q))).map((l): Suggestion => ({
    key: `label:${l.id}`,
    kind: 'existing',
    id: l.id,
    label: `@${l.name}`,
    insert: l.name,
    selected: selectedLabels.has(l.name.toLowerCase()),
  }))
  const exact = labels.some((l) => l.name.toLowerCase() === q)
  const create = canCreate && !exact
    ? { key: 'label:create', kind: 'create' as const, label: `Create label "${query}"`, insert: query, detail: 'New label' }
    : null
  return { existingTitle: 'Existing labels', createTitle: 'Create', existing, create }
}

export interface DraftLabel {
  name: string
  existing: boolean
  fromText: boolean
  fromContext: boolean
}

export interface DraftFields {
  project: { id: ID | null; name: string; isNew: boolean }
  section: { id: ID | null; name: string; isNew: boolean } | null
  labels: DraftLabel[]
  priority: Priority
  priorityFromText: boolean
  due: { date: string; time: string | null; repeat: string | null } | null
  dueFromText: boolean
  reminderMinutes: number | null
  deadline: string | null
  duration: number | null
  assignee: string | null
}

/** Merges inline parsed phrases with the starting context into the values shown by the composer controls. */
export function deriveDraft(state: State, parsed: Parsed, base: ComposerBase): DraftFields {
  const destinations = taskProjectDestinations(state)
  const findProject = (name: string) => destinations.find((p) => p.name.toLowerCase() === name.toLowerCase())
  const parsedProject = parsed.project ? findProject(parsed.project) : undefined
  const fallbackProject =
    base.projectId && state.projects[base.projectId] && !isProjectArchived(state, base.projectId)
      ? state.projects[base.projectId]
      : state.projects[INBOX]
  const project = parsed.project
    ? parsedProject
      ? { id: parsedProject.id, name: parsedProject.name, isNew: false }
      : { id: null, name: parsed.project, isNew: true }
    : fallbackProject
      ? { id: fallbackProject.id, name: fallbackProject.name, isNew: false }
      : { id: INBOX, name: 'Inbox', isNew: false }
  const effectiveProjectId = project.id

  let section: DraftFields['section'] = null
  if (parsed.section) {
    const existing = effectiveProjectId
      ? Object.values(state.sections).find(
          (s) => s.projectId === effectiveProjectId && s.name.toLowerCase() === parsed.section!.toLowerCase(),
        )
      : undefined
    section = existing
      ? { id: existing.id, name: existing.name, isNew: false }
      : { id: null, name: parsed.section, isNew: true }
  } else if (base.sectionId) {
    const baseSection = state.sections[base.sectionId]
    if (baseSection && baseSection.projectId === effectiveProjectId) {
      section = { id: baseSection.id, name: baseSection.name, isNew: false }
    }
  }

  const labels: DraftLabel[] = []
  const addLabel = (raw: string, origin: 'text' | 'context') => {
    const existing = Object.values(state.labels).find((l) => l.name.toLowerCase() === raw.toLowerCase())
    const name = existing ? existing.name : raw
    const found = labels.find((l) => l.name.toLowerCase() === name.toLowerCase())
    if (found) {
      if (origin === 'text') found.fromText = true
      else found.fromContext = true
      return
    }
    labels.push({ name, existing: !!existing, fromText: origin === 'text', fromContext: origin === 'context' })
  }
  for (const label of base.labels ?? []) addLabel(label, 'context')
  for (const label of parsed.labels) addLabel(label, 'text')

  const priority: Priority = parsed.priority ?? base.priority ?? 4
  const due = parsed.due
    ? { date: parsed.due.date, time: parsed.due.time ?? null, repeat: parsed.due.repeat ?? null }
    : base.due
      ? { date: base.due.date, time: base.due.time ?? null, repeat: base.due.repeat ?? null }
      : null

  return {
    project,
    section,
    labels,
    priority,
    priorityFromText: parsed.priority !== null,
    due,
    dueFromText: parsed.due !== null,
    reminderMinutes: parsed.reminderMinutes,
    deadline: parsed.deadline ?? base.deadline ?? null,
    duration: parsed.duration ?? base.duration ?? null,
    assignee: parsed.assignee ?? base.assignee ?? null,
  }
}

/** Structured composer state: control selections are authoritative and typed tokens update affected fields. */
export interface ComposerFields {
  project: { id: ID | null; name: string; isNew: boolean }
  section: { id: ID | null; name: string; isNew: boolean } | null
  labels: string[]
  priority: Priority
  due: { date: string; time: string | null; repeat: string | null } | null
  reminderMinutes: number | null
  noReminder: boolean
  deadline: string | null
  duration: number | null
  assignee: string | null
}

export interface ComposerDraft {
  project: { id: ID | null; name: string }
  section: { id: ID | null; name: string } | null
  labels: string[]
  priority: Priority
  due: { date: string; time: string | null; repeat: string | null } | null
  deadline: string | null
  duration: number | null
  assignee: string | null
  reminderMinutes: number | null
  noReminder: boolean
}

export function initialFields(state: State, parsed: Parsed, base: ComposerBase): ComposerFields {
  const draft = deriveDraft(state, parsed, base)
  return {
    project: { ...draft.project },
    section: draft.section ? { ...draft.section } : null,
    labels: draft.labels.map((l) => l.name),
    priority: draft.priority,
    due: draft.due ? { ...draft.due } : null,
    reminderMinutes: draft.reminderMinutes,
    noReminder: false,
    deadline: draft.deadline,
    duration: draft.duration,
    assignee: draft.assignee,
  }
}

export function draftForCommands(fields: ComposerFields): ComposerDraft {
  return {
    project: { id: fields.project.id, name: fields.project.name },
    section: fields.section ? { id: fields.section.id, name: fields.section.name } : null,
    labels: [...fields.labels],
    priority: fields.priority,
    due: fields.due ? { ...fields.due } : null,
    deadline: fields.deadline,
    duration: fields.duration,
    assignee: fields.assignee,
    reminderMinutes: fields.reminderMinutes,
    noReminder: fields.noReminder,
  }
}

function canonicalLabels(state: State, names: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of names) {
    const name = Object.values(state.labels).find((l) => l.name.toLowerCase() === raw.toLowerCase())?.name ?? raw
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(name)
  }
  return out
}

const lower = (value: string | null | undefined) => (value ?? '').toLowerCase()
const kindSignature = (parsed: Parsed, kinds: Match['kind'][]) =>
  parsed.matches
    .filter((m) => kinds.includes(m.kind))
    .map((m) => `${m.kind}:${m.text.toLowerCase()}`)
    .join('|')

/**
 * Applies typed-token changes from `prevParsed` to `nextParsed` onto the structured fields,
 * leaving control-selected values that have no text token untouched.
 */
export function syncFieldsFromParsed(state: State, fields: ComposerFields, prevParsed: Parsed, nextParsed: Parsed, base: ComposerBase, now = today()): ComposerFields {
  const draft = deriveDraft(state, nextParsed, base)
  const next: ComposerFields = {
    project: { ...fields.project },
    section: fields.section ? { ...fields.section } : null,
    labels: [...fields.labels],
    priority: fields.priority,
    due: fields.due ? { ...fields.due } : null,
    reminderMinutes: fields.reminderMinutes,
    noReminder: fields.noReminder,
    deadline: fields.deadline,
    duration: fields.duration,
    assignee: fields.assignee,
  }
  const projectChanged = lower(prevParsed.project) !== lower(nextParsed.project)
  if (projectChanged) next.project = { ...draft.project }
  if (projectChanged || lower(prevParsed.section) !== lower(nextParsed.section)) {
    next.section = draft.section ? { ...draft.section } : null
  } else if (next.section) {
    if (next.section.id) {
      const projectId = next.project.id
      if (!projectId || state.sections[next.section.id]?.projectId !== projectId) next.section = draft.section ? { ...draft.section } : null
    } else if (!next.project.id && !next.project.isNew) {
      next.section = draft.section ? { ...draft.section } : null
    }
  }

  const prevLabelNames = canonicalLabels(state, prevParsed.labels)
  const nextLabelNames = canonicalLabels(state, nextParsed.labels)
  const prevKeys = prevLabelNames.map((n) => n.toLowerCase()).sort()
  const nextKeys = nextLabelNames.map((n) => n.toLowerCase()).sort()
  if (prevKeys.join('|') !== nextKeys.join('|')) {
    const baseKeys = new Set(canonicalLabels(state, base.labels ?? []).map((n) => n.toLowerCase()))
    const current = new Map(next.labels.map((name) => [name.toLowerCase(), name]))
    const remaining = new Set(nextKeys)
    for (const key of prevKeys) {
      if (remaining.has(key) || baseKeys.has(key)) continue
      current.delete(key)
    }
    for (const name of nextLabelNames) current.set(name.toLowerCase(), name)
    next.labels = [...current.values()]
  }

  if ((prevParsed.priority ?? null) !== (nextParsed.priority ?? null)) next.priority = draft.priority

  const prevDate = kindSignature(prevParsed, ['date'])
  const nextDate = kindSignature(nextParsed, ['date'])
  const prevTime = kindSignature(prevParsed, ['time'])
  const nextTime = kindSignature(nextParsed, ['time'])
  const prevRepeat = kindSignature(prevParsed, ['repeat'])
  const nextRepeat = kindSignature(nextParsed, ['repeat'])
  const dateChanged = prevDate !== nextDate
  const timeChanged = prevTime !== nextTime
  const repeatChanged = prevRepeat !== nextRepeat
  if (dateChanged || timeChanged || repeatChanged) {
    const current = next.due
    if (!prevDate && !nextDate) {
      // No date token before or after: merge a typed time/repeat into a date held by a control or context.
      let merged: ComposerFields['due'] = current ? { ...current } : draft.due ? { ...draft.due } : null
      if (repeatChanged) {
        const rule = nextParsed.due?.repeat ?? ''
        if (rule) {
          merged = repeatDue(current, rule, now)
          if (merged && !merged.time && nextParsed.due?.time) merged = { ...merged, time: nextParsed.due.time }
        } else if (merged) {
          merged = { ...merged, repeat: null }
        }
      }
      if (timeChanged) {
        const parsedTime = nextParsed.due?.time ?? null
        if (merged) merged = { ...merged, time: parsedTime }
        else if (parsedTime) merged = { date: nextParsed.due?.date ?? now, time: parsedTime, repeat: nextParsed.due?.repeat ?? null }
      }
      if (current && !nextParsed.due && prevParsed.due && sameDue(current, prevParsed.due)) {
        // The previous due existed only as a parsed token: removing it falls back to the base draft.
        merged = draft.due ? { ...draft.due } : null
      }
      next.due = merged
    } else {
      const holdTime = !prevTime && !nextTime
      const holdRepeat = !prevRepeat && !nextRepeat
      if (draft.due) {
        next.due = {
          date: draft.due.date,
          time: holdTime ? (current?.time ?? null) : (draft.due.time ?? null),
          repeat: holdRepeat ? (current?.repeat ?? null) : (draft.due.repeat ?? null),
        }
      } else {
        const heldTime = current?.time != null && holdTime
        const heldRepeat = current?.repeat != null && holdRepeat
        next.due = current && (heldTime || heldRepeat)
          ? { date: now, time: current.time ?? null, repeat: current.repeat ?? null }
          : null
      }
    }
  }

  if ((prevParsed.reminderMinutes ?? null) !== (nextParsed.reminderMinutes ?? null)) {
    next.reminderMinutes = nextParsed.reminderMinutes
    next.noReminder = false
  }
  if (kindSignature(prevParsed, ['deadline']) !== kindSignature(nextParsed, ['deadline'])) next.deadline = draft.deadline
  if (kindSignature(prevParsed, ['duration']) !== kindSignature(nextParsed, ['duration'])) next.duration = draft.duration
  if (lower(prevParsed.assignee) !== lower(nextParsed.assignee)) next.assignee = draft.assignee
  return next
}

function sameDue(
  a: NonNullable<ComposerFields['due']>,
  b: { date: string; time?: string | null; repeat?: string | null },
): boolean {
  return a.date === b.date && (a.time ?? null) === (b.time ?? null) && (a.repeat ?? null) === (b.repeat ?? null)
}

export function dateDue(current: ComposerFields['due'], date: string, now: string): ComposerFields['due'] {
  if (current?.repeat) {
    const occurrence = firstOccurrence(current.repeat, now, date)
    return { date: occurrence?.date ?? date, time: current.time ?? null, repeat: current.repeat }
  }
  return { date, time: current?.time ?? null, repeat: null }
}

export function timeDue(current: ComposerFields['due'], time: string, now: string): ComposerFields['due'] {
  return { date: current?.date ?? now, time, repeat: current?.repeat ?? null }
}

export function repeatDue(current: ComposerFields['due'], rule: string, now: string): ComposerFields['due'] {
  if (!rule) return current ? { ...current, repeat: null } : null
  const start = current?.date ?? now
  const occurrence = firstOccurrence(rule, now, start)
  return { date: occurrence?.date ?? start, time: current?.time ?? null, repeat: occurrence?.repeat ?? rule }
}
