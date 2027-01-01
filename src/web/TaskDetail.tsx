import { useEffect, useRef, useState } from 'react'
import { add, remove, update } from '../core/actions.ts'
import { describeDate } from '../core/dates.ts'
import { parseTime } from '../core/parse-date.ts'
import { projectPath, taskProjectDestinations } from '../core/projects.ts'
import type { Attachment, Priority, Task } from '../core/types.ts'
import { reminderTime } from '../core/views.ts'
import { Assist } from './Assist.tsx'
import { dispatch, useStore } from './store.ts'
import { AddHere, Check, sectionsOf, TaskList, type Selection } from './Tasks.tsx'
import { ask, closeTask, Dialog, Menu, moveTo, openTask, scheduleFromText, scheduleItems, taskMenu } from './ui.tsx'

/** Renders the few Markdown marks people use in notes, without injecting HTML. */
export function Rich({ text }: { text: string }) {
  const bits = text.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`|~~[^~]+~~|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s)]+)/g)
  return (
    <p className="rich">
      {bits.map((b, i) => {
        if (i % 2 === 0) return b
        if (b.startsWith('**')) return <strong key={i}>{b.slice(2, -2)}</strong>
        if (b.startsWith('~~')) return <del key={i}>{b.slice(2, -2)}</del>
        if (b.startsWith('`')) return <code key={i}>{b.slice(1, -1)}</code>
        if (b.startsWith('*')) return <em key={i}>{b.slice(1, -1)}</em>
        const link = b.match(/^\[([^\]]+)\]\((.+)\)$/)
        return <a key={i} href={link?.[2] ?? b} target="_blank" rel="noreferrer">{link?.[1] ?? b}</a>
      })}
    </p>
  )
}

async function upload(file: Blob, name: string): Promise<Attachment> {
  const res = await fetch(`/api/files?name=${encodeURIComponent(name)}&type=${encodeURIComponent(file.type)}`, { method: 'POST', body: file })
  if (!res.ok) throw new Error('Upload failed')
  return res.json()
}

export function Comments({ taskId = null, projectId = null }: { taskId?: string | null; projectId?: string | null }) {
  const { state } = useStore()
  const [body, setBody] = useState('')
  const [recorder, setRecorder] = useState<MediaRecorder | null>(null)
  const [error, setError] = useState('')
  const list = Object.values(state.comments).filter((c) => (taskId ? c.taskId === taskId : c.projectId === projectId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const post = (attachment: Attachment | null = null) => {
    dispatch(add('comments', { taskId, projectId, body: body.trim(), attachment }), 'Comment added')
    setBody('')
  }
  const attach = (file: Blob, name: string) => upload(file, name).then(post).catch((e) => setError(e.message))
  const record = async () => {
    if (recorder) return recorder.stop()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const r = new MediaRecorder(stream)
      const chunks: Blob[] = []
      r.ondataavailable = (e) => chunks.push(e.data)
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        setRecorder(null)
        const type = r.mimeType.split(';')[0]!
        void attach(new Blob(chunks, { type }), 'voice-note')
      }
      r.start()
      setRecorder(r)
    } catch {
      setError('Microphone is not available.')
    }
  }
  return (
    <section className="comments">
      <h3>Comments</h3>
      {list.map((c) => (
        <article key={c.id}>
          <div className="row"><small>{new Date(c.createdAt).toLocaleString()}</small><span className="grow" />
            <Menu items={[
              { label: 'Edit', run: async () => { const next = await ask('Comment', c.body); if (next !== null) dispatch(update('comments', c.id, { body: next }), 'Comment edited') } },
              { label: 'Delete', danger: true, run: () => dispatch(remove('comments', c.id), 'Comment deleted') },
            ]} />
          </div>
          {c.body && <Rich text={c.body} />}
          {c.attachment?.type.startsWith('image/') && <img src={c.attachment.url} alt={c.attachment.name} />}
          {c.attachment?.type.startsWith('audio/') && <audio controls src={c.attachment.url} />}
          {c.attachment && <a href={c.attachment.url} target="_blank" rel="noreferrer">📎 {c.attachment.name}</a>}
        </article>
      ))}
      <textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Comment" aria-label="Comment" onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && body.trim() && post()} />
      {error && <p className="overdue">{error}</p>}
      <div className="row">
        <label className="button">Attach<input type="file" hidden onChange={(e) => e.target.files?.[0] && void attach(e.target.files[0], e.target.files[0].name)} /></label>
        <button type="button" onClick={() => void record()}>{recorder ? 'Stop recording' : 'Record'}</button>
        <span className="grow" />
        <button type="button" disabled={!body.trim()} onClick={() => post()}>Comment</button>
      </div>
    </section>
  )
}

