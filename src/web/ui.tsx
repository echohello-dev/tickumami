// Small shared pieces: routing, menus, dialogs and task mutations.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { duplicate, nextOrder, remove, taskCommand, update } from '../core/actions.ts'
import { addDays, nextWeekday, today } from '../core/dates.ts'
import { parseDate } from '../core/parse-date.ts'
import { firstOccurrence } from '../core/recurrence.ts'
import { COLORS, type ID, type Priority, type Task } from '../core/types.ts'
import { dispatch, getState } from './store.ts'

export interface Route { view: string; arg: string; task: string }
const readRoute = (): Route => {
  const [path = '', query = ''] = location.hash.replace(/^#\/?/, '').split('?')
  const [view = '', arg = ''] = path.split('/')
  return { view: view || getState().settings.settings!.home, arg: decodeURIComponent(arg), task: new URLSearchParams(query).get('task') ?? '' }
}
export function useRoute() {
  const [route, set] = useState(readRoute)
  useEffect(() => {
    const on = () => set(readRoute())
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  return route
}
export const go = (path: string) => (location.hash = `#/${path}`)
export const openTask = (id: ID) => (location.hash = `${location.hash.split('?')[0] || '#/today'}?task=${id}`)
export const closeTask = () => (location.hash = location.hash.split('?')[0]!)

export const complete = (t: Task, forever = false) => dispatch(taskCommand(t.completedAt ? 'reopen' : 'complete', t.id, forever), t.completedAt ? 'Task reopened' : 'Task completed')
export const reschedule = (t: Task, date: string | null) => dispatch(update('tasks', t.id, { due: date ? { ...t.due, date } : null }), 'Date changed')
export const setPriority = (t: Task, priority: Priority) => dispatch(update('tasks', t.id, { priority }), 'Priority changed')
export const deleteTasks = (ids: ID[]) => dispatch(ids.map((id) => remove('tasks', id)), ids.length > 1 ? `${ids.length} tasks deleted` : 'Task deleted')

/** Places `id` just before `beforeId`, taking on its section and parent. */
export function dropBefore(id: ID, target: Task) {
  const state = getState()
  const moving = state.tasks[id]
  if (!moving || id === target.id) return
  const siblings = Object.values(state.tasks).filter((t) => t.projectId === target.projectId && t.sectionId === target.sectionId && t.parentId === target.parentId && t.id !== id)
  const previous = Math.max(...siblings.map((t) => t.order).filter((o) => o < target.order), target.order - 1)
  dispatch(update('tasks', id, { order: (previous + target.order) / 2, projectId: target.projectId, sectionId: target.sectionId, parentId: target.parentId }), 'Task moved')
}

export const moveTo = (id: ID, projectId: ID, sectionId: ID | null = null) =>
  dispatch(update('tasks', id, { projectId, sectionId, parentId: null, order: nextOrder(Object.values(getState().tasks)) }), 'Task moved')

export const dragProps = (id: ID) => ({ draggable: true, onDragStart: (e: React.DragEvent) => e.dataTransfer.setData('text/task', id) })
export const dropProps = (onDrop: (id: ID) => void) => ({
  onDragOver: (e: React.DragEvent) => e.dataTransfer.types.includes('text/task') && (e.preventDefault(), e.stopPropagation()),
  onDrop: (e: React.DragEvent) => {
    const id = e.dataTransfer.getData('text/task')
    if (id) (e.preventDefault(), e.stopPropagation(), onDrop(id))
  },
})

export function Dialog({
  children,
  onClose,
  wide,
  label,
  labelledBy,
  className = '',
}: {
  children: ReactNode
  onClose: () => void
  wide?: boolean
  label?: string
  labelledBy?: string
  className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const active = document.activeElement
    opener.current = active instanceof HTMLElement && active !== document.body ? active : null
    const dialog = ref.current
    if (!dialog) return
    if (label) dialog.setAttribute('aria-label', label)
    else if (labelledBy) dialog.setAttribute('aria-labelledby', labelledBy)
    else {
      // Give unnamed dialogs (project, label and prompt sheets) an accessible name from their heading.
      const heading = dialog.querySelector<HTMLElement>('h2, h3')
      if (heading) {
        if (!heading.id) heading.id = `dialog-title-${Math.random().toString(36).slice(2, 9)}`
        dialog.setAttribute('aria-labelledby', heading.id)
      }
    }
    if (!dialog.open) dialog.showModal()
    return () => {
      const target = opener.current
      // Return focus to the trigger unless another dialog has already taken over.
      if (!target?.isConnected) return
      queueMicrotask(() => {
        if (!target.isConnected) return
        const open = [...document.querySelectorAll('dialog[open]')]
        if (open.length === 0 || open.some((dialog) => dialog.contains(target))) target.focus()
      })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className={`${wide ? 'wide' : ''} ${className}`.trim() || undefined}
      onClose={onClose}
      onMouseDown={(e) => e.target === ref.current && onClose()}
    >
      <div className="dialog-body">{children}</div>
    </dialog>
  )
}

export interface MenuItem { label: string; run: () => void; danger?: boolean }
export function Menu({ items, label = 'More actions', children = '⋯' }: { items: MenuItem[]; label?: string; children?: ReactNode }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!at) return
    const onClick = () => setAt(null)
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setAt(null)
      trigger.current?.focus()
    }
    addEventListener('click', onClick)
    addEventListener('keydown', onKeyDown)
    return () => {
      removeEventListener('click', onClick)
      removeEventListener('keydown', onKeyDown)
    }
  }, [at])
  return (
    <span className="menu" onClick={(e) => e.stopPropagation()}>
      <button ref={trigger} type="button" className="ghost" aria-label={label} aria-expanded={!!at} aria-haspopup="menu" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: r.right, y: r.bottom }) }}>{children}</button>
      {at && (() => {
        const width = Math.min(220, innerWidth - 16)
        const height = Math.min(items.length * 32 + 12, innerHeight * 0.7)
        const left = Math.max(8, Math.min(at.x - width, innerWidth - width - 8))
        const top = Math.max(8, Math.min(at.y, innerHeight - height - 8))
        return (
          <span role="menu" className="menu-list" style={{ top, left, width }}>
            {items.map((i) => (
              <button type="button" role="menuitem" key={i.label} className={i.danger ? 'danger' : ''} onClick={() => (setAt(null), i.run())}>{i.label}</button>
            ))}
          </span>
        )
      })()}
    </span>
  )
}

