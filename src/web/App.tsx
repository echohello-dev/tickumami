import { useEffect, useRef, useState } from 'react'
import { taskCommand, update } from '../core/actions.ts'
import { addDays, today } from '../core/dates.ts'
import { isProjectArchived, parentPath, projectPath, taskProjectDestinations, visibleProjects } from '../core/projects.ts'
import { INBOX, type ID, type Priority, type Project } from '../core/types.ts'
import { openTasks, reminderFor, reminderTime, search } from '../core/views.ts'
import { BrandLockup, NoriMascot } from './brand.tsx'
import { useProjectDialogs } from './projects.tsx'
import { QuickAdd } from './QuickAdd.tsx'
import { dismissToast, dispatch, getState, login, undo, useStore } from './store.ts'
import { TaskDetail } from './TaskDetail.tsx'
import type { Selection } from './Tasks.tsx'
import { closeTask, deleteTasks, Dialog, dropProps, go, Menu, moveTo, openTask, reschedule, useRoute } from './ui.tsx'
import { FilterView, LabelsView, projectMenu, ProjectView, ReportingView, SettingsView, TodayView, UpcomingView } from './Views.tsx'

const SHORTCUTS: [string, string][] = [
  ['q', 'Add task'], ['/ or ⌘K', 'Search and commands'], ['g then t / i / u / l / r / s', 'Today, Inbox, Upcoming, Labels, Reporting, Settings'],
  ['j / k', 'Next or previous task'], ['Enter', 'Open task'], ['e', 'Complete'], ['x', 'Select'], ['1 – 4', 'Set priority'],
  ['t / m', 'Due today or tomorrow'], ['⌫', 'Delete'], ['⌘Z', 'Undo'], ['b', 'Show or hide sidebar'], ['?', 'This list'],
]

const icon = (path: React.ReactNode) => (
  <svg className="nav-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {path}
  </svg>
)
const NAV_ICONS = {
  inbox: icon(<><path d="M2.5 8.6 4.2 4h7.6l1.7 4.6v3.1a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V8.6Z" /><path d="M2.5 8.6h3.1l.8 1.5h3.2l.8-1.5h3.1" /></>),
  today: icon(<><rect x="2.5" y="3.5" width="11" height="10" rx="2" /><path d="M5 2v3M11 2v3M2.5 6.5h11" /><path d="m5.8 9.6 1.4 1.4 2.9-3.1" /></>),
  upcoming: icon(<><rect x="2.5" y="3.5" width="11" height="10" rx="2" /><path d="M5 2v3M11 2v3M2.5 6.5h11" /><path d="M5.5 9h1M8 9h1M10.5 9h1M5.5 11h1M8 11h1" /></>),
  labels: icon(<><path d="M2.5 8.2V3.5a1 1 0 0 1 1-1h4.7l5.3 5.3a1 1 0 0 1 0 1.4l-4.3 4.3a1 1 0 0 1-1.4 0L2.5 8.2Z" /><circle cx="5.5" cy="5.5" r=".9" fill="currentColor" stroke="none" /></>),
  reporting: icon(<><path d="M3 13V8M8 13V4M13 13V6.5" /><path d="M2 13h12" /></>),
  settings: icon(<><circle cx="8" cy="8" r="2.2" /><path d="M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M12.4 3.6l-1.2 1.2M4.8 11.2l-1.2 1.2" /></>),
  search: icon(<><circle cx="7" cy="7" r="4" /><path d="m10.2 10.2 3 3" /></>),
}

