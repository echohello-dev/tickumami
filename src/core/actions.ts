// Turns user intent into commands. Shared by the browser, the HTTP quick add and the importer.
import { parseQuickAdd, type ParseOptions } from './quickadd.ts'
import type { Command, EditableKind } from './reducer.ts'
import { COLORS, INBOX, type Entities, type ID, type State, type Task } from './types.ts'

export const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
const stamp = (actor?: string) => ({ cid: newId(), at: new Date().toISOString(), actor })

export const add = <K extends EditableKind>(kind: K, value: Partial<Entities[K]> & { id?: ID }, actor?: string) => {
  const id = value.id ?? newId()
  return { ...stamp(actor), type: 'add' as const, kind, id, value }
}
export const update = <K extends EditableKind>(kind: K, id: ID, value: Partial<Entities[K]>) => ({ ...stamp(), type: 'update' as const, kind, id, value })
export const remove = (kind: EditableKind, id: ID) => ({ ...stamp(), type: 'remove' as const, kind, id })
export const taskCommand = (type: 'complete' | 'reopen' | 'skip', id: ID, forever = false) => ({ ...stamp(), type, id, forever })
export const duplicate = (id: ID) => ({ ...stamp(), type: 'duplicate' as const, id, newId: newId() })
export const applyTemplate = (templateId: ID, projectId: ID) => ({ ...stamp(), type: 'applyTemplate' as const, templateId, projectId })

export const nextOrder = (items: { order: number }[]) => items.reduce((max, i) => Math.max(max, i.order), 0) + 1

export function parseOptions(state: State, extra: ParseOptions = {}): ParseOptions {
  return {
    projects: Object.values(state.projects).map((p) => p.name),
    sections: Object.values(state.sections).map((s) => s.name),
    smartDates: state.settings.settings?.smartDates,
    ...extra,
  }
}

const byName = <T extends { name: string }>(items: T[], name: string) => items.find((i) => i.name.toLowerCase() === name.toLowerCase())

/**
 * Creates a task from one line of text, creating any project, section or label it names.
 * `context` supplies where the user was typing.
 */
export function quickAddCommands(state: State, text: string, opts: { context?: Partial<Task>; actor?: string; ignore?: string[]; people?: string[]; description?: string } = {}): { commands: Command[]; taskId: ID } {
  const parsed = parseQuickAdd(text, parseOptions(state, { ignore: opts.ignore, people: opts.people }))
  const commands: Command[] = []
  const task: Partial<Task> & { id: ID } = { ...opts.context, id: newId(), title: parsed.title, order: nextOrder(Object.values(state.tasks)) }
  if (opts.description) task.description = opts.description

  if (parsed.project) {
    let project = byName(Object.values(state.projects), parsed.project)
    if (!project) {
      const cmd = add('projects', { name: parsed.project, color: COLORS[Object.keys(state.projects).length % COLORS.length], order: nextOrder(Object.values(state.projects)) }, opts.actor)
      commands.push(cmd)
      project = { id: cmd.id } as Entities['projects']
    }
    if (task.projectId !== project.id) Object.assign(task, { projectId: project.id, sectionId: null, parentId: null })
  }
  if (parsed.section) {
    const projectId = task.projectId ?? INBOX
    let section = byName(Object.values(state.sections).filter((s) => s.projectId === projectId), parsed.section)
    if (!section) {
      const cmd = add('sections', { name: parsed.section, projectId, order: nextOrder(Object.values(state.sections)) }, opts.actor)
      commands.push(cmd)
      section = { id: cmd.id } as Entities['sections']
    }
    task.sectionId = section.id
  }
  if (parsed.labels.length) {
    const labels = new Set(task.labels ?? [])
    for (const name of parsed.labels) {
      const existing = byName(Object.values(state.labels), name)
      if (!existing) commands.push(add('labels', { name, order: nextOrder(Object.values(state.labels)) }, opts.actor))
      labels.add(existing?.name ?? name)
    }
    task.labels = [...labels]
  }
  if (parsed.priority) task.priority = parsed.priority
  if (parsed.assignee) task.assignee = parsed.assignee
  if (parsed.due) task.due = parsed.due
  if (parsed.deadline) task.deadline = parsed.deadline
  if (parsed.duration) task.duration = parsed.duration

  commands.push(add('tasks', task, opts.actor))
  if (parsed.reminderMinutes !== null || task.due?.time) commands.push(add('reminders', { taskId: task.id, minutesBefore: parsed.reminderMinutes ?? 0 }, opts.actor))
  return { commands, taskId: task.id }
}
