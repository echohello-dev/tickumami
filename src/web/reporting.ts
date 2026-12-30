// Reporting reads only active project branches so archived projects and their descendants stay hidden.
import { isProjectArchived } from '../core/projects.ts'
import type { Activity, Project, State, Task } from '../core/types.ts'

export function reportingState(state: State): State {
  const active = (projectId: string | null | undefined) => !projectId || !isProjectArchived(state, projectId)
  const projects = Object.fromEntries(Object.entries(state.projects).filter(([id]) => active(id))) as Record<string, Project>
  const tasks = Object.fromEntries(Object.entries(state.tasks).filter(([, task]) => active(task.projectId))) as Record<string, Task>
  const activity = Object.fromEntries(Object.entries(state.activity).filter(([, entry]) => active(entry.projectId))) as Record<string, Activity>
  return { ...state, projects, tasks, activity }
}