function Sidebar({ route, onSearch, onAdd, narrow, onCloseSidebar }: { route: string; onSearch: () => void; onAdd: () => void; narrow: boolean; onCloseSidebar: () => void }) {
  const { state, online, pending } = useStore()
  const { actions: projectActions, host: projectDialogs } = useProjectDialogs()
  const open = openTasks(state)
  const hidden = state.settings.settings!.hidden ?? []
  const count = (id: ID) => open.filter((t) => t.projectId === id).length || ''
  const projects = visibleProjects(state)
  const link = (path: string, label: string, n: number | string = '', drop?: (id: ID) => void, navIcon?: React.ReactNode) => (
    <a
      key={path}
      href={`#/${path}`}
      className={route === path ? 'active' : ''}
      aria-current={route === path ? 'page' : undefined}
      onClick={narrow ? onCloseSidebar : undefined}
      {...(drop ? dropProps(drop) : {})}
    >
      <span className="nav-label">{navIcon}{label}</span>
      <small>{n}</small>
    </a>
  )
  const children = (parent: ID | null) => projects.filter((p) => p.parentId === parent).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
  const tree = (parent: ID | null, depth: number): React.ReactNode =>
    children(parent).map((p: Project) => (
      <div key={p.id}>
        <div className="nav-row" style={{ paddingLeft: depth * 14 }}>
          {link(`project/${p.id}`, `${p.icon || '●'} ${p.name}`, count(p.id), (id) => moveTo(id, p.id))}
          <Menu label={`${p.name} actions`} items={projectMenu(p, state, projectActions)} />
        </div>
        {tree(p.id, depth + 1)}
      </div>
    ))
  const favourites = [
    ...projects.filter((p) => p.favorite).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name)).map((p) => {
      const path = parentPath(state, p.id)
      return link(`project/${p.id}`, `★ ${p.icon ? `${p.icon} ` : ''}${p.name}${path ? ` · ${path}` : ''}`, count(p.id))
    }),
    ...Object.values(state.filters).filter((f) => f.favorite).map((f) => link(`filter/${f.id}`, `★ ${f.name}`)),
    ...Object.values(state.labels).filter((l) => l.favorite).map((l) => link(`label/${encodeURIComponent(l.name)}`, `★ @${l.name}`)),
  ]
  return (
    <nav id="app-sidebar" aria-label="Main">
      <div className="sidebar-top">
        <a className="nav-brand" href="#/today" aria-label="tickumami home" onClick={narrow ? onCloseSidebar : undefined}><BrandLockup size={28} /></a>
        <button type="button" className="ghost sidebar-close" aria-label={narrow ? 'Close sidebar' : 'Hide sidebar'} onClick={onCloseSidebar}>{narrow ? '×' : '‹'}</button>
      </div>
      <button type="button" className="primary add-task-cta" onClick={onAdd}><span aria-hidden="true">+</span> Add task</button>
      <button type="button" className="sidebar-search" onClick={onSearch}>{NAV_ICONS.search}<span>Search</span><kbd>⌘K</kbd></button>
      {link(`project/${INBOX}`, 'Inbox', count(INBOX), (id) => moveTo(id, INBOX), NAV_ICONS.inbox)}
      {link('today', 'Today', open.filter((t) => t.due && t.due.date <= today()).length || '', (id) => getState().tasks[id] && reschedule(getState().tasks[id]!, today()), NAV_ICONS.today)}
      {!hidden.includes('upcoming') && link('upcoming', 'Upcoming', '', undefined, NAV_ICONS.upcoming)}
      {!hidden.includes('labels') && link('labels', 'Filters & labels', '', undefined, NAV_ICONS.labels)}
      {!hidden.includes('reporting') && link('reporting', 'Reporting', '', undefined, NAV_ICONS.reporting)}
      {favourites.length > 0 && <><h4>Favourites</h4>{favourites}</>}
      <h4><span>Projects</span><button type="button" className="ghost" aria-label="Add project" onClick={() => projectActions.create(null)}>+</button></h4>
      {tree(null, 0)}
      <span className="grow" />
      <div className="sidebar-foot">
        {link('settings', 'Settings', '', undefined, NAV_ICONS.settings)}
        <small className="status">{online ? (pending ? `Syncing ${pending}…` : 'Synced') : `Offline · ${pending} waiting`}</small>
      </div>
      {projectDialogs}
    </nav>
  )
}

