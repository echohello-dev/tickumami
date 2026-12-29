import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { parseOptions, quickAddCommands } from '../core/actions.ts'
import { addDays, today } from '../core/dates.ts'
import { parseQuickAdd, type Match } from '../core/quickadd.ts'
import { INBOX, type Priority, type Task } from '../core/types.ts'
import {
  activeTokenAt,
  appendPhrase,
  buildSuggestions,
  commitActiveToken,
  contextForCommands,
  deriveDraft,
  firstMatch,
  normalizeContext,
  removeLabelToken,
  removeMatch,
  removeMatchesKind,
  removePhrase,
  replacePhrase,
  type ActiveToken,
  type ComposerBase,
  type Suggestion,
  type SuggestionKind,
} from './composer.ts'
import { dispatch, getState as dispatchedState, useStore } from './store.ts'
import './quickadd.css'

type Recognition = { lang: string; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; start: () => void; stop: () => void }
const Speech = (globalThis as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }).SpeechRecognition ?? (globalThis as { webkitSpeechRecognition?: new () => Recognition }).webkitSpeechRecognition

type PanelKind = 'project' | 'section' | 'labels'

const REPEAT_RULES = ['every day', 'every weekday', 'every week', 'every month', 'every year']
const KNOWN_REMINDERS = [0, 10, 30, 60, 1440]
const dateToken = (date: string, now = today()) => (date === now ? 'today' : date === addDays(now, 1) ? 'tomorrow' : date)
const reminderToken = (minutes: number) => {
  if (minutes === 0) return '!0m'
  if (minutes % 1440 === 0) return `!${minutes / 1440}d`
  if (minutes % 60 === 0) return `!${minutes / 60}h`
  return `!${minutes}m`
}

