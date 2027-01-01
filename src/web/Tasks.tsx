// The four layouts: list, board, calendar and table.
import { useRef, useState } from 'react'
import { add, nextOrder, remove, update } from '../core/actions.ts'
import { addDays, addMonths, describeDate, parts, startOfWeek, today, WEEKDAYS, MONTHS } from '../core/dates.ts'
import { projectPath, taskProjectDestinations } from '../core/projects.ts'
import type { ID, Section, State, Task } from '../core/types.ts'
import { sorters } from '../core/views.ts'
import { QuickAdd } from './QuickAdd.tsx'
import { dispatch, useStore } from './store.ts'
import { ask, complete, dragProps, dropBefore, dropProps, Menu, moveTo, openTask, reschedule, scheduleItems, taskMenu } from './ui.tsx'

export interface Selection { ids: Set<ID>; toggle: (id: ID) => void }

export function Check({ task }: { task: Task }) {
  if (task.uncompletable) return <span className="check none" aria-hidden />
  return <button type="button" role="checkbox" aria-checked={!!task.completedAt} aria-label={`Complete ${task.title}`} title={task.completedAt ? 'Reopen task' : 'Complete task'} className={`check p${task.priority}`} onClick={(e) => (e.stopPropagation(), complete(task))} />
}

export function Meta({ task, showProject }: { task: Task; showProject?: boolean }) {
  const { state } = useStore()
  const children = Object.values(state.tasks).filter((t) => t.parentId === task.id)
  const comments = Object.values(state.comments).filter((c) => c.taskId === task.id).length
  const due = task.due
  const dueClass = due ? (due.date < today() ? 'meta-date overdue' : due.date === today() ? 'meta-date today' : 'meta-date') : ''
  return (
    <span className="meta">
      {due && <span className={dueClass}>{describeDate(due.date)}{due.time ? ` ${due.time}${due.tz ? ` ${due.tz.split('/').pop()!.replace(/_/g, ' ')}` : ''}` : ''}{due.repeat ? ' ↻' : ''}</span>}
      {task.deadline && <span className="deadline">⚑ {describeDate(task.deadline)}</span>}
      {task.duration ? <span className="meta-duration">{task.duration}m</span> : null}
      {children.length > 0 && <span className="meta-subtasks">{children.filter((c) => c.completedAt).length}/{children.length}</span>}
      {comments > 0 && <span className="meta-comments">💬 {comments}</span>}
      {task.labels.map((l) => <span key={l} className={`label c-text-${Object.values(state.labels).find((x) => x.name === l)?.color ?? 'sesame'}`}>@{l}</span>)}
      {task.assignee && <span className="meta-assignee">👤 {task.assignee}</span>}
      {showProject && <span className="project">{state.projects[task.projectId]?.name}{task.sectionId ? ` / ${state.sections[task.sectionId]?.name}` : ''}</span>}
    </span>
  )
}

export function TaskRow({ task, depth = 0, selection, showProject, hasChildren }: { task: Task; depth?: number; selection: Selection; showProject?: boolean; hasChildren?: boolean }) {
  const start = useRef<[number, number] | null>(null)
  const [shift, setShift] = useState(0)
  return (
    <li
      {...dragProps(task.id)} {...dropProps((id) => dropBefore(id, task))}
      className={`task ${task.completedAt ? 'done' : ''} ${selection.ids.has(task.id) ? 'selected' : ''}`} data-task={task.id} data-priority={task.priority} tabIndex={0}
      style={{ marginLeft: depth * 28, transform: shift ? `translateX(${shift}px)` : undefined }}
      onClick={(e) => (e.metaKey || e.ctrlKey || e.shiftKey || selection.ids.size ? selection.toggle(task.id) : openTask(task.id))}
      onTouchStart={(e) => (start.current = [e.touches[0]!.clientX, e.touches[0]!.clientY])}
      onTouchMove={(e) => {
        const [x, y] = start.current ?? [0, 0]
        const dx = e.touches[0]!.clientX - x
        setShift(Math.abs(dx) > Math.abs(e.touches[0]!.clientY - y) * 1.5 ? Math.max(-120, Math.min(120, dx)) : 0)
      }}
      onTouchEnd={() => {
        // Swipe right completes, swipe left pushes to tomorrow.
        if (shift > 80) complete(task)
        if (shift < -80) reschedule(task, addDays(today(), 1))
        setShift(0)
      }}
    >
      {hasChildren ? (
        <button type="button" className="ghost twisty" aria-label={task.collapsed ? 'Show sub-tasks' : 'Hide sub-tasks'} onClick={(e) => (e.stopPropagation(), dispatch(update('tasks', task.id, { collapsed: !task.collapsed })))}>{task.collapsed ? '▸' : '▾'}</button>
      ) : <span className="twisty" />}
      <Check task={task} />
      <span className="body">
        <span className="title">{task.title}</span>
        {task.description && <span className="desc">{task.description.split('\n')[0]}</span>}
        <Meta task={task} showProject={showProject} />
      </span>
      <span className="actions" onClick={(e) => e.stopPropagation()}>
        <Menu label="Schedule" items={scheduleItems(task)}>🗓</Menu>
        <Menu items={taskMenu(task)} />
      </span>
    </li>
  )
}

