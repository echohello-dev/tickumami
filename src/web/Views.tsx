// One component per screen.
import { useState } from 'react'
import { add, applyTemplate, nextOrder, remove, update } from '../core/actions.ts'
import { addDays, describeDate, today, WEEKDAYS, weekday, parts } from '../core/dates.ts'
import { runFilter } from '../core/filter.ts'
import { isProjectArchived, projectAncestors } from '../core/projects.ts'
import { projectToCsv } from '../core/templates.ts'
import type { Filter, GroupKey, Label, Layout, Project, SortKey, State, Task } from '../core/types.ts'
import { groupTasks, openTasks, sorters, stats } from '../core/views.ts'
import { enableNotifications } from './notifications.ts'
import { ProjectBreadcrumb, useProjectDialogs, type ProjectMenuActions } from './projects.tsx'
import { dispatch, getState, useStore } from './store.ts'
import { AddHere, Board, Calendar, newSection, SectionHeader, sectionsOf, Table, TaskList, type Selection } from './Tasks.tsx'
import { Comments } from './TaskDetail.tsx'
import { ask, ColorPicker, Dialog, dropProps, go, Menu, openTask, reschedule, type MenuItem } from './ui.tsx'

const download = (name: string, text: string, type = 'text/plain') => {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type })), download: name })
  a.click()
  URL.revokeObjectURL(a.href)
}
const pickFile = (accept: string, then: (text: string, name: string) => void) => {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept })
  input.onchange = () => input.files?.[0] && void input.files[0].text().then((t) => then(t, input.files![0]!.name))
  input.click()
}

function Header({ title, children }: { title: string; children?: React.ReactNode }) {
  return <div className="view-header"><h1>{title}</h1><span className="grow" />{children}<button type="button" className="ghost no-print" onClick={() => print()} title="Print">⎙</button></div>
}

export function projectMenu(p: Project, state: State, actions: ProjectMenuActions): MenuItem[] {
  const set = (value: Partial<Project>, label: string) => dispatch(update('projects', p.id, value), label)
  const siblings = Object.values(state.projects).filter((x) => x.parentId === p.parentId && !x.inbox && !x.archived).sort((a, b) => a.order - b.order)
  const i = siblings.findIndex((x) => x.id === p.id)
  const swap = (to: number) => siblings[to] && dispatch([update('projects', p.id, { order: siblings[to]!.order }), update('projects', siblings[to]!.id, { order: p.order })])
  const topLevelOrder = nextOrder(Object.values(state.projects).filter((x) => x.parentId === null && x.id !== p.id))
  return [
    ...(p.inbox ? [] : [
      { label: p.favorite ? 'Remove from favourites' : 'Add to favourites', run: () => set({ favorite: !p.favorite }, 'Favourites changed') },
      { label: 'Rename', run: () => actions.rename(p.id) },
      { label: 'Set icon (emoji)', run: async () => { const icon = await ask('Emoji, or empty for none', p.icon); if (icon !== null) set({ icon }, 'Icon changed') } },
      { label: 'Add sub-project', run: () => actions.create(p.id) },
      { label: 'Move up', run: () => swap(i - 1) },
      { label: 'Move down', run: () => swap(i + 1) },
      { label: 'Move project…', run: () => actions.move(p.id) },
      ...(p.parentId ? [{ label: 'Move to top level', run: () => set({ parentId: null, order: topLevelOrder }, 'Project moved') }] : []),
    ]),
    { label: 'Save as template', run: () => dispatch(add('templates', { name: p.name, csv: projectToCsv(getState(), p.id) }), 'Template saved') },
    { label: 'Export CSV', run: () => download(`${p.name}.csv`, projectToCsv(getState(), p.id), 'text/csv') },
    ...Object.values(state.templates).map((t) => ({ label: `Add template: ${t.name}`, run: () => dispatch(applyTemplate(t.id, p.id), 'Template added') })),
    ...(p.inbox ? [] : [
      { label: p.archived ? 'Restore from archive' : 'Archive', run: () => (p.archived ? set({ archived: false }, 'Project restored') : actions.archive(p.id)) },
      { label: 'Delete project', danger: true, run: () => { if (confirm(`Delete "${p.name}" and all its tasks?`)) { dispatch(remove('projects', p.id), 'Project deleted'); go('today') } } },
    ]),
  ]
}

