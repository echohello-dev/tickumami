// Every write is a command. The browser and the server run this same code, so
// optimistic updates, offline replay and undo all behave identically.
import { today } from './dates.ts'
import { canonicalTaskLabels, findLabelConflict, hasLabelAssignment, hasLabelSyntax, normalizeLabelName, removeLabelAssignment, renameLabelInQuery, replaceLabelAssignment } from './labels.ts'
import { projectMoveError, safeProjectParent } from './projects.ts'
import { advance } from './recurrence.ts'
import { csvToTasks } from './templates.ts'
import { INBOX, KINDS, type Change, type Entities, type ID, type Kind, type Project, type State, type Task } from './types.ts'

export type EditableKind = Exclude<Kind, 'activity'>

export type Command = { cid: string; at: string; actor?: string } & (
  | { type: 'add'; kind: EditableKind; id: ID; value: Partial<Entities[EditableKind]> }
  | { type: 'update'; kind: EditableKind; id: ID; value: Partial<Entities[EditableKind]> }
  | { type: 'remove'; kind: EditableKind; id: ID }
  | { type: 'complete'; id: ID; forever?: boolean }
  | { type: 'reopen'; id: ID }
  | { type: 'skip'; id: ID }
  | { type: 'duplicate'; id: ID; newId: ID }
  | { type: 'applyTemplate'; templateId: ID; projectId: ID }
  | { type: 'restore'; changes: Change[] }
)

export function emptyState(): State {
  const state = Object.fromEntries(KINDS.map((k) => [k, {}])) as State
  state.projects[INBOX] = defaults.projects({ id: INBOX, name: 'Inbox', inbox: true, order: -1 })
  state.settings.settings = defaults.settings({ id: 'settings' })
  return state
}

type Defaults = { [K in EditableKind]: (v: Partial<Entities[K]> & { id: ID }, at?: string) => Entities[K] }

export const defaults: Defaults = {
  projects: (v) => ({ name: 'Untitled', color: 'plum', icon: '', description: '', parentId: null, order: 0, favorite: false, archived: false, inbox: false, layout: 'list', sort: 'manual', group: 'none', showCompleted: false, ...v }),
  sections: (v) => ({ projectId: INBOX, name: 'Untitled', description: '', order: 0, collapsed: false, ...v }),
  tasks: (v, at = new Date().toISOString()) => ({ title: 'Untitled', description: '', projectId: INBOX, sectionId: null, parentId: null, priority: 4, labels: [], due: null, deadline: null, duration: null, order: 0, createdAt: at, completedAt: null, uncompletable: false, collapsed: false, assignee: null, ...v }),
  labels: (v) => ({ name: 'label', color: 'sesame', order: 0, favorite: false, ...v }),
  filters: (v) => ({ name: 'Filter', query: 'today', color: 'sea', order: 0, favorite: false, ...v }),
  comments: (v, at = new Date().toISOString()) => ({ taskId: null, projectId: null, body: '', createdAt: at, attachment: null, ...v }),
  reminders: (v) => ({ taskId: '', minutesBefore: null, at: null, urgent: false, ...v }),
  templates: (v) => ({ name: 'Template', csv: '', ...v }),
  settings: (v) => ({ theme: 'system', weekStart: 1, dailyGoal: 5, weeklyGoal: 30, home: 'today', smartDates: true, webhooks: [], hidden: [], ...v }),
}

export function descendants(state: State, id: ID): Task[] {
  const children = Object.values(state.tasks).filter((t) => t.parentId === id)
  return children.flatMap((c) => [c, ...descendants(state, c.id)])
}

export function subProjects(state: State, id: ID): Project[] {
  const children = Object.values(state.projects).filter((p) => p.parentId === id)
  return children.flatMap((c) => [c, ...subProjects(state, c.id)])
}

