import { sendPrefix } from '../core/queue.ts'
// Client state: applies commands at once, queues them while offline and keeps an undo history.
import { useSyncExternalStore } from 'react'
import { applyChanges, emptyState, run, type Command } from '../core/reducer.ts'
import type { Change, State } from '../core/types.ts'
import { newId } from '../core/actions.ts'

const load = <T>(key: string, fallback: T): T => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '') as T
  } catch {
    return fallback
  }
}

interface Snapshot { state: State; online: boolean; locked: boolean; pending: number; feed: string; toast: string; canUndo: boolean; error: string; me: string; people: string[] }

let queue = load<Command[]>('tk.queue', [])
const history: { label: string; inverse: Change[] }[] = []
const listeners = new Set<() => void>()
let snapshot: Snapshot = { state: load('tk.state', emptyState()), online: true, locked: false, pending: queue.length, feed: '', toast: '', canUndo: false, error: '', me: load('tk.me', ''), people: [] }

function set(patch: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...patch, pending: queue.length, canUndo: history.length > 0 }
  listeners.forEach((l) => l())
}

function persist() {
  try {
    localStorage.setItem('tk.me', JSON.stringify(snapshot.me))
    localStorage.setItem('tk.queue', JSON.stringify(queue))
    localStorage.setItem('tk.state', JSON.stringify(snapshot.state))
  } catch {
    // Out of space: the server still has the data.
  }
}

export const useStore = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => snapshot)
export const getState = () => snapshot.state

export function dispatch(commands: Command | Command[], label = '') {
  const list = Array.isArray(commands) ? commands : [commands]
  let state = snapshot.state
  const inverse: Change[] = []
  for (const cmd of list) {
    const result = run(state, cmd)
    state = result.state
    inverse.unshift(...result.inverse.filter((c) => c.kind !== 'activity' || cmd.type === 'complete'))
  }
  queue.push(...list)
  if (label) {
    history.push({ label, inverse })
    if (history.length > 50) history.shift()
  }
  set({ state, toast: label })
  persist()
  void flush()
}

export function undo() {
  const last = history.pop()
  if (!last) return
  dispatch({ cid: newId(), at: new Date().toISOString(), type: 'restore', changes: last.inverse })
  set({ toast: '' })
}
export const dismissToast = () => set({ toast: '' })

let flushing = false
async function flush() {
  if (flushing || !queue.length) return
  flushing = true
  try {
    while (queue.length) {
      const result = await sendPrefix(queue.slice(0, 200), (commands) =>
        fetch('/api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ commands }) }))
      if (result.locked) return set({ locked: true })
      queue = queue.slice(result.count)
      if (result.rejected) set({ error: 'A change was rejected by the server and discarded.' })
      persist()
      set({ online: true })
      if (result.rejected) await pull()
    }
  } catch {
    set({ online: false })
  } finally {
    flushing = false
  }
}

export async function pull() {
  try {
    const res = await fetch('/api/state')
    if (res.status === 401) return set({ locked: true })
    const data = (await res.json()) as { state: State; feed: string; me: string; people: string[] }
    let state = { ...emptyState(), ...data.state }
    for (const cmd of queue) state = applyChanges(state, run(state, cmd).changes).state
    set({ state, online: true, locked: false, feed: data.feed, me: data.me, people: data.people })
    persist()
  } catch {
    set({ online: false })
  }
}

export async function login(token: string) {
  const res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
  if (res.ok) {
    set({ locked: false, error: '', me: '', feed: '' })
    persist()
    connect()
  } else set({ error: 'That token was not accepted.' })
}

let events: EventSource | null = null
export function connect() {
  events?.close()
  events = new EventSource('/api/events')
  events.onmessage = () => void flush().then(pull)
  events.onerror = () => set({ online: false })
  void pull().then(flush)
}
addEventListener('online', connect)
setInterval(() => void flush(), 15_000)

/** Asks for permission and, where the browser supports it, registers for reminders while closed. */
export async function enableNotifications() {
  if (typeof Notification === 'undefined' || (await Notification.requestPermission()) !== 'granted') return 'Notifications are blocked or unsupported.'
  const registration = await navigator.serviceWorker?.getRegistration()
  if (!registration?.pushManager) return 'On while the app is open. Install it over HTTPS to be reminded when it is closed.'
  try {
    const { key } = (await (await fetch('/api/push/key')).json()) as { key: string }
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
    await fetch('/api/push/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: subscription.endpoint }) })
    return 'On, including when the app is closed.'
  } catch {
    return 'On while the app is open. This browser refused background notifications.'
  }
}