export function ProjectView({ id, selection }: { id: string; selection: Selection }) {
  const { state } = useStore()
  const [comments, setComments] = useState(false)
  const { actions: projectActions, host: projectDialogs } = useProjectDialogs()
  const p = state.projects[id]
  if (!p) return <p className="empty">This project no longer exists.</p>
  const set = (value: Partial<Project>) => dispatch(update('projects', id, value))
  const archived = isProjectArchived(state, id)
  const archivedAncestors = projectAncestors(state, id).filter((a) => a.archived)
  const all = Object.values(state.tasks).filter((t) => t.projectId === id)
  const tasks = all.filter((t) => p.showCompleted || !t.completedAt)
  const count = Object.values(state.comments).filter((c) => c.projectId === id).length
  const sections = sectionsOf(state, id)
  const list = (items: Task[], sectionId: string | null) =>
    p.group === 'none' ? (
      <TaskList tasks={items} selection={selection} sort={p.sort} />
    ) : (
      groupTasks(state, items, p.group).map((g) => <div key={`${sectionId}${g.key}`}><h3>{g.label}</h3><TaskList tasks={g.tasks} selection={selection} sort={p.sort} /></div>)
    )
  return (
    <>
      <Header title={`${p.icon ? p.icon + ' ' : ''}${p.name}${archived ? ' (archived)' : ''}`}>
        <select aria-label="Layout" value={p.layout} onChange={(e) => set({ layout: e.target.value as Layout })}>
          {['list', 'board', 'calendar', 'table'].map((v) => <option key={v}>{v}</option>)}
        </select>
        <select aria-label="Sort" value={p.sort} onChange={(e) => set({ sort: e.target.value as SortKey })}>
          {Object.keys(sorters).map((v) => <option key={v} value={v}>sort: {v}</option>)}
        </select>
        <select aria-label="Group" value={p.group} onChange={(e) => set({ group: e.target.value as GroupKey })}>
          {['none', 'date', 'priority', 'label'].map((v) => <option key={v} value={v}>group: {v}</option>)}
        </select>
        <label className="inline"><input type="checkbox" checked={p.showCompleted} onChange={(e) => set({ showCompleted: e.target.checked })} /> completed</label>
        <button type="button" onClick={() => setComments(true)}>💬{count || ''}</button>
        <Menu label="Project actions" items={projectMenu(p, state, projectActions)} />
      </Header>
      {!p.inbox && <ProjectBreadcrumb state={state} id={id} />}
      {archived && (
        <div className="project-archived-banner" role="status">
          <span>
            {p.archived
              ? 'This project is archived. Its sections, tasks, favourites and sub-projects are preserved, but hidden from navigation, favourites, search and task views.'
              : `This project is inside archived project “${archivedAncestors.at(-1)?.name ?? ''}”.`}
          </span>
          {p.archived ? (
            <button type="button" onClick={() => dispatch(update('projects', id, { archived: false }), 'Project restored')}>Restore project</button>
          ) : archivedAncestors.length > 0 ? (
            <button type="button" onClick={() => dispatch(archivedAncestors.map((a) => update('projects', a.id, { archived: false })), 'Project restored')}>Restore {archivedAncestors.at(-1)!.name}</button>
          ) : null}
        </div>
      )}
      {!p.inbox && <ColorPicker value={p.color} onChange={(color) => set({ color })} />}
      <textarea className="project-desc" key={id} defaultValue={p.description} placeholder="Project notes" aria-label="Project notes" rows={1} onBlur={(e) => e.target.value !== p.description && set({ description: e.target.value })} />
      {p.layout === 'board' && <Board projectId={id} tasks={tasks} />}
      {p.layout === 'calendar' && <Calendar tasks={tasks} context={{ projectId: id }} />}
      {p.layout === 'table' && <Table tasks={tasks} />}
      {p.layout === 'list' && (
        <>
          {list(tasks.filter((t) => !t.sectionId), null)}
          <AddHere context={{ projectId: id }} />
          {sections.map((s) => (
            <section key={s.id}>
              <SectionHeader section={s} />
              {!s.collapsed && <>{list(tasks.filter((t) => t.sectionId === s.id), s.id)}<AddHere context={{ projectId: id, sectionId: s.id }} /></>}
            </section>
          ))}
          <button type="button" className="add-here" onClick={() => newSection(id)}>+ Add section</button>
        </>
      )}
      {comments && <Dialog onClose={() => setComments(false)}><Comments projectId={id} /></Dialog>}
      {projectDialogs}
    </>
  )
}

