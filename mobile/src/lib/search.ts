// Pure search, recent-query, quick-jump and board section-grouping helpers for mobile.
import { sorters } from '../../../src/core/views.ts'
import type { Comment, Filter, ID, Label, Layout, Project, State, Task } from '../../../src/core/types.ts'

export type MobileProjectLayout = 'list' | 'board'

export interface SearchOptions {
  includeCompleted?: boolean
  includeArchived?: boolean
}

export interface TaskSearchMatch {
  task: Task
  matchedIn: ('title' | 'description' | 'label' | 'assignee' | 'project' | 'comment')[]
  matchedComment?: string
}

export interface CommentSearchMatch {
  comment: Comment
  task?: Task
  project?: Project
}

export interface QuickView {
  id: 'today' | 'inbox' | 'upcoming' | 'settings'
  title: string
  subtitle: string
  route: '/(tabs)/today' | '/(tabs)/inbox' | '/(tabs)/upcoming' | '/settings'
  keywords: string[]
}

export interface SearchResults {
  query: string
  tasks: TaskSearchMatch[]
  hiddenCompletedCount: number
  projects: Project[]
  labels: Label[]
  filters: Filter[]
  comments: CommentSearchMatch[]
  views: QuickView[]
}

export interface BoardCard {
  task: Task
  subtaskTotal: number
  subtaskDone: number
  commentCount: number
}

export interface BoardColumn {
  key: string
  sectionId: ID | null
  title: string
  description: string
  collapsed: boolean
  cards: BoardCard[]
}

export interface BoardOptions {
  includeCompleted?: boolean
  keepEmptyUnsectioned?: boolean
}

export const QUICK_VIEWS: QuickView[] = [
  { id: 'today', title: 'Today', subtitle: 'Tasks due today and overdue', route: '/(tabs)/today', keywords: ['today', 'due', 'overdue', 'agenda'] },
  { id: 'inbox', title: 'Inbox', subtitle: 'Uncategorised tasks', route: '/(tabs)/inbox', keywords: ['inbox', 'capture', 'triage'] },
  { id: 'upcoming', title: 'Upcoming', subtitle: 'Schedule for the coming days', route: '/(tabs)/upcoming', keywords: ['upcoming', 'calendar', 'schedule', 'week'] },
  { id: 'settings', title: 'Server settings', subtitle: 'Sync address and access token', route: '/settings', keywords: ['server', 'settings', 'sync', 'token', 'connect'] },
]

const byOrder = (a: Task, b: Task) => a.order - b.order || a.createdAt.localeCompare(b.createdAt)

export function tokenizeQuery(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean)
}

function matchesAllTokens(tokens: string[], fields: (string | null | undefined)[]): boolean {
  if (!tokens.length) return false
  const haystack = fields
    .filter((f): f is string => typeof f === 'string' && f.length > 0)
    .map((f) => f.toLowerCase())
  if (!haystack.length) return false
  return tokens.every((token) => haystack.some((text) => text.includes(token)))
}

export function filterQuickViews(query: string): QuickView[] {
  const tokens = tokenizeQuery(query)
  if (!tokens.length) return QUICK_VIEWS
  return QUICK_VIEWS.filter((view) => matchesAllTokens(tokens, [view.title, view.subtitle, ...view.keywords]))
}

/**
 * True when a project or any ancestor is archived. Missing parents are ignored
 * and cycles terminate safely. Kept local to search so this works standalone
 * and alongside the nested-project helpers from #40.
 */
export function isProjectBranchArchived(state: State, id: ID | null | undefined): boolean {
  const seen = new Set<ID>()
  let current = id
  while (current && !seen.has(current)) {
    seen.add(current)
    const project = state.projects[current]
    if (!project) return false
    if (project.archived) return true
    current = project.parentId
  }
  return false
}

