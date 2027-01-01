// Pure shortcut definitions and key resolution. DOM wiring lives in shortcuts.tsx.
import { INBOX, type Priority } from '../core/types.ts'

export type ShortcutPlatform = 'mac' | 'windows' | 'linux'

export interface NavigatorHints {
  platform?: string
  userAgent?: string
  userAgentData?: { platform?: string }
}

export interface ShortcutBinding {
  /** Tokens such as `mod`, `k`, `g`, `?` or `1-4`. */
  keys: string[]
  /** True for leader chords such as G then I, false for simultaneous key combos. */
  sequence?: boolean
}

export interface ShortcutItem {
  id: string
  label: string
  bindings: ShortcutBinding[]
}

export interface ShortcutGroup {
  id: string
  title: string
  description?: string
  items: ShortcutItem[]
}

export const CHORD_TIMEOUT_MS = 1500

export const NAVIGATION_CHORDS: Record<string, { path: string; label: string }> = {
  t: { path: 'today', label: 'Today' },
  i: { path: `project/${INBOX}`, label: 'Inbox' },
  u: { path: 'upcoming', label: 'Upcoming' },
  l: { path: 'labels', label: 'Filters and labels' },
  r: { path: 'reporting', label: 'Reporting' },
  s: { path: 'settings', label: 'Settings' },
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    id: 'capture',
    title: 'Capture',
    items: [
      { id: 'quick-add', label: 'Quick add a task', bindings: [{ keys: ['q'] }] },
      { id: 'add-task', label: 'Add a task to the current list', bindings: [{ keys: ['a'] }] },
      {
        id: 'search',
        label: 'Find tasks, projects and commands',
        bindings: [{ keys: ['/'] }, { keys: ['mod', 'k'] }],
      },
    ],
  },
  {
    id: 'navigation',
    title: 'Go to',
    description: 'Press G, then the destination key.',
    items: [
      { id: 'go-today', label: 'Today', bindings: [{ keys: ['g', 't'], sequence: true }] },
      { id: 'go-inbox', label: 'Inbox', bindings: [{ keys: ['g', 'i'], sequence: true }] },
      { id: 'go-upcoming', label: 'Upcoming', bindings: [{ keys: ['g', 'u'], sequence: true }] },
      { id: 'go-labels', label: 'Filters and labels', bindings: [{ keys: ['g', 'l'], sequence: true }] },
      { id: 'go-reporting', label: 'Reporting', bindings: [{ keys: ['g', 'r'], sequence: true }] },
      { id: 'go-settings', label: 'Settings', bindings: [{ keys: ['g', 's'], sequence: true }] },
    ],
  },
  {
    id: 'tasks',
    title: 'Tasks',
    items: [
      {
        id: 'next-task',
        label: 'Move to the next task',
        bindings: [{ keys: ['j'] }, { keys: ['ArrowDown'] }],
      },
      {
        id: 'previous-task',
        label: 'Move to the previous task',
        bindings: [{ keys: ['k'] }, { keys: ['ArrowUp'] }],
      },
      { id: 'open-task', label: 'Open the focused task', bindings: [{ keys: ['Enter'] }] },
      { id: 'complete-task', label: 'Complete or reopen the focused task', bindings: [{ keys: ['e'] }] },
      { id: 'select-task', label: 'Select the focused task', bindings: [{ keys: ['x'] }] },
      { id: 'priority', label: 'Set priority', bindings: [{ keys: ['1-4'] }] },
      { id: 'schedule-today', label: 'Schedule for today', bindings: [{ keys: ['t'] }] },
      { id: 'schedule-tomorrow', label: 'Schedule for tomorrow', bindings: [{ keys: ['m'] }] },
      {
        id: 'delete-task',
        label: 'Delete the focused task',
        bindings: [{ keys: ['Backspace'] }, { keys: ['Delete'] }],
      },
    ],
  },
  {
    id: 'view',
    title: 'View and help',
    items: [
      { id: 'toggle-sidebar', label: 'Show or hide the sidebar', bindings: [{ keys: ['b'] }] },
      { id: 'undo', label: 'Undo the last change', bindings: [{ keys: ['mod', 'z'] }] },
      { id: 'escape', label: 'Close a dialog or clear the selection', bindings: [{ keys: ['Escape'] }] },
      { id: 'help', label: 'Show this shortcut guide', bindings: [{ keys: ['?'] }] },
    ],
  },
]