function CommandMenu({ onClose }: { onClose: () => void }) {
  const { state } = useStore()
  const [q, setQ] = useState('')
  const [recent] = useState<string[]>(() => JSON.parse(localStorage.getItem('tk.recent') ?? '[]'))
  const found = search(state, q)
  const pick = (path: () => void) => () => {
    if (q) localStorage.setItem('tk.recent', JSON.stringify([q, ...recent.filter((r) => r !== q)].slice(0, 5)))
    onClose()
    path()
  }
  const commands = [['Go to Today', 'today'], ['Go to Upcoming', 'upcoming'], ['Go to Inbox', `project/${INBOX}`], ['Filters & labels', 'labels'], ['Reporting', 'reporting'], ['Settings', 'settings']].filter(([l]) => l!.toLowerCase().includes(q.toLowerCase()))
  const rows = [
    ...found.projects.filter((p) => !isProjectArchived(state, p.id)).map((p) => {
      const path = parentPath(state, p.id)
      return { key: p.id, label: `Project: ${p.icon ? `${p.icon} ` : ''}${p.name}${path ? ` — ${path}` : ''}`, run: () => go(`project/${p.id}`) }
    }),
    ...found.labels.map((l) => ({ key: l.id, label: `Label: ${l.name}`, run: () => go(`label/${encodeURIComponent(l.name)}`) })),
    ...found.filters.map((f) => ({ key: f.id, label: `Filter: ${f.name}`, run: () => go(`filter/${f.id}`) })),
    ...found.tasks.filter((t) => !isProjectArchived(state, t.projectId)).slice(0, 30).map((t) => ({ key: t.id, label: `${t.completedAt ? '✓ ' : ''}${t.title}`, run: () => openTask(t.id) })),
    ...commands.map(([label, path]) => ({ key: path!, label: label!, run: () => go(path!) })),
  ]
  return (
    <Dialog onClose={onClose} label="Search and commands">
      <form onSubmit={(e) => (e.preventDefault(), rows[0] && pick(rows[0].run)())}>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tasks, projects, comments…" aria-label="Search" />
      </form>
      {!q && recent.length > 0 && <div className="chips">{recent.map((r) => <button type="button" key={r} className="chip" onClick={() => setQ(r)}>{r}</button>)}</div>}
      <ul className="plain results">{rows.map((r) => <li key={r.key}><button type="button" className="ghost left" onClick={pick(r.run)}>{r.label}</button></li>)}</ul>
    </Dialog>
  )
}

function Bulk({ ids, clear }: { ids: ID[]; clear: () => void }) {
  const { state } = useStore()
  const tasks = ids.flatMap((id) => state.tasks[id] ?? [])
  const each = (value: (t: (typeof tasks)[number]) => object, label: string) => (dispatch(tasks.map((t) => update('tasks', t.id, value(t))), label), clear())
  const date = (d: string | null) => each((t) => ({ due: d ? { ...t.due, date: d } : null }), 'Dates changed')
  return (
    <div className="bulk" role="toolbar" aria-label="Selected tasks">
      <b>{tasks.length} selected</b>
      <button type="button" onClick={() => (dispatch(tasks.map((t) => taskCommand('complete', t.id)), 'Tasks completed'), clear())}>Complete</button>
      <Menu label="Date" items={[{ label: 'Today', run: () => date(today()) }, { label: 'Tomorrow', run: () => date(addDays(today(), 1)) }, { label: 'No date', run: () => date(null) }]}>Date ▾</Menu>
      <Menu label="Priority" items={([1, 2, 3, 4] as Priority[]).map((p) => ({ label: p === 4 ? 'None' : `Priority ${p}`, run: () => each(() => ({ priority: p }), 'Priority changed') }))}>Priority ▾</Menu>
      <Menu label="Move" items={taskProjectDestinations(state).map((p) => ({ label: p.inbox ? p.name : projectPath(state, p.id), run: () => each(() => ({ projectId: p.id, sectionId: null, parentId: null }), 'Tasks moved') }))}>Move ▾</Menu>
      <Menu label="Label" items={Object.values(state.labels).map((l) => ({ label: l.name, run: () => each((t) => ({ labels: [...new Set([...t.labels, l.name])] }), 'Label added') }))}>Label ▾</Menu>
      <button type="button" className="danger" onClick={() => (deleteTasks(ids), clear())}>Delete</button>
      <button type="button" onClick={clear}>Cancel</button>
    </div>
  )
}

function useReminders() {
  const { me, locked } = useStore()
  useEffect(() => {
    const check = () => {
      if (locked || typeof Notification === 'undefined' || Notification.permission !== 'granted') return
      const now = Date.now()
      const since = Number(localStorage.getItem(`tk.reminded.${me}`) ?? now - 60_000)
      localStorage.setItem(`tk.reminded.${me}`, String(now))
      const state = getState()
      for (const r of Object.values(state.reminders)) {
        const at = reminderTime(state, r)?.getTime()
        const task = state.tasks[r.taskId]
        // Skip anything older than an hour so a long-closed app does not flood.
        if (at && task && reminderFor(task.assignee, me) && !task.completedAt && at > Math.max(since, now - 3_600_000) && at <= now)
          new Notification(task.title, { body: task.due?.time ? `Due ${task.due.time}` : 'Reminder', tag: r.id, requireInteraction: r.urgent })
      }
    }
    check()
    const timer = setInterval(check, 20_000)
    return () => clearInterval(timer)
  }, [me, locked])
}