export function QuickAdd({ context, onDone, autoFocus = true, initial = '' }: { context?: Partial<Task>; onDone?: () => void; autoFocus?: boolean; initial?: string }) {
  const { state, people } = useStore()
  const [text, setText] = useState(initial)
  const [description, setDescription] = useState('')
  const [ignore, setIgnore] = useState<string[]>([])
  const [listening, setListening] = useState<Recognition | null>(null)
  const [base, setBase] = useState<ComposerBase>(() => normalizeContext(context))
  const [caret, setCaret] = useState<number | null>(initial.length)
  const [inputFocused, setInputFocused] = useState(false)
  const [closedSuggest, setClosedSuggest] = useState<string | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const [panel, setPanel] = useState<PanelKind | null>(null)
  const [panelQuery, setPanelQuery] = useState('')
  const [panelActive, setPanelActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelInputRef = useRef<HTMLInputElement>(null)
  const triggerRefs = useRef<Partial<Record<PanelKind, HTMLButtonElement | null>>>({})
  const pendingCaret = useRef<number | null>(null)
  const handleEscapeRef = useRef<() => boolean>(() => false)
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone

  const contextKey = [
    context?.projectId ?? '',
    context?.sectionId ?? '',
    (context?.labels ?? []).join(','),
    context?.due?.date ?? '',
    context?.due?.time ?? '',
    context?.due?.repeat ?? '',
    context?.priority ?? '',
    context?.parentId ?? '',
  ].join('|')
  // Follow a changed starting context (for example moving the floating calendar composer to another day).
  useEffect(() => {
    setBase(normalizeContext(context))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextKey])

  const parsed = parseQuickAdd(text, parseOptions(state, { ignore, people }))
  const draft = deriveDraft(state, parsed, base)

  const token = inputFocused ? activeTokenAt(text, caret) : null
  const tokenSignature = token ? `${token.start}:${token.end}:${text}` : null
  const suggestionKind: SuggestionKind | null = token ? (token.sigil === '#' ? 'project' : token.sigil === '/' ? 'section' : 'label') : null
  const suggestionSet = suggestionKind
    ? buildSuggestions(suggestionKind, state, {
        query: token!.query,
        projectId: draft.project.id,
        projectName: draft.project.name,
        sectionId: draft.section?.id ?? null,
        selectedLabels: draft.labels.map((l) => l.name),
      })
    : null
  const suggestionOptions: Suggestion[] = suggestionSet
    ? [...suggestionSet.existing, ...(suggestionSet.create ? [suggestionSet.create] : [])]
    : []
  const showSuggest = !!(token && tokenSignature !== closedSuggest && suggestionSet && suggestionOptions.length > 0)
  const activeSuggestion = showSuggest ? Math.max(0, Math.min(activeIndex, suggestionOptions.length - 1)) : -1

  const panelKind: SuggestionKind | null = panel === 'labels' ? 'label' : panel
  const panelSuggestions = panelKind
    ? buildSuggestions(panelKind, state, {
        query: panelQuery,
        projectId: draft.project.id,
        projectName: draft.project.name,
        sectionId: draft.section?.id ?? null,
        selectedLabels: draft.labels.map((l) => l.name),
      })
    : null
  const panelChoices: Suggestion[] = panelSuggestions
    ? [
        ...(panel === 'section'
          ? [{ key: 'section:none', kind: 'existing' as const, label: 'No section', insert: '', selected: draft.section === null }]
          : []),
        ...panelSuggestions.existing,
        ...(panelSuggestions.create ? [panelSuggestions.create] : []),
      ]
    : []
  const panelActiveIndex = panelChoices.length ? Math.max(0, Math.min(panelActive, panelChoices.length - 1)) : -1

  useEffect(() => {
    setActiveIndex(0)
  }, [tokenSignature])

  // Move the caret after a committed suggestion once React has rendered the new text.
  useEffect(() => {
    const next = pendingCaret.current
    if (next === null) return
    pendingCaret.current = null
    const el = input.current
    if (!el) return
    const pos = Math.min(next, el.value.length)
    el.focus()
    el.setSelectionRange(pos, pos)
    setCaret(pos)
  }, [text])

  useEffect(() => {
    if (!panel) return
    const frame = requestAnimationFrame(() => panelInputRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [panel])

  useEffect(() => {
    if (!panel) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (panelRef.current?.contains(target)) return
      if (Object.values(triggerRefs.current).some((ref) => ref?.contains(target))) return
      setPanel(null)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [panel])

  // A modal dialog's native Escape closes it unless its cancel event is prevented. Resolve suggestions
  // and panels first, then let the composer cancel through its own callback.
  useEffect(() => {
    const dialog = formRef.current?.closest('dialog')
    if (!dialog) return
    const onCancel = (e: Event) => {
      e.preventDefault()
      if (!handleEscapeRef.current()) onDoneRef.current?.()
    }
    dialog.addEventListener('cancel', onCancel)
    return () => dialog.removeEventListener('cancel', onCancel)
  }, [])

  handleEscapeRef.current = () => {
    if (panel) {
      const closing = panel
      setPanel(null)
      requestAnimationFrame(() => triggerRefs.current[closing]?.focus())
      return true
    }
    if (showSuggest && tokenSignature) {
      setClosedSuggest(tokenSignature)
      return true
    }
    return false
  }

  const create = (lines: string[]) => {
    const saveContext = contextForCommands(base)
    for (const line of lines) {
      const { commands } = quickAddCommands(dispatchedState(), line, { context: saveContext, ignore, people, description: lines.length === 1 ? description : '' })
      dispatch(commands, 'Task added')
    }
    setText('')
    setDescription('')
    setIgnore([])
    setBase(normalizeContext(context))
    setCaret(0)
    setClosedSuggest(null)
    setActiveIndex(0)
    setPanel(null)
    setPanelQuery('')
    pendingCaret.current = null
    setInputFocused(true)
    input.current?.focus()
  }

  const dictate = () => {
    if (listening) return listening.stop()
    const r = new Speech!()
    r.lang = navigator.language
    r.onresult = (e) => {
      setText((t) => `${t} ${Array.from(e.results, (x) => x[0]!.transcript).join(' ')}`.trim())
      setClosedSuggest(null)
    }
    r.onend = () => setListening(null)
    r.start()
    setListening(r)
  }

  const updateBase = (patch: Partial<ComposerBase>) => setBase((prev) => ({ ...prev, ...patch }))

  const acceptSuggestion = (option: Suggestion, active: ActiveToken) => {
    const committed = commitActiveToken(text, active, option.insert)
    pendingCaret.current = committed.caret
    setText(committed.text)
    setClosedSuggest(null)
    setActiveIndex(0)
  }

  const dismissMatch = (phrase: string) => {
    setIgnore((prev) => (prev.some((x) => x.toLowerCase() === phrase.toLowerCase()) ? prev : [...prev, phrase]))
    setClosedSuggest(null)
  }

  const chooseProjectByName = (name: string) => {
    const existing = Object.values(state.projects).find((p) => p.name.toLowerCase() === name.toLowerCase())
    const same = existing ? draft.project.id === existing.id : draft.project.isNew && draft.project.name.toLowerCase() === name.toLowerCase()
    if (same) return
    let next = text
    const projectMatch = firstMatch(parsed, 'project')
    const defaultProjectId = base.projectId ?? INBOX
    if (existing && existing.id === defaultProjectId) {
      next = removeMatch(next, projectMatch)
    } else {
      const value = `#${existing ? existing.name : name}`
      next = projectMatch ? replacePhrase(next, projectMatch.text, value) : appendPhrase(next, value)
    }
    // Changing project drops an inline section token and a starting section from another project.
    next = removeMatchesKind(next, parsed, 'section')
    const newProjectId = existing?.id ?? null
    if (newProjectId !== defaultProjectId) {
      setBase((prev) => ({ ...prev, sectionId: null }))
    }
    setText(next)
    setClosedSuggest(null)
  }

  const chooseSectionByName = (name: string | null) => {
    let next = text
    const sectionMatch = firstMatch(parsed, 'section')
    if (name === null) {
      const same = draft.section === null
      if (same && !base.sectionId) return
      next = removeMatch(next, sectionMatch)
      setBase((prev) => ({ ...prev, sectionId: null }))
    } else {
      const existing = draft.project.id
        ? Object.values(state.sections).find((s) => s.projectId === draft.project.id && s.name.toLowerCase() === name.toLowerCase())
        : undefined
      const same = existing
        ? draft.section?.id === existing.id
        : draft.section?.isNew && draft.section.name.toLowerCase() === name.toLowerCase()
      if (same) return
      const defaultSectionId = base.sectionId ?? null
      const baseProjectId = base.projectId ?? INBOX
      if (existing && existing.id === defaultSectionId && existing.projectId === baseProjectId) {
        next = removeMatch(next, sectionMatch)
      } else {
        const value = `/${existing ? existing.name : name}`
        next = sectionMatch ? replacePhrase(next, sectionMatch.text, value) : appendPhrase(next, value)
      }
    }
    setText(next)
    setClosedSuggest(null)
  }

  const toggleLabel = (name: string, forceAdd = false) => {
    const existingLabel = Object.values(state.labels).find((l) => l.name.toLowerCase() === name.toLowerCase())
    const canonical = existingLabel ? existingLabel.name : name
    const selected = draft.labels.some((l) => l.name.toLowerCase() === canonical.toLowerCase())
    if (selected && !forceAdd) {
      let next = removeLabelToken(text, parsed, canonical)
      if ((base.labels ?? []).some((l) => l.toLowerCase() === canonical.toLowerCase())) {
        setBase((prev) => ({ ...prev, labels: (prev.labels ?? []).filter((l) => l.toLowerCase() !== canonical.toLowerCase()) }))
      }
      setText(next)
    } else if (!selected) {
      let next = text
      // Clicking an existing label after typing part of its name upgrades the partial phrase.
      if (existingLabel) {
        for (const match of parsed.matches) {
          if (match.kind !== 'label') continue
          const raw = match.text.slice(1)
          const rawExists = Object.values(state.labels).some((l) => l.name.toLowerCase() === raw.toLowerCase())
          if (!rawExists && canonical.toLowerCase().startsWith(raw.toLowerCase())) next = removePhrase(next, match.text)
        }
      }
      const hasText = parseQuickAdd(next, parseOptions(state, { ignore, people })).matches.some(
        (m) => m.kind === 'label' && m.text.slice(1).toLowerCase() === canonical.toLowerCase(),
      )
      next = hasText ? next : appendPhrase(next, `@${canonical}`)
      setText(next)
    }
    setClosedSuggest(null)
  }

  const choosePriority = (value: string) => {
    const priority = Number(value) as Priority
    let next = removeMatchesKind(text, parsed, 'priority')
    if (priority < 4) next = appendPhrase(next, `p${priority}`)
    else {
      setBase((prev) => {
        const copy = { ...prev }
        delete copy.priority
        return copy
      })
    }
    setText(next)
    setClosedSuggest(null)
  }

  const chooseDate = (value: string) => {
    let next = text
    const dateMatch = firstMatch(parsed, 'date')
    const hasTimeToken = !!firstMatch(parsed, 'time')
    if (!value) {
      for (const kind of ['date', 'time', 'repeat', 'reminder'] as const) next = removeMatchesKind(next, parsed, kind)
      updateBase({ due: null })
    } else {
      const tokenValue = dateToken(value)
      next = dateMatch ? replacePhrase(next, dateMatch.text, tokenValue) : appendPhrase(next, tokenValue)
      if (base.due?.time && !hasTimeToken) next = appendPhrase(next, base.due.time)
    }
    setText(next)
    setClosedSuggest(null)
  }

  const chooseTime = (value: string) => {
    let next = text
    const timeMatch = firstMatch(parsed, 'time')
    if (!value) {
      next = removeMatch(next, timeMatch)
      if (base.due?.time) setBase((prev) => (prev.due ? { ...prev, due: { ...prev.due, time: null } } : prev))
    } else {
      if (!firstMatch(parsed, 'date') && base.due?.date) next = appendPhrase(next, dateToken(base.due.date))
      next = timeMatch ? replacePhrase(next, timeMatch.text, value) : appendPhrase(next, value)
    }
    setText(next)
    setClosedSuggest(null)
  }

  const chooseRepeat = (rule: string) => {
    let next = text
    const repeatMatch = firstMatch(parsed, 'repeat')
    if (!rule) {
      next = removeMatch(next, repeatMatch)
      if (base.due?.repeat) setBase((prev) => (prev.due ? { ...prev, due: { ...prev.due, repeat: null } } : prev))
    } else {
      if (!firstMatch(parsed, 'date') && base.due?.date) next = appendPhrase(next, dateToken(base.due.date))
      next = repeatMatch ? replacePhrase(next, repeatMatch.text, rule) : appendPhrase(next, rule)
    }
    setText(next)
    setClosedSuggest(null)
  }

  const chooseReminder = (value: string) => {
    let next = removeMatchesKind(text, parsed, 'reminder')
    if (value !== '') next = appendPhrase(next, reminderToken(Number(value)))
    setText(next)
    setClosedSuggest(null)
  }

  const togglePanel = (kind: PanelKind) => {
    if (panel === kind) {
      setPanel(null)
      return
    }
    setPanelQuery('')
    setPanelActive(0)
    setPanel(kind)
  }

  const pickPanelChoice = (choice: Suggestion) => {
    if (!panel) return
    if (panel === 'project') {
      chooseProjectByName(choice.insert)
      setPanel(null)
      requestAnimationFrame(() => triggerRefs.current.project?.focus())
    } else if (panel === 'section') {
      chooseSectionByName(choice.key === 'section:none' ? null : choice.insert)
      setPanel(null)
      requestAnimationFrame(() => triggerRefs.current.section?.focus())
    } else {
      toggleLabel(choice.insert, choice.kind === 'create')
      setPanelQuery('')
      setPanelActive(0)
      requestAnimationFrame(() => panelInputRef.current?.focus())
    }
  }

  const onPanelKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!panelChoices.length) return
      setPanelActive((index) => {
        const current = Math.min(index, panelChoices.length - 1)
        return e.key === 'ArrowDown' ? (current + 1) % panelChoices.length : (current - 1 + panelChoices.length) % panelChoices.length
      })
    } else if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      if (panelActiveIndex >= 0) pickPanelChoice(panelChoices[panelActiveIndex]!)
    }
  }

  const onInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!showSuggest) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!suggestionOptions.length) return
      setActiveIndex((index) => {
        const current = Math.min(index, suggestionOptions.length - 1)
        return e.key === 'ArrowDown' ? (current + 1) % suggestionOptions.length : (current - 1 + suggestionOptions.length) % suggestionOptions.length
      })
    } else if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      const option = suggestionOptions[activeSuggestion]
      if (option && token) acceptSuggestion(option, token)
    }
  }

  const onFormKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== 'Escape') return
    // Inside a modal dialog the native cancel event handles Escape once, including its first press.
    if (formRef.current?.closest('dialog')) return
    e.preventDefault()
    e.stopPropagation()
    if (!handleEscapeRef.current()) onDoneRef.current?.()
  }

  const isNewMatch = (match: Match) => {
    if (match.kind === 'project') {
      return !Object.values(state.projects).some((p) => p.name.toLowerCase() === match.text.slice(1).toLowerCase())
    }
    if (match.kind === 'section') {
      const name = match.text.slice(1).toLowerCase()
      return !draft.project.id || !Object.values(state.sections).some((s) => s.projectId === draft.project.id && s.name.toLowerCase() === name)
    }
    if (match.kind === 'label') {
      const name = match.text.slice(1).toLowerCase()
      return !Object.values(state.labels).some((l) => l.name.toLowerCase() === name)
    }
    return false
  }

  const projectText = draft.project.isNew ? `New: ${draft.project.name}` : draft.project.name
  const sectionText = draft.section ? (draft.section.isNew ? `New: ${draft.section.name}` : draft.section.name) : 'No section'
  const labelsText = draft.labels.length ? draft.labels.map((l) => (l.existing ? l.name : `New: ${l.name}`)).join(', ') : 'None'
  const repeatValue = draft.due?.repeat ?? ''
  const reminderValue = draft.reminderMinutes !== null ? String(draft.reminderMinutes) : draft.due?.time ? '0' : ''

  const trigger = (kind: PanelKind, label: string, value: string, wide = false): ReactNode => (
    <div className={`qa-field${wide ? ' qa-field--wide' : ''}`} data-field={kind}>
      <span className="qa-label">{label}</span>
      <button
        ref={(el) => {
          triggerRefs.current[kind] = el
        }}
        type="button"
        className="qa-trigger"
        aria-label={`${label}: ${value}`}
        aria-haspopup="dialog"
        aria-expanded={panel === kind}
        onClick={() => togglePanel(kind)}
      >
        <span className="qa-value">{value}</span>
        <span className="qa-caret" aria-hidden>▾</span>
      </button>
    </div>
  )

  const suggestionOption = (option: Suggestion, index: number, active: ActiveToken) => (
    <button
      key={option.key}
      id={`qa-suggestion-${index}`}
      type="button"
      role="option"
      tabIndex={-1}
      className="qa-option"
      data-kind={option.kind}
      data-active={activeSuggestion === index ? 'true' : 'false'}
      aria-selected={activeSuggestion === index}
      onMouseDown={(e) => e.preventDefault()}
      onMouseEnter={() => setActiveIndex(index)}
      onClick={() => acceptSuggestion(option, active)}
    >
      <span>{option.label}</span>
      {option.detail && <small className="qa-detail">{option.detail}</small>}
      {option.selected && <span className="qa-check" aria-hidden>✓</span>}
    </button>
  )

  const panelOption = (option: Suggestion) => {
    const index = panelChoices.findIndex((o) => o.key === option.key)
    return (
      <button
        key={option.key}
        type="button"
        role="option"
        tabIndex={-1}
        className="qa-option"
        data-kind={option.kind}
        data-active={panelActiveIndex === index ? 'true' : 'false'}
        aria-selected={panelActiveIndex === index}
        onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={() => setPanelActive(index)}
        onClick={() => pickPanelChoice(option)}
      >
        <span>{option.label}</span>
        {option.detail && <small className="qa-detail">{option.detail}</small>}
        {option.selected && <span className="qa-check" aria-hidden>✓</span>}
      </button>
    )
  }

  return (
    <form
      ref={formRef}
      className="quick-add"
      onSubmit={(e) => {
        e.preventDefault()
        if (parsed.title) create([text])
      }}
      onKeyDown={onFormKeyDown}
    >
      <div className="qa-title-wrap">
        <input
          ref={input}
          autoFocus={autoFocus}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setCaret(e.target.selectionStart ?? e.target.value.length)
            setClosedSuggest(null)
          }}
          onFocus={() => setInputFocused(true)}
          onBlur={() => setInputFocused(false)}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? text.length)}
          onKeyUp={(e) => {
            if (e.key.startsWith('Arrow')) setCaret(e.currentTarget.selectionStart ?? text.length)
          }}
          onKeyDown={onInputKeyDown}
          aria-label="Task"
          aria-autocomplete="list"
          aria-expanded={showSuggest}
          aria-controls={showSuggest ? 'qa-suggestions' : undefined}
          aria-activedescendant={showSuggest ? `qa-suggestion-${activeSuggestion}` : undefined}
          placeholder="Call the bank tomorrow 10am #Home @phone p2"
          onPaste={(e) => {
            const lines = e.clipboardData.getData('text').split('\n').map((l) => l.replace(/^\s*(?:[-*]|\d+\.)\s+/, '').trim()).filter(Boolean)
            if (lines.length > 1 && !text && confirm(`Create ${lines.length} tasks, one per line?`)) (e.preventDefault(), create(lines))
          }}
        />
        {showSuggest && token && suggestionSet && (
          <div id="qa-suggestions" className="qa-suggest" role="listbox" aria-label="Task suggestions">
            {suggestionSet.existing.length > 0 && (
              <div className="qa-group" role="group" aria-label={suggestionSet.existingTitle}>
                <div className="qa-group-heading">{suggestionSet.existingTitle}</div>
                {suggestionSet.existing.map((option) => suggestionOption(option, suggestionOptions.indexOf(option), token))}
              </div>
            )}
            {suggestionSet.create && (
              <div className="qa-group" role="group" aria-label={suggestionSet.createTitle}>
                <div className="qa-group-heading">{suggestionSet.createTitle}</div>
                {suggestionOption(suggestionSet.create, suggestionOptions.indexOf(suggestionSet.create), token)}
              </div>
            )}
          </div>
        )}
      </div>
      <input className="qa-description" value={description} onChange={(e) => setDescription(e.target.value)} aria-label="Description" placeholder="Description" />
      <div className="qa-controls" role="group" aria-label="Task details">
        {trigger('project', 'Project', projectText)}
        {trigger('section', 'Section', sectionText)}
        {trigger('labels', 'Labels', labelsText, true)}
        <div className="qa-field" data-field="priority">
          <span className="qa-label">Priority</span>
          <select className="qa-control" aria-label="Priority" value={String(draft.priority)} onChange={(e) => choosePriority(e.target.value)}>
            <option value="1">Priority 1</option>
            <option value="2">Priority 2</option>
            <option value="3">Priority 3</option>
            <option value="4">No priority</option>
          </select>
        </div>
        <div className="qa-field" data-field="due">
          <span className="qa-label">Due date</span>
          <input className="qa-control" type="date" aria-label="Due date" value={draft.due?.date ?? ''} onChange={(e) => chooseDate(e.target.value)} />
        </div>
        <div className="qa-field" data-field="time">
          <span className="qa-label">Time</span>
          <input className="qa-control" type="time" aria-label="Time" value={draft.due?.time ?? ''} onChange={(e) => chooseTime(e.target.value)} />
        </div>
        <div className="qa-field" data-field="repeat">
          <span className="qa-label">Repeat</span>
          <select className="qa-control" aria-label="Recurrence" value={repeatValue} onChange={(e) => chooseRepeat(e.target.value)}>
            <option value="">No repeat</option>
            {REPEAT_RULES.map((rule) => (
              <option key={rule} value={rule}>{rule.replace(/^./, (c) => c.toUpperCase())}</option>
            ))}
            {repeatValue && !REPEAT_RULES.includes(repeatValue) && <option value={repeatValue}>Custom: {repeatValue}</option>}
          </select>
        </div>
        <div className="qa-field" data-field="reminder">
          <span className="qa-label">Reminder</span>
          <select className="qa-control" aria-label="Reminder" value={reminderValue} onChange={(e) => chooseReminder(e.target.value)}>
            <option value="">No reminder</option>
            <option value="0">At due time</option>
            <option value="10">10 minutes before</option>
            <option value="30">30 minutes before</option>
            <option value="60">1 hour before</option>
            <option value="1440">1 day before</option>
            {draft.reminderMinutes !== null && !KNOWN_REMINDERS.includes(draft.reminderMinutes) && (
              <option value={String(draft.reminderMinutes)}>{draft.reminderMinutes} minutes before</option>
            )}
          </select>
        </div>
      </div>
      {panel && panelSuggestions && (
        <div className="qa-panel" ref={panelRef} role="dialog" aria-label={`Choose ${panel === 'labels' ? 'labels' : panel}`}>
          <input
            ref={panelInputRef}
            className="qa-panel-search"
            value={panelQuery}
            onChange={(e) => {
              setPanelQuery(e.target.value)
              setPanelActive(0)
            }}
            onKeyDown={onPanelKeyDown}
            placeholder={`Search or create ${panel === 'labels' ? 'label' : panel}…`}
            aria-label={`Search or create ${panel === 'labels' ? 'label' : panel}`}
            autoComplete="off"
          />
          <div className="qa-panel-list" role="listbox" aria-label={`${panel === 'labels' ? 'Label' : panel === 'project' ? 'Project' : 'Section'} options`}>
            {(panel === 'section' || panelSuggestions.existing.length > 0) && (
              <div className="qa-group" role="group" aria-label={panelSuggestions.existingTitle}>
                <div className="qa-group-heading">{panelSuggestions.existingTitle}</div>
                {panel === 'section' && panelOption(panelChoices[0]!)}
                {panelSuggestions.existing.map((option) => panelOption(option))}
              </div>
            )}
            {panelSuggestions.create && (
              <div className="qa-group" role="group" aria-label={panelSuggestions.createTitle}>
                <div className="qa-group-heading">{panelSuggestions.createTitle}</div>
                {panelOption(panelSuggestions.create)}
              </div>
            )}
            {panel !== 'section' && !panelSuggestions.existing.length && !panelSuggestions.create && <p className="qa-empty">No matches</p>}
          </div>
        </div>
      )}
      <div className="chips" role="group" aria-label="Recognised details">
        {parsed.matches.map((m, i) => (
          <button
            type="button"
            key={`${m.kind}:${m.text}:${i}`}
            className={`chip ${m.kind}${isNewMatch(m) ? ' new' : ''}`}
            title="Keep as plain text"
            onClick={() => dismissMatch(m.text)}
          >
            {m.kind}: {m.text} ×
          </button>
        ))}
      </div>
      {draft.reminderMinutes !== null && !draft.due?.time && <p className="qa-note">A reminder needs a due time to notify.</p>}
      <div className="row">
        {Speech && <button type="button" className="ghost" onClick={dictate}>{listening ? 'Stop' : 'Dictate'}</button>}
        <span className="grow" />
        {onDone && <button type="button" onClick={onDone}>Cancel</button>}
        <button className="primary" disabled={!parsed.title}>Add task</button>
      </div>
    </form>
  )
}
