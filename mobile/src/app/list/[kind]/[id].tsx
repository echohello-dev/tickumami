import { Stack, useLocalSearchParams } from 'expo-router'
import { runFilter } from '../../../../../src/core/filter.ts'
import { openTasks, sorters } from '../../../../../src/core/views.ts'
import { useStore } from '../../../lib/store.ts'
import { Screen } from '../../../ui/Screen.tsx'
import { TaskList, type Group } from '../../../ui/TaskList.tsx'

export default function List() {
  const { kind, id } = useLocalSearchParams<{ kind: string; id: string }>()
  const { state } = useStore()
  let title = ''
  let empty = 'No tasks here yet.'
  let groups: Group[] = []
  if (kind === 'project') {
    const project = state.projects[id]
    title = project?.name ?? 'Project'
    const tasks = openTasks(state).filter((t) => t.projectId === id).sort(sorters[project?.sort ?? 'manual'])
    const sections = Object.values(state.sections).filter((s) => s.projectId === id).sort((a, b) => a.order - b.order)
    groups = [{ key: 'none', label: '', tasks: tasks.filter((t) => !t.sectionId || !state.sections[t.sectionId]) }, ...sections.map((s) => ({ key: s.id, label: s.name, tasks: tasks.filter((t) => t.sectionId === s.id) }))]
  } else if (kind === 'label') {
    const name = state.labels[id]?.name ?? ''
    title = `@${name}`
    groups = [{ key: 'all', label: '', tasks: openTasks(state).filter((t) => t.labels.includes(name)).sort(sorters.date) }]
  } else {
    const filter = state.filters[id]
    title = filter?.name ?? 'Filter'
    try {
      groups = runFilter(filter?.query ?? 'view all', state).map((g, i) => ({ key: String(i), label: g.query === filter?.query.trim() ? '' : g.query, tasks: g.tasks.sort(sorters.date) }))
    } catch (error) {
      empty = (error as Error).message
    }
  }
  return (
    <Screen add={kind === 'project' ? { project: id } : undefined}>
      <Stack.Screen options={{ title }} />
      <TaskList empty={empty} groups={groups} showProject={kind !== 'project'} />
    </Screen>
  )
}
