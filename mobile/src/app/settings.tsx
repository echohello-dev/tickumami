import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native'
import { checkAddress } from '../lib/address.ts'
import { connect, getSnapshot, useStore } from '../lib/store.ts'
import { changeAddress } from '../lib/sync.ts'
import { useColors } from '../lib/theme.ts'
import { BrandCard } from '../ui/BrandMark.tsx'

export default function Settings() {
  const c = useColors()
  const router = useRouter()
  const { config, pending } = useStore()
  const [{ url, token }, setDraft] = useState(config)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const field = [styles.field, { color: c.fg, backgroundColor: c.panel }]

  async function save() {
    const { url: address, problem: wrong } = url.trim() ? checkAddress(url) : { url: '', problem: '' }
    if (wrong) return setProblem(wrong)
    setBusy(true)
    try {
      await connect({ url: address, token: address ? token.trim() : '' })
    } catch {
      return setProblem('Could not save the connection. Try again.')
    } finally {
      setBusy(false)
    }
    const { status } = getSnapshot()
    if (status === 'offline') setProblem('Saved, but the server did not answer. Check the address and that this phone can reach it.')
    else if (status === 'locked') setProblem('The server did not accept that token.')
    else router.back()
  }

  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <BrandCard />
      <Text style={{ color: c.muted }}>Server address</Text>
      <TextInput value={url} onChangeText={(next) => setDraft((draft) => changeAddress(draft, next))} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="http://192.168.1.10:4747" placeholderTextColor={c.muted} style={field} />
      <Text style={{ color: c.muted }}>Token</Text>
      <TextInput value={token} onChangeText={(token) => setDraft((draft) => ({ ...draft, token }))} autoCapitalize="none" autoCorrect={false} secureTextEntry placeholder="Only if the server asks for one" placeholderTextColor={c.muted} style={field} />
      {!!problem && <Text style={{ color: c.warn }}>{problem}</Text>}
      {pending > 0 && url.trim() !== config.url && <Text style={{ color: c.warn }}>Changing the address discards {pending} changes that have not synced.</Text>}
      <Pressable onPress={save} disabled={busy} style={[styles.button, { backgroundColor: c.accent, opacity: busy ? 0.5 : 1 }]}>
        <Text style={{ color: c.onAccent, fontWeight: '600', fontSize: 16 }}>{busy ? 'Connecting' : 'Save'}</Text>
      </Pressable>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 10 },
  field: { borderRadius: 12, paddingHorizontal: 14, height: 48, fontSize: 16 },
  button: { height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
})
