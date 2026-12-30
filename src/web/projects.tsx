// Nested project organisation: paths, parent picker, move/create/rename/archive dialogs and menu.
import { useState, type FormEvent } from 'react'
import { add, nextOrder, update } from '../core/actions.ts'
import {
  isProjectArchived,
  parentPath,
  projectAncestors,
  projectImpact,
  projectMoveChoices,
  projectMoveError,
  projectPath,
  projectTree,
  TOP_LEVEL_LABEL,
  visibleProjects,
  type ProjectChoice,
} from '../core/projects.ts'
import { COLORS, type ID, type State } from '../core/types.ts'
import { dispatch, useStore } from './store.ts'
import { Dialog, go } from './ui.tsx'
import './projects.css'

export interface ProjectMenuActions {
  create: (parentId?: ID | null) => void
  rename: (projectId: ID) => void
  move: (projectId: ID) => void
  archive: (projectId: ID) => void
}

type ProjectDialogState =
  | { kind: 'create'; parentId: ID | null }
  | { kind: 'rename'; projectId: ID }
  | { kind: 'move'; projectId: ID }
  | { kind: 'archive'; projectId: ID }

export function useProjectDialogs() {
  const [dialog, setDialog] = useState<ProjectDialogState | null>(null)
  const actions: ProjectMenuActions = {
    create: (parentId = null) => setDialog({ kind: 'create', parentId }),
    rename: (projectId) => setDialog({ kind: 'rename', projectId }),
    move: (projectId) => setDialog({ kind: 'move', projectId }),
    archive: (projectId) => setDialog({ kind: 'archive', projectId }),
  }
  return {
    actions,
    host: dialog ? <ProjectDialogHost dialog={dialog} onClose={() => setDialog(null)} /> : null,
  }
}

function ProjectDialogHost({ dialog, onClose }: { dialog: ProjectDialogState; onClose: () => void }) {
  if (dialog.kind === 'create') return <CreateProjectDialog initialParentId={dialog.parentId} onClose={onClose} />
  if (dialog.kind === 'rename') return <RenameProjectDialog projectId={dialog.projectId} onClose={onClose} />
  if (dialog.kind === 'move') return <MoveProjectDialog projectId={dialog.projectId} onClose={onClose} />
  return <ArchiveProjectDialog projectId={dialog.projectId} onClose={onClose} />
}

function ParentPicker({ state, projectId, value, onChange, legend }: { state: State; projectId?: ID; value: ID | null; onChange: (id: ID | null) => void; legend: string }) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const choices: ProjectChoice[] = projectId
    ? projectMoveChoices(state, projectId)
    : projectTree(visibleProjects(state)).map(({ project, depth }) => ({
        project,
        depth,
        parentPath: parentPath(state, project.id),
        path: projectPath(state, project.id),
        disabledReason: null,
      }))
  const filtered = choices.filter((c) => !q || c.path.toLowerCase().includes(q) || c.project.name.toLowerCase().includes(q))
  const showTopLevel = !q || TOP_LEVEL_LABEL.toLowerCase().includes(q) || 'no parent'.includes(q)
  const radioName = `project-parent-${projectId ?? 'new'}`
  return (
    <fieldset className="project-picker">
      <legend>{legend}</legend>
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} placeholder="Filter destinations by name or path" aria-label="Filter destinations" />
      <div className="project-choices" role="radiogroup" aria-label={legend}>
        {showTopLevel && (
          <label className={`project-choice ${value === null ? 'selected' : ''}`}>
            <input type="radio" name={radioName} value="" checked={value === null} onChange={() => onChange(null)} aria-label={`${TOP_LEVEL_LABEL}, no parent project`} />
            <span className="project-choice-text">
              <span className="project-choice-name">{TOP_LEVEL_LABEL}</span>
              <small className="project-choice-path">No parent project</small>
            </span>
          </label>
        )}
        {filtered.map(({ project, depth, parentPath: path, path: fullPath, disabledReason }) => (
          <label
            key={project.id}
            className={`project-choice ${value === project.id ? 'selected' : ''} ${disabledReason ? 'disabled' : ''}`}
            style={{ paddingLeft: 8 + depth * 16 }}
            data-project-id={project.id}
            data-project-path={fullPath}
          >
            <input
              type="radio"
              name={radioName}
              value={project.id}
              checked={value === project.id}
              disabled={!!disabledReason}
              onChange={() => onChange(project.id)}
              aria-label={`${project.name}, parent path ${path || TOP_LEVEL_LABEL}${disabledReason ? `, ${disabledReason}` : ''}`}
            />
            <span className="project-choice-text">
              <span className="project-choice-name">{project.icon ? `${project.icon} ` : ''}{project.name}</span>
              <small className="project-choice-path">{path || TOP_LEVEL_LABEL}</small>
              {disabledReason && <small className="project-choice-reason">{disabledReason}</small>}
            </span>
          </label>
        ))}
        {filtered.length === 0 && showTopLevel === false && <p className="project-choice-empty">No matching destinations.</p>}
      </div>
    </fieldset>
  )
}

