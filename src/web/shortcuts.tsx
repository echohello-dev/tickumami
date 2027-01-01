// App-wide keyboard shortcuts and the discoverable shortcut guide.
import {
  Fragment,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type SyntheticEvent,
} from 'react'
import { taskCommand, update } from '../core/actions.ts'
import { addDays, today } from '../core/dates.ts'
import type { ID } from '../core/types.ts'
import {
  SHORTCUT_GROUPS,
  detectShortcutPlatform,
  formatShortcutItemAccessible,
  keyLabel,
  platformHint,
  platformLabel,
  resolveShortcut,
  type ShortcutBinding,
  type ShortcutItem,
  type ShortcutPlatform,
} from './shortcuts-core.ts'
import { dispatch, getState, undo } from './store.ts'
import { deleteTasks, go, openTask, reschedule } from './ui.tsx'
import './shortcuts.css'

export interface UseShortcutsOptions {
  /** Skip wiring while the app is locked or showing a full-screen gate. */
  disabled?: boolean
  /** Selector for keyboard-navigable task rows. Defaults to `main [data-task]`. */
  taskSelector?: string
  /** Override automatic OS detection (useful for tests and previews). */
  platform?: ShortcutPlatform
  /** Q: open the global quick-add surface. */
  onQuickAdd?: () => void
  /** A: add to the current list. Falls back to `onQuickAdd` when omitted. */
  onAddTask?: () => void
  /** Slash and the platform primary modifier + K. */
  onSearch?: () => void
  /** B: show or hide the sidebar. */
  onToggleSidebar?: () => void
  /** G then T/I/U/L/R/S. Defaults to the app router. */
  onNavigate?: (path: string) => void
  /** X on the focused task. */
  onToggleSelect?: (id: ID) => void
  /** Escape outside a dialog, menu or editor. */
  onClearSelection?: () => void
  /** Escape hook that runs before clearing selection; return true when handled. */
  onEscape?: () => boolean | void
  /** Platform primary modifier + Z. Defaults to the store undo. */
  onUndo?: () => void
}

export interface ShortcutsController {
  platform: ShortcutPlatform
  helpOpen: boolean
  openHelp: () => void
  closeHelp: () => void
  /** Render once beside the app's other overlays. */
  helpDialog: ReactNode
}

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'submit',
  'reset',
  'checkbox',
  'radio',
  'file',
  'image',
  'range',
  'color',
  'hidden',
])

function isTextEntryTarget(target: Element | null): boolean {
  if (!target) return false
  const input = target.closest<HTMLInputElement>('input')
  if (input) return !NON_TEXT_INPUT_TYPES.has((input.type || 'text').toLowerCase())
  if (target.closest('textarea, select')) return true
  if (target.closest('[contenteditable]:not([contenteditable="false"])')) return true
  return !!target.closest('[role="textbox"], [role="searchbox"], [role="combobox"]')
}

function isInteractiveFocus(element: Element | null): boolean {
  if (!element) return false
  return !!element.closest(
    'button, a[href], input, select, textarea, summary, [contenteditable], [role="menuitem"], [role="option"], [role="tab"], [role="button"]',
  )
}

/** Keeps keyboard focus in the list after the focused row completes, moves or disappears. */
function restoreTaskFocus(selector: string, index: number) {
  // Wait for React to commit the row removal before choosing the neighbouring row.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const active = document.activeElement
      if (
        active instanceof HTMLElement &&
        active !== document.body &&
        active !== document.documentElement &&
        active.isConnected
      ) {
        return
      }
      const rows = [...document.querySelectorAll<HTMLElement>(selector)]
      if (!rows.length) return
      const next = rows[Math.min(Math.max(index, 0), rows.length - 1)]
      next?.focus()
      next?.scrollIntoView?.({ block: 'nearest' })
    })
  })
}

