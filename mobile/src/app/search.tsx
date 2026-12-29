import { Ionicons } from '@expo/vector-icons'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useRouter } from 'expo-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { describeDate, today } from '../../../src/core/dates.ts'
import { openTasks } from '../../../src/core/views.ts'
import {
  parseRecentSearches,
  pushRecentSearch,
  recentSearchesKey,
  removeRecentSearch,
  searchWorkspace,
  type QuickView,
  type TaskSearchMatch,
} from '../lib/search.ts'
import { useStore } from '../lib/store.ts'
import { useColors } from '../lib/theme.ts'
import { Check } from '../ui/TaskList.tsx'

export default function SearchScreen() {
  const c = useColors()
  const router = useRouter()
  const { state, config, ready } = useStore()
  const [query, setQuery] = useState('')
  const [includeCompleted, setIncludeCompleted] = useState(false)
  const [recent, setRecent] = useState<string[]>([])
  const writeSeq = useRef(0)
  const lastServerKey = useRef<string | null>(null)
  const now = today()
  const recentKey = ready ? recentSearchesKey(config.url) : null

  useEffect(() => {
    if (recentKey && lastServerKey.current !== null && lastServerKey.current !== recentKey) {
      setQuery('')
    }
    if (recentKey) lastServerKey.current = recentKey
  }, [recentKey])

  useEffect(() => {
    if (!recentKey) {
      setRecent([])
      return
    }
    let active = true
    const seq = ++writeSeq.current
    setRecent([])
    void AsyncStorage.getItem(recentKey)
      .then((raw) => {
        if (active && writeSeq.current === seq) setRecent(parseRecentSearches(raw))
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [recentKey])

  function persistRecent(next: string[]) {
    writeSeq.current++
    setRecent(next)
    if (!recentKey) return
    void AsyncStorage.setItem(recentKey, JSON.stringify(next)).catch(() => {})
  }

  function recordQuery(value: string) {
    const trimmed = value.trim()
    if (!trimmed) return
    persistRecent(pushRecentSearch(recent, trimmed))
  }

  function openResult(navigate: () => void) {
    recordQuery(query)
    navigate()
  }

  function openView(view: QuickView) {
    recordQuery(query)
    if (view.id === 'settings') router.push('/settings')
    else router.navigate(view.route)
  }

  const openCountByProject = useMemo(() => {
    const counts = new Map<string, number>()
    for (const t of openTasks(state)) counts.set(t.projectId, (counts.get(t.projectId) ?? 0) + 1)
    return counts
  }, [state])

  const results = useMemo(() => searchWorkspace(state, query, { includeCompleted }), [state, query, includeCompleted])
  const hasQuery = results.query.length > 0
  const totalMatches =
    results.tasks.length +
    results.projects.length +
    results.labels.length +
    results.filters.length +
    results.comments.length +
    results.views.length

  const heading = (label: string, right?: React.ReactNode) => (
    <View style={styles.sectionHeader}>
      <Text style={[styles.heading, { color: c.muted }]}>{label}</Text>
      {right}
    </View>
  )

  const renderTaskRow = (match: TaskSearchMatch) => {
    const { task, matchedComment, matchedIn } = match
    const project = state.projects[task.projectId]?.name
    const due = task.due
    const meta = [project ?? '', ...task.labels.map((l) => `@${l}`), task.assignee ? `+${task.assignee}` : ''].filter(Boolean)
    const snippet =
      matchedComment && !matchedIn.includes('title')
        ? `“${matchedComment}”`
        : matchedIn.includes('description') && !matchedIn.includes('title') && task.description
          ? task.description.split('\n')[0]
          : undefined

    return (
      <View key={task.id} style={[styles.taskRow, { borderBottomColor: c.line, backgroundColor: c.bg }]}>
        <Check task={task} />
        <Pressable
          onPress={() => openResult(() => router.push({ pathname: '/task/[id]', params: { id: task.id } }))}
          style={({ pressed }) => [styles.taskBody, { opacity: pressed ? 0.7 : 1 }]}
        >
          <Text
            numberOfLines={2}
            style={[
              styles.taskTitle,
              {
                color: task.completedAt ? c.muted : c.fg,
                textDecorationLine: task.completedAt ? 'line-through' : 'none',
              },
            ]}
          >
            {task.title}
          </Text>
          {!!snippet && (
            <Text numberOfLines={1} style={[styles.snippet, { color: c.muted }]}>
              {snippet}
            </Text>
          )}
          {(due || meta.length > 0) && (
            <View style={styles.metaRow}>
              {due && (
                <Text style={[styles.metaText, { color: task.completedAt ? c.muted : due.date < now ? c.warn : due.date === now ? c.ok : c.muted }]}>
                  {describeDate(due.date, now)}
                  {due.time ? ` ${due.time}` : ''}
                </Text>
              )}
              {meta.map((item) => (
                <Text key={item} style={[styles.metaText, { color: c.muted }]}>
                  {item}
                </Text>
              ))}
            </View>
          )}
        </Pressable>
      </View>
    )
  }

  const navRow = (
    key: string,
    icon: keyof typeof Ionicons.glyphMap,
    title: string,
    onPress: () => void,
    subtitle?: string,
    detail?: string,
  ) => (
    <Pressable
      key={key}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { borderBottomColor: c.line, backgroundColor: pressed ? c.panel : c.bg }]}
    >
      <Ionicons name={icon} size={20} color={c.accent} />
      <View style={styles.rowBody}>
        <Text numberOfLines={1} style={[styles.rowTitle, { color: c.fg }]}>
          {title}
        </Text>
        {!!subtitle && (
          <Text numberOfLines={1} style={[styles.rowSubtitle, { color: c.muted }]}>
            {subtitle}
          </Text>
        )}
      </View>
      {!!detail && <Text style={[styles.detail, { color: c.muted }]}>{detail}</Text>}
    </Pressable>
  )

  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      <View style={[styles.controls, { borderBottomColor: c.line }]}>
        <View style={[styles.searchBox, { backgroundColor: c.panel }]}>
          <Ionicons name="search-outline" size={18} color={c.muted} />
          <TextInput
            autoFocus
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={({ nativeEvent }) => recordQuery(nativeEvent.text)}
            returnKeyType="search"
            placeholder="Search tasks, projects, labels, comments"
            placeholderTextColor={c.muted}
            accessibilityLabel="Search tasks, projects, labels, comments"
            style={[styles.input, { color: c.fg }]}
          />
          {query.length > 0 && (
            <Pressable onPress={() => setQuery('')} accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8}>
              <Ionicons name="close-circle" size={18} color={c.muted} />
            </Pressable>
          )}
        </View>

        <View style={styles.filterBar}>
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: includeCompleted }}
            onPress={() => setIncludeCompleted((v) => !v)}
            style={[
              styles.filterChip,
              {
                backgroundColor: includeCompleted ? c.accent : c.panel,
                borderColor: includeCompleted ? c.accent : c.line,
              },
            ]}
          >
            <Ionicons
              name={includeCompleted ? 'checkmark-circle' : 'checkmark-circle-outline'}
              size={15}
              color={includeCompleted ? c.onAccent : c.muted}
            />
            <Text style={[styles.filterText, { color: includeCompleted ? c.onAccent : c.fg }]}>Include completed</Text>
          </Pressable>
        </View>
      </View>

      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {!hasQuery ? (
          <View>
            {recent.length > 0 && (
              <View>
                {heading(
                  'Recent searches',
                  <Pressable onPress={() => persistRecent([])} hitSlop={8}>
                    <Text style={[styles.clearText, { color: c.accent }]}>Clear</Text>
                  </Pressable>,
                )}
                <View style={styles.chips}>
                  {recent.map((term) => (
                    <View key={term} style={[styles.recentChip, { backgroundColor: c.panel, borderColor: c.line }]}>
                      <Pressable onPress={() => setQuery(term)} style={styles.recentTap}>
                        <Ionicons name="time-outline" size={14} color={c.muted} />
                        <Text numberOfLines={1} style={[styles.recentLabel, { color: c.fg }]}>
                          {term}
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => persistRecent(removeRecentSearch(recent, term))}
                        accessibilityRole="button"
                        accessibilityLabel={`Remove recent search ${term}`}
                        hitSlop={6}
                      >
                        <Ionicons name="close" size={14} color={c.muted} />
                      </Pressable>
                    </View>
                  ))}
                </View>
              </View>
            )}

            {heading('Jump to')}
            {results.views.map((view) =>
              navRow(
                view.id,
                view.id === 'today'
                  ? 'checkmark-circle-outline'
                  : view.id === 'inbox'
                    ? 'file-tray-outline'
                    : view.id === 'upcoming'
                      ? 'calendar-outline'
                      : 'server-outline',
                view.title,
                () => openView(view),
                view.subtitle,
              ),
            )}
          </View>
        ) : (
          <View>
            {results.tasks.length > 0 && (
              <View>
                {heading(`Tasks (${results.tasks.length})`)}
                {results.tasks.map(renderTaskRow)}
              </View>
            )}

            {results.projects.length > 0 && (
              <View>
                {heading(`Projects (${results.projects.length})`)}
                {results.projects.map((project) =>
                  navRow(
                    project.id,
                    'folder-outline',
                    project.name,
                    () => openResult(() => router.push({ pathname: '/list/[kind]/[id]', params: { kind: 'project', id: project.id } })),
                    project.description || undefined,
                    String(openCountByProject.get(project.id) || ''),
                  ),
                )}
              </View>
            )}

            {results.labels.length > 0 && (
              <View>
                {heading(`Labels (${results.labels.length})`)}
                {results.labels.map((label) =>
                  navRow(
                    label.id,
                    'pricetag-outline',
                    `@${label.name}`,
                    () => openResult(() => router.push({ pathname: '/list/[kind]/[id]', params: { kind: 'label', id: label.id } })),
                  ),
                )}
              </View>
            )}

            {results.filters.length > 0 && (
              <View>
                {heading(`Filters (${results.filters.length})`)}
                {results.filters.map((filter) =>
                  navRow(
                    filter.id,
                    'funnel-outline',
                    filter.name,
                    () => openResult(() => router.push({ pathname: '/list/[kind]/[id]', params: { kind: 'filter', id: filter.id } })),
                    filter.query,
                  ),
                )}
              </View>
            )}

            {results.comments.length > 0 && (
              <View>
                {heading(`Comments (${results.comments.length})`)}
                {results.comments.map((entry) =>
                  navRow(
                    entry.comment.id,
                    'chatbubble-outline',
                    entry.comment.body || entry.comment.attachment?.name || 'Comment',
                    () =>
                      openResult(() => {
                        if (entry.task) router.push({ pathname: '/task/[id]', params: { id: entry.task.id } })
                        else if (entry.project) router.push({ pathname: '/list/[kind]/[id]', params: { kind: 'project', id: entry.project.id } })
                      }),
                    entry.task ? `On task: ${entry.task.title}` : entry.project ? `On project: ${entry.project.name}` : undefined,
                  ),
                )}
              </View>
            )}

            {results.views.length > 0 && (
              <View>
                {heading('Jump to')}
                {results.views.map((view) =>
                  navRow(view.id, 'compass-outline', view.title, () => openView(view), view.subtitle),
                )}
              </View>
            )}

            {totalMatches === 0 && (
              <View style={styles.emptyBox}>
                <Text style={[styles.emptyText, { color: c.muted }]}>No matches for “{results.query}”.</Text>
              </View>
            )}

            {!includeCompleted && results.hiddenCompletedCount > 0 && (
              <Pressable
                onPress={() => setIncludeCompleted(true)}
                style={[styles.completedHint, { backgroundColor: c.panel, borderColor: c.line }]}
              >
                <Ionicons name="checkmark-done-outline" size={18} color={c.accent} />
                <Text style={[styles.completedHintText, { color: c.fg }]}>
                  Show {results.hiddenCompletedCount} completed {results.hiddenCompletedCount === 1 ? 'match' : 'matches'}
                </Text>
              </Pressable>
            )}
          </View>
        )}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  controls: { paddingHorizontal: 18, paddingTop: 10, paddingBottom: 12, gap: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 12, paddingHorizontal: 12, height: 44 },
  input: { flex: 1, fontSize: 16, paddingVertical: 0 },
  filterBar: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  filterChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 32, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth },
  filterText: { fontSize: 13, fontWeight: '600' },
  content: { paddingBottom: 60 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingTop: 20, paddingBottom: 6 },
  heading: { fontSize: 13, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.4 },
  clearText: { fontSize: 13, fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 18, paddingTop: 4 },
  recentChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 10, paddingRight: 8, height: 34, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, maxWidth: '100%' },
  recentTap: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  recentLabel: { fontSize: 14, flexShrink: 1 },
  taskRow: { flexDirection: 'row', gap: 14, paddingHorizontal: 18, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  taskBody: { flex: 1, gap: 4 },
  taskTitle: { fontSize: 16, lineHeight: 22 },
  snippet: { fontSize: 13 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 2 },
  metaText: { fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, minHeight: 52, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  rowBody: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 16 },
  rowSubtitle: { fontSize: 13 },
  detail: { fontSize: 14 },
  emptyBox: { alignItems: 'center', paddingHorizontal: 32, paddingTop: 56 },
  emptyText: { fontSize: 15, textAlign: 'center' },
  completedHint: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginHorizontal: 18, marginTop: 20, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  completedHintText: { fontSize: 14, fontWeight: '600' },
})
