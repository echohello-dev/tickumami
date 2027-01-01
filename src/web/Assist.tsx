import { useEffect, useId, useRef, useState } from 'react'
import {
  ASSIST_MAX_INPUT,
  assistPreviewToCommands,
  normalizeAssistItems,
  normalizeAssistResult,
  type AssistAction,
  type AssistItem,
} from '../core/assist.ts'
import { today } from '../core/dates.ts'
import type { ID, Priority, Task } from '../core/types.ts'
import { dispatch, getState, useStore } from './store.ts'
import { Dialog } from './ui.tsx'
import './assist.css'

type Recognition = {
  lang: string
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void
  onerror: () => void
  onend: () => void
  start: () => void
  stop: () => void
}
type SpeechCtor = new () => Recognition

const speechCtor = (): SpeechCtor | null => {
  const scope = globalThis as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor }
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null
}

interface EditableItem {
  key: number
  title: string
  description: string
  dueDate: string
  dueTime: string
  priority: Priority
  labels: string
}

const editable = (item: AssistItem, key: number): EditableItem => ({
  key,
  title: item.title,
  description: item.description,
  dueDate: item.dueDate ?? '',
  dueTime: item.dueTime ?? '',
  priority: item.priority,
  labels: item.labels.join(', '),
})

const splitLabels = (text: string) =>
  text
    .split(',')
    .map((label) => label.trim().replace(/^@/, ''))
    .filter(Boolean)

type Status = 'checking' | 'ready' | 'unconfigured' | 'error'

export interface AssistProps {
  /** Where new tasks should live; defaults to Inbox. */
  context?: Partial<Task>
  initialMode?: AssistAction
  /** Optional starting text, for example handed over from the Quick Add composer. */
  initialText?: string
  /** When opened from an existing task, new subtasks are attached to it. */
  subtaskParent?: { id: ID; title: string }
  onClose: () => void
}

