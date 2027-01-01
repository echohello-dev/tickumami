import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  CHORD_TIMEOUT_MS,
  NAVIGATION_CHORDS,
  SHORTCUT_GROUPS,
  accessibleKeyLabel,
  detectShortcutPlatform,
  formatBinding,
  formatShortcutItem,
  formatShortcutItemAccessible,
  keyLabel,
  platformHint,
  resolveShortcut,
  type ShortcutContext,
  type ShortcutItem,
  type ShortcutKeyInput,
} from '../src/web/shortcuts-core.ts'

const items = new Map(SHORTCUT_GROUPS.flatMap((group) => group.items.map((item) => [item.id, item] as const)))
const item = (id: string): ShortcutItem => {
  const found = items.get(id)
  assert.ok(found, `missing shortcut item ${id}`)
  return found
}

const mac = (key: string, overrides: Partial<ShortcutKeyInput> = {}, context: ShortcutContext = {}) =>
  resolveShortcut({ key, ...overrides }, { platform: 'mac', now: 5_000, ...context })

test('detects the OS from modern and legacy navigator hints', () => {
  assert.equal(detectShortcutPlatform({ platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh)' }), 'mac')
  assert.equal(detectShortcutPlatform({ userAgentData: { platform: 'Windows' }, platform: 'Win32' }), 'windows')
  assert.equal(detectShortcutPlatform({ platform: 'Linux x86_64', userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' }), 'linux')
  assert.equal(detectShortcutPlatform({ platform: 'iPad', userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)' }), 'mac')
  assert.equal(detectShortcutPlatform({}), 'linux')
})

test('formats OS-aware labels, accessible names and hints', () => {
  assert.equal(keyLabel('mod', 'mac'), '⌘')
  assert.equal(keyLabel('mod', 'windows'), 'Ctrl')
  assert.equal(keyLabel('mod', 'linux'), 'Ctrl')
  assert.equal(keyLabel('q', 'mac'), 'Q')
  assert.equal(keyLabel('Backspace', 'mac'), '⌫')
  assert.equal(keyLabel('Backspace', 'windows'), 'Backspace')
  assert.equal(keyLabel('1-4', 'linux'), '1–4')
  assert.equal(keyLabel('?', 'mac'), '?')
  assert.equal(keyLabel('/', 'mac'), '/')
  assert.equal(accessibleKeyLabel('mod', 'mac'), 'Command')
  assert.equal(accessibleKeyLabel('mod', 'windows'), 'Control')
  assert.equal(accessibleKeyLabel('Backspace', 'mac'), 'Backspace')
  assert.equal(accessibleKeyLabel('1-4', 'mac'), 'Keys 1 through 4')

  assert.equal(formatBinding({ keys: ['g', 'i'], sequence: true }, 'mac'), 'G then I')
  assert.equal(formatBinding({ keys: ['mod', 'k'] }, 'mac'), '⌘ + K')
  assert.equal(formatBinding({ keys: ['mod', 'k'] }, 'windows'), 'Ctrl + K')
  assert.equal(formatShortcutItem(item('search'), 'mac'), '/ or ⌘ + K')
  assert.equal(formatShortcutItem(item('search'), 'windows'), '/ or Ctrl + K')
  assert.equal(formatShortcutItem(item('delete-task'), 'mac'), '⌫ or Delete')
  assert.equal(formatShortcutItem(item('delete-task'), 'windows'), 'Backspace or Delete')
  assert.equal(formatShortcutItemAccessible(item('search'), 'mac'), 'Slash or Command plus K')
  assert.match(platformHint('mac'), /⌘ Command/)
  assert.match(platformHint('windows'), /Ctrl/)
  assert.match(platformHint('windows'), /macOS/)
  assert.match(platformHint('linux'), /Ctrl/)
})

test('shortcut guide covers every action and navigation destination once', () => {
  const ids = SHORTCUT_GROUPS.flatMap((group) => group.items.map((entry) => entry.id))
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual(item('quick-add').bindings, [{ keys: ['q'] }])
  assert.deepEqual(item('add-task').bindings, [{ keys: ['a'] }])
  assert.deepEqual(item('search').bindings, [{ keys: ['/'] }, { keys: ['mod', 'k'] }])
  assert.deepEqual(item('help').bindings, [{ keys: ['?'] }])
  assert.deepEqual(item('escape').bindings, [{ keys: ['Escape'] }])
  assert.deepEqual(item('undo').bindings, [{ keys: ['mod', 'z'] }])
  assert.deepEqual(item('go-today').bindings, [{ keys: ['g', 't'], sequence: true }])
  assert.deepEqual(item('go-inbox').bindings, [{ keys: ['g', 'i'], sequence: true }])
  assert.deepEqual(item('go-upcoming').bindings, [{ keys: ['g', 'u'], sequence: true }])
  assert.deepEqual(item('go-labels').bindings, [{ keys: ['g', 'l'], sequence: true }])
  assert.deepEqual(item('go-reporting').bindings, [{ keys: ['g', 'r'], sequence: true }])
  assert.deepEqual(item('go-settings').bindings, [{ keys: ['g', 's'], sequence: true }])

  assert.deepEqual(
    Object.fromEntries(Object.entries(NAVIGATION_CHORDS).map(([key, destination]) => [key, destination.path])),
    {
      t: 'today',
      i: 'project/inbox',
      u: 'upcoming',
      l: 'labels',
      r: 'reporting',
      s: 'settings',
    },
  )
  for (const id of ['go-today', 'go-inbox', 'go-upcoming', 'go-labels', 'go-reporting', 'go-settings']) {
    assert.ok(ids.includes(id), `missing ${id}`)
  }
})

test('guards editors, IME, overlays, repeats and browser-owned shortcuts', () => {
  assert.equal(mac('q', { defaultPrevented: true }).type, 'ignore')
  assert.equal(mac('q', { isComposing: true }).type, 'ignore')
  assert.equal(mac('q', { keyCode: 229 }).type, 'ignore')
  assert.equal(mac('Process').type, 'ignore')
  assert.equal(mac('Dead').type, 'ignore')
  assert.equal(mac('q', { repeat: true }).type, 'ignore')

  for (const overlay of [{ editable: true }, { dialogOpen: true }, { menuOpen: true }, { composerOpen: true }]) {
    assert.equal(mac('q', {}, overlay).type, 'ignore')
    assert.equal(mac('/', {}, overlay).type, 'ignore')
    assert.equal(mac('k', { metaKey: true }, overlay).type, 'ignore')
    assert.equal(mac('Escape', {}, overlay).type, 'ignore')
    assert.equal(mac('?', { shiftKey: true }, overlay).type, 'ignore')
  }

  for (const event of [
    { key: 'r', metaKey: true },
    { key: 'l', metaKey: true },
    { key: 't', metaKey: true },
    { key: 'w', metaKey: true },
    { key: 'z', metaKey: true, shiftKey: true },
    { key: 'k', metaKey: true, shiftKey: true },
    { key: 'k', metaKey: true, altKey: true },
    { key: 'k', ctrlKey: true },
    { key: 'k', metaKey: true, ctrlKey: true },
    { key: 'q', metaKey: true },
    { key: 'q', altKey: true },
    { key: 'q', shiftKey: true },
  ]) {
    assert.equal(mac(event.key, event).type, 'ignore', JSON.stringify(event))
  }

  assert.equal(resolveShortcut({ key: 'k', metaKey: true }, { platform: 'windows', now: 1 }).type, 'ignore')
  assert.equal(resolveShortcut({ key: 'k', ctrlKey: true }, { platform: 'windows', now: 1 }).type, 'search')
  assert.equal(resolveShortcut({ key: 'z', ctrlKey: true }, { platform: 'linux', now: 1 }).type, 'undo')
  assert.equal(resolveShortcut({ key: 'q', ctrlKey: true }, { platform: 'windows', now: 1 }).type, 'ignore')
})

test('resolves capture, navigation, layout and task shortcuts', () => {
  assert.equal(mac('q').type, 'quick-add')
  assert.equal(mac('a').type, 'add-task')
  assert.equal(mac('/').type, 'search')
  assert.equal(mac('k', { metaKey: true }).type, 'search')
  assert.equal(mac('z', { metaKey: true }).type, 'undo')
  assert.equal(mac('?', { shiftKey: true }).type, 'help')
  assert.equal(mac('?').type, 'help')
  assert.equal(mac('b').type, 'toggle-sidebar')
  assert.equal(mac('g').type, 'leader-start')
  assert.equal(mac('Escape').type, 'escape')

  assert.equal(mac('j').type, 'next-task')
  assert.equal(mac('ArrowDown').type, 'next-task')
  assert.equal(mac('k').type, 'previous-task')
  assert.equal(mac('ArrowUp').type, 'previous-task')
  assert.equal(mac('ArrowDown', {}, { arrowsBlocked: true }).type, 'ignore')
  assert.equal(mac('ArrowUp', {}, { arrowsBlocked: true }).type, 'ignore')
  assert.equal(mac('j', {}, { arrowsBlocked: true }).type, 'next-task')

  assert.equal(mac('Enter').type, 'open-task')
  assert.equal(mac('e').type, 'complete-task')
  assert.equal(mac('x').type, 'toggle-select')
  assert.equal(mac('t').type, 'schedule-today')
  assert.equal(mac('m').type, 'schedule-tomorrow')
  assert.equal(mac('Backspace').type, 'delete-task')
  assert.equal(mac('Delete').type, 'delete-task')
  assert.deepEqual(mac('1'), { type: 'priority', priority: 1 })
  assert.deepEqual(mac('2'), { type: 'priority', priority: 2 })
  assert.deepEqual(mac('3'), { type: 'priority', priority: 3 })
  assert.deepEqual(mac('4'), { type: 'priority', priority: 4 })
  assert.equal(mac('5').type, 'ignore')
  assert.equal(mac('z').type, 'ignore')
  assert.equal(mac('Enter', { shiftKey: true }).type, 'ignore')
})

test('Enter opens a focused row but stays native on interactive row descendants', () => {
  assert.equal(mac('Enter').type, 'open-task')
  assert.equal(mac('Enter', {}, { interactiveDescendant: true }).type, 'ignore')
})

test('navigation chords resolve within the timeout and consume invalid second keys', () => {
  const leaderAt = 1_000
  assert.deepEqual(resolveShortcut({ key: 'g' }, { platform: 'mac', now: leaderAt }), { type: 'leader-start' })
  for (const [key, destination] of Object.entries(NAVIGATION_CHORDS)) {
    assert.deepEqual(
      resolveShortcut({ key }, { platform: 'mac', now: leaderAt + 100, leaderAt }),
      { type: 'leader-navigate', key, path: destination.path },
    )
  }
  assert.deepEqual(
    resolveShortcut({ key: 'q' }, { platform: 'mac', now: leaderAt + 100, leaderAt }),
    { type: 'leader-cancel' },
  )
  assert.equal(resolveShortcut({ key: 'i' }, { platform: 'mac', now: leaderAt + CHORD_TIMEOUT_MS + 1, leaderAt }).type, 'ignore')
  assert.equal(resolveShortcut({ key: 'g' }, { platform: 'mac', now: leaderAt + CHORD_TIMEOUT_MS + 1, leaderAt }).type, 'leader-start')
  assert.deepEqual(
    resolveShortcut({ key: 'i' }, { platform: 'mac', now: leaderAt + 500, leaderAt, chordTimeoutMs: 500 }),
    { type: 'leader-navigate', key: 'i', path: 'project/inbox' },
  )
  assert.equal(
    resolveShortcut({ key: 'i' }, { platform: 'mac', now: leaderAt + 501, leaderAt, chordTimeoutMs: 500 }).type,
    'ignore',
  )
  assert.equal(resolveShortcut({ key: 'k', metaKey: true }, { platform: 'mac', now: leaderAt + 100, leaderAt }).type, 'search')
  assert.equal(resolveShortcut({ key: 'x', shiftKey: true }, { platform: 'mac', now: leaderAt + 100, leaderAt }).type, 'ignore')
})