export function Reminders({ task }: { task: Task }) {
  const { state } = useStore()
  const list = Object.values(state.reminders).filter((r) => r.taskId === task.id)
  const create = (value: { minutesBefore?: number; at?: string }) => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission()
    dispatch(add('reminders', { taskId: task.id, ...value }), 'Reminder added')
  }
  return (
    <div className="reminders">
      {list.map((r) => (
        <span key={r.id} className="chip">
          🔔 {r.at ? new Date(r.at).toLocaleString() : `${r.minutesBefore} min before`}{!reminderTime(state, r) && ' (needs a due time)'}
          <button type="button" className="ghost" title="Urgent" aria-pressed={r.urgent} onClick={() => dispatch(update('reminders', r.id, { urgent: !r.urgent }))}>{r.urgent ? '‼' : '!'}</button>
          <button type="button" className="ghost" aria-label="Remove reminder" onClick={() => dispatch(remove('reminders', r.id), 'Reminder removed')}>×</button>
        </span>
      ))}
      <Menu label="Add reminder" items={[
        ...[0, 10, 30, 60, 1440].map((m) => ({ label: m ? `${m >= 60 ? m / 60 + ' h' : m + ' min'} before` : 'At due time', run: () => create({ minutesBefore: m }) })),
        { label: 'At a date and time…', run: async () => { const at = await ask('When? (YYYY-MM-DD HH:mm)'); if (at && !Number.isNaN(Date.parse(at.replace(' ', 'T')))) create({ at: at.replace(' ', 'T') }) } },
      ]}>+ Reminder</Menu>
    </div>
  )
}

