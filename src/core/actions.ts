// Turns user intent into commands. Shared by the browser, the HTTP quick add and the importer.
import { parseQuickAdd, type ParseOptions } from './quickadd.ts'
import { isProjectArchived, taskProjectDestinations } from './projects.ts'
import type { Command, EditableKind } from './reducer.ts'
import { COLORS, INBOX, type Due, type Entities, type ID, type Priority, type State, type Task } from './types.ts'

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
    // Archived branches are not valid new-task destinations, so quick add should not
    // recognise their names as existing projects. Inbox and active projects stay.
    projects: taskProjectDestinations(state).map((p) => p.name),
    sections: Object.values(state.sections).map((s) => s.name),
    labels: Object.values(state.labels).map((l) => l.name),
    smartDates: state.settings.settings?.smartDates,
    ...extra,
  }
}

const byName = <T extends { name: string }>(items: T[], name: string) => items.find((i) => i.name.toLowerCase() === name.toLowerCase())
const activeProject = (state: State, id: ID | null | undefined) => {
  const project = id ? state.projects[id] : undefined
  return project && !isProjectArchived(state, project.id) ? project : undefined
}
const activeProjectByName = (state: State, name: string) => byName(taskProjectDestinations(state), name)

export interface QuickAddDraft {
  project: { id?: ID | null; name: string }
  section: { id?: ID | null; name: string } | null
  labels: string[]
  priority: Priority
  due: Due | null
  deadline: string | null
  duration: number | null
  assignee: string | null
  reminderMinutes: number | null
  noReminder?: boolean
}

/**
 * Creates a task from one line of text, creating any project, section or label it names.
 * `context` supplies where the user was typing; `draft` carries explicit composer selections
 * that cannot be represented in the text grammar (for example duplicate names, dismissed
 * phrases, smart dates disabled or an explicit no-reminder choice).
 */
export function quickAddCommands(state: State, text: string, opts: { context?: Partial<Task>; actor?: string; ignore?: string[]; people?: string[]; description?: string; draft?: QuickAddDraft } = {}): { commands: Command[]; taskId: ID } {
  const parsed = parseQuickAdd(text, parseOptions(state, { ignore: opts.ignore, people: opts.people }))
  const commands: Command[] = []
  const task: Partial<Task> & { id: ID } = { ...opts.context, id: newId(), title: parsed.title, order: nextOrder(Object.values(state.tasks)) }
  // A starting context inside an archived branch must not file a new task out of sight.
  if (task.projectId && state.projects[task.projectId] && isProjectArchived(state, task.projectId)) Object.assign(task, { projectId: INBOX, sectionId: null, parentId: null })
  if (opts.description) task.description = opts.description

  if (opts.draft) {
    const draft = opts.draft
    let project: Entities['projects'] | undefined = activeProject(state, draft.project.id)
    if (!project) {
      project = activeProjectByName(state, draft.project.name)
      if (!project) {
        const cmd = add('projects', { name: draft.project.name, color: COLORS[Object.keys(state.projects).length % COLORS.length], order: nextOrder(Object.values(state.projects)) }, opts.actor)
        commands.push(cmd)
        project = { id: cmd.id } as Entities['projects']
      }
    }
    if (task.projectId !== project.id) Object.assign(task, { projectId: project.id, sectionId: null, parentId: null })
    else task.projectId = project.id

    if (draft.section === null) {
      task.sectionId = null
    } else {
      let section = draft.section.id && state.sections[draft.section.id]?.projectId === task.projectId ? state.sections[draft.section.id] : undefined
      if (!section) {
        section = byName(Object.values(state.sections).filter((s) => s.projectId === task.projectId), draft.section.name)
        if (!section) {
          const cmd = add('sections', { name: draft.section.name, projectId: task.projectId ?? INBOX, order: nextOrder(Object.values(state.sections)) }, opts.actor)
          commands.push(cmd)
          section = { id: cmd.id } as Entities['sections']
        }
      }
      task.sectionId = section.id
    }

    const labels: string[] = []
    const seen = new Set<string>()
    for (const raw of draft.labels) {
      const existing = byName(Object.values(state.labels), raw)
      const name = existing?.name ?? raw
      const key = name.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      if (!existing) commands.push(add('labels', { name, order: nextOrder(Object.values(state.labels)) }, opts.actor))
      labels.push(name)
    }
    task.labels = labels
    task.priority = draft.priority
    task.due = draft.due ? { ...draft.due } : null
    task.deadline = draft.deadline
    task.duration = draft.duration
    task.assignee = draft.assignee

    commands.push(add('tasks', task, opts.actor))
    if (!draft.noReminder && (draft.reminderMinutes !== null || task.due?.time)) {
      commands.push(add('reminders', { taskId: task.id, minutesBefore: draft.reminderMinutes ?? 0 }, opts.actor))
    }
    return { commands, taskId: task.id }
  }

  if (parsed.project) {
    let project = activeProjectByName(state, parsed.project)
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
