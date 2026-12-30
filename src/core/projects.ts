// Read-side and validation helpers for nested projects. Pure state in, plain data out.
import type { ID, Project, State } from './types.ts'

export const TOP_LEVEL_LABEL = 'Top level'

const byOrder = (a: Project, b: Project) => a.order - b.order || a.name.localeCompare(b.name)

/** Ancestors of a project from the root down to its immediate parent. Tolerates broken or cyclic data. */
export function projectAncestors(state: State, id: ID): Project[] {
  const ancestors: Project[] = []
  const seen = new Set<ID>([id])
  let parentId = state.projects[id]?.parentId ?? null
  while (parentId && !seen.has(parentId)) {
    const parent = state.projects[parentId]
    if (!parent) break
    seen.add(parentId)
    ancestors.unshift(parent)
    parentId = parent.parentId
  }
  return ancestors
}

/** Parent path only, e.g. "Work / Platform" for a project under Platform. Empty for top level. */
export function parentPath(state: State, id: ID, separator = ' / '): string {
  return projectAncestors(state, id)
    .filter((p) => !p.inbox)
    .map((p) => p.name)
    .join(separator)
}

/** Full path including the project itself. */
export function projectPath(state: State, id: ID, separator = ' / '): string {
  const project = state.projects[id]
  if (!project) return ''
  return [...projectAncestors(state, id), project]
    .filter((p) => !p.inbox)
    .map((p) => p.name)
    .join(separator)
}

/** Direct children sorted in the user's order. */
export function projectChildren(state: State, parentId: ID | null): Project[] {
  return Object.values(state.projects)
    .filter((p) => !p.inbox && p.parentId === parentId)
    .sort(byOrder)
}

/** Every nested project below `id`, depth first and cycle safe. */
export function projectDescendants(state: State, id: ID): Project[] {
  const result: Project[] = []
  const seen = new Set<ID>([id])
  const walk = (parentId: ID) => {
    for (const child of projectChildren(state, parentId)) {
      if (seen.has(child.id)) continue
      seen.add(child.id)
      result.push(child)
      walk(child.id)
    }
  }
  walk(id)
  return result
}

/** The project itself followed by all of its descendants. */
export function projectSubtree(state: State, id: ID): Project[] {
  const project = state.projects[id]
  return project ? [project, ...projectDescendants(state, id)] : []
}

/** True when the project or any ancestor is archived. Broken cycles are ignored. */
export function isProjectArchived(state: State, id: ID): boolean {
  const project = state.projects[id]
  if (!project) return false
  return project.archived || projectAncestors(state, id).some((p) => p.archived)
}

/** Projects that should appear in navigation and destination pickers. */
export function visibleProjects(state: State): Project[] {
  return Object.values(state.projects).filter((p) => !p.inbox && !isProjectArchived(state, p.id))
}

/** Projects that can receive a task or section: Inbox plus active projects, never archived branches. */
export function taskProjectDestinations(state: State): Project[] {
  return Object.values(state.projects).filter((p) => !isProjectArchived(state, p.id)).sort(byOrder)
}

/**
 * Parent to store for a new or restored project. Archived parents stay allowed so
 * import and offline replay keep hidden branches; missing, Inbox, self and
 * descendant parents fall back to the top level instead of losing the project.
 */
export function safeProjectParent(state: State, id: ID, parentId: ID | null | undefined): ID | null {
  if (!parentId || parentId === id) return null
  const parent = state.projects[parentId]
  if (!parent || parent.inbox) return null
  if (projectDescendants(state, id).some((p) => p.id === parentId)) return null
  return parentId
}

/** Flattens projects into tree order with depth for indented lists and pickers. */
export function projectTree(projects: Project[]): { project: Project; depth: number }[] {
  const ids = new Set(projects.map((p) => p.id))
  const children = new Map<ID | null, Project[]>()
  for (const project of projects) {
    const parentId = project.parentId && ids.has(project.parentId) ? project.parentId : null
    const list = children.get(parentId)
    if (list) list.push(project)
    else children.set(parentId, [project])
  }
  const result: { project: Project; depth: number }[] = []
  const seen = new Set<ID>()
  const walk = (parentId: ID | null, depth: number) => {
    for (const project of (children.get(parentId) ?? []).sort(byOrder)) {
      if (seen.has(project.id)) continue
      seen.add(project.id)
      result.push({ project, depth })
      walk(project.id, depth + 1)
    }
  }
  walk(null, 0)
  return result
}

/** Why `id` cannot be moved under `parentId`, or null when the move is allowed. */
export function projectMoveError(state: State, id: ID, parentId: ID | null): string | null {
  const project = state.projects[id]
  if (!project) return 'That project no longer exists.'
  if (project.inbox) return 'Inbox cannot be moved.'
  if (parentId === null) return null
  if (parentId === id) return 'A project cannot be moved into itself.'
  const parent = state.projects[parentId]
  if (!parent) return 'Choose an existing project.'
  if (parent.inbox) return 'Inbox cannot contain projects.'
  if (projectDescendants(state, id).some((p) => p.id === parentId)) return 'A project cannot be moved into one of its own sub-projects.'
  if (isProjectArchived(state, parentId)) return 'Restore the destination project before moving into it.'
  return null
}

export interface ProjectChoice {
  project: Project
  depth: number
  parentPath: string
  path: string
  disabledReason: string | null
}

/**
 * Every visible project as a potential destination. The source project and its
 * descendants stay listed but disabled so the blocked choices are explained.
 */
export function projectMoveChoices(state: State, id: ID): ProjectChoice[] {
  return projectTree(visibleProjects(state)).map(({ project, depth }) => ({
    project,
    depth,
    parentPath: parentPath(state, project.id),
    path: projectPath(state, project.id),
    disabledReason: projectMoveError(state, id, project.id),
  }))
}

export interface ProjectImpact {
  tasks: number
  openTasks: number
  completedTasks: number
  sections: number
  childProjects: number
  subProjects: number
  favourites: number
}

/** What archiving a project hides, across the project and all of its sub-projects. */
export function projectImpact(state: State, id: ID): ProjectImpact {
  const projects = projectSubtree(state, id)
  const ids = new Set(projects.map((p) => p.id))
  const tasks = Object.values(state.tasks).filter((t) => ids.has(t.projectId))
  const sections = Object.values(state.sections).filter((s) => ids.has(s.projectId))
  return {
    tasks: tasks.length,
    openTasks: tasks.filter((t) => !t.completedAt).length,
    completedTasks: tasks.filter((t) => t.completedAt).length,
    sections: sections.length,
    childProjects: projects.filter((p) => p.parentId === id).length,
    subProjects: Math.max(0, projects.length - 1),
    favourites: projects.filter((p) => p.favorite).length,
  }
}