/** A list that nests sub-tasks under their parents when both are present. */
export function TaskList({ tasks, selection, showProject, sort = 'manual', flat }: { tasks: Task[]; selection: Selection; showProject?: boolean; sort?: keyof typeof sorters; flat?: boolean }) {
  const ids = new Set(tasks.map((t) => t.id))
  const rows: { task: Task; depth: number; hasChildren: boolean }[] = []
  const walk = (list: Task[], depth: number) => {
    for (const task of [...list].sort(sorters[sort])) {
      const children = flat ? [] : tasks.filter((t) => t.parentId === task.id)
      rows.push({ task, depth, hasChildren: children.length > 0 })
      if (!task.collapsed) walk(children, depth + 1)
    }
  }
  walk(flat ? tasks : tasks.filter((t) => !t.parentId || !ids.has(t.parentId)), 0)
  return (
    <ul className="tasks">
      {rows.map((r) => <TaskRow key={r.task.id} task={r.task} depth={r.depth} hasChildren={r.hasChildren} selection={selection} showProject={showProject} />)}
    </ul>
  )
}

export function AddHere({ context, label = '+ Add task' }: { context: Partial<Task>; label?: string }) {
  const [open, setOpen] = useState(false)
  return open ? <QuickAdd context={context} onDone={() => setOpen(false)} /> : <button type="button" className="add-here" onClick={() => setOpen(true)}>{label}</button>
}

export const sectionsOf = (state: State, projectId: ID) => Object.values(state.sections).filter((s) => s.projectId === projectId).sort((a, b) => a.order - b.order)

export function SectionHeader({ section }: { section: Section }) {
  const { state } = useStore()
  const siblings = sectionsOf(state, section.projectId)
  const i = siblings.findIndex((s) => s.id === section.id)
  const shuffle = (to: number) => siblings[to] && dispatch([update('sections', section.id, { order: siblings[to]!.order }), update('sections', siblings[to]!.id, { order: section.order })])
  const count = Object.values(state.tasks).filter((t) => t.sectionId === section.id && !t.completedAt).length
  return (
    <header className="section" {...dropProps((id) => moveTo(id, section.projectId, section.id))}>
      <button type="button" className="ghost twisty" aria-label="Collapse section" onClick={() => dispatch(update('sections', section.id, { collapsed: !section.collapsed }))}>{section.collapsed ? '▸' : '▾'}</button>
      <h2>{section.name}</h2>
      {count > 0 && <span className="section-count">{count}</span>}
      {section.description && <p>{section.description}</p>}
      <Menu label="Section actions" items={[
        { label: 'Rename', run: async () => { const name = await ask('Section name', section.name); if (name) dispatch(update('sections', section.id, { name }), 'Section renamed') } },
        { label: 'Edit description', run: async () => { const description = await ask('Description', section.description); if (description !== null) dispatch(update('sections', section.id, { description }), 'Section updated') } },
        { label: 'Move up', run: () => shuffle(i - 1) },
        { label: 'Move down', run: () => shuffle(i + 1) },
        ...taskProjectDestinations(state).filter((p) => p.id !== section.projectId).map((p) => ({ label: `Move to ${p.inbox ? p.name : projectPath(state, p.id)}`, run: () => dispatch([update('sections', section.id, { projectId: p.id }), ...Object.values(state.tasks).filter((t) => t.sectionId === section.id).map((t) => update('tasks', t.id, { projectId: p.id }))], 'Section moved') })),
        { label: 'Delete section and its tasks', danger: true, run: () => dispatch(remove('sections', section.id), 'Section deleted') },
      ]} />
    </header>
  )
}

export const newSection = async (projectId: ID) => {
  const name = await ask('Section name')
  if (name) dispatch(add('sections', { projectId, name, order: nextOrder(Object.values(dispatchState().sections)) }), 'Section added')
}
import { getState as dispatchState } from './store.ts'

