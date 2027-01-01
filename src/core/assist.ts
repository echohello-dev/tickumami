// Shared Assist rules: strict input/output validation and turning an edited preview into commands.
import { quickAddCommands, type QuickAddDraft } from './actions.ts'
import { isProjectArchived } from './projects.ts'
import { run, type Command } from './reducer.ts'
import { INBOX, type ID, type Priority, type State, type Task } from './types.ts'

export const ASSIST_ACTIONS = ['capture', 'subtasks'] as const
export type AssistAction = (typeof ASSIST_ACTIONS)[number]

export const ASSIST_MAX_INPUT = 4000
export const ASSIST_MAX_ITEMS = 20
export const ASSIST_MAX_TITLE = 200
export const ASSIST_MAX_DESCRIPTION = 500
export const ASSIST_MAX_LABELS = 8
export const ASSIST_MAX_LABEL = 40

export interface AssistItem {
  title: string
  description: string
  dueDate: string | null
  dueTime: string | null
  priority: Priority
  labels: string[]
}

export interface AssistInput {
  action: AssistAction
  text: string
  today?: string
}

export interface AssistResult {
  action: AssistAction
  items: AssistItem[]
}

export class AssistValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AssistValidationError'
  }
}

const DATE = /^(19[7-9]\d|[2-9]\d{3})-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const INPUT_KEYS = new Set(['action', 'text', 'today'])
const ITEM_KEYS = new Set(['title', 'description', 'dueDate', 'dueTime', 'priority', 'labels'])
const RESULT_KEYS = new Set(['action', 'items'])

