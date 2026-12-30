// Label management: names, colours, favourites, counts and safe removal.
import { useState } from 'react'
import { add, nextOrder, remove, update } from '../core/actions.ts'
import { labelFilters, labelNameError, labelTasks, normalizeLabelName, openTaskCount } from '../core/labels.ts'
import { COLORS, type ID, type Label } from '../core/types.ts'
import { dispatch, useStore } from './store.ts'
import { ColorPicker, Dialog, go, Menu } from './ui.tsx'
import './labels.css'

interface Editor {
  id: ID | null
  name: string
  color: string
  favorite: boolean
  originalName: string
  originalColor: string
  originalFavorite: boolean
  error: string
}

export function LabelManager() {
  const { state } = useStore()
  const labels = Object.values(state.labels).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
  const [editor, setEditor] = useState<Editor | null>(null)
  const [removingId, setRemovingId] = useState<ID | null>(null)

  const openEditor = (label?: Label) => {
    const color = COLORS[labels.length % COLORS.length]!
    setEditor(
      label
        ? { id: label.id, name: label.name, color: label.color, favorite: label.favorite, originalName: label.name, originalColor: label.color, originalFavorite: label.favorite, error: '' }
        : { id: null, name: '', color, favorite: false, originalName: '', originalColor: color, originalFavorite: false, error: '' },
    )
  }

  const saveEditor = () => {
    if (!editor) return
    const name = normalizeLabelName(editor.name)
    const nameChanged = !editor.id || name !== normalizeLabelName(editor.originalName)
    if (nameChanged) {
      const error = labelNameError(state.labels, editor.name, editor.id ?? undefined)
      if (error) {
        setEditor({ ...editor, error })
        return
      }
    }
    if (editor.id) {
      const current = state.labels[editor.id]
      if (!current) {
        setEditor(null)
        return
      }
      const patch: Partial<Label> = {}
      if (name !== normalizeLabelName(editor.originalName)) patch.name = name
      if (editor.color !== editor.originalColor) patch.color = editor.color
      if (editor.favorite !== editor.originalFavorite) patch.favorite = editor.favorite
      if (Object.keys(patch).length) {
        const renamed = typeof patch.name === 'string' && patch.name !== current.name
        dispatch(update('labels', editor.id, patch), renamed ? 'Label renamed' : 'Label updated')
      }
    } else {
      dispatch(add('labels', { name, color: editor.color, favorite: editor.favorite, order: nextOrder(Object.values(state.labels)) }), 'Label added')
    }
    setEditor(null)
  }

  const removing = removingId ? state.labels[removingId] : undefined
  const affectedTasks = removing ? labelTasks(state, removing.name) : []
  const affectedFilters = removing ? labelFilters(state, removing.name) : []

  const confirmRemove = () => {
    if (!removing) return
    dispatch(remove('labels', removing.id), 'Label removed')
    setRemovingId(null)
  }

  return (
    <>
      <div className="row">
        <h2>Labels</h2>
        <span className="grow" />
        <button type="button" onClick={() => openEditor()}>+ Label</button>
      </div>
      {labels.length === 0 && <p className="empty">No labels yet.</p>}
      <ul className="plain label-list">
        {labels.map((label) => {
          const count = openTaskCount(state, label.name)
          return (
            <li key={label.id} className="row label-row" data-label-id={label.id} data-label-name={label.name}>
              <button type="button" className="ghost grow left label-link" onClick={() => go(`label/${encodeURIComponent(label.name)}`)}>
                <span className={`dot c-${label.color}`} aria-hidden="true" />
                <span className="label-name">{label.name}</span>
              </button>
              <span className="label-count" aria-label={`${count} open tasks`}>{count} open</span>
              <button
                type="button"
                className="ghost label-star"
                aria-label={label.favorite ? `Remove ${label.name} from favourites` : `Add ${label.name} to favourites`}
                aria-pressed={label.favorite}
                title={label.favorite ? 'Favourite' : 'Not favourite'}
                onClick={() => dispatch(update('labels', label.id, { favorite: !label.favorite }), label.favorite ? 'Removed from favourites' : 'Added to favourites')}
              >
                {label.favorite ? '★' : '☆'}
              </button>
              <ColorPicker value={label.color} onChange={(color) => dispatch(update('labels', label.id, { color }), 'Label colour changed')} />
              <Menu
                label={`${label.name} actions`}
                items={[
                  { label: 'Edit label', run: () => openEditor(label) },
                  { label: 'Remove label', danger: true, run: () => setRemovingId(label.id) },
                ]}
              />
            </li>
          )
        })}
      </ul>

      {editor && (
        <Dialog onClose={() => setEditor(null)}>
          <form className="label-editor" onSubmit={(e) => (e.preventDefault(), saveEditor())}>
            <h2>{editor.id ? 'Edit label' : 'New label'}</h2>
            <label>
              Label name
              <input
                name="label-name"
                aria-label="Label name"
                autoFocus
                value={editor.name}
                onChange={(e) => setEditor({ ...editor, name: e.target.value, error: '' })}
              />
            </label>
            {editor.error && <p className="label-error" role="alert">{editor.error}</p>}
            <div className="label-color-row">
              <span>Colour</span>
              <ColorPicker value={editor.color} onChange={(color) => setEditor({ ...editor, color })} />
            </div>
            <label className="inline">
              <input type="checkbox" checked={editor.favorite} onChange={(e) => setEditor({ ...editor, favorite: e.target.checked })} /> Favourite
            </label>
            <div className="row">
              <span className="grow" />
              <button type="button" onClick={() => setEditor(null)}>Cancel</button>
              <button type="submit" className="primary">{editor.id ? 'Save label' : 'Create label'}</button>
            </div>
          </form>
        </Dialog>
      )}

      {removing && (
        <Dialog onClose={() => setRemovingId(null)}>
          <div className="label-remove">
            <h2>Remove label "{removing.name}"?</h2>
            <p className="label-remove-summary">
              Tasks keep their place and are never deleted. Removal strips this label from {affectedTasks.length} task{affectedTasks.length === 1 ? '' : 's'} and affects {affectedFilters.length} saved filter{affectedFilters.length === 1 ? '' : 's'}.
            </p>
            <h3>Affected tasks ({affectedTasks.length})</h3>
            {affectedTasks.length === 0 ? (
              <p className="empty">No tasks use this label.</p>
            ) : (
              <ul className="plain label-remove-tasks">
                {affectedTasks.map((task) => (
                  <li key={task.id} data-task-title={task.title}>
                    <span>{task.title}</span>
                    <small>{task.completedAt ? 'Completed' : 'Open'}</small>
                  </li>
                ))}
              </ul>
            )}
            <h3>Affected saved filters ({affectedFilters.length})</h3>
            {affectedFilters.length === 0 ? (
              <p className="empty">No saved filters use this label.</p>
            ) : (
              <ul className="plain label-remove-filters">
                {affectedFilters.map((filter) => (
                  <li key={filter.id}>
                    <span>{filter.name}</span>
                    <code>{filter.query}</code>
                  </li>
                ))}
              </ul>
            )}
            <div className="row">
              <span className="grow" />
              <button type="button" onClick={() => setRemovingId(null)}>Cancel</button>
              <button type="button" className="danger" onClick={confirmRemove}>Remove label</button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  )
}