export function detectShortcutPlatform(navigatorLike?: NavigatorHints): ShortcutPlatform {
  const source =
    navigatorLike ??
    (typeof navigator !== 'undefined' ? (navigator as unknown as NavigatorHints) : undefined)
  const hints = [source?.userAgentData?.platform, source?.platform, source?.userAgent]
    .filter(Boolean)
    .join(' ')
  if (/mac|iphone|ipad|ipod|darwin/i.test(hints)) return 'mac'
  if (/win/i.test(hints)) return 'windows'
  return 'linux'
}

export function platformLabel(platform: ShortcutPlatform): string {
  if (platform === 'mac') return 'macOS'
  if (platform === 'windows') return 'Windows'
  return 'Linux'
}

export function platformHint(platform: ShortcutPlatform): string {
  if (platform === 'mac') {
    return 'macOS hints: use ⌘ Command for shortcuts. On Windows or Linux, use Ctrl instead.'
  }
  if (platform === 'windows') {
    return 'Windows hints: use Ctrl for shortcuts. On macOS, use ⌘ Command instead.'
  }
  return 'Linux hints: use Ctrl for shortcuts. On macOS, use ⌘ Command instead.'
}

export function keyLabel(token: string, platform: ShortcutPlatform): string {
  const lower = token.toLowerCase()
  if (lower === 'mod') return platform === 'mac' ? '⌘' : 'Ctrl'
  if (lower === 'cmd' || lower === 'command' || lower === 'meta') return platform === 'mac' ? '⌘' : 'Win'
  if (lower === 'ctrl' || lower === 'control') return platform === 'mac' ? '⌃' : 'Ctrl'
  if (lower === 'shift') return platform === 'mac' ? '⇧' : 'Shift'
  if (lower === 'alt' || lower === 'option') return platform === 'mac' ? '⌥' : 'Alt'
  if (lower === 'enter' || lower === 'return') return 'Enter'
  if (lower === 'escape' || lower === 'esc') return 'Esc'
  if (lower === 'backspace') return platform === 'mac' ? '⌫' : 'Backspace'
  if (lower === 'delete' || lower === 'del') return 'Delete'
  if (lower === 'arrowdown' || lower === 'down') return '↓'
  if (lower === 'arrowup' || lower === 'up') return '↑'
  if (lower === 'space') return 'Space'
  if (lower === '1-4') return '1–4'
  if (/^[a-z]$/i.test(token)) return token.toUpperCase()
  return token
}

export function accessibleKeyLabel(token: string, platform: ShortcutPlatform): string {
  const lower = token.toLowerCase()
  if (lower === 'mod') return platform === 'mac' ? 'Command' : 'Control'
  if (lower === 'cmd' || lower === 'command' || lower === 'meta') return platform === 'mac' ? 'Command' : 'Windows'
  if (lower === 'ctrl' || lower === 'control') return 'Control'
  if (lower === 'shift') return 'Shift'
  if (lower === 'alt' || lower === 'option') return platform === 'mac' ? 'Option' : 'Alt'
  if (lower === 'enter' || lower === 'return') return 'Enter'
  if (lower === 'escape' || lower === 'esc') return 'Escape'
  if (lower === 'backspace') return 'Backspace'
  if (lower === 'delete' || lower === 'del') return 'Delete'
  if (lower === 'arrowdown' || lower === 'down') return 'Down arrow'
  if (lower === 'arrowup' || lower === 'up') return 'Up arrow'
  if (lower === 'space') return 'Space'
  if (lower === '1-4') return 'Keys 1 through 4'
  if (token === '?') return 'Question mark'
  if (token === '/') return 'Slash'
  if (/^[a-z]$/i.test(token)) return token.toUpperCase()
  return token
}

export function formatBinding(binding: ShortcutBinding, platform: ShortcutPlatform): string {
  const parts = binding.keys.map((key) => keyLabel(key, platform))
  return binding.sequence ? parts.join(' then ') : parts.join(' + ')
}

export function formatBindingAccessible(binding: ShortcutBinding, platform: ShortcutPlatform): string {
  const parts = binding.keys.map((key) => accessibleKeyLabel(key, platform))
  return binding.sequence ? parts.join(' then ') : parts.join(' plus ')
}

export function formatShortcutItem(item: ShortcutItem, platform: ShortcutPlatform): string {
  return item.bindings.map((binding) => formatBinding(binding, platform)).join(' or ')
}

export function formatShortcutItemAccessible(item: ShortcutItem, platform: ShortcutPlatform): string {
  return item.bindings.map((binding) => formatBindingAccessible(binding, platform)).join(' or ')
}

export interface ShortcutKeyInput {
  key: string
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  isComposing?: boolean
  keyCode?: number
  repeat?: boolean
  defaultPrevented?: boolean
}