/** Accepts a date or a repeat rule in words. Returns false if it could not be understood. */
export function scheduleFromText(t: Task, text: string): boolean {
  const now = today()
  if (!text.trim()) return (reschedule(t, null), true)
  const date = parseDate(text, now)
  if (date) return (reschedule(t, date), true)
  const schedule = firstOccurrence(text, now, t.due?.date)
  if (schedule) {
    dispatch(update('tasks', t.id, { due: { ...t.due, ...schedule } }), 'Repeat set')
    return true
  }
  return false
}

export const scheduleItems = (t: Task): MenuItem[] => [
  { label: 'Today', run: () => reschedule(t, today()) },
  { label: 'Tomorrow', run: () => reschedule(t, addDays(today(), 1)) },
  { label: 'Weekend', run: () => reschedule(t, nextWeekday(today(), 6)) },
  { label: 'Next week', run: () => reschedule(t, nextWeekday(today(), 1)) },
  { label: 'No date', run: () => reschedule(t, null) },
]

export function taskMenu(t: Task): MenuItem[] {
  return [
    { label: 'Open', run: () => openTask(t.id) },
    ...scheduleItems(t).map((i) => ({ ...i, label: `Schedule: ${i.label}` })),
    ...([1, 2, 3, 4] as Priority[]).filter((p) => p !== t.priority).map((p) => ({ label: p === 4 ? 'No priority' : `Priority ${p}`, run: () => setPriority(t, p) })),
    ...(t.due?.repeat ? [{ label: 'Skip to next date', run: () => dispatch(taskCommand('skip', t.id), 'Skipped') }, { label: 'Complete for good', run: () => complete(t, true) }] : []),
    { label: 'Duplicate', run: () => dispatch(duplicate(t.id), 'Task duplicated') },
    { label: t.uncompletable ? 'Make completable' : 'Make uncompletable', run: () => dispatch(update('tasks', t.id, { uncompletable: !t.uncompletable }), 'Task updated') },
    { label: 'Copy link', run: () => void navigator.clipboard.writeText(`${location.origin}/#/project/${t.projectId}?task=${t.id}`) },
    { label: 'Copy as text', run: () => void navigator.clipboard.writeText([t.title, t.description].filter(Boolean).join('\n\n')) },
    { label: 'Delete', danger: true, run: () => deleteTasks([t.id]) },
  ]
}

export function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <span className="colors" role="radiogroup" aria-label="Colour">
      {COLORS.map((c) => (
        <button type="button" key={c} role="radio" aria-checked={c === value} aria-label={c} className={`dot c-${c}`} onClick={() => onChange(c)} />
      ))}
    </span>
  )
}

/** A one-field dialog in the app's own style; resolves null when cancelled. */
export function ask(question: string, initial = ''): Promise<string | null> {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const dialog = document.createElement('dialog')
  dialog.setAttribute('aria-label', question)
  dialog.innerHTML = '<form method="dialog" class="dialog-body ask"><label><span></span><input name="answer" autocomplete="off"></label><div class="row"><span class="grow"></span><button value="cancel" formnovalidate>Cancel</button><button value="ok" class="primary">OK</button></div></form>'
  dialog.querySelector('span')!.textContent = question
  const input = dialog.querySelector('input')!
  input.value = initial
  // Enter submits with the first button, so send it to OK instead.
  input.onkeydown = (e) => e.key === 'Enter' && (e.preventDefault(), dialog.close('ok'))
  document.body.append(dialog)
  dialog.showModal()
  input.select()
  return new Promise((resolve) => (dialog.onclose = () => {
    dialog.remove()
    if (opener?.isConnected) {
      queueMicrotask(() => {
        if (!opener.isConnected) return
        const open = [...document.querySelectorAll('dialog[open]')]
        if (open.length === 0 || open.some((node) => node.contains(opener))) opener.focus()
      })
    }
    resolve(dialog.returnValue === 'ok' ? input.value : null)
  }))
}