export function searchWorkspace(state: State, query: string, options: SearchOptions = {}): SearchResults {
  const trimmed = query.trim()
  const tokens = tokenizeQuery(trimmed)
  if (!tokens.length) {
    return { query: '', tasks: [], hiddenCompletedCount: 0, projects: [], labels: [], filters: [], comments: [], views: QUICK_VIEWS }
  }

  const includeCompleted = options.includeCompleted ?? false
  const includeArchived = options.includeArchived ?? false

  // Group comments by task for quick task matching and snippet extraction.
  const taskComments = new Map<ID, Comment[]>()
  const allComments = Object.values(state.comments).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  for (const comment of allComments) {
    if (!comment.taskId) continue
    const list = taskComments.get(comment.taskId)
    if (list) list.push(comment)
    else taskComments.set(comment.taskId, [comment])
  }

  const matchedTasks: TaskSearchMatch[] = []
  let hiddenCompletedCount = 0

  for (const task of Object.values(state.tasks)) {
    const project = state.projects[task.projectId]
    if (!includeArchived && isProjectBranchArchived(state, task.projectId)) continue

    const comments = taskComments.get(task.id) ?? []
    const commentTexts = comments.map((c) => c.body || c.attachment?.name || '')
    const labelTokens = task.labels.flatMap((l) => [l, `@${l}`])
    const assigneeTokens = task.assignee ? [task.assignee, `+${task.assignee}`] : []
    const projectTokens = project ? [project.name, `#${project.name}`] : []
    const fields = [task.title, task.description, ...labelTokens, ...assigneeTokens, ...projectTokens, ...commentTexts]
    if (!matchesAllTokens(tokens, fields)) continue

    if (task.completedAt && !includeCompleted) {
      hiddenCompletedCount++
      continue
    }

    const matchedIn: TaskSearchMatch['matchedIn'] = []
    const hasAny = (values: (string | null | undefined)[]) =>
      tokens.some((token) => values.some((v) => typeof v === 'string' && v.toLowerCase().includes(token)))

    if (hasAny([task.title])) matchedIn.push('title')
    if (hasAny([task.description])) matchedIn.push('description')
    if (hasAny(labelTokens)) matchedIn.push('label')
    if (hasAny(assigneeTokens)) matchedIn.push('assignee')
    if (hasAny(projectTokens)) matchedIn.push('project')

    const matchingComment = comments.find((c) => {
      const text = c.body || c.attachment?.name || ''
      return text.length > 0 && tokens.some((token) => text.toLowerCase().includes(token))
    })
    if (matchingComment) matchedIn.push('comment')

    matchedTasks.push({
      task,
      matchedIn,
      matchedComment: matchingComment ? (matchingComment.body || matchingComment.attachment?.name || undefined) : undefined,
    })
  }

  matchedTasks.sort((a, b) => {
    const completedDiff = Number(!!a.task.completedAt) - Number(!!b.task.completedAt)
    if (completedDiff !== 0) return completedDiff
    if (a.task.completedAt && b.task.completedAt) {
      const recentDiff = b.task.completedAt.localeCompare(a.task.completedAt)
      if (recentDiff !== 0) return recentDiff
    }
    return byOrder(a.task, b.task)
  })

  const projects = Object.values(state.projects)
    .filter((p) => (includeArchived || !isProjectBranchArchived(state, p.id)) && matchesAllTokens(tokens, [p.name, `#${p.name}`, p.description]))
    .sort((a, b) => Number(a.inbox) - Number(b.inbox) || a.order - b.order || a.name.localeCompare(b.name))

  const labels = Object.values(state.labels)
    .filter((l) => matchesAllTokens(tokens, [l.name, `@${l.name}`]))
    .sort((a, b) => a.name.localeCompare(b.name))

  const filters = Object.values(state.filters)
    .filter((f) => matchesAllTokens(tokens, [f.name, f.query]))
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))

  const comments: CommentSearchMatch[] = []
  for (const comment of allComments) {
    const text = comment.body || comment.attachment?.name || ''
    if (!matchesAllTokens(tokens, [text])) continue
    const task = comment.taskId ? state.tasks[comment.taskId] : undefined
    const projectId = task?.projectId ?? comment.projectId
    const project = projectId ? state.projects[projectId] : undefined
    if (!includeArchived && isProjectBranchArchived(state, projectId)) continue
    if (task?.completedAt && !includeCompleted) continue
    if (!task && !project) continue
    comments.push({ comment, task, project })
  }

  return {
    query: trimmed,
    tasks: matchedTasks,
    hiddenCompletedCount,
    projects,
    labels,
    filters,
    comments,
    views: filterQuickViews(trimmed),
  }
}

const RECENT_SEARCHES_PREFIX = 'tk.recent_searches.'

