import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Keyboard, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native'
import type { ScrollViewInstance, ViewInstance } from 'react-native'
import { add, nextOrder, quickAddCommands, update } from '../../../src/core/actions.ts'
import { describeDate, today } from '../../../src/core/dates.ts'
import type { ID, Task } from '../../../src/core/types.ts'
import { buildBoardColumns, keyboardInsetForFrame, type BoardCard, type BoardColumn } from '../lib/search.ts'
import { dispatch, useStore } from '../lib/store.ts'
import { priorityColor, useColors } from '../lib/theme.ts'
import { Check } from './TaskList.tsx'

export function BoardView({ projectId }: { projectId: ID }) {
  const c = useColors()
  const router = useRouter()
  const { width } = useWindowDimensions()
  const { state, people, status } = useStore()
  const [addingIn, setAddingIn] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [addingSection, setAddingSection] = useState(false)
  const [sectionName, setSectionName] = useState('')
  const [movingTask, setMovingTask] = useState<Task | null>(null)
  const [boardFrame, setBoardFrame] = useState({ top: 0, height: 0 })
  const [keyboardTop, setKeyboardTop] = useState<number | null>(null)
  const rootRef = useRef<ViewInstance>(null)
  const columnScrollRefs = useRef<Record<string, ScrollViewInstance | null>>({})
  const now = today()

  const columnWidth = Math.min(Math.max(width - 64, 260), 320)
  const columns = useMemo(() => buildBoardColumns(state, projectId), [state, projectId])
  const keyboardInset = Platform.OS === 'ios' ? keyboardInsetForFrame(boardFrame.top, boardFrame.height, keyboardTop) : 0

  const measureBoard = useCallback(() => {
    rootRef.current?.measureInWindow((_x, y, _width, height) => {
      setBoardFrame((current) => (current.top === y && current.height === height ? current : { top: y, height }))
    })
  }, [])

  useEffect(() => {
    if (Platform.OS !== 'ios') return
    const show = Keyboard.addListener('keyboardWillShow', (event) => setKeyboardTop(event.endCoordinates.screenY))
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboardTop(null))
    return () => {
      show.remove()
      hide.remove()
    }
  }, [])

  const scrollComposerIntoView = useCallback((columnKey: string, animated = true) => {
    const column = columnScrollRefs.current[columnKey]
    if (!column) return
    requestAnimationFrame(() => column.scrollToEnd({ animated }))
  }, [])

  useEffect(() => {
    if (!addingIn) return
    const early = setTimeout(() => scrollComposerIntoView(addingIn), 80)
    const settled = setTimeout(() => scrollComposerIntoView(addingIn), 320)
    const shown = Keyboard.addListener('keyboardDidShow', () => scrollComposerIntoView(addingIn))
    return () => {
      clearTimeout(early)
      clearTimeout(settled)
      shown.remove()
    }
  }, [addingIn, scrollComposerIntoView])

  const moveTargets = useMemo(() => {
    const sections = Object.values(state.sections)
      .filter((s) => s.projectId === projectId)
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
    return [{ id: null as ID | null, name: 'No section' }, ...sections.map((s) => ({ id: s.id as ID | null, name: s.name }))]
  }, [state.sections, projectId])

  function submitTask(sectionId: ID | null) {
    const text = draft.trim()
    if (!text) {
      setAddingIn(null)
      return
    }
    const { commands } = quickAddCommands(state, text, {
      context: { projectId, sectionId },
      actor: 'phone',
      people,
    })
    dispatch(commands)
    setDraft('')
    setAddingIn(null)
  }

  function submitSection() {
    const name = sectionName.trim()
    if (!name) {
      setAddingSection(false)
      return
    }
    dispatch(
      add('sections', { projectId, name, order: nextOrder(Object.values(state.sections)) }),
      `Added section “${name}”`,
    )
    setSectionName('')
    setAddingSection(false)
  }

  function moveTaskTo(task: Task, targetId: ID | null, targetName: string) {
    const current = task.sectionId && state.sections[task.sectionId]?.projectId === projectId ? task.sectionId : null
    setMovingTask(null)
    if (current === targetId) return
    dispatch(update('tasks', task.id, { sectionId: targetId }), `Moved “${task.title}” to ${targetName}`)
  }

  const renderCard = (card: BoardCard) => {
    const { task, subtaskDone, subtaskTotal, commentCount } = card
    const due = task.due
    return (
      <View key={task.id} style={[styles.card, { backgroundColor: c.bg, borderColor: c.line }]}>
        <Check task={task} />
        <Pressable
          onPress={() => router.push({ pathname: '/task/[id]', params: { id: task.id } })}
          onLongPress={() => setMovingTask(task)}
          style={({ pressed }) => [styles.cardBody, { opacity: pressed ? 0.72 : 1 }]}
        >
          <Text style={[styles.cardTitle, { color: c.fg }]}>{task.title}</Text>
          {!!task.description && (
            <Text numberOfLines={2} style={[styles.cardDesc, { color: c.muted }]}>
              {task.description}
            </Text>
          )}
          {(due || task.priority < 4 || task.labels.length > 0 || task.assignee || subtaskTotal > 0 || commentCount > 0) && (
            <View style={styles.cardMeta}>
              {due && (
                <Text style={[styles.metaText, { color: due.date < now ? c.warn : due.date === now ? c.ok : c.muted }]}>
                  {describeDate(due.date, now)}
                  {due.time ? ` ${due.time}` : ''}
                  {due.repeat ? ' ↻' : ''}
                </Text>
              )}
              {task.priority < 4 && (
                <Text style={[styles.metaText, styles.priorityText, { color: priorityColor(c, task.priority) }]}>P{task.priority}</Text>
              )}
              {subtaskTotal > 0 && (
                <View style={styles.metaPill}>
                  <Ionicons name="git-branch-outline" size={12} color={c.muted} />
                  <Text style={[styles.metaText, { color: c.muted }]}>
                    {subtaskDone}/{subtaskTotal}
                  </Text>
                </View>
              )}
              {commentCount > 0 && (
                <View style={styles.metaPill}>
                  <Ionicons name="chatbubble-outline" size={12} color={c.muted} />
                  <Text style={[styles.metaText, { color: c.muted }]}>{commentCount}</Text>
                </View>
              )}
              {task.labels.map((label) => (
                <Text key={label} style={[styles.metaText, { color: c.muted }]}>
                  @{label}
                </Text>
              ))}
              {!!task.assignee && <Text style={[styles.metaText, { color: c.muted }]}>+{task.assignee}</Text>}
            </View>
          )}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Move ${task.title} to another section`}
          hitSlop={8}
          onPress={() => setMovingTask(task)}
          style={styles.moveButton}
        >
          <Ionicons name="swap-horizontal-outline" size={18} color={c.muted} />
        </Pressable>
      </View>
    )
  }

  const renderColumn = (column: BoardColumn) => {
    const isAdding = addingIn === column.key
    return (
      <View
        key={column.key}
        style={[
          styles.column,
          {
            width: columnWidth,
            backgroundColor: c.panel,
            borderColor: c.line,
          },
        ]}
      >
        <View style={[styles.columnHeader, { borderBottomColor: c.line }]}>
          <View style={styles.columnTitleWrap}>
            <Text numberOfLines={1} style={[styles.columnTitle, { color: c.fg }]}>
              {column.title}
            </Text>
            <View style={[styles.countBadge, { backgroundColor: c.bg }]}>
              <Text style={[styles.countText, { color: c.muted }]}>{column.cards.length}</Text>
            </View>
          </View>
          {column.sectionId !== null && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={column.collapsed ? `Expand ${column.title}` : `Collapse ${column.title}`}
              hitSlop={8}
              onPress={() => dispatch(update('sections', column.sectionId!, { collapsed: !column.collapsed }))}
            >
              <Ionicons name={column.collapsed ? 'chevron-forward' : 'chevron-down'} size={18} color={c.muted} />
            </Pressable>
          )}
        </View>

        {!column.collapsed ? (
          <ScrollView
            ref={(node) => {
              columnScrollRefs.current[column.key] = node
            }}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.columnBody}
            showsVerticalScrollIndicator={false}
          >
            {column.cards.length === 0 ? (
              <Text style={[styles.emptyColumn, { color: c.muted }]}>No tasks in this section.</Text>
            ) : (
              column.cards.map(renderCard)
            )}

            {isAdding ? (
              <View style={[styles.inlineComposer, { backgroundColor: c.bg, borderColor: c.line }]}>
                <TextInput
                  autoFocus
                  value={draft}
                  onChangeText={setDraft}
                  onFocus={() => scrollComposerIntoView(column.key)}
                  onSubmitEditing={() => submitTask(column.sectionId)}
                  returnKeyType="done"
                  placeholder="Task name, tomorrow p1"
                  placeholderTextColor={c.muted}
                  style={[styles.inlineInput, { color: c.fg }]}
                />
                <View style={styles.inlineActions}>
                  <Pressable
                    onPress={() => {
                      setDraft('')
                      setAddingIn(null)
                    }}
                    style={styles.inlineButton}
                  >
                    <Text style={{ color: c.muted, fontSize: 14 }}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => submitTask(column.sectionId)}
                    disabled={!draft.trim()}
                    style={[styles.inlineButton, styles.inlinePrimary, { backgroundColor: c.accent, opacity: draft.trim() ? 1 : 0.45 }]}
                  >
                    <Text style={{ color: c.onAccent, fontSize: 14, fontWeight: '600' }}>Add</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Add task to ${column.title}`}
                onPress={() => {
                  setDraft('')
                  setAddingIn(column.key)
                }}
                style={({ pressed }) => [styles.addColumnTask, { opacity: pressed ? 0.7 : 1 }]}
              >
                <Ionicons name="add-outline" size={18} color={c.accent} />
                <Text style={[styles.addColumnTaskText, { color: c.accent }]}>Add task</Text>
              </Pressable>
            )}
          </ScrollView>
        ) : (
          <Pressable
            onPress={() => column.sectionId && dispatch(update('sections', column.sectionId, { collapsed: false }))}
            style={styles.collapsedNote}
          >
            <Text style={[styles.collapsedText, { color: c.muted }]}>
              {column.cards.length} {column.cards.length === 1 ? 'task' : 'tasks'} hidden
            </Text>
          </Pressable>
        )}
      </View>
    )
  }

  return (
    <View ref={rootRef} onLayout={measureBoard} style={[styles.fill, { backgroundColor: c.bg, paddingBottom: keyboardInset }]}>
      {status === 'offline' && <Text style={[styles.offlineNote, { color: c.muted }]}>Offline. Changes are saved here and sync later.</Text>}

      <ScrollView
        horizontal
        contentInsetAdjustmentBehavior="automatic"
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        contentContainerStyle={styles.boardContent}
        keyboardShouldPersistTaps="handled"
      >
        {columns.map(renderColumn)}

        <View style={[styles.addSectionColumn, { width: Math.min(columnWidth, 240) }]}>
          {addingSection ? (
            <View style={[styles.inlineComposer, { backgroundColor: c.panel, borderColor: c.line }]}>
              <TextInput
                autoFocus
                value={sectionName}
                onChangeText={setSectionName}
                onSubmitEditing={submitSection}
                returnKeyType="done"
                placeholder="Section name"
                placeholderTextColor={c.muted}
                style={[styles.inlineInput, { color: c.fg }]}
              />
              <View style={styles.inlineActions}>
                <Pressable
                  onPress={() => {
                    setSectionName('')
                    setAddingSection(false)
                  }}
                  style={styles.inlineButton}
                >
                  <Text style={{ color: c.muted, fontSize: 14 }}>Cancel</Text>
                </Pressable>
                <Pressable
                  onPress={submitSection}
                  disabled={!sectionName.trim()}
                  style={[styles.inlineButton, styles.inlinePrimary, { backgroundColor: c.accent, opacity: sectionName.trim() ? 1 : 0.45 }]}
                >
                  <Text style={{ color: c.onAccent, fontSize: 14, fontWeight: '600' }}>Create</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add section"
              onPress={() => setAddingSection(true)}
              style={({ pressed }) => [
                styles.addSectionButton,
                { backgroundColor: c.panel, borderColor: c.line, opacity: pressed ? 0.75 : 1 },
              ]}
            >
              <Ionicons name="add-outline" size={20} color={c.accent} />
              <Text style={[styles.addSectionText, { color: c.fg }]}>Add section</Text>
            </Pressable>
          )}
        </View>
      </ScrollView>

      <Modal visible={movingTask !== null} transparent animationType="fade" onRequestClose={() => setMovingTask(null)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setMovingTask(null)}>
          <Pressable style={[styles.modalSheet, { backgroundColor: c.bg, borderColor: c.line }]} onPress={() => {}}>
            <Text numberOfLines={1} style={[styles.modalTitle, { color: c.fg }]}>
              Move “{movingTask?.title}”
            </Text>
            <ScrollView style={styles.modalList}>
              {moveTargets.map((target) => {
                const currentId =
                  movingTask?.sectionId && state.sections[movingTask.sectionId]?.projectId === projectId ? movingTask.sectionId : null
                const selected = currentId === target.id
                return (
                  <Pressable
                    key={target.id ?? 'unsectioned'}
                    onPress={() => movingTask && moveTaskTo(movingTask, target.id, target.name)}
                    style={({ pressed }) => [
                      styles.modalOption,
                      { borderBottomColor: c.line, backgroundColor: pressed ? c.panel : c.bg },
                    ]}
                  >
                    <Text style={[styles.modalOptionText, { color: selected ? c.accent : c.fg, fontWeight: selected ? '600' : '400' }]}>
                      {target.name}
                    </Text>
                    {selected && <Ionicons name="checkmark" size={18} color={c.accent} />}
                  </Pressable>
                )
              })}
            </ScrollView>
            <Pressable onPress={() => setMovingTask(null)} style={styles.modalCancel}>
              <Text style={{ color: c.muted, fontSize: 15, fontWeight: '600' }}>Cancel</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  offlineNote: { fontSize: 13, paddingHorizontal: 18, paddingTop: 8, paddingBottom: 4 },
  boardContent: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 16, gap: 12, alignItems: 'flex-start' },
  column: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, maxHeight: '100%', overflow: 'hidden' },
  columnHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, gap: 8 },
  columnTitleWrap: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  columnTitle: { fontSize: 15, fontWeight: '700', flexShrink: 1 },
  countBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10 },
  countText: { fontSize: 12, fontWeight: '600' },
  columnBody: { padding: 10, gap: 10, paddingBottom: 120 },
  emptyColumn: { fontSize: 14, textAlign: 'center', paddingVertical: 16 },
  card: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, padding: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  cardBody: { flex: 1, gap: 4 },
  cardTitle: { fontSize: 15, lineHeight: 20, fontWeight: '500' },
  cardDesc: { fontSize: 13, lineHeight: 18 },
  cardMeta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 4, paddingTop: 2 },
  metaPill: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  metaText: { fontSize: 12 },
  priorityText: { fontWeight: '700' },
  moveButton: { paddingTop: 2 },
  inlineComposer: { padding: 10, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, gap: 8 },
  inlineInput: { fontSize: 15, paddingVertical: 4 },
  inlineActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  inlineButton: { paddingHorizontal: 12, height: 34, borderRadius: 8, justifyContent: 'center' },
  inlinePrimary: { paddingHorizontal: 14 },
  addColumnTask: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8, paddingHorizontal: 4 },
  addColumnTaskText: { fontSize: 14, fontWeight: '600' },
  collapsedNote: { paddingHorizontal: 14, paddingVertical: 16 },
  collapsedText: { fontSize: 13 },
  addSectionColumn: { paddingTop: 0 },
  addSectionButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 48, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  addSectionText: { fontSize: 15, fontWeight: '600' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 24 },
  modalSheet: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', maxHeight: '70%' },
  modalTitle: { fontSize: 16, fontWeight: '700', paddingHorizontal: 18, paddingVertical: 14 },
  modalList: { maxHeight: 320 },
  modalOption: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, height: 48, borderBottomWidth: StyleSheet.hairlineWidth },
  modalOptionText: { fontSize: 15 },
  modalCancel: { alignItems: 'center', paddingVertical: 14 },
})