export function TodayView({ selection }: { selection: Selection }) {
  const { state } = useStore()
  const now = today()
  const [sort, setSort] = useState<SortKey>('date')
  const [group, setGroup] = useState<GroupKey>('none')
  const [done, setDone] = useState(false)
  const tasks = openTasks(state)
  const overdue = tasks.filter((t) => t.due && t.due.date < now)
  const todays = tasks.filter((t) => t.due?.date === now)
  const finished = Object.values(state.tasks).filter((t) => t.completedAt && today(new Date(t.completedAt)) === now)
  return (
    <>
      <Header title="Today">
        <small>{todays.length + overdue.length} tasks</small>
        <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>{Object.keys(sorters).map((v) => <option key={v} value={v}>sort: {v}</option>)}</select>
        <select aria-label="Group" value={group} onChange={(e) => setGroup(e.target.value as GroupKey)}>{['none', 'priority', 'project', 'label'].map((v) => <option key={v} value={v}>group: {v}</option>)}</select>
        <label className="inline"><input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} /> completed</label>
      </Header>
      {overdue.length > 0 && (
        <section>
          <div className="row"><h2 className="overdue">Overdue</h2><span className="grow" /><button type="button" onClick={() => dispatch(overdue.map((t) => update('tasks', t.id, { due: { ...t.due!, date: now } })), 'Moved to today')}>Reschedule all to today</button></div>
          <TaskList tasks={overdue} selection={selection} showProject sort={sort} flat />
        </section>
      )}
      {groupTasks(state, todays, group).map((g) => <section key={g.key}>{g.label && <h3>{g.label}</h3>}<TaskList tasks={g.tasks} selection={selection} showProject sort={sort} flat /></section>)}
      <AddHere context={{ due: { date: now } }} />
      {!todays.length && !overdue.length && <p className="empty">Nothing left for today.</p>}
      {done && finished.length > 0 && <section><h3>Completed today</h3><TaskList tasks={finished} selection={selection} showProject flat /></section>}
    </>
  )
}

export function UpcomingView({ selection }: { selection: Selection }) {
  const { state } = useStore()
  const now = today()
  const [span, setSpan] = useState(14)
  const [calendar, setCalendar] = useState(false)
  const tasks = openTasks(state)
  return (
    <>
      <Header title="Upcoming"><button type="button" onClick={() => setCalendar(!calendar)}>{calendar ? 'List' : 'Calendar'}</button></Header>
      {calendar ? <Calendar tasks={tasks} /> : (
        <>
          {tasks.some((t) => t.due && t.due.date < now) && <section><h2 className="overdue">Overdue</h2><TaskList tasks={tasks.filter((t) => t.due && t.due.date < now)} selection={selection} showProject sort="date" flat /></section>}
          {Array.from({ length: span }, (_, i) => addDays(now, i)).map((day) => (
            <section key={day} {...dropProps((id) => state.tasks[id] && reschedule(state.tasks[id]!, day))}>
              <h3>{describeDate(day)} · {WEEKDAYS[weekday(day)]!.slice(0, 3)} {parts(day)[2]}</h3>
              <TaskList tasks={tasks.filter((t) => t.due?.date === day)} selection={selection} showProject sort="date" flat />
              <AddHere context={{ due: { date: day } }} />
            </section>
          ))}
          <button type="button" onClick={() => setSpan(span + 14)}>Show more days</button>
        </>
      )}
    </>
  )
}