function CreateProjectDialog({ initialParentId, onClose }: { initialParentId: ID | null; onClose: () => void }) {
  const { state } = useStore()
  const [name, setName] = useState('')
  const [parentId, setParentId] = useState<ID | null>(initialParentId)
  const [error, setError] = useState('')
  const parent = parentId ? state.projects[parentId] : null
  const invalidParent = !!parentId && (!parent || parent.inbox || isProjectArchived(state, parentId))
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return setError('Enter a project name.')
    if (invalidParent) return setError('Choose an available parent project.')
    const cmd = add('projects', {
      name: trimmed,
      parentId,
      color: COLORS[Object.keys(state.projects).length % COLORS.length],
      order: nextOrder(Object.values(state.projects)),
    })
    dispatch(cmd, 'Project added')
    onClose()
    go(`project/${cmd.id}`)
  }
  return (
    <Dialog onClose={onClose}>
      <form className="project-dialog" onSubmit={submit}>
        <h2>New project</h2>
        <p className="project-dialog-path">{parentId && parent ? `Inside ${projectPath(state, parentId)}` : TOP_LEVEL_LABEL}</p>
        <label>
          Project name
          <input autoFocus name="project-name" value={name} onChange={(e) => (setName(e.target.value), setError(''))} placeholder="Project name" />
        </label>
        <ParentPicker state={state} value={parentId} onChange={(id) => (setParentId(id), setError(''))} legend="Parent project" />
        {invalidParent && <p className="project-error" role="alert">Choose an available parent project.</p>}
        {error && <p className="project-error" role="alert">{error}</p>}
        <div className="row">
          <span className="grow" />
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={invalidParent}>Create project</button>
        </div>
      </form>
    </Dialog>
  )
}

function RenameProjectDialog({ projectId, onClose }: { projectId: ID; onClose: () => void }) {
  const { state } = useStore()
  const project = state.projects[projectId]
  const [name, setName] = useState(project?.name ?? '')
  const [error, setError] = useState('')
  if (!project) return null
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return setError('Enter a project name.')
    if (trimmed !== project.name) dispatch(update('projects', projectId, { name: trimmed }), 'Project renamed')
    onClose()
  }
  return (
    <Dialog onClose={onClose}>
      <form className="project-dialog" onSubmit={submit}>
        <h2>Rename project</h2>
        <p className="project-dialog-path">{projectPath(state, projectId)}</p>
        <label>
          Project name
          <input autoFocus name="project-name" value={name} onChange={(e) => (setName(e.target.value), setError(''))} placeholder="Project name" />
        </label>
        {error && <p className="project-error" role="alert">{error}</p>}
        <div className="row">
          <span className="grow" />
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary">Save name</button>
        </div>
      </form>
    </Dialog>
  )
}