/** True for a real calendar day written as YYYY-MM-DD, rejecting overflow such as 2026-02-31. */
export function isAssistDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function isAssistTime(value: unknown): value is string {
  return typeof value === 'string' && TIME.test(value)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Only the three fields the client is allowed to send; anything else is refused. */
export function normalizeAssistInput(value: unknown): AssistInput {
  if (!isRecord(value)) throw new AssistValidationError('Expected a JSON object')
  for (const key of Object.keys(value)) if (!INPUT_KEYS.has(key)) throw new AssistValidationError(`Unexpected field: ${key}`)
  if (typeof value.action !== 'string' || !ASSIST_ACTIONS.includes(value.action as AssistAction))
    throw new AssistValidationError('Action must be capture or subtasks')
  if (typeof value.text !== 'string') throw new AssistValidationError('Text must be a string')
  const text = value.text.trim()
  if (!text) throw new AssistValidationError('Tell Assist what to work on')
  if (text.length > ASSIST_MAX_INPUT) throw new AssistValidationError(`Keep text to ${ASSIST_MAX_INPUT} characters or fewer`)
  let today: string | undefined
  if (value.today !== undefined && value.today !== null) {
    if (!isAssistDate(value.today)) throw new AssistValidationError('Today must be a valid YYYY-MM-DD date')
    today = value.today
  }
  return { action: value.action as AssistAction, text, today }
}

/** Validates one suggestion with exact keys, bounded strings, real dates and a small label list. */
export function normalizeAssistItem(value: unknown): AssistItem {
  if (!isRecord(value)) throw new AssistValidationError('Each item must be an object')
  for (const key of Object.keys(value)) if (!ITEM_KEYS.has(key)) throw new AssistValidationError(`Unexpected item field: ${key}`)
  if (typeof value.title !== 'string') throw new AssistValidationError('Each item needs a title')
  const title = value.title.trim()
  if (!title) throw new AssistValidationError('Each item needs a title')
  if (title.length > ASSIST_MAX_TITLE) throw new AssistValidationError(`Titles must be ${ASSIST_MAX_TITLE} characters or fewer`)

  let description = ''
  if (value.description !== undefined && value.description !== null) {
    if (typeof value.description !== 'string') throw new AssistValidationError('Description must be a string')
    description = value.description.trim()
    if (description.length > ASSIST_MAX_DESCRIPTION)
      throw new AssistValidationError(`Descriptions must be ${ASSIST_MAX_DESCRIPTION} characters or fewer`)
  }

  let dueDate: string | null = null
  if (value.dueDate !== undefined && value.dueDate !== null && value.dueDate !== '') {
    if (!isAssistDate(value.dueDate)) throw new AssistValidationError('Due date must be YYYY-MM-DD')
    dueDate = value.dueDate
  }

  let dueTime: string | null = null
  if (value.dueTime !== undefined && value.dueTime !== null && value.dueTime !== '') {
    if (!isAssistTime(value.dueTime)) throw new AssistValidationError('Due time must be HH:MM')
    if (!dueDate) throw new AssistValidationError('A time needs a due date')
    dueTime = value.dueTime
  }

  let priority: Priority = 4
  if (value.priority !== undefined && value.priority !== null) {
    if (typeof value.priority !== 'number' || !Number.isInteger(value.priority) || value.priority < 1 || value.priority > 4)
      throw new AssistValidationError('Priority must be 1 to 4')
    priority = value.priority as Priority
  }

  const labels: string[] = []
  if (value.labels !== undefined && value.labels !== null) {
    if (!Array.isArray(value.labels)) throw new AssistValidationError('Labels must be a list')
    if (value.labels.length > ASSIST_MAX_LABELS) throw new AssistValidationError(`Use up to ${ASSIST_MAX_LABELS} labels per item`)
    const seen = new Set<string>()
    for (const raw of value.labels) {
      if (typeof raw !== 'string') throw new AssistValidationError('Labels must be text')
      const label = raw.trim().replace(/^@/, '')
      if (!label || label.length > ASSIST_MAX_LABEL || /[,\r\n]/.test(label))
        throw new AssistValidationError('Labels must be short names without commas')
      const key = label.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      labels.push(label)
    }
  }

  return { title, description, dueDate, dueTime, priority, labels }
}

export function normalizeAssistItems(value: unknown): AssistItem[] {
  if (!Array.isArray(value)) throw new AssistValidationError('Items must be a list')
  if (!value.length) throw new AssistValidationError('Assist did not suggest any tasks')
  if (value.length > ASSIST_MAX_ITEMS) throw new AssistValidationError(`Use ${ASSIST_MAX_ITEMS} items or fewer`)
  return value.map((item) => normalizeAssistItem(item))
}

/** Parses the model's JSON answer strictly; markdown fences are tolerated, anything else is not. */
export function parseAssistContent(content: string, action: AssistAction): AssistResult {
  if (typeof content !== 'string') throw new AssistValidationError('Model response was not text')
  let raw = content.trim()
  const fenced = raw.match(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i)
  if (fenced) raw = fenced[1]!.trim()
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    throw new AssistValidationError('Model response was not valid JSON')
  }
  if (!isRecord(data)) throw new AssistValidationError('Model response must be an object')
  for (const key of Object.keys(data)) if (key !== 'items') throw new AssistValidationError(`Unexpected model field: ${key}`)
  return { action, items: normalizeAssistItems(data.items) }
}

/** Validates the server's reply on the client side before it reaches the editable preview. */
export function normalizeAssistResult(value: unknown): AssistResult {
  if (!isRecord(value)) throw new AssistValidationError('Unexpected response')
  for (const key of Object.keys(value)) if (!RESULT_KEYS.has(key)) throw new AssistValidationError(`Unexpected field: ${key}`)
  if (value.action !== 'capture' && value.action !== 'subtasks') throw new AssistValidationError('Unexpected action')
  return { action: value.action, items: normalizeAssistItems(value.items) }
}

export interface AssistCommandOptions {
  context?: Partial<Task>
  /** Create the suggested items under this existing task instead of creating a parent first. */
  parentTaskId?: ID
  parentTitle?: string
}

/**
 * Turns confirmed preview items into the same commands Quick Add would produce.
 * Titles are stored verbatim (like the quick-add HTTP title option) so edited text is never re-parsed.
 */