export function FilterView({ filter, label, selection }: { filter?: Filter; label?: string; selection: Selection }) {
  const { state } = useStore()
  const [layout, setLayout] = useState<'list' | 'calendar' | 'table'>('list')
  if (!filter && label === undefined) return <p className="empty">This filter no longer exists.</p>
  let lists: { query: string; tasks: Task[] }[]
  try {
    lists = runFilter(filter ? filter.query : `@${label}`, state)
  } catch (error) {
    return <><Header title={filter!.name} /><p className="overdue">{(error as Error).message}</p><button type="button" onClick={() => go('labels')}>Edit filters</button></>
  }
  const all = lists.flatMap((l) => l.tasks)
  return (
    <>
      <Header title={filter?.name ?? `@${label}`}>
        <select aria-label="Layout" value={layout} onChange={(e) => setLayout(e.target.value as 'list')}>{['list', 'calendar', 'table'].map((v) => <option key={v}>{v}</option>)}</select>
      </Header>
      {layout === 'calendar' && <Calendar tasks={all} />}
      {layout === 'table' && <Table tasks={all} />}
      {layout === 'list' && lists.map((l) => (
        <section key={l.query}>
          {lists.length > 1 && <h3>{l.query}</h3>}
          <TaskList tasks={l.tasks} selection={selection} showProject sort="date" flat />
        </section>
      ))}
      {!all.length && <p className="empty">No matching tasks.</p>}
      {label !== undefined && <AddHere context={{ labels: [label] }} />}
    </>
  )
}

async function editFilter(f?: Filter) {
  const name = await ask('Filter name', f?.name ?? '')
  if (!name) return
  const query = await ask('Query. Examples: today | overdue · #Work & p1 · @errand & 7 days', f?.query ?? '')
  if (!query) return
  try {
    runFilter(query, getState())
  } catch (error) {
    return alert((error as Error).message)
  }
  dispatch(f ? update('filters', f.id, { name, query }) : add('filters', { name, query, order: nextOrder(Object.values(getState().filters)) }), 'Filter saved')
}

export function LabelsView() {
  const { state } = useStore()
  const item = (kind: 'filters' | 'labels', x: Filter | Label, href: string, edit: () => void) => (
    <li key={x.id} className="row">
      <button type="button" className="ghost grow left" onClick={() => go(href)}><span className={`dot c-${x.color}`} /> {x.name}</button>
      <ColorPicker value={x.color} onChange={(color) => dispatch(update(kind, x.id, { color }))} />
      <Menu items={[
        { label: x.favorite ? 'Remove from favourites' : 'Add to favourites', run: () => dispatch(update(kind, x.id, { favorite: !x.favorite }), 'Favourites changed') },
        { label: 'Edit', run: edit },
        { label: 'Delete', danger: true, run: () => dispatch(remove(kind, x.id), 'Deleted') },
      ]} />
    </li>
  )
  return (
    <>
      <Header title="Filters & labels" />
      <div className="row"><h2>Filters</h2><span className="grow" /><button type="button" onClick={() => editFilter()}>+ Filter</button></div>
      <ul className="plain">{Object.values(state.filters).sort((a, b) => a.order - b.order).map((f) => item('filters', f, `filter/${f.id}`, () => editFilter(f)))}</ul>
      <div className="row"><h2>Labels</h2><span className="grow" /><button type="button" onClick={async () => { const name = (await ask('Label name'))?.trim().replace(/\s+/g, '-'); if (name) dispatch(add('labels', { name }), 'Label added') }}>+ Label</button></div>
      <ul className="plain">{Object.values(state.labels).sort((a, b) => a.order - b.order).map((l) => item('labels', l, `label/${encodeURIComponent(l.name)}`, async () => { const name = (await ask('Label name', l.name))?.trim().replace(/\s+/g, '-'); if (name) dispatch(update('labels', l.id, { name }), 'Label renamed') }))}</ul>
    </>
  )
}