export function TaskDetail({ id, selection }: { id: string; selection: Selection }) {
  const { state, people } = useStore()
  const task = state.tasks[id]
  const [title, setTitle] = useState(task?.title ?? '')
  const [description, setDescription] = useState(task?.description ?? '')
  const [when, setWhen] = useState('')
  const [bad, setBad] = useState(false)
  const [assisting, setAssisting] = useState(false)
  const titleRef = useRef<HTMLInputElement>(null)
  const draft = useRef({ title, description })
  draft.current = { title, description }
  const save = () => {
    if (!task) return
    const next = draft.current
    if (next.title.trim() && (next.title !== task.title || next.description !== task.description)) dispatch(update('tasks', id, { title: next.title.trim(), description: next.description }), 'Task saved')
  }
  // Pick up edits made elsewhere, unless the field is being typed in.
  useEffect(() => { setTitle(task?.title ?? ''); setDescription(task?.description ?? '') }, [id, task?.title, task?.description])
  useEffect(() => {
    if (!task) return
    const frame = requestAnimationFrame(() => titleRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [id])
  if (!task) return null
  const set = (value: Partial<Task>) => dispatch(update('tasks', id, value), 'Task updated')
  const children = Object.values(state.tasks).filter((t) => t.parentId === id)
  const parent = task.parentId ? state.tasks[task.parentId] : null
  const destinations = taskProjectDestinations(state)
  const currentProject = state.projects[task.projectId]
  const projectOptions = currentProject && !destinations.some((p) => p.id === currentProject.id)
    ? [currentProject, ...destinations].sort((a, b) => a.order - b.order)
    : destinations
  const doneChildren = children.filter((c) => c.completedAt).length
  return (
    <>
      <Dialog wide label={task.title || 'Task details'} className="task-detail-dialog" onClose={() => (save(), closeTask())}>
        <div className="detail">
          <div className="detail-head">
            {parent && <button type="button" className="ghost crumb" onClick={() => openTask(parent.id)}>↑ {parent.title}</button>}
            <span className="grow" />
            {children.length > 0 && <small className="detail-subtask-progress" aria-label={`${doneChildren} of ${children.length} sub-tasks completed`}>{doneChildren}/{children.length}</small>}
            <button type="button" className="ghost detail-assist" aria-label="Break into sub-tasks with AI" title="Break into sub-tasks with AI" onClick={() => setAssisting(true)}>Assist</button>
            <Menu items={taskMenu(task)} label="Task actions" />
            <button type="button" className="ghost close-detail" aria-label="Close" onClick={() => (save(), closeTask())}>×</button>
          </div>
        <div className="main">
          <div className="row title-row"><Check task={task} /><input ref={titleRef} className="title-input" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={save} aria-label="Title" /></div>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} onBlur={save} placeholder="Description" aria-label="Description" rows={3} />
          {/https?:\/\/|\*\*|`/.test(description) && <Rich text={description} />}
          <h3>Sub-tasks</h3>
          <TaskList tasks={children.flatMap((c) => [c])} selection={selection} />
          <AddHere context={{ parentId: id, projectId: task.projectId, sectionId: task.sectionId }} label="+ Add sub-task" />
          <Comments taskId={id} />
        </div>
        <aside>
          <label>Project
            <select value={`${task.projectId}:${task.sectionId ?? ''}`} onChange={(e) => { const [p, s] = e.target.value.split(':'); moveTo(id, p!, s || null) }}>
              {projectOptions.flatMap((p) => {
                const label = p.inbox ? p.name : projectPath(state, p.id)
                return [
                  <option key={p.id} value={`${p.id}:`}>{label}</option>,
                  ...sectionsOf(state, p.id).map((s) => <option key={s.id} value={`${p.id}:${s.id}`}>{label} / {s.name}</option>),
                ]
              })}
            </select>
          </label>
          <label>Date
            <div className="row">
              <input type="date" value={task.due?.date ?? ''} onChange={(e) => set({ due: e.target.value ? { ...task.due, date: e.target.value } : null })} />
              <Menu label="Quick dates" items={scheduleItems(task)}>▾</Menu>
            </div>
          </label>
          <input placeholder={task.due?.repeat ?? 'or type: every friday'} aria-label="Date or repeat in words" value={when} className={bad ? 'invalid' : ''}
            onChange={(e) => (setWhen(e.target.value), setBad(false))}
            onKeyDown={(e) => { if (e.key !== 'Enter' || !when) return; if (scheduleFromText(task, when)) setWhen(''); else setBad(true) }} />
          {task.due && (
            <>
              <label>Time<input type="time" value={task.due.time ?? ''} onChange={(e) => set({ due: { ...task.due!, time: parseTime(e.target.value) } })} /></label>
              <label>Time zone
                <select value={task.due.tz ?? ''} onChange={(e) => set({ due: { ...task.due!, tz: e.target.value || null } })}>
                  <option value="">Floating (wherever you are)</option>
                  {Intl.supportedValuesOf('timeZone').map((z) => <option key={z}>{z}</option>)}
                </select>
              </label>
              {task.due.repeat && <p>↻ {task.due.repeat} <button type="button" className="ghost" onClick={() => set({ due: { ...task.due!, repeat: null } })}>stop</button></p>}
            </>
          )}
          <label>Deadline<input type="date" value={task.deadline ?? ''} onChange={(e) => set({ deadline: e.target.value || null })} /></label>
          {task.deadline && <small>{describeDate(task.deadline)}</small>}
          <label>Duration (minutes)<input type="number" min={0} step={5} value={task.duration ?? ''} onChange={(e) => set({ duration: Number(e.target.value) || null })} /></label>
          <label>Priority
            <select value={task.priority} onChange={(e) => set({ priority: Number(e.target.value) as Priority })}>
              <option value={1}>Priority 1</option><option value={2}>Priority 2</option><option value={3}>Priority 3</option><option value={4}>None</option>
            </select>
          </label>
          {people.length > 0 && (
            <label>Assignee
              <select value={task.assignee ?? ''} onChange={(e) => set({ assignee: e.target.value || null })}>
                <option value="">Nobody</option>
                {people.map((p) => <option key={p}>{p}</option>)}
              </select>
            </label>
          )}
          <fieldset>
            <legend>Labels</legend>
            {Object.values(state.labels).map((l) => (
              <label key={l.id} className="inline"><input type="checkbox" checked={task.labels.includes(l.name)} onChange={() => set({ labels: task.labels.includes(l.name) ? task.labels.filter((x) => x !== l.name) : [...task.labels, l.name] })} /> {l.name}</label>
            ))}
            {!Object.keys(state.labels).length && <small>Type @name when adding a task.</small>}
          </fieldset>
          <Reminders task={task} />
        </aside>
      </div>
    </Dialog>
      {assisting && (
        <Dialog onClose={() => setAssisting(false)} label="AI assist">
          <Assist
            subtaskParent={{ id, title: task.title }}
            context={{ projectId: task.projectId, sectionId: task.sectionId }}
            onClose={() => setAssisting(false)}
          />
        </Dialog>
      )}
    </>
  )
}