/** Works out which records a command changes. Unknown targets are a no-op, so replays are safe. */
export function plan(state: State, cmd: Command): Change[] {
  const changes: Change[] = []
  const put = <K extends Kind>(kind: K, value: Entities[K]) => changes.push({ kind, id: value.id, value })
  const drop = (kind: Kind, id: ID) => changes.push({ kind, id, value: null })
  const log = (action: string, title: string, taskId: ID | null, projectId: ID | null) =>
    put('activity', { id: `${cmd.cid}:${changes.length}`, at: cmd.at, actor: cmd.actor ?? 'you', action, title, taskId, projectId })
  const day = today(new Date(cmd.at))

  const removeTask = (t: Task) => {
    drop('tasks', t.id)
    for (const c of Object.values(state.comments)) if (c.taskId === t.id) drop('comments', c.id)
    for (const r of Object.values(state.reminders)) if (r.taskId === t.id) drop('reminders', r.id)
  }

  switch (cmd.type) {
    case 'restore': {
      if (!cmd.changes.some((c) => c.kind === 'projects')) return cmd.changes
      const projects = { ...state.projects }
      for (const change of cmd.changes) {
        if (change.kind !== 'projects') continue
        if (change.value) projects[change.id] = change.value as Project
        else delete projects[change.id]
      }
      const prospective: State = { ...state, projects }
      return cmd.changes.map((change) => {
        if (change.kind !== 'projects' || !change.value) return change
        const project = change.value as Project
        const parentId = safeProjectParent(prospective, change.id, project.parentId)
        if (parentId === project.parentId) return change
        const value = { ...project, parentId }
        projects[change.id] = value
        return { ...change, value }
      })
    }

    case 'add': {
      if (state[cmd.kind][cmd.id]) return []
      const value = (defaults[cmd.kind] as (v: object, at: string) => Entities[EditableKind])({ ...cmd.value, id: cmd.id }, cmd.at)
      if (cmd.kind === 'tasks') {
        const t = value as Task
        // A sub-task always lives where its parent lives.
        const parent = t.parentId ? state.tasks[t.parentId] : undefined
        if (parent) Object.assign(t, { projectId: parent.projectId, sectionId: parent.sectionId })
        if (!state.projects[t.projectId]) t.projectId = INBOX
        t.labels = canonicalTaskLabels(t.labels, state.labels)
        log('added', t.title, t.id, t.projectId)
      }
      if (cmd.kind === 'projects') {
        const p = value as Project
        p.parentId = safeProjectParent(state, p.id, p.parentId)
      }
      if (cmd.kind === 'labels') {
        const label = value as Entities['labels']
        label.name = normalizeLabelName(label.name) || 'label'
        if (findLabelConflict(state.labels, label.name)) return []
      }
      put(cmd.kind, value)
      if (cmd.kind === 'labels') {
        const label = value as Entities['labels']
        const records = { ...state.labels, [label.id]: label }
        for (const t of Object.values(state.tasks)) {
          if (!hasLabelAssignment(t.labels, label.name, records)) continue
          const labels = canonicalTaskLabels(t.labels, records)
          if (labels.length !== t.labels.length || labels.some((x, i) => x !== t.labels[i])) put('tasks', { ...t, labels })
        }
      }
      return changes
    }

    case 'update': {
      const old = state[cmd.kind][cmd.id]
      if (!old) return []
      const next = { ...old, ...cmd.value, id: cmd.id } as Entities[EditableKind]
      if (cmd.kind === 'tasks') {
        const t = next as Task
        const before = old as Task
        if (t.parentId && (t.parentId === t.id || descendants(state, t.id).some((d) => d.id === t.parentId))) return []
        const parent = t.parentId ? state.tasks[t.parentId] : undefined
        if (parent && parent.id !== before.parentId) Object.assign(t, { projectId: parent.projectId, sectionId: parent.sectionId })
        if (t.projectId !== before.projectId || t.sectionId !== before.sectionId) {
          if (parent && (parent.projectId !== t.projectId || parent.sectionId !== t.sectionId)) t.parentId = null
          for (const d of descendants(state, t.id)) put('tasks', { ...d, projectId: t.projectId, sectionId: t.sectionId })
        }
        t.labels = canonicalTaskLabels(t.labels, state.labels)
        const moved = t.projectId !== before.projectId
        const edited = Object.keys(cmd.value).some((k) => !['order', 'collapsed'].includes(k))
        if (edited) log(moved ? 'moved' : 'updated', t.title, t.id, t.projectId)
      }
      if (cmd.kind === 'labels') {
        const label = next as Entities['labels']
        const before = old as Entities['labels']
        const patch = cmd.value as Partial<Entities['labels']>
        if (typeof patch.name === 'string') {
          const name = normalizeLabelName(patch.name)
          if (!name) return []
          if (name !== before.name && hasLabelSyntax(name)) return []
          label.name = name
        }
        if (label.name !== before.name && findLabelConflict(state.labels, label.name, cmd.id)) return []
        const from = before.name
        const to = label.name
        if (from !== to) {
          for (const t of Object.values(state.tasks)) {
            if (!hasLabelAssignment(t.labels, from, state.labels)) continue
            const labels = replaceLabelAssignment(t.labels, from, to, state.labels)
            if (labels.length !== t.labels.length || labels.some((x, i) => x !== t.labels[i])) put('tasks', { ...t, labels })
          }
          for (const f of Object.values(state.filters)) {
            const query = renameLabelInQuery(f.query, from, to, state.labels)
            if (query !== f.query) put('filters', { ...f, query })
          }
        }
      }
      if (cmd.kind === 'projects') {
        const before = old as Project
        if (before.inbox) Object.assign(next, { name: 'Inbox', archived: false, parentId: null })
        else if ((next as Project).parentId !== before.parentId && projectMoveError(state, cmd.id, (next as Project).parentId)) return []
      }
      put(cmd.kind, next)
      return changes
    }

    case 'remove': {
      const old = state[cmd.kind][cmd.id]
      if (!old) return []
      if (cmd.kind === 'tasks') {
        const t = old as Task
        for (const x of [t, ...descendants(state, t.id)]) removeTask(x)
        log('deleted', t.title, t.id, t.projectId)
        return changes
      }
      if (cmd.kind === 'projects') {
        if ((old as Project).inbox) return []
        const ids = new Set([cmd.id, ...subProjects(state, cmd.id).map((p) => p.id)])
        for (const id of ids) drop('projects', id)
        for (const s of Object.values(state.sections)) if (ids.has(s.projectId)) drop('sections', s.id)
        for (const t of Object.values(state.tasks)) if (ids.has(t.projectId)) removeTask(t)
        for (const c of Object.values(state.comments)) if (c.projectId && ids.has(c.projectId)) drop('comments', c.id)
        log('deleted project', (old as Project).name, null, cmd.id)
        return changes
      }
      if (cmd.kind === 'sections') for (const t of Object.values(state.tasks)) if (t.sectionId === cmd.id) removeTask(t)
      if (cmd.kind === 'labels') {
        const name = (old as Entities['labels']).name
        for (const t of Object.values(state.tasks)) {
          if (!hasLabelAssignment(t.labels, name, state.labels)) continue
          put('tasks', { ...t, labels: removeLabelAssignment(t.labels, name, state.labels) })
        }
      }
      drop(cmd.kind, cmd.id)
      return changes
    }

    case 'complete': {
      const t = state.tasks[cmd.id]
      if (!t || t.completedAt || t.uncompletable) return []
      const next = t.due?.repeat && !cmd.forever ? advance(t.due.repeat, t.due.date, day) : null
      log('completed', t.title, t.id, t.projectId)
      if (next) {
        put('tasks', { ...t, due: { ...t.due!, date: next }, deadline: null })
        // Sub-tasks start fresh for the next round.
        for (const d of descendants(state, t.id)) if (d.completedAt) put('tasks', { ...d, completedAt: null })
      } else {
        put('tasks', { ...t, completedAt: cmd.at })
        for (const d of descendants(state, t.id)) if (!d.completedAt) put('tasks', { ...d, completedAt: cmd.at })
      }
      return changes
    }

    case 'reopen': {
      const t = state.tasks[cmd.id]
      if (!t?.completedAt) return []
      // Reopening a sub-task reopens its parents so it stays visible.
      for (let x: Task | undefined = t; x; x = x.parentId ? state.tasks[x.parentId] : undefined) if (x.completedAt) put('tasks', { ...x, completedAt: null })
      log('reopened', t.title, t.id, t.projectId)
      return changes
    }

    case 'skip': {
      const t = state.tasks[cmd.id]
      if (!t?.due?.repeat) return []
      const next = advance(t.due.repeat, t.due.date, day)
      if (!next) return []
      put('tasks', { ...t, due: { ...t.due, date: next } })
      log('skipped', t.title, t.id, t.projectId)
      return changes
    }

    case 'duplicate': {
      const root = state.tasks[cmd.id]
      if (!root || state.tasks[cmd.newId]) return []
      const ids = new Map<ID, ID>([[root.id, cmd.newId]])
      const all = [root, ...descendants(state, root.id)]
      all.forEach((t, i) => i && ids.set(t.id, `${cmd.newId}-${i}`))
      for (const t of all) put('tasks', { ...t, id: ids.get(t.id)!, parentId: (t.parentId && ids.get(t.parentId)) ?? t.parentId, order: t === root ? t.order + 0.5 : t.order, createdAt: cmd.at, completedAt: null })
      log('added', root.title, cmd.newId, root.projectId)
      return changes
    }

    case 'applyTemplate': {
      const template = state.templates[cmd.templateId]
      if (!template || !state.projects[cmd.projectId]) return []
      for (const item of csvToTasks(template.csv, cmd.cid, cmd.projectId, state, cmd.at)) put(item.kind, item.value)
      return changes
    }
  }
}

/** Applies changes without mutating `state`; also returns what would undo them. */
export function applyChanges(state: State, changes: Change[]): { state: State; inverse: Change[] } {
  const next = { ...state }
  const copied = new Set<Kind>()
  const inverse: Change[] = []
  for (const { kind, id, value } of changes) {
    if (!copied.has(kind)) {
      next[kind] = { ...next[kind] } as never
      copied.add(kind)
    }
    const table = next[kind] as Record<ID, unknown>
    inverse.unshift({ kind, id, value: (table[id] as Entities[Kind] | undefined) ?? null })
    if (value) table[id] = value
    else delete table[id]
  }
  return { state: next, inverse }
}

export const run = (state: State, cmd: Command) => {
  const changes = plan(state, cmd)
  return { ...applyChanges(state, changes), changes }
}