export function Board({ projectId, tasks }: { projectId: ID; tasks: Task[] }) {
  const { state } = useStore()
  const columns: (Section | null)[] = [null, ...sectionsOf(state, projectId)]
  return (
    <div className="board">
      {columns.map((section) => {
        const cards = tasks.filter((t) => t.sectionId === (section?.id ?? null) && !t.parentId).sort(sorters.manual)
        return (
          <section key={section?.id ?? 'none'} className="column" {...dropProps((id) => moveTo(id, projectId, section?.id ?? null))}>
            {section ? <SectionHeader section={section} /> : <header className="section"><h2>No section</h2></header>}
            {!section?.collapsed && cards.map((t) => (
              <article key={t.id} className={`card ${t.completedAt ? 'done' : ''}`} data-task={t.id} data-priority={t.priority} tabIndex={0} {...dragProps(t.id)} {...dropProps((id) => dropBefore(id, t))} onClick={() => openTask(t.id)} onKeyDown={(e) => e.target === e.currentTarget && e.key === 'Enter' && openTask(t.id)}>
                <Check task={t} />
                <span className="body"><span className="title">{t.title}</span><Meta task={t} /></span>
              </article>
            ))}
            <AddHere context={{ projectId, sectionId: section?.id ?? null }} />
          </section>
        )
      })}
      <button type="button" className="add-here column" onClick={() => newSection(projectId)}>+ Add section</button>
    </div>
  )
}

export function Calendar({ tasks, context }: { tasks: Task[]; context?: Partial<Task> }) {
  const { state } = useStore()
  const [month, setMonth] = useState(() => `${today().slice(0, 7)}-01`)
  const [adding, setAdding] = useState('')
  const { weekStart } = state.settings.settings!
  const first = startOfWeek(month, weekStart)
  const [y, m] = parts(month)
  return (
    <div className="calendar">
      <div className="row">
        <h2>{MONTHS[m - 1]!.replace(/^./, (c) => c.toUpperCase())} {y}</h2>
        <span className="grow" />
        <button type="button" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}>‹</button>
        <button type="button" onClick={() => setMonth(`${today().slice(0, 7)}-01`)}>Today</button>
        <button type="button" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}>›</button>
      </div>
      <div className="grid">
        {Array.from({ length: 7 }, (_, i) => <strong key={i}>{WEEKDAYS[(weekStart + i) % 7]!.slice(0, 3)}</strong>)}
        {Array.from({ length: 42 }, (_, i) => addDays(first, i)).map((day) => (
          <div key={day} className={`day ${day === today() ? 'is-today' : ''} ${day.slice(0, 7) !== month.slice(0, 7) ? 'outside' : ''}`}
            {...dropProps((id) => state.tasks[id] && reschedule(state.tasks[id]!, day))} onDoubleClick={() => setAdding(day)}>
            <button type="button" className="ghost date" aria-label={`Add task on ${day}`} onClick={() => setAdding(day)}>{parts(day)[2]}</button>
            {tasks.filter((t) => t.due?.date === day).sort(sorters.date).map((t) => (
              <button type="button" key={t.id} className={`event p${t.priority}`} {...dragProps(t.id)} onClick={() => openTask(t.id)}>{t.due!.time && <b>{t.due!.time} </b>}{t.title}</button>
            ))}
          </div>
        ))}
      </div>
      {adding && <div className="floating"><p>New task on {describeDate(adding)}</p><QuickAdd context={{ ...context, due: { date: adding } }} onDone={() => setAdding('')} /></div>}
    </div>
  )
}

const COLUMNS = ['title', 'date', 'deadline', 'priority', 'labels', 'duration', 'project'] as const
export function Table({ tasks }: { tasks: Task[] }) {
  const { state } = useStore()
  const [shown, setShown] = useState<string[]>(() => JSON.parse(localStorage.getItem('tk.columns') ?? 'null') ?? ['title', 'date', 'priority', 'labels'])
  const [sort, setSort] = useState<keyof typeof sorters>('manual')
  const toggle = (c: string) => {
    const next = COLUMNS.filter((x) => (x === c ? !shown.includes(x) : shown.includes(x)))
    setShown(next)
    localStorage.setItem('tk.columns', JSON.stringify(next))
  }
  const cell = (t: Task, c: string) => {
    if (c === 'title') return <><Check task={t} /> {t.title}</>
    if (c === 'date') return t.due ? `${describeDate(t.due.date)} ${t.due.time ?? ''}` : ''
    if (c === 'deadline') return t.deadline ? describeDate(t.deadline) : ''
    if (c === 'priority') return t.priority === 4 ? '' : `P${t.priority}`
    if (c === 'labels') return t.labels.join(', ')
    if (c === 'duration') return t.duration ? `${t.duration}m` : ''
    return state.projects[t.projectId]?.name
  }
  const sortFor: Record<string, keyof typeof sorters> = { title: 'title', date: 'date', priority: 'priority' }
  return (
    <div className="table-wrap">
      <Menu label="Columns" items={COLUMNS.map((c) => ({ label: `${shown.includes(c) ? '✓ ' : ''}${c}`, run: () => toggle(c) }))}>Columns ▾</Menu>
      <table>
        <thead><tr>{shown.map((c) => <th key={c}><button type="button" className="ghost" onClick={() => setSort(sortFor[c] ?? 'manual')}>{c}</button></th>)}</tr></thead>
        <tbody>{[...tasks].sort(sorters[sort]).map((t) => <tr key={t.id} onClick={() => openTask(t.id)}>{shown.map((c) => <td key={c}>{cell(t, c)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}