export interface ShortcutContext {
  platform?: ShortcutPlatform
  /** True when focus is in a text entry or selection editor. */
  editable?: boolean
  /** True when any native modal dialog is open. */
  dialogOpen?: boolean
  /** True when an app menu is open. */
  menuOpen?: boolean
  /** True when an inline or floating quick-add composer is open. */
  composerOpen?: boolean
  /** True when arrow keys belong to a non-task control. */
  arrowsBlocked?: boolean
  /** True when focus is on an interactive control inside a task row; Enter belongs to that control. */
  interactiveDescendant?: boolean
  leaderAt?: number | null
  now?: number
  chordTimeoutMs?: number
}

export type ShortcutIntent =
  | { type: 'ignore' }
  | { type: 'leader-cancel' }
  | { type: 'leader-start' }
  | { type: 'leader-navigate'; key: string; path: string }
  | { type: 'quick-add' }
  | { type: 'add-task' }
  | { type: 'search' }
  | { type: 'help' }
  | { type: 'toggle-sidebar' }
  | { type: 'undo' }
  | { type: 'escape' }
  | { type: 'next-task' }
  | { type: 'previous-task' }
  | { type: 'open-task' }
  | { type: 'complete-task' }
  | { type: 'toggle-select' }
  | { type: 'schedule-today' }
  | { type: 'schedule-tomorrow' }
  | { type: 'priority'; priority: Priority }
  | { type: 'delete-task' }

const IGNORE: ShortcutIntent = { type: 'ignore' }

/**
 * Decides what a keydown means before any app action runs. Guards sit first so browser
 * shortcuts, IME input, editors, menus and stacked dialogs keep their native behavior.
 */
export function resolveShortcut(input: ShortcutKeyInput, context: ShortcutContext = {}): ShortcutIntent {
  const platform = context.platform ?? detectShortcutPlatform()
  const key = input.key
  const lower = key.toLowerCase()

  if (input.defaultPrevented) return IGNORE
  if (input.isComposing || input.keyCode === 229 || key === 'Process' || key === 'Dead') return IGNORE
  if (input.repeat) return IGNORE
  if (context.dialogOpen || context.menuOpen || context.composerOpen || context.editable) return IGNORE

  const hasModifier = !!input.metaKey || !!input.ctrlKey || !!input.altKey
  if (hasModifier) {
    const primary =
      platform === 'mac'
        ? !!input.metaKey && !input.ctrlKey
        : !!input.ctrlKey && !input.metaKey
    if (primary && !input.shiftKey && !input.altKey) {
      if (lower === 'k') return { type: 'search' }
      if (lower === 'z') return { type: 'undo' }
    }
    // Everything else belongs to the browser or the operating system.
    return IGNORE
  }

  // Shift is only meaningful for the question-mark shortcut.
  if (input.shiftKey && key !== '?') return IGNORE

  const now = context.now ?? Date.now()
  const timeout = context.chordTimeoutMs ?? CHORD_TIMEOUT_MS
  const leaderAt = context.leaderAt ?? null
  const leaderActive = leaderAt !== null && now >= leaderAt && now - leaderAt <= timeout
  if (leaderActive) {
    const destination = NAVIGATION_CHORDS[lower]
    if (destination) return { type: 'leader-navigate', key: lower, path: destination.path }
    return { type: 'leader-cancel' }
  }

  if (lower === 'g') return { type: 'leader-start' }
  if (key === '?') return { type: 'help' }
  if (key === '/') return { type: 'search' }
  if (lower === 'q') return { type: 'quick-add' }
  if (lower === 'a') return { type: 'add-task' }
  if (lower === 'b') return { type: 'toggle-sidebar' }
  if (key === 'Escape') return { type: 'escape' }
  if (lower === 'j' || (key === 'ArrowDown' && !context.arrowsBlocked)) return { type: 'next-task' }
  if (lower === 'k' || (key === 'ArrowUp' && !context.arrowsBlocked)) return { type: 'previous-task' }
  if (key === 'Enter') return context.interactiveDescendant ? IGNORE : { type: 'open-task' }
  if (lower === 'e') return { type: 'complete-task' }
  if (lower === 'x') return { type: 'toggle-select' }
  if (lower === 't') return { type: 'schedule-today' }
  if (lower === 'm') return { type: 'schedule-tomorrow' }
  if ('1234'.includes(key)) return { type: 'priority', priority: Number(key) as Priority }
  if (key === 'Backspace' || key === 'Delete') return { type: 'delete-task' }
  return IGNORE
}