function MoveProjectDialog({ projectId, onClose }: { projectId: ID; onClose: () => void }) {
  const { state } = useStore()
  const project = state.projects[projectId]
  const [parentId, setParentId] = useState<ID | null>(project?.parentId ?? null)
  const [error, setError] = useState('')
  if (!project) return null
  const invalid = projectMoveError(state, projectId, parentId)
  const unchanged = parentId === project.parentId
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (invalid) return setError(invalid)
    if (unchanged) return onClose()
    const order = nextOrder(Object.values(state.projects).filter((p) => p.parentId === parentId && p.id !== projectId))
    dispatch(update('projects', projectId, { parentId, order }), 'Project moved')
    onClose()
  }
  return (
    <Dialog onClose={onClose}>
      <form className="project-dialog" onSubmit={submit}>
        <h2>Move project</h2>
        <p className="project-dialog-path">
          <b>{project.icon ? `${project.icon} ` : ''}{project.name}</b> is currently in <span>{parentPath(state, projectId) || TOP_LEVEL_LABEL}</span>
        </p>
        <ParentPicker state={state} projectId={projectId} value={parentId} onChange={(id) => (setParentId(id), setError(''))} legend="Destination parent" />
        {invalid && <p className="project-error" role="alert">{invalid}</p>}
        {!invalid && unchanged && <p className="project-hint">Choose a different parent to move this project.</p>}
        {!invalid && !unchanged && (
          <p className="project-destination-preview">
            New path: <b>{parentId ? `${projectPath(state, parentId)} / ${project.name}` : project.name}</b>
          </p>
        )}
        {error && <p className="project-error" role="alert">{error}</p>}
        <div className="row">
          <span className="grow" />
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={!!invalid || unchanged}>Move project</button>
        </div>
      </form>
    </Dialog>
  )
}

function ArchiveProjectDialog({ projectId, onClose }: { projectId: ID; onClose: () => void }) {
  const { state } = useStore()
  const project = state.projects[projectId]
  if (!project) return null
  const impact = projectImpact(state, projectId)
  const confirm = () => {
    dispatch(update('projects', projectId, { archived: true }), 'Project archived')
    onClose()
  }
  return (
    <Dialog onClose={onClose}>
      <div className="project-dialog archive-dialog" aria-labelledby="archive-project-title">
        <h2 id="archive-project-title">Archive “{project.name}”?</h2>
        <p className="project-dialog-path">{projectPath(state, projectId)}</p>
        <p>Archiving hides this project branch from the sidebar, favourites, search and task views. Every section, task, favourite and sub-project stays attached, and you can restore it at any time.</p>
        <dl className="project-impact">
          <div><dt>Tasks</dt><dd>{impact.tasks} total ({impact.openTasks} open, {impact.completedTasks} completed)</dd></div>
          <div><dt>Sections</dt><dd>{impact.sections}</dd></div>
          <div><dt>Sub-projects</dt><dd>{impact.subProjects}{impact.subProjects ? ` (${impact.childProjects} direct)` : ''}</dd></div>
          <div><dt>Favourites</dt><dd>{impact.favourites}</dd></div>
        </dl>
        <div className="row">
          <span className="grow" />
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="button" className="danger" onClick={confirm}>Archive project</button>
        </div>
      </div>
    </Dialog>
  )
}

export function ProjectBreadcrumb({ state, id }: { state: State; id: ID }) {
  const ancestors = projectAncestors(state, id).filter((p) => !p.inbox)
  if (!ancestors.length) return null
  return (
    <div className="project-breadcrumb" aria-label="Project path">
      <span className="project-breadcrumb-label">Parent path</span>
      {ancestors.map((ancestor, i) => (
        <span key={ancestor.id}>
          {i > 0 && <span className="project-breadcrumb-sep"> / </span>}
          <a href={`#/project/${ancestor.id}`}>{ancestor.icon ? `${ancestor.icon} ` : ''}{ancestor.name}</a>
        </span>
      ))}
    </div>
  )
}