export function App() {
  const { state, locked, toast, canUndo, error } = useStore()
  const route = useRoute()
  // Text shared to the installed app arrives in the address. It only fills the box: any
  // website can open a link here, so nothing is saved until the user presses Add.
  const [shared, setShared] = useState(() => {
    const p = new URLSearchParams(location.search)
    return [p.get('title'), p.get('text'), p.get('url')].filter(Boolean).join(' ').slice(0, 500)
  })
  const [adding, setAdding] = useState(() => new URLSearchParams(location.search).has('add') || !!shared)
  const [searching, setSearching] = useState(false)
  const [help, setHelp] = useState(false)
  const [narrow, setNarrow] = useState(() => innerWidth <= 760)
  const [sidebar, setSidebar] = useState(() => innerWidth > 760)
  const [selected, setSelected] = useState<Set<ID>>(new Set())
  const [token, setToken] = useState('')
  const leader = useRef(0)
  const theme = state.settings.settings!.theme
  const selection: Selection = { ids: selected, toggle: (id) => setSelected((s) => { const n = new Set(s); n.delete(id) || n.add(id); return n }) }
  useReminders()
  useEffect(() => void (location.search && history.replaceState(null, '', location.pathname + location.hash)), [])

  useEffect(() => void (document.documentElement.dataset.theme = theme), [theme])
  useEffect(() => {
    const onResize = () => setNarrow(innerWidth <= 760)
    addEventListener('resize', onResize)
    return () => removeEventListener('resize', onResize)
  }, [])
  useEffect(() => { if (innerWidth <= 760) setSidebar(false); setNarrow(innerWidth <= 760); setSelected(new Set()) }, [route.view, route.arg])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(dismissToast, 6000)
    return () => clearTimeout(timer)
  }, [toast])
  useEffect(() => {
    const badge = openTasks(state).filter((t) => t.due && t.due.date <= today()).length
    document.title = badge ? `(${badge}) tickumami` : 'tickumami'
    void (navigator as { setAppBadge?: (n: number) => Promise<void> }).setAppBadge?.(badge)
  }, [state])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') return (e.preventDefault(), setSearching(true))
      if (typing || document.querySelector('dialog[open]')) return
      if ((e.metaKey || e.ctrlKey) && e.key === 'z') return (e.preventDefault(), undo())
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'Escape' && narrow && sidebar) return (e.preventDefault(), setSidebar(false))
      if (Date.now() - leader.current < 1500) {
        leader.current = 0
        const to = { t: 'today', i: `project/${INBOX}`, u: 'upcoming', l: 'labels', r: 'reporting', s: 'settings' }[e.key]
        if (to) return (e.preventDefault(), go(to))
      }
      const rows = [...document.querySelectorAll<HTMLElement>('main [data-task]')]
      const at = rows.indexOf(document.activeElement as HTMLElement)
      const task = at >= 0 ? getState().tasks[rows[at]!.dataset.task!] : undefined
      const act = () => {
        if (e.key === 'q') setAdding(true)
        else if (e.key === '/') setSearching(true)
        else if (e.key === '?') setHelp(true)
        else if (e.key === 'b') setSidebar((s) => !s)
        else if (e.key === 'g') leader.current = Date.now()
        else if (e.key === 'j' || e.key === 'ArrowDown') rows[Math.min(at + 1, rows.length - 1)]?.focus()
        else if (e.key === 'k' || e.key === 'ArrowUp') rows[Math.max(at - 1, 0)]?.focus()
        else if (e.key === 'Escape') setSelected(new Set())
        else if (!task) return false
        else if (e.key === 'Enter') openTask(task.id)
        else if (e.key === 'e') dispatch(taskCommand(task.completedAt ? 'reopen' : 'complete', task.id), 'Task completed')
        else if (e.key === 'x') selection.toggle(task.id)
        else if (e.key === 't') reschedule(task, today())
        else if (e.key === 'm') reschedule(task, addDays(today(), 1))
        else if ('1234'.includes(e.key)) dispatch(update('tasks', task.id, { priority: Number(e.key) as Priority }), 'Priority changed')
        else if (e.key === 'Backspace' || e.key === 'Delete') deleteTasks([task.id])
        else return false
        return true
      }
      if (act() !== false) e.preventDefault()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  if (locked)
    return (
      <form className="login" onSubmit={(e) => (e.preventDefault(), void login(token))}>
        <NoriMascot size={132} className="login-mascot" />
        <h1 className="login-brand"><BrandLockup size={34} /></h1>
        <p className="tagline">A task manager built my way.</p>
        <label>
          <span>Access token</span>
          <input type="password" autoFocus value={token} onChange={(e) => setToken(e.target.value)} placeholder="Access token" aria-label="Access token" />
        </label>
        {error && <p className="overdue">{error}</p>}
        <button className="primary">Sign in</button>
      </form>
    )

  const context =
    route.view === 'project' ? { projectId: route.arg } : route.view === 'today' ? { due: { date: today() } } : route.view === 'label' ? { labels: [route.arg] } : undefined
  const path = route.arg ? `${route.view}/${route.view === 'label' ? encodeURIComponent(route.arg) : route.arg}` : route.view === 'inbox' ? `project/${INBOX}` : route.view

  return (
    <div className={`app ${sidebar ? 'with-sidebar' : ''} ${narrow ? 'narrow' : ''}`}>
      <button type="button" className="ghost menu-toggle" aria-label="Show or hide sidebar" aria-controls="app-sidebar" aria-expanded={sidebar} onClick={() => setSidebar(!sidebar)}>{sidebar ? '‹' : '☰'}</button>
      {sidebar && <Sidebar route={path} onSearch={() => setSearching(true)} onAdd={() => setAdding(true)} narrow={narrow} onCloseSidebar={() => setSidebar(false)} />}
      {sidebar && narrow && <button type="button" className="sidebar-scrim" aria-label="Close sidebar" onClick={() => setSidebar(false)} />}
      <main>
        {route.view === 'today' && <TodayView selection={selection} />}
        {route.view === 'upcoming' && <UpcomingView selection={selection} />}
        {route.view === 'inbox' && <ProjectView id={INBOX} selection={selection} />}
        {route.view === 'project' && <ProjectView id={route.arg} selection={selection} />}
        {route.view === 'filter' && <FilterView filter={state.filters[route.arg]} selection={selection} />}
        {route.view === 'label' && <FilterView label={route.arg} selection={selection} />}
        {route.view === 'labels' && <LabelsView />}
        {route.view === 'reporting' && <ReportingView />}
        {route.view === 'settings' && <SettingsView />}
      </main>
      <button type="button" className="fab" aria-label="Add task" onClick={() => setAdding(true)}>+</button>
      <div className="tabs">{[['Inbox', `project/${INBOX}`], ['Today', 'today'], ['Upcoming', 'upcoming'], ['Filters', 'labels']].map(([l, p]) => <a key={p} href={`#/${p}`} className={path === p ? 'active' : ''} aria-current={path === p ? 'page' : undefined}>{l}</a>)}</div>
      {route.task && <TaskDetail key={route.task} id={route.task} selection={selection} />}
      {adding && <Dialog onClose={() => (setShared(''), setAdding(false))} label="Add task"><QuickAdd initial={shared} context={context} onDone={() => (setShared(''), setAdding(false))} /></Dialog>}
      {searching && <CommandMenu onClose={() => setSearching(false)} />}
      {help && <Dialog onClose={() => setHelp(false)} label="Keyboard shortcuts"><h2>Keyboard shortcuts</h2><table><tbody>{SHORTCUTS.map(([k, d]) => <tr key={k}><td><kbd>{k}</kbd></td><td>{d}</td></tr>)}</tbody></table></Dialog>}
      {selected.size > 0 && <Bulk ids={[...selected]} clear={() => setSelected(new Set())} />}
      {toast && <div className="toast" role="status">{toast}{canUndo && <button type="button" onClick={undo}>Undo</button>}<button type="button" className="ghost" aria-label="Dismiss" onClick={dismissToast}>×</button></div>}
      {state.tasks[route.task] === undefined && route.task && <Dialog onClose={closeTask} label="Task unavailable"><p>That task no longer exists.</p></Dialog>}
    </div>
  )
}