export function normalizeServerScope(url: string | null | undefined): string {
  const trimmed = (url ?? '').trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  const match = trimmed.match(/^([a-z][a-z0-9+.-]*):\/\/([^/?#]+)(.*)$/i)
  if (!match) return trimmed.toLowerCase()
  const [, scheme = '', authority = '', rest = ''] = match
  return `${scheme.toLowerCase()}://${authority.toLowerCase()}${rest.replace(/\/+$/, '')}`
}

export function recentSearchesKey(serverUrl: string | null | undefined): string {
  const scope = normalizeServerScope(serverUrl)
  if (!scope) return `${RECENT_SEARCHES_PREFIX}local`
  return `${RECENT_SEARCHES_PREFIX}server:${encodeURIComponent(scope)}`
}

export function pushRecentSearch(recent: readonly string[], query: string, limit = 8): string[] {
  const trimmed = query.trim()
  if (!trimmed || limit <= 0) return recent.slice(0, Math.max(0, limit))
  const lower = trimmed.toLowerCase()
  return [trimmed, ...recent.filter((item) => item.trim().toLowerCase() !== lower)].slice(0, limit)
}

export function removeRecentSearch(recent: readonly string[], query: string): string[] {
  const lower = query.trim().toLowerCase()
  return recent.filter((item) => item.trim().toLowerCase() !== lower)
}

export function parseRecentSearches(raw: string | null, limit = 8): string[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const result: string[] = []
    const seen = new Set<string>()
    for (const item of parsed) {
      if (typeof item !== 'string') continue
      const trimmed = item.trim()
      if (!trimmed) continue
      const key = trimmed.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      result.push(trimmed)
      if (result.length >= limit) break
    }
    return result
  } catch {
    return []
  }
}

export function resolveProjectLayout(layout: Layout | undefined): MobileProjectLayout {
  return layout === 'board' ? 'board' : 'list'
}

export function toggleProjectLayout(layout: Layout | undefined): MobileProjectLayout {
  return resolveProjectLayout(layout) === 'board' ? 'list' : 'board'
}

/** Bottom padding needed so a view's content stays above an on-screen keyboard. */
export function keyboardInsetForFrame(viewTop: number, viewHeight: number, keyboardScreenY: number | null): number {
  if (keyboardScreenY === null) return 0
  if (![viewTop, viewHeight, keyboardScreenY].every(Number.isFinite)) return 0
  return Math.max(0, Math.ceil(viewTop + viewHeight - keyboardScreenY))
}

export function buildBoardColumns(state: State, projectId: ID, options: BoardOptions = {}): BoardColumn[] {
  const project = state.projects[projectId]
  if (!project) return []

  const includeCompleted = options.includeCompleted ?? false
  const keepEmptyUnsectioned = options.keepEmptyUnsectioned ?? false
  const sortFn = sorters[project.sort ?? 'manual']

  const projectSections = Object.values(state.sections)
    .filter((s) => s.projectId === projectId)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
  const validSectionIds = new Set(projectSections.map((s) => s.id))

  const projectTasks = Object.values(state.tasks).filter((t) => t.projectId === projectId && (includeCompleted || !t.completedAt))
  const visibleTaskIds = new Set(projectTasks.map((t) => t.id))

  // Compute sub-task progress and comment counts for cards.
  const subtaskTotals = new Map<ID, { total: number; done: number }>()
  for (const t of Object.values(state.tasks)) {
    if (!t.parentId) continue
    const counts = subtaskTotals.get(t.parentId) ?? { total: 0, done: 0 }
    counts.total++
    if (t.completedAt) counts.done++
    subtaskTotals.set(t.parentId, counts)
  }

  const commentCounts = new Map<ID, number>()
  for (const c of Object.values(state.comments)) {
    if (!c.taskId) continue
    commentCounts.set(c.taskId, (commentCounts.get(c.taskId) ?? 0) + 1)
  }

  // Show top-level tasks as cards; also promote sub-tasks whose parent is not visible in this board.
  const topLevelTasks = projectTasks.filter((t) => !t.parentId || !visibleTaskIds.has(t.parentId))

  const toCard = (task: Task): BoardCard => {
    const subs = subtaskTotals.get(task.id)
    return {
      task,
      subtaskTotal: subs?.total ?? 0,
      subtaskDone: subs?.done ?? 0,
      commentCount: commentCounts.get(task.id) ?? 0,
    }
  }

  const unsectionedCards = topLevelTasks
    .filter((t) => !t.sectionId || !validSectionIds.has(t.sectionId))
    .sort(sortFn)
    .map(toCard)

  const columns: BoardColumn[] = []
  if (unsectionedCards.length > 0 || projectSections.length === 0 || keepEmptyUnsectioned) {
    columns.push({
      key: 'unsectioned',
      sectionId: null,
      title: 'No section',
      description: '',
      collapsed: false,
      cards: unsectionedCards,
    })
  }

  for (const section of projectSections) {
    const cards = topLevelTasks
      .filter((t) => t.sectionId === section.id)
      .sort(sortFn)
      .map(toCard)
    columns.push({
      key: section.id,
      sectionId: section.id,
      title: section.name,
      description: section.description,
      collapsed: section.collapsed,
      cards,
    })
  }

  return columns
}
