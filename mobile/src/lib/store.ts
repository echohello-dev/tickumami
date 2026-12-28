// Offline-first client state: commands apply at once, queue on disk and sync when the server answers.
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as SecureStore from 'expo-secure-store'
import { fetch as streamingFetch } from 'expo/fetch'
import { useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { newId } from '../../../src/core/actions.ts'
import { applyChanges, emptyState, run, type Command } from '../../../src/core/reducer.ts'
import type { Change, State } from '../../../src/core/types.ts'

export interface Config { url: string; token: string }
interface Snapshot {
  state: State
  config: Config
  ready: boolean
  status: 'unconfigured' | 'syncing' | 'synced' | 'offline' | 'locked'
  pending: number
  message: string
  canUndo: boolean
  people: string[]
}

let queue: Command[] = []
let lastUndo: Change[] | null = null
const listeners = new Set<() => void>()
let snapshot: Snapshot = { state: emptyState(), config: { url: '', token: '' }, ready: false, status: 'unconfigured', pending: 0, message: '', canUndo: false, people: [] }

function set(patch: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...patch, pending: queue.length, canUndo: lastUndo !== null }
  listeners.forEach((l) => l())
}

export const useStore = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => snapshot)
export const getSnapshot = () => snapshot
export const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l))

// Cached tasks and unsent changes are stored with the server they belong to.
const persist = () => AsyncStorage.multiSet([['tk.state', JSON.stringify(snapshot.state)], ['tk.queue', JSON.stringify(queue)], ['tk.server', base()]]).catch(() => {})

export function dispatch(commands: Command | Command[], message = '') {
  const list = Array.isArray(commands) ? commands : [commands]
  let state = snapshot.state
  const inverse: Change[] = []
  for (const cmd of list) {
    const result = run(state, cmd)
    state = result.state
    inverse.unshift(...result.inverse.filter((c) => c.kind !== 'activity' || cmd.type === 'complete'))
  }
  queue.push(...list)
  if (message) lastUndo = inverse
  set({ state, message })
  void persist()
  void sync()
}

export function undo() {
  if (!lastUndo) return
  const changes = lastUndo
  lastUndo = null
  dispatch({ cid: newId(), at: new Date().toISOString(), type: 'restore', changes })
  set({ message: '' })
}
export const dismiss = () => set({ message: '' })

const base = () => snapshot.config.url.replace(/\/+$/, '')
const headersFor = (token: string) => ({ 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) })
const headers = () => headersFor(snapshot.config.token)

let running: Promise<void> | null = null
let again = false

/** Sends queued changes, then takes the server's state with anything still unsent replayed on top. */
export function sync(): Promise<void> {
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    do {
      again = false
      await once()
    } while (again)
  })().finally(() => (running = null))
  return running
}

async function once() {
  if (!snapshot.config.url) return set({ status: 'unconfigured' })
  set({ status: snapshot.status === 'synced' ? 'synced' : 'syncing' })
  // The address and token are taken together, and nothing is applied if either changes mid-way,
  // so one server never receives another's token or changes.
  const { config } = snapshot
  const server = base()
  const auth = headersFor(config.token)
  const moved = () => snapshot.config !== config
  try {
    while (queue.length) {
      const batch = queue.slice(0, 200)
      const res = await fetch(`${server}/api/commands`, { method: 'POST', headers: auth, body: JSON.stringify({ commands: batch }) })
      if (moved()) return
      if (res.status === 401) return set({ status: 'locked' })
      if (res.status >= 500) throw new Error('server')
      queue = queue.slice(batch.length)
      // A refused batch would be refused forever, so drop it and say so.
      if (!res.ok) set({ message: 'The server refused some changes; they were discarded.' })
      void persist()
    }
    const res = await fetch(`${server}/api/state`, { headers: auth })
    if (moved()) return
    if (res.status === 401) return set({ status: 'locked' })
    if (!res.ok) throw new Error('server')
    const data = (await res.json()) as { state: State; people: string[] }
    if (moved()) return
    let state: State = { ...emptyState(), ...data.state }
    for (const cmd of queue) state = applyChanges(state, run(state, cmd).changes).state
    set({ state, status: 'synced', people: data.people })
    void persist()
  } catch {
    if (!moved()) set({ status: 'offline' })
  }
}

let stream: AbortController | null = null

/** Follows the server's change stream while the app is in front. */
async function follow() {
  stream?.abort()
  const controller = (stream = new AbortController())
  while (!controller.signal.aborted && snapshot.config.url) {
    try {
      const res = await streamingFetch(`${base()}/api/events`, { headers: headers(), signal: controller.signal })
      const reader = res.ok ? res.body?.getReader() : undefined
      while (reader) {
        const { done, value } = await reader.read()
        if (done) break
        if (new TextDecoder().decode(value).includes('data:')) void sync()
      }
    } catch {
      // Dropped or unreachable: try again shortly.
    }
    await new Promise((resolve) => setTimeout(resolve, 5000))
  }
}

export async function connect(config: Config) {
  const moved = config.url.replace(/\/+$/, '') !== base()
  if (moved) {
    // Unsent changes belong to the old server.
    queue = []
    lastUndo = null
  }
  set({ config, state: moved ? emptyState() : snapshot.state, status: 'syncing' })
  // Write the emptied queue before the new address, so it can never be paired with old changes.
  await persist()
  await AsyncStorage.setItem('tk.url', config.url)
  await SecureStore.setItemAsync('tk.token', config.token)
  void follow()
  // A sync already running against the old server gives up; this waits for a fresh one.
  await sync()
}

async function load() {
  let [[, url], [, state], [, saved], [, server]] = await AsyncStorage.multiGet(['tk.url', 'tk.state', 'tk.queue', 'tk.server'])
  if (server !== null && server !== (url ?? '').replace(/\/+$/, '')) state = saved = null
  const token = (await SecureStore.getItemAsync('tk.token')) ?? ''
  try {
    queue = saved ? JSON.parse(saved) : []
    set({ config: { url: url ?? '', token }, state: state ? { ...emptyState(), ...JSON.parse(state) } : emptyState(), ready: true })
  } catch {
    set({ config: { url: url ?? '', token }, ready: true })
  }
  void follow()
  void sync()
}

AppState.addEventListener('change', (next) => {
  if (next === 'active') {
    void follow()
    void sync()
  } else stream?.abort()
})
void load()
