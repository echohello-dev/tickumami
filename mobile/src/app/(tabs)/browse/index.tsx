import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { openTasks } from '../../../../../src/core/views.ts'
import { visibleProjects } from '../../../../../src/core/projects.ts'
import { useStore } from '../../../lib/store.ts'
import { useColors } from '../../../lib/theme.ts'
import { Screen } from '../../../ui/Screen.tsx'

export default function Browse() {
  const c = useColors()
  const router = useRouter()
  const { state, config, status, pending } = useStore()
  const open = openTasks(state)

  const row = (key: string, icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void, detail?: string) => (
    <Pressable key={key} onPress={onPress} style={({ pressed }) => [styles.row, { borderBottomColor: c.line, backgroundColor: pressed ? c.panel : c.bg }]}>
      <Ionicons name={icon} size={20} color={c.accent} />
      <Text numberOfLines={1} style={[styles.label, { color: c.fg }]}>
        {label}
      </Text>
      {!!detail && <Text style={{ color: c.muted }}>{detail}</Text>}
    </Pressable>
  )
  const list = (kind: 'project' | 'filter' | 'label', id: string) => () => router.push({ pathname: '/list/[kind]/[id]', params: { kind, id } })
  const heading = (text: string) => <Text style={[styles.heading, { color: c.muted }]}>{text}</Text>

  const projects = visibleProjects(state).sort((a, b) => a.order - b.order)
  const filters = Object.values(state.filters).sort((a, b) => a.order - b.order)
  const labels = Object.values(state.labels).sort((a, b) => a.name.localeCompare(b.name))

  return (
    <Screen>
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable
          accessibilityRole="search"
          accessibilityLabel="Search tasks, projects, labels and comments"
          onPress={() => router.push('/search')}
          style={({ pressed }) => [styles.search, { backgroundColor: c.panel, opacity: pressed ? 0.8 : 1 }]}
        >
          <Ionicons name="search-outline" size={18} color={c.muted} />
          <Text style={[styles.searchPlaceholder, { color: c.muted }]}>Search tasks, projects, labels…</Text>
        </Pressable>
        <View>
          {projects.length > 0 && heading('Projects')}
          {projects.map((p) => row(p.id, 'folder-outline', p.name, list('project', p.id), String(open.filter((t) => t.projectId === p.id).length || '')))}
          {filters.length > 0 && heading('Filters')}
          {filters.map((f) => row(f.id, 'funnel-outline', f.name, list('filter', f.id)))}
          {labels.length > 0 && heading('Labels')}
          {labels.map((l) => row(l.id, 'pricetag-outline', l.name, list('label', l.id)))}
          {heading('Settings')}
          {row('server', 'server-outline', 'Server', () => router.push('/settings'), !config.url ? 'Not connected' : status === 'offline' ? `Offline${pending ? `, ${pending} waiting` : ''}` : status === 'locked' ? 'Token refused' : 'Connected')}
        </View>
      </ScrollView>
    </Screen>
  )
}

const styles = StyleSheet.create({
  content: { paddingBottom: 140 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 18, marginVertical: 8, borderRadius: 12, paddingHorizontal: 14, height: 44 },
  searchPlaceholder: { fontSize: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, height: 50, borderBottomWidth: StyleSheet.hairlineWidth },
  label: { flex: 1, fontSize: 16 },
  heading: { fontSize: 14, fontWeight: '600', paddingHorizontal: 18, paddingTop: 22, paddingBottom: 4 },
})
