import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { parseOptions, quickAddCommands } from '../../../src/core/actions.ts'
import { describeDate, today } from '../../../src/core/dates.ts'
import { parseQuickAdd } from '../../../src/core/quickadd.ts'
import { dispatch, useStore } from '../lib/store.ts'
import { useColors } from '../lib/theme.ts'

export default function Add() {
  const c = useColors()
  const router = useRouter()
  const params = useLocalSearchParams<{ project?: string; due?: string }>()
  const { state, people } = useStore()
  const [text, setText] = useState('')
  const [added, setAdded] = useState('')
  const parsed = parseQuickAdd(text, parseOptions(state, { people }))
  // What the words will become, shown as you type.
  const chips = [
    parsed.due && `${describeDate(parsed.due.date)}${parsed.due.time ? ` ${parsed.due.time}` : ''}`,
    parsed.due?.repeat,
    parsed.deadline && `Deadline ${describeDate(parsed.deadline)}`,
    parsed.priority && `P${parsed.priority}`,
    parsed.project && `#${parsed.project}`,
    parsed.section && `/${parsed.section}`,
    ...parsed.labels.map((l) => `@${l}`),
    parsed.assignee && `+${parsed.assignee}`,
  ].filter((x): x is string => !!x)

  function submit() {
    if (!parsed.title) return
    const context = params.project ? { projectId: params.project } : params.due && !parsed.due ? { due: { date: today() } } : undefined
    const { commands } = quickAddCommands(state, text, { context, actor: 'phone', people })
    dispatch(commands)
    // Stay open so several tasks can go in one after another.
    setAdded(parsed.title)
    setText('')
  }

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <TextInput
        autoFocus
        value={text}
        onChangeText={setText}
        onSubmitEditing={submit}
        submitBehavior="submit"
        returnKeyType="done"
        placeholder="Call the bank tomorrow 4pm #Home p1"
        placeholderTextColor={c.muted}
        style={[styles.input, { color: c.fg }]}
      />
      <View style={styles.chips}>
        {chips.map((chip) => (
          <Text key={chip} style={[styles.chip, { color: c.accent, backgroundColor: c.panel }]}>
            {chip}
          </Text>
        ))}
      </View>
      <View style={styles.actions}>
        <Text numberOfLines={1} style={[styles.added, { color: c.ok }]}>
          {added ? `Added “${added}”` : ''}
        </Text>
        <Pressable onPress={() => router.back()} style={styles.button}>
          <Text style={{ color: c.muted, fontSize: 16 }}>Close</Text>
        </Pressable>
        <Pressable onPress={submit} disabled={!parsed.title} style={[styles.button, styles.primary, { backgroundColor: c.accent, opacity: parsed.title ? 1 : 0.4 }]}>
          <Text style={{ color: c.onAccent, fontSize: 16, fontWeight: '600' }}>Add task</Text>
        </Pressable>
      </View>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 14 },
  input: { fontSize: 20, paddingVertical: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, minHeight: 28 },
  chip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, overflow: 'hidden', fontSize: 14 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  added: { flex: 1, fontSize: 13 },
  button: { paddingHorizontal: 16, height: 44, justifyContent: 'center', borderRadius: 12 },
  primary: { paddingHorizontal: 20 },
})
