import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { add, remove, taskCommand, update } from '../../../../src/core/actions.ts'
import { addDays, describeDate, nextWeekday, today } from '../../../../src/core/dates.ts'
import { taskProjectDestinations } from '../../../../src/core/projects.ts'
import { parseQuickAdd } from '../../../../src/core/quickadd.ts'
import type { Priority, Task } from '../../../../src/core/types.ts'
import { dispatch, useStore } from '../../lib/store.ts'
import { useColors } from '../../lib/theme.ts'
import { Check } from '../../ui/TaskList.tsx'

export default function Detail() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { state } = useStore()
  const c = useColors()
  const task = state.tasks[id]
  if (!task) return <Text style={[styles.gone, { color: c.muted }]}>This task no longer exists.</Text>
  return <Editor key={task.id} task={task} />
}

function Editor({ task }: { task: Task }) {
  const c = useColors()
  const router = useRouter()
  const { state } = useStore()
  const [title, setTitle] = useState(task.title)
  const [notes, setNotes] = useState(task.description)
  const [when, setWhen] = useState('')
  const [sub, setSub] = useState('')
  const [comment, setComment] = useState('')
  const now = today()
  const change = (value: Partial<Task>) => dispatch(update('tasks', task.id, value))
  const moveTo = (date: string) => change({ due: { ...task.due, date } })
  const subtasks = Object.values(state.tasks).filter((t) => t.parentId === task.id).sort((a, b) => a.order - b.order)
  const comments = Object.values(state.comments).filter((x) => x.taskId === task.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt))

  const chip = (label: string, onPress: () => void, active = false) => (
    <Pressable key={label} onPress={onPress} accessibilityState={{ selected: active }} style={[styles.chip, { backgroundColor: active ? c.accent : c.panel }]}>
      <Text style={{ color: active ? c.onAccent : c.fg }}>{label}</Text>
    </Pressable>
  )
  const heading = (text: string) => <Text style={[styles.heading, { color: c.muted }]}>{text}</Text>
  const field = [styles.field, { color: c.fg, backgroundColor: c.panel }]

  function setFromWords() {
    const parsed = parseQuickAdd(`x ${when}`)
    if (!parsed.due) return Alert.alert('Not a date', 'Try “friday 3pm” or “every 2 weeks”.')
    change({ due: parsed.due })
    setWhen('')
  }

  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic">
      <View style={styles.top}>
        <Check task={task} />
        <TextInput value={title} onChangeText={setTitle} onEndEditing={() => title.trim() && title !== task.title && change({ title: title.trim() })} multiline submitBehavior="blurAndSubmit" style={[styles.title, { color: c.fg }]} />
      </View>
      <TextInput value={notes} onChangeText={setNotes} onEndEditing={() => notes !== task.description && change({ description: notes })} multiline placeholder="Notes" placeholderTextColor={c.muted} style={[field, styles.notes]} />

      {heading(task.due ? `Due ${describeDate(task.due.date, now)}${task.due.time ? ` ${task.due.time}` : ''}${task.due.repeat ? `, ${task.due.repeat}` : ''}` : 'No due date')}
      <View style={styles.chips}>
        {chip('Today', () => moveTo(now), task.due?.date === now)}
        {chip('Tomorrow', () => moveTo(addDays(now, 1)), task.due?.date === addDays(now, 1))}
        {chip('Next week', () => moveTo(nextWeekday(now, 1)))}
        {task.due && chip('No date', () => change({ due: null }))}
        {task.due?.repeat && chip('Skip once', () => dispatch(taskCommand('skip', task.id)))}
      </View>
      <TextInput value={when} onChangeText={setWhen} onSubmitEditing={setFromWords} returnKeyType="done" placeholder="Type a date: friday 3pm, every month" placeholderTextColor={c.muted} style={field} />

      {heading('Priority')}
      <View style={styles.chips}>{([1, 2, 3, 4] as Priority[]).map((p) => chip(`P${p}`, () => change({ priority: p }), task.priority === p))}</View>

      {heading('Project')}
      <View style={styles.chips}>{taskProjectDestinations(state).map((p) => chip(p.name, () => change({ projectId: p.id, sectionId: null, parentId: null }), task.projectId === p.id))}</View>

      {heading('Sub-tasks')}
      {subtasks.map((t) => (
        <View key={t.id} style={styles.sub}>
          <Check task={t} />
          <Pressable style={styles.fill} onPress={() => router.push({ pathname: '/task/[id]', params: { id: t.id } })}>
            <Text style={[styles.subTitle, { color: t.completedAt ? c.muted : c.fg, textDecorationLine: t.completedAt ? 'line-through' : 'none' }]}>{t.title}</Text>
          </Pressable>
        </View>
      ))}
      <TextInput
        value={sub}
        onChangeText={setSub}
        onSubmitEditing={() => {
          if (!sub.trim()) return
          dispatch(add('tasks', { title: sub.trim(), parentId: task.id, projectId: task.projectId, sectionId: task.sectionId, order: subtasks.length + 1 }))
          setSub('')
        }}
        submitBehavior="submit"
        placeholder="Add a sub-task"
        placeholderTextColor={c.muted}
        style={field}
      />

      {heading('Comments')}
      {comments.map((x) => (
        <View key={x.id} style={[styles.comment, { borderBottomColor: c.line }]}>
          <Text style={{ color: c.fg }}>{x.body || x.attachment?.name}</Text>
        </View>
      ))}
      <TextInput
        value={comment}
        onChangeText={setComment}
        onSubmitEditing={() => {
          if (!comment.trim()) return
          dispatch(add('comments', { taskId: task.id, body: comment.trim() }))
          setComment('')
        }}
        returnKeyType="send"
        placeholder="Add a comment"
        placeholderTextColor={c.muted}
        style={field}
      />

      <Pressable
        style={styles.delete}
        onPress={() => {
          dispatch(remove('tasks', task.id), `Deleted “${task.title}”`)
          router.back()
        }}
      >
        <Text style={{ color: c.warn, fontSize: 16 }}>Delete task</Text>
      </Pressable>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  content: { padding: 18, gap: 10, paddingBottom: 60 },
  gone: { textAlign: 'center', paddingTop: 80 },
  top: { flexDirection: 'row', gap: 14, alignItems: 'flex-start' },
  title: { flex: 1, fontSize: 20, fontWeight: '600', paddingTop: 0 },
  notes: { minHeight: 90, textAlignVertical: 'top' },
  field: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
  heading: { fontSize: 14, fontWeight: '600', paddingTop: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 14, height: 36, borderRadius: 10, justifyContent: 'center' },
  sub: { flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 6 },
  fill: { flex: 1 },
  subTitle: { fontSize: 16 },
  comment: { paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  delete: { alignItems: 'center', paddingVertical: 18 },
})
