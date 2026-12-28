// The floating add button, undo bar and connect prompt that sit over every list.
import { Ionicons } from '@expo/vector-icons'
import { useRouter } from 'expo-router'
import { useEffect, type ReactNode } from 'react'
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { dismiss, undo, useStore } from '../lib/store.ts'
import { useColors } from '../lib/theme.ts'

export function Screen({ children, add }: { children: ReactNode; add?: { project?: string; due?: string } }) {
  const c = useColors()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const { message, canUndo, status, ready } = useStore()
  // Clear the tab bar: it floats over content on iOS, while Android lays the screen out above it.
  const bottom = Platform.OS === 'ios' ? insets.bottom + 58 : 16

  useEffect(() => {
    if (!message) return
    const timer = setTimeout(dismiss, 5000)
    return () => clearTimeout(timer)
  }, [message])

  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      {children}
      {ready && (status === 'unconfigured' || status === 'locked') && (
        <Pressable onPress={() => router.push('/settings')} style={[styles.banner, { backgroundColor: c.panel, borderColor: c.line, bottom: bottom + 72 }]}>
          <Text style={{ color: c.fg }}>{status === 'locked' ? 'The server did not accept your token. Tap to fix it.' : 'Tasks stay on this phone. Tap to connect a server.'}</Text>
        </Pressable>
      )}
      {!!message && (
        <View style={[styles.toast, { backgroundColor: c.fg, bottom }]}>
          <Text numberOfLines={1} style={[styles.message, { color: c.bg }]}>
            {message}
          </Text>
          {canUndo && (
            <Pressable onPress={undo} hitSlop={10}>
              <Text style={[styles.undo, { color: c.tick }]}>Undo</Text>
            </Pressable>
          )}
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Add task"
        onPress={() => router.push({ pathname: '/add', params: add })}
        style={({ pressed }) => [styles.fab, { backgroundColor: c.accent, bottom, opacity: pressed ? 0.85 : 1 }]}
      >
        <Ionicons name="add" size={30} color={c.onAccent} />
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  fab: { position: 'absolute', right: 18, width: 56, height: 56, borderRadius: 18, alignItems: 'center', justifyContent: 'center', elevation: 4, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } },
  toast: { position: 'absolute', left: 18, right: 86, minHeight: 56, borderRadius: 18, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  message: { flex: 1, fontSize: 14 },
  undo: { fontSize: 14, fontWeight: '700' },
  banner: { position: 'absolute', left: 18, right: 18, padding: 14, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
})