export function Assist({ context, initialMode = 'capture', initialText = '', subtaskParent, onClose }: AssistProps) {
  const [status, setStatus] = useState<Status>('checking')
  const [retryKey, setRetryKey] = useState(0)
  const [mode, setMode] = useState<AssistAction>(subtaskParent ? 'subtasks' : initialMode)
  const [text, setText] = useState(() => initialText.slice(0, ASSIST_MAX_INPUT))
  const [listening, setListening] = useState<Recognition | null>(null)
  const [dictationError, setDictationError] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<EditableItem[] | null>(null)
  const [parentTitle, setParentTitle] = useState('')
  const textRef = useRef<HTMLTextAreaElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const nextKey = useRef(0)
  const alive = useRef(true)
  const speech = speechCtor()
  const hintId = useId()
  const dictationNoteId = useId()
  const hasPreview = preview !== null

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      abortRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setStatus('checking')
    setError('')
    void (async () => {
      try {
        const res = await fetch('/api/assist/status', { signal: controller.signal })
        if (!active) return
        if (res.status === 401) {
          setStatus('error')
          setError('Sign in to use AI assist.')
          return
        }
        if (!res.ok) throw new Error('status')
        const data = (await res.json()) as { enabled?: unknown }
        if (!active) return
        setStatus(data.enabled === true ? 'ready' : 'unconfigured')
      } catch {
        if (!active || controller.signal.aborted) return
        setStatus('error')
        setError("Couldn't check whether AI assist is available. Check your connection and try again.")
      }
    })()
    return () => {
      active = false
      controller.abort()
    }
  }, [retryKey])

  useEffect(() => {
    if (status !== 'ready') return
    const frame = requestAnimationFrame(() => (hasPreview ? headingRef.current?.focus() : textRef.current?.focus()))
    return () => cancelAnimationFrame(frame)
  }, [status, hasPreview])

  const stopWaiting = () => {
    const controller = abortRef.current
    abortRef.current = null
    controller?.abort()
    setLoading(false)
  }

  const dictate = () => {
    if (listening) {
      listening.stop()
      return
    }
    const RecognitionCtor = speechCtor()
    if (!RecognitionCtor) return
    setDictationError('')
    let recognition: Recognition
    try {
      recognition = new RecognitionCtor()
    } catch {
      setDictationError("Dictation couldn't start in this browser.")
      return
    }
    recognition.lang = navigator.language || 'en'
    recognition.onresult = (e) => {
      const transcript = Array.from(e.results, (r) => r[0]?.transcript ?? '').join(' ').trim()
      if (!transcript) return
      setText((prev) => `${prev}${prev && !/\s$/.test(prev) ? ' ' : ''}${transcript}`.slice(0, ASSIST_MAX_INPUT))
    }
    recognition.onerror = () => {
      setDictationError("Dictation couldn't be heard. You can type instead.")
      setListening(null)
    }
    recognition.onend = () => setListening(null)
    try {
      recognition.start()
      setListening(recognition)
    } catch {
      setDictationError("Dictation couldn't start in this browser.")
      setListening(null)
    }
  }

  const requestPreview = async () => {
    const trimmed = text.trim()
    if (!trimmed || loading) return
    setError('')
    setDictationError('')
    const controller = new AbortController()
    abortRef.current = controller
    setLoading(true)
    try {
      const res = await fetch('/api/assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: mode, text: trimmed, today: today() }),
        signal: controller.signal,
      })
      if (controller.signal.aborted || !alive.current) return
      if (res.status === 503) return setError("AI assistance isn't configured on this server.")
      if (res.status === 401) return setError('Sign in to use AI assist.')
      if (res.status === 504) return setError('The model took too long to answer. Try again or shorten your wording.')
      if (res.status === 413) return setError('That text is too long for Assist. Shorten it and try again.')
      if (res.status === 400) return setError('That request was not accepted. Check the text and try again.')
      if (!res.ok) return setError("The model couldn't be reached or returned an invalid answer. Try again.")
      const data = normalizeAssistResult(await res.json())
      if (controller.signal.aborted || !alive.current) return
      setPreview(data.items.map((item) => editable(item, nextKey.current++)))
      setParentTitle(mode === 'subtasks' ? (subtaskParent?.title ?? trimmed.split(/\r?\n/)[0]!.trim().slice(0, 200)) : '')
    } catch {
      if (controller.signal.aborted || !alive.current) return
      setError("Couldn't reach the server. Check your connection and try again.")
    } finally {
      if (alive.current && abortRef.current === controller) {
        abortRef.current = null
        setLoading(false)
      }
    }
  }

  const updateItem = (key: number, patch: Partial<EditableItem>) =>
    setPreview((items) => items?.map((item) => (item.key === key ? { ...item, ...patch } : item)) ?? null)

  const removeItem = (key: number) => setPreview((items) => items?.filter((item) => item.key !== key) ?? null)

  const addItem = () =>
    setPreview((items) => [
      ...(items ?? []),
      { key: nextKey.current++, title: '', description: '', dueDate: '', dueTime: '', priority: 4, labels: '' },
    ])

  const confirm = () => {
    if (!preview) return
    setError('')
    try {
      const items: AssistItem[] = preview.map((item) => ({
        title: item.title.trim(),
        description: item.description.trim(),
        dueDate: item.dueDate || null,
        dueTime: item.dueDate && item.dueTime ? item.dueTime : null,
        priority: item.priority,
        labels: splitLabels(item.labels),
      }))
      const clean = normalizeAssistItems(items)
      const { commands } = assistPreviewToCommands(getState(), mode, clean, {
        context,
        parentTitle,
        parentTaskId: subtaskParent?.id,
      })
      if (!commands.length) return setError('Nothing to add. Add a task first.')
      const count = clean.length
      const label =
        mode === 'capture'
          ? `${count} task${count === 1 ? '' : 's'} added`
          : `${count} subtask${count === 1 ? '' : 's'} added`
      dispatch(commands, label)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Check the details and try again.')
    }
  }

  const backToEdit = () => {
    setError('')
    setPreview(null)
    requestAnimationFrame(() => textRef.current?.focus())
  }

  const noun = mode === 'capture' ? 'Task' : 'Subtask'
  const lower = noun.toLowerCase()

  return (
    <div className="assist" aria-busy={status === 'checking' || loading}>
      <h2 className="assist-title" tabIndex={-1} ref={headingRef}>
        AI assist
      </h2>

      {status === 'checking' && (
        <p className="assist-note" role="status">
          Checking whether AI assist is available…
        </p>
      )}

      {status === 'unconfigured' && (
        <div className="assist-fallback">
          <p>
            <strong>AI assist is off.</strong>
          </p>
          <p className="assist-note">
            This server isn't configured with a model endpoint, so nothing was sent anywhere. You can still add tasks with
            Quick Add.
          </p>
          <div className="assist-actions">
            <span className="grow" />
            <button type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      )}

      {status === 'error' && (
        <div className="assist-fallback">
          <p className="assist-error" role="alert">
            {error || "Couldn't check whether AI assist is available."}
          </p>
          <div className="assist-actions">
            <button type="button" onClick={() => setRetryKey((n) => n + 1)}>
              Try again
            </button>
            <span className="grow" />
            <button type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      )}

      {status === 'ready' && !preview && (
        <form
          className="assist-form"
          onSubmit={(e) => {
            e.preventDefault()
            void requestPreview()
          }}
        >
          <fieldset className="assist-modes">
            <legend>What should Assist do?</legend>
            <label className="inline">
              <input
                type="radio"
                name="assist-mode"
                value="capture"
                checked={mode === 'capture'}
                disabled={loading}
                onChange={() => setMode('capture')}
              />{' '}
              Capture several tasks
            </label>
            <label className="inline">
              <input
                type="radio"
                name="assist-mode"
                value="subtasks"
                checked={mode === 'subtasks'}
                disabled={loading}
                onChange={() => setMode('subtasks')}
              />{' '}
              Break a task into subtasks
            </label>
          </fieldset>
          <label className="assist-input">
            <span>{mode === 'capture' ? 'Tasks to capture' : 'Task to break into subtasks'}</span>
            <textarea
              ref={textRef}
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, ASSIST_MAX_INPUT))}
              rows={4}
              maxLength={ASSIST_MAX_INPUT}
              disabled={loading}
              required
              placeholder={mode === 'capture' ? 'Call the bank tomorrow 10am\nBuy milk @home p2' : 'Plan the launch'}
              aria-describedby={hintId}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault()
                  void requestPreview()
                }
              }}
            />
          </label>
          <p id={hintId} className="assist-note">
            {mode === 'capture'
              ? 'One task per line, or a short note; Assist suggests separate tasks.'
              : 'Assist suggests subtasks for this task.'}{' '}
            Only the text above and today's date are sent to this server's configured model.
          </p>
          <div className="assist-dictation">
            <button
              type="button"
              className="ghost"
              onClick={dictate}
              disabled={!speech || loading}
              aria-pressed={!!listening}
              aria-describedby={!speech ? dictationNoteId : undefined}
            >
              {listening ? 'Stop dictation' : 'Dictate'}
            </button>
            {!speech && (
              <span id={dictationNoteId} className="assist-note">
                Dictation isn't available in this browser.
              </span>
            )}
            {dictationError && (
              <span className="assist-error" role="alert">
                {dictationError}
              </span>
            )}
          </div>
          {error && (
            <p className="assist-error" role="alert">
              {error}
            </p>
          )}
          <div className="assist-actions">
            <span className="grow" />
            {loading && (
              <>
                <span className="assist-note" role="status">
                  Asking the model…
                </span>
                <button type="button" onClick={stopWaiting}>
                  Stop waiting
                </button>
              </>
            )}
            <button type="button" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={loading || !text.trim()}>
              {loading ? 'Waiting…' : 'Generate preview'}
            </button>
          </div>
        </form>
      )}

      {status === 'ready' && preview && (
        <div className="assist-review">
          <p className="assist-note">Nothing is added until you confirm. Edit or remove anything first.</p>
          {mode === 'subtasks' && !subtaskParent && (
            <label className="assist-input">
              <span>Parent task</span>
              <input
                value={parentTitle}
                onChange={(e) => setParentTitle(e.target.value.slice(0, 200))}
                maxLength={200}
                aria-label="Parent task title"
              />
            </label>
          )}
          {mode === 'subtasks' && subtaskParent && (
            <p className="assist-note">
              New subtasks for <strong>{subtaskParent.title}</strong>.
            </p>
          )}
          <ol className="assist-preview">
            {preview.map((item, index) => (
              <li key={item.key} className="assist-item">
                <div className="assist-item-head">
                  <span className="assist-item-label">
                    {noun} {index + 1}
                  </span>
                  <button
                    type="button"
                    className="ghost danger"
                    onClick={() => removeItem(item.key)}
                    aria-label={`Remove ${lower} ${index + 1}`}
                  >
                    Remove
                  </button>
                </div>
                <label className="assist-field assist-field--wide">
                  <span>Title</span>
                  <input
                    value={item.title}
                    onChange={(e) => updateItem(item.key, { title: e.target.value.slice(0, 200) })}
                    maxLength={200}
                    aria-label={`${noun} ${index + 1} title`}
                  />
                </label>
                <div className="assist-grid">
                  <label className="assist-field">
                    <span>Due date</span>
                    <input
                      type="date"
                      value={item.dueDate}
                      onChange={(e) =>
                        updateItem(item.key, {
                          dueDate: e.target.value,
                          ...(e.target.value ? {} : { dueTime: '' }),
                        })
                      }
                      aria-label={`${noun} ${index + 1} due date`}
                    />
                  </label>
                  <label className="assist-field">
                    <span>Time</span>
                    <input
                      type="time"
                      value={item.dueTime}
                      onChange={(e) => updateItem(item.key, { dueTime: e.target.value })}
                      disabled={!item.dueDate}
                      aria-label={`${noun} ${index + 1} time`}
                    />
                  </label>
                  <label className="assist-field">
                    <span>Priority</span>
                    <select
                      value={String(item.priority)}
                      onChange={(e) => updateItem(item.key, { priority: Number(e.target.value) as Priority })}
                      aria-label={`${noun} ${index + 1} priority`}
                    >
                      {([1, 2, 3, 4] as Priority[]).map((priority) => (
                        <option key={priority} value={priority}>
                          {priority === 4 ? 'No priority' : `Priority ${priority}`}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="assist-field assist-field--wide">
                    <span>Labels (comma separated)</span>
                    <input
                      value={item.labels}
                      onChange={(e) => updateItem(item.key, { labels: e.target.value })}
                      placeholder="home, phone"
                      aria-label={`${noun} ${index + 1} labels`}
                    />
                  </label>
                  <label className="assist-field assist-field--wide">
                    <span>Description</span>
                    <input
                      value={item.description}
                      onChange={(e) => updateItem(item.key, { description: e.target.value.slice(0, 500) })}
                      maxLength={500}
                      aria-label={`${noun} ${index + 1} description`}
                    />
                  </label>
                </div>
              </li>
            ))}
          </ol>
          <button type="button" className="ghost" onClick={addItem}>
            + Add {lower}
          </button>
          {error && (
            <p className="assist-error" role="alert">
              {error}
            </p>
          )}
          <div className="assist-actions">
            <button type="button" onClick={backToEdit}>
              Back to edit
            </button>
            <span className="grow" />
            <button type="button" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="primary" disabled={preview.length === 0} onClick={confirm}>
              Create {preview.length} {preview.length === 1 ? lower : `${lower}s`}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/** Floating entry point for the web app; opens Assist in the app's standard dialog. */
export function AssistLauncher() {
  const { locked } = useStore()
  const [open, setOpen] = useState(false)
  if (locked) return null
  return (
    <>
      <button
        type="button"
        className="assist-launcher"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        AI assist
      </button>
      {open && (
        <Dialog onClose={() => setOpen(false)}>
          <Assist onClose={() => setOpen(false)} />
        </Dialog>
      )}
    </>
  )
}