export function ReportingView() {
  const { state } = useStore()
  const [action, setAction] = useState('')
  const [project, setProject] = useState('')
  const s = stats(state)
  const max = Math.max(s.dailyGoal, ...s.lastDays.map((d) => d.count), 1)
  const log = Object.values(state.activity).filter((a) => (!action || a.action === action) && (!project || a.projectId === project)).sort((a, b) => b.at.localeCompare(a.at))
  const completed = Object.values(state.tasks).filter((t) => t.completedAt).sort((a, b) => b.completedAt!.localeCompare(a.completedAt!))
  return (
    <>
      <Header title="Reporting" />
      <div className="stats">
        <div><b>{s.today}/{s.dailyGoal}</b>today</div><div><b>{s.thisWeek}/{s.weeklyGoal}</b>this week</div><div><b>{s.streak}</b>day streak</div><div><b>{s.total}</b>all time</div>
      </div>
      <div className="bars" role="img" aria-label="Completed tasks over 14 days">{s.lastDays.map((d) => <span key={d.date} title={`${d.date}: ${d.count}`} style={{ height: `${(d.count / max) * 100}%` }} />)}</div>
      <h2>Project progress</h2>
      {Object.values(state.projects).filter((p) => !p.archived).map((p) => {
        const tasks = Object.values(state.tasks).filter((t) => t.projectId === p.id)
        const late = tasks.filter((t) => !t.completedAt && t.due && t.due.date < today()).length
        return tasks.length ? <div key={p.id} className="row progress"><span>{p.name}</span><progress max={tasks.length} value={tasks.filter((t) => t.completedAt).length} /><small>{late ? `${late} overdue` : 'on track'}</small></div> : null
      })}
      <h2>Completed</h2>
      <ul className="plain">{completed.slice(0, 100).map((t) => <li key={t.id} className="row"><button type="button" className="ghost grow left" onClick={() => openTask(t.id)}>✓ {t.title}</button><small>{new Date(t.completedAt!).toLocaleDateString()}</small><button type="button" onClick={() => dispatch({ cid: crypto.randomUUID(), at: new Date().toISOString(), type: 'reopen', id: t.id }, 'Task reopened')}>Reopen</button></li>)}</ul>
      <div className="row"><h2>Activity</h2><span className="grow" />
        <select aria-label="Action" value={action} onChange={(e) => setAction(e.target.value)}><option value="">All actions</option>{['added', 'updated', 'completed', 'reopened', 'moved', 'skipped', 'deleted'].map((a) => <option key={a}>{a}</option>)}</select>
        <select aria-label="Project" value={project} onChange={(e) => setProject(e.target.value)}><option value="">All projects</option>{Object.values(state.projects).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <button type="button" onClick={() => download('activity.csv', ['at,actor,action,title', ...log.map((a) => [a.at, a.actor, a.action, `"${a.title.replace(/"/g, '""')}"`].join(','))].join('\n'), 'text/csv')}>Export</button>
      </div>
      <ul className="plain">{log.slice(0, 200).map((a) => <li key={a.id}><small>{new Date(a.at).toLocaleString()}</small> <b>{a.actor}</b> {a.action} {a.title}</li>)}</ul>
    </>
  )
}

export function SettingsView() {
  const { state, feed, me } = useStore()
  const [notice, setNotice] = useState('')
  const owner = me === 'owner' && !!feed
  const s = state.settings.settings!
  const set = (value: Partial<typeof s>) => dispatch(update('settings', 'settings', value))
  return (
    <>
      <Header title="Settings" />
      <div className="settings">
        {!owner && <small>Only the owner can change workspace settings.</small>}
        <fieldset disabled={!owner} style={{ display: 'contents' }}>
        <label>Theme<select value={s.theme} onChange={(e) => set({ theme: e.target.value as typeof s.theme })}><option>system</option><option>light</option><option>dark</option></select></label>
        <label>Week starts on<select value={s.weekStart} onChange={(e) => set({ weekStart: Number(e.target.value) })}>{WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></label>
        <label>Home view<select value={s.home} onChange={(e) => set({ home: e.target.value })}><option>today</option><option>inbox</option><option>upcoming</option></select></label>
        <fieldset><legend>Sidebar</legend>
          {[['upcoming', 'Upcoming'], ['labels', 'Filters & labels'], ['reporting', 'Reporting']].map(([key, name]) => {
            const hidden = s.hidden ?? []
            return <label key={key} className="inline"><input type="checkbox" checked={!hidden.includes(key!)} onChange={() => set({ hidden: hidden.includes(key!) ? hidden.filter((h) => h !== key) : [...hidden, key!] })} /> {name}</label>
          })}
        </fieldset>
        <label>Daily goal<input type="number" min={0} value={s.dailyGoal} onChange={(e) => set({ dailyGoal: Number(e.target.value) })} /></label>
        <label>Weekly goal<input type="number" min={0} value={s.weeklyGoal} onChange={(e) => set({ weeklyGoal: Number(e.target.value) })} /></label>
        <label className="inline"><input type="checkbox" checked={s.smartDates} onChange={(e) => set({ smartDates: e.target.checked })} /> Recognise dates while typing</label>
        <label>Webhooks (one URL per line)<textarea defaultValue={s.webhooks.join('\n')} onBlur={(e) => set({ webhooks: e.target.value.split('\n').map((x) => x.trim()).filter((x) => /^https?:\/\//.test(x)) })} /></label>
        </fieldset>
        <button type="button" onClick={() => void enableNotifications().then(setNotice)}>Turn on reminders</button>
        {notice && <small>{notice}</small>}
        <h2>Data</h2>
        <p>Calendar feed: <a href={feed}>{feed && location.origin + feed}</a></p>
        <a className="button" href="/api/export">Download backup</a>
        <h2>Templates</h2>
        <button type="button" onClick={() => pickFile('.csv', (csv, name) => dispatch(add('templates', { name: name.replace(/\.csv$/, ''), csv }), 'Template imported'))}>Import CSV template</button>
        <ul className="plain">{Object.values(state.templates).map((t) => <li key={t.id} className="row"><span className="grow">{t.name}</span><button type="button" onClick={() => download(`${t.name}.csv`, t.csv, 'text/csv')}>Export</button><button type="button" onClick={() => { const p = add('projects', { name: t.name, order: nextOrder(Object.values(getState().projects)) }); dispatch([p, applyTemplate(t.id, p.id)], 'Project created'); go(`project/${p.id}`) }}>New project</button><button type="button" onClick={() => dispatch(remove('templates', t.id), 'Template deleted')}>Delete</button></li>)}</ul>
        <h2>Archived projects</h2>
        <ul className="plain">{Object.values(state.projects).filter((p) => p.archived).map((p) => <li key={p.id} className="row"><button type="button" className="ghost grow left" onClick={() => go(`project/${p.id}`)}>{p.name}</button><button type="button" onClick={() => dispatch(update('projects', p.id, { archived: false }), 'Project restored')}>Restore</button></li>)}</ul>
      </div>
    </>
  )
}