/** Wires app shortcuts and owns the shortcut guide so App only supplies UI callbacks. */
export function useShortcuts(options: UseShortcutsOptions = {}): ShortcutsController {
  const { disabled = false, taskSelector = 'main [data-task]' } = options
  const platform = useMemo(() => options.platform ?? detectShortcutPlatform(), [options.platform])
  const [helpOpen, setHelpOpen] = useState(false)
  const optionsRef = useRef(options)
  optionsRef.current = options
  const leaderRef = useRef<number | null>(null)

  useEffect(() => {
    if (disabled) {
      leaderRef.current = null
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null
      const active = document.activeElement instanceof Element ? document.activeElement : null
      const activeRow = active?.closest<HTMLElement>(taskSelector) ?? null
      const interactiveFocus = isInteractiveFocus(active)
      const arrowsBlocked = interactiveFocus && !activeRow
      const now = performance.now()
      const resolution = resolveShortcut(event, {
        platform,
        editable: isTextEntryTarget(target),
        dialogOpen: !!document.querySelector('dialog[open]'),
        menuOpen: !!document.querySelector('[role="menu"]'),
        composerOpen: !!document.querySelector('form.quick-add, .floating'),
        arrowsBlocked,
        interactiveDescendant: interactiveFocus && activeRow !== null && active !== activeRow,
        leaderAt: leaderRef.current,
        now,
      })

      if (resolution.type === 'leader-start') {
        leaderRef.current = now
        event.preventDefault()
        return
      }
      if (leaderRef.current !== null) leaderRef.current = null

      const actions = optionsRef.current
      switch (resolution.type) {
        case 'ignore':
        case 'leader-cancel':
          return
        case 'leader-navigate': {
          event.preventDefault()
          ;(actions.onNavigate ?? go)(resolution.path)
          return
        }
        case 'quick-add': {
          if (!actions.onQuickAdd) return
          event.preventDefault()
          actions.onQuickAdd()
          return
        }
        case 'add-task': {
          const addTask = actions.onAddTask ?? actions.onQuickAdd
          if (!addTask) return
          event.preventDefault()
          addTask()
          return
        }
        case 'search': {
          if (!actions.onSearch) return
          event.preventDefault()
          actions.onSearch()
          return
        }
        case 'help': {
          event.preventDefault()
          setHelpOpen(true)
          return
        }
        case 'toggle-sidebar': {
          if (!actions.onToggleSidebar) return
          event.preventDefault()
          actions.onToggleSidebar()
          return
        }
        case 'undo': {
          event.preventDefault()
          ;(actions.onUndo ?? undo)()
          return
        }
        case 'escape': {
          if (actions.onEscape?.()) {
            event.preventDefault()
            return
          }
          if (actions.onClearSelection) {
            event.preventDefault()
            actions.onClearSelection()
          }
          return
        }
        case 'next-task':
        case 'previous-task': {
          const rows = [...document.querySelectorAll<HTMLElement>(taskSelector)]
          if (!rows.length) return
          event.preventDefault()
          const at = activeRow ? rows.indexOf(activeRow) : -1
          const next =
            at < 0
              ? 0
              : resolution.type === 'next-task'
                ? Math.min(rows.length - 1, at + 1)
                : Math.max(0, at - 1)
          const row = rows[next]
          row?.focus()
          row?.scrollIntoView?.({ block: 'nearest' })
          return
        }
        default:
          break
      }

      const rows = [...document.querySelectorAll<HTMLElement>(taskSelector)]
      const currentRow = active?.closest<HTMLElement>(taskSelector) ?? null
      const at = currentRow ? rows.indexOf(currentRow) : -1
      if (at < 0) return
      const row = rows[at]
      const task = row?.dataset.task ? getState().tasks[row.dataset.task] : undefined
      if (!task) return

      switch (resolution.type) {
        case 'open-task': {
          event.preventDefault()
          openTask(task.id)
          return
        }
        case 'complete-task': {
          event.preventDefault()
          dispatch(
            taskCommand(task.completedAt ? 'reopen' : 'complete', task.id),
            task.completedAt ? 'Task reopened' : 'Task completed',
          )
          restoreTaskFocus(taskSelector, at)
          return
        }
        case 'toggle-select': {
          if (!actions.onToggleSelect) return
          event.preventDefault()
          actions.onToggleSelect(task.id)
          return
        }
        case 'schedule-today': {
          event.preventDefault()
          reschedule(task, today())
          restoreTaskFocus(taskSelector, at)
          return
        }
        case 'schedule-tomorrow': {
          event.preventDefault()
          reschedule(task, addDays(today(), 1))
          restoreTaskFocus(taskSelector, at)
          return
        }
        case 'priority': {
          event.preventDefault()
          dispatch(update('tasks', task.id, { priority: resolution.priority }), 'Priority changed')
          return
        }
        case 'delete-task': {
          event.preventDefault()
          deleteTasks([task.id])
          restoreTaskFocus(taskSelector, at)
          return
        }
        default:
          return
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [disabled, platform, taskSelector])

  const openHelp = () => setHelpOpen(true)
  const closeHelp = () => setHelpOpen(false)

  return {
    platform,
    helpOpen,
    openHelp,
    closeHelp,
    helpDialog: <ShortcutsHelp open={helpOpen} onClose={closeHelp} platform={platform} />,
  }
}

function KeyBinding({ binding, platform }: { binding: ShortcutBinding; platform: ShortcutPlatform }) {
  return (
    <>
      {binding.keys.map((token, index) => (
        <Fragment key={`${token}-${index}`}>
          {index > 0 && (
            <span className="shortcuts-join" aria-hidden="true">
              {binding.sequence ? 'then' : '+'}
            </span>
          )}
          <kbd>{keyLabel(token, platform)}</kbd>
        </Fragment>
      ))}
    </>
  )
}

function KeyChoices({ item, platform }: { item: ShortcutItem; platform: ShortcutPlatform }) {
  return (
    <span className="shortcuts-keys-visual" aria-hidden="true">
      {item.bindings.map((binding, index) => (
        <Fragment key={index}>
          {index > 0 && <span className="shortcuts-or">or</span>}
          <KeyBinding binding={binding} platform={platform} />
        </Fragment>
      ))}
    </span>
  )
}

export interface ShortcutsHelpProps {
  open: boolean
  onClose: () => void
  platform?: ShortcutPlatform
}

/** Native modal guide: OS-aware key labels, trapped tab focus and focus restored to the opener. */
export function ShortcutsHelp({ open, onClose, platform }: ShortcutsHelpProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const titleId = useId()
  const hintId = useId()
  const resolvedPlatform = platform ?? detectShortcutPlatform()

  useEffect(() => {
    if (!open) return
    const dialog = dialogRef.current
    if (!dialog) return
    if (!dialog.open) {
      const active = document.activeElement
      openerRef.current =
        active instanceof HTMLElement && active !== document.body && active !== document.documentElement
          ? active
          : null
      dialog.showModal()
    }
    closeRef.current?.focus()
    return () => {
      const opener = openerRef.current
      openerRef.current = null
      if (!opener?.isConnected) return
      queueMicrotask(() => {
        if (opener.isConnected && !document.querySelector('dialog[open]')) opener.focus()
      })
    }
  }, [open])

  if (!open) return null

  const onCancel = (event: SyntheticEvent<HTMLDialogElement>) => {
    event.preventDefault()
    onClose()
  }

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== 'Tab') return
    const dialog = event.currentTarget
    const focusable = [...dialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )].filter((element) => element.getClientRects().length > 0)
    if (!focusable.length) {
      event.preventDefault()
      dialog.focus()
      return
    }
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    const active = document.activeElement
    if (event.shiftKey) {
      if (active === first || !dialog.contains(active)) {
        event.preventDefault()
        last?.focus()
      }
    } else if (active === last || !dialog.contains(active)) {
      event.preventDefault()
      first?.focus()
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="shortcuts-dialog"
      aria-labelledby={titleId}
      aria-describedby={hintId}
      tabIndex={-1}
      onCancel={onCancel}
      onClose={onClose}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      onKeyDown={onDialogKeyDown}
    >
      <div className="shortcuts-panel">
        <header className="shortcuts-head">
          <div className="shortcuts-head-text">
            <p className="shortcuts-eyebrow">Keyboard</p>
            <h2 id={titleId}>Keyboard shortcuts</h2>
            <p id={hintId} className="shortcuts-os-hint">
              <span className="shortcuts-os-badge">{platformLabel(resolvedPlatform)}</span>
              {platformHint(resolvedPlatform)}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="shortcuts-close"
            onClick={onClose}
            aria-label="Close keyboard shortcuts"
          >
            ×
          </button>
        </header>
        <div className="shortcuts-groups" tabIndex={0} role="region" aria-label="Shortcut list">
          {SHORTCUT_GROUPS.map((group) => {
            const headingId = `${titleId}-${group.id}`
            return (
              <section key={group.id} className="shortcuts-group" aria-labelledby={headingId}>
                <h3 id={headingId}>{group.title}</h3>
                {group.description && <p className="shortcuts-group-note">{group.description}</p>}
                <dl className="shortcuts-list">
                  {group.items.map((item) => (
                    <div key={item.id} className="shortcuts-row">
                      <dt
                        className="shortcuts-keys"
                        aria-label={formatShortcutItemAccessible(item, resolvedPlatform)}
                      >
                        <KeyChoices item={item} platform={resolvedPlatform} />
                      </dt>
                      <dd>{item.label}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )
          })}
        </div>
        <footer className="shortcuts-foot">
          <span>
            <kbd>{keyLabel('Escape', resolvedPlatform)}</kbd> closes this guide and returns focus.
          </span>
          <span>Single-key shortcuts pause while you type.</span>
        </footer>
      </div>
    </dialog>
  )
}