export function assistPreviewToCommands(
  state: State,
  action: AssistAction,
  items: AssistItem[],
  options: AssistCommandOptions = {},
): { commands: Command[]; taskIds: ID[] } {
  const clean = normalizeAssistItems(items)
  const base = options.context ?? {}
  const archivedBase = !!base.projectId && !!state.projects[base.projectId] && isProjectArchived(state, base.projectId)
  const baseContext: Partial<Task> = archivedBase
    ? { ...base, projectId: INBOX, sectionId: null, parentId: null }
    : base
  const startProjectId = base.projectId && state.projects[base.projectId] && !archivedBase ? base.projectId : INBOX
  const startProject = { id: startProjectId, name: state.projects[startProjectId]?.name ?? 'Inbox' }
  const startSectionRecord = base.sectionId ? state.sections[base.sectionId] : undefined
  const startSection = startSectionRecord && startSectionRecord.projectId === startProjectId
    ? { id: startSectionRecord.id, name: startSectionRecord.name }
    : null

  const commands: Command[] = []
  const taskIds: ID[] = []
  let working = state

  const runQuickAdd = (
    title: string,
    description: string,
    context: Partial<Task>,
    draft: QuickAddDraft,
  ): ID => {
    const result = quickAddCommands(working, title, { context, draft })
    for (const command of result.commands) {
      if (command.type === 'add' && command.kind === 'tasks' && command.id === result.taskId) {
        command.value = { ...command.value, title: title.slice(0, ASSIST_MAX_TITLE), description }
      }
      commands.push(command)
      working = run(working, command).state
    }
    taskIds.push(result.taskId)
    return result.taskId
  }

  const blankDraft = (project: QuickAddDraft['project'], section: QuickAddDraft['section']): QuickAddDraft => ({
    project,
    section,
    labels: [],
    priority: 4,
    due: null,
    deadline: null,
    duration: null,
    assignee: null,
    reminderMinutes: null,
  })

  const itemDraft = (item: AssistItem, project: QuickAddDraft['project'], section: QuickAddDraft['section']): QuickAddDraft => ({
    ...blankDraft(project, section),
    labels: item.labels,
    priority: item.priority,
    due: item.dueDate ? { date: item.dueDate, time: item.dueTime ?? null } : null,
  })

  if (action === 'capture') {
    for (const item of clean) runQuickAdd(item.title, item.description, baseContext, itemDraft(item, startProject, startSection))
    return { commands, taskIds }
  }

  let parentId = options.parentTaskId
  if (parentId) {
    const existing = working.tasks[parentId]
    if (!existing) throw new AssistValidationError('That task no longer exists')
    if (isProjectArchived(working, existing.projectId))
      throw new AssistValidationError('That task is in an archived project. Restore the project before adding subtasks.')
    const project = { id: existing.projectId, name: working.projects[existing.projectId]?.name ?? 'Inbox' }
    const sectionRecord = existing.sectionId ? working.sections[existing.sectionId] : undefined
    const section = sectionRecord ? { id: sectionRecord.id, name: sectionRecord.name } : null
    const context: Partial<Task> = { projectId: existing.projectId, sectionId: existing.sectionId, parentId: existing.id }
    for (const item of clean) runQuickAdd(item.title, item.description, context, itemDraft(item, project, section))
    return { commands, taskIds }
  }

  const parentTitle = (options.parentTitle ?? '').trim()
  if (!parentTitle) throw new AssistValidationError('Parent task needs a title')
  if (parentTitle.length > ASSIST_MAX_TITLE) throw new AssistValidationError(`Titles must be ${ASSIST_MAX_TITLE} characters or fewer`)
  parentId = runQuickAdd(parentTitle, '', baseContext, { ...blankDraft(startProject, startSection), noReminder: true })
  const parent = working.tasks[parentId]!
  const project = { id: parent.projectId, name: working.projects[parent.projectId]?.name ?? 'Inbox' }
  const sectionRecord = parent.sectionId ? working.sections[parent.sectionId] : undefined
  const section = sectionRecord ? { id: sectionRecord.id, name: sectionRecord.name } : null
  const context: Partial<Task> = { projectId: parent.projectId, sectionId: parent.sectionId, parentId: parent.id }
  for (const item of clean) runQuickAdd(item.title, item.description, context, itemDraft(item, project, section))
  return { commands, taskIds }
}
