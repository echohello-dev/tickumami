import { Ionicons } from '@expo/vector-icons'
import { Stack, useLocalSearchParams } from 'expo-router'
import { Pressable, StyleSheet, Text } from 'react-native'
import { update } from '../../../../../src/core/actions.ts'
import { runFilter } from '../../../../../src/core/filter.ts'
import { openTasks, sorters } from '../../../../../src/core/views.ts'
import { resolveProjectLayout, toggleProjectLayout } from '../../../lib/search.ts'
import { dispatch, useStore } from '../../../lib/store.ts'
import { useColors } from '../../../lib/theme.ts'
import { BoardView } from '../../../ui/BoardView.tsx'
import { Screen } from '../../../ui/Screen.tsx'
import { TaskList, type Group } from '../../../ui/TaskList.tsx'

export default function List() {
  const { kind, id } = useLocalSearchParams<{ kind: string; id: string }>()
  const c = useColors()
  const { state } = useStore()
  const project = kind === 'project' ? state.projects[id] : undefined
  const layout = resolveProjectLayout(project?.layout)
  let title = ''
  let empty = 'No tasks here yet.'
  let groups: Group[] = []
  if (kind === 'project') {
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

  const nextLayout = toggleProjectLayout(project?.layout)
  const headerRight = project
    ? () => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={nextLayout === 'board' ? 'Switch to board view' : 'Switch to list view'}
          onPress={() => dispatch(update('projects', id, { layout: nextLayout }))}
          style={({ pressed }) => [
            styles.toggle,
            { backgroundColor: c.panel, borderColor: c.line, opacity: pressed ? 0.75 : 1 },
          ]}
        >
          <Ionicons name={nextLayout === 'board' ? 'albums-outline' : 'list-outline'} size={16} color={c.accent} />
          <Text style={[styles.toggleText, { color: c.fg }]}>{nextLayout === 'board' ? 'Board' : 'List'}</Text>
        </Pressable>
      )
    : undefined

  return (
    <Screen add={kind === 'project' ? { project: id } : undefined}>
      <Stack.Screen options={{ title, headerRight }} />
      {project && layout === 'board' ? (
        <BoardView projectId={id} />
      ) : (
        <TaskList empty={empty} groups={groups} showProject={kind !== 'project'} />
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, height: 32, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
  toggleText: { fontSize: 13, fontWeight: '600' },
})
