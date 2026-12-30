import { Ionicons } from '@expo/vector-icons'
import * as Haptics from 'expo-haptics'
import { useRouter } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native'
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable'
import { taskCommand, update } from '../../../src/core/actions.ts'
import { addDays, describeDate, today } from '../../../src/core/dates.ts'
import type { State, Task } from '../../../src/core/types.ts'
import { dispatch, sync, useStore } from '../lib/store.ts'
import { priorityColor, useColors } from '../lib/theme.ts'

export interface Group { key: string; label: string; tasks: Task[] }

/** The tick: an empty ring that fills with yuzu when done. */
export function Check({ task }: { task: Task }) {
  const c = useColors()
  const [ticked, setTicked] = useState(false)
  const done = ticked || !!task.completedAt
  const ring = priorityColor(c, task.priority)
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: done }}
      accessibilityLabel={`Complete ${task.title}`}
      hitSlop={12}
      onPress={() => {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        if (task.completedAt) return dispatch(taskCommand('reopen', task.id))
        setTicked(true)
        setTimeout(() => {
          dispatch(taskCommand('complete', task.id), `Completed “${task.title}”`)
          setTicked(false)
        }, 220)
      }}
      style={[styles.check, { borderColor: done ? c.accent : ring, backgroundColor: done ? c.accent : 'transparent' }]}
    >
      {done && <Ionicons name="checkmark" size={15} color={c.onAccent} />}
    </Pressable>
  )
}

function Row({ task, state, showProject }: { task: Task; state: State; showProject: boolean }) {
  const c = useColors()
  const router = useRouter()
  const now = today()
  const due = task.due
  const project = showProject ? state.projects[task.projectId]?.name : undefined
  const meta = [...task.labels.map((l) => `@${l}`), task.assignee ? `+${task.assignee}` : '', project ?? ''].filter(Boolean)
  const action = (icon: keyof typeof Ionicons.glyphMap, color: string, label: string, foreground: string) => (
    <View style={[styles.action, { backgroundColor: color }]}>
      <Ionicons name={icon} size={22} color={foreground} />
      <Text style={[styles.actionText, { color: foreground }]}>{label}</Text>
    </View>
  )
  return (
    <Swipeable
      friction={2}
      overshootLeft={false}
      overshootRight={false}
      renderLeftActions={() => action('checkmark', c.ok, 'Done', c.onAccent)}
      renderRightActions={() => action('arrow-forward', c.salmon, 'Tomorrow', c.nori)}
      onSwipeableOpen={(direction, ) => {
        // The direction is the one the row moved in.
        if (direction === 'right') dispatch(taskCommand('complete', task.id), `Completed “${task.title}”`)
        else dispatch(update('tasks', task.id, { due: { ...task.due, date: addDays(now, 1) } }), `Moved “${task.title}” to tomorrow`)
      }}
    >
      <Pressable onPress={() => router.push({ pathname: '/task/[id]', params: { id: task.id } })} style={({ pressed }) => [styles.row, { backgroundColor: pressed ? c.panel : c.bg, borderBottomColor: c.line }]}>
        <Check task={task} />
        <View style={styles.body}>
          <Text style={[styles.title, { color: c.fg }]}>{task.title}</Text>
          {(due || meta.length > 0) && (
            <View style={styles.meta}>
              {due && (
                <Text style={[styles.small, { color: due.date < now ? c.warn : due.date === now ? c.ok : c.muted }]}>
                  {describeDate(due.date, now)}
                  {due.time ? ` ${due.time}` : ''}
                  {due.repeat ? ' ↻' : ''}
                </Text>
              )}
              {meta.map((m) => (
                <Text key={m} style={[styles.small, { color: c.muted }]}>
                  {m}
                </Text>
              ))}
            </View>
          )}
        </View>
      </Pressable>
    </Swipeable>
  )
}

export function TaskList({ groups, showProject = true, empty, header }: { groups: Group[]; showProject?: boolean; empty: string; header?: ReactNode }) {
  const c = useColors()
  const { state, status } = useStore()
  const [refreshing, setRefreshing] = useState(false)
  return (
    <SectionList
      style={{ backgroundColor: c.bg }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}
      sections={groups.filter((g) => g.tasks.length).map((g) => ({ ...g, data: g.tasks }))}
      keyExtractor={(t) => t.id}
      renderItem={({ item }) => <Row task={item} state={state} showProject={showProject} />}
      renderSectionHeader={({ section }) => (section.label ? <Text style={[styles.heading, { color: c.muted, backgroundColor: c.bg }]}>{section.label}</Text> : null)}
      ListHeaderComponent={
        <>
          {header}
          {status === 'offline' && <Text style={[styles.note, { color: c.muted }]}>Offline. Changes are saved here and sync later.</Text>}
        </>
      }
      ListEmptyComponent={<Text style={[styles.empty, { color: c.muted }]}>{empty}</Text>}
      refreshControl={<RefreshControl tintColor={c.accent} refreshing={refreshing} onRefresh={() => (setRefreshing(true), void sync().finally(() => setRefreshing(false)))} />}
      stickySectionHeadersEnabled={false}
    />
  )
}

const styles = StyleSheet.create({
  content: { paddingBottom: 140 },
  row: { flexDirection: 'row', gap: 14, paddingHorizontal: 18, paddingVertical: 13, borderBottomWidth: StyleSheet.hairlineWidth },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, gap: 4 },
  title: { fontSize: 16, lineHeight: 22 },
  meta: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12 },
  small: { fontSize: 13 },
  heading: { fontSize: 14, fontWeight: '600', paddingHorizontal: 18, paddingTop: 20, paddingBottom: 6 },
  note: { fontSize: 13, paddingHorizontal: 18, paddingVertical: 8 },
  empty: { textAlign: 'center', paddingHorizontal: 40, paddingTop: 80, fontSize: 15, lineHeight: 22 },
  action: { width: 92, alignItems: 'center', justifyContent: 'center', gap: 2 },
  actionText: { fontSize: 12, fontWeight: '600' },
})
