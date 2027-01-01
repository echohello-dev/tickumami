import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { parseOptions, quickAddCommands } from '../core/actions.ts'
import { addDays, today } from '../core/dates.ts'
import { isProjectArchived, taskProjectDestinations } from '../core/projects.ts'
import { parseQuickAdd, type Match, type Parsed } from '../core/quickadd.ts'
import { INBOX, type ID, type Priority, type Task } from '../core/types.ts'
import {
  activeTokenAt,
  appendPhrase,
  buildSuggestions,
  commitActiveToken,
  contextForCommands,
  dateDue,
  draftForCommands,
  firstMatch,
  hasPhrase,
  initialFields,
  normalizeContext,
  removeLabelToken,
  removeMatch,
  removeMatchesKind,
  removePhrase,
  repeatDue,
  replacePhrase,
  syncFieldsFromParsed,
  timeDue,
  type ActiveToken,
  type ComposerBase,
  type ComposerFields,
  type Suggestion,
  type SuggestionKind,
} from './composer.ts'
import { dispatch, getState as dispatchedState, useStore } from './store.ts'
import './quickadd.css'

type Recognition = { lang: string; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onerror?: () => void; onend: () => void; start: () => void; stop: () => void }
const Speech = (globalThis as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }).SpeechRecognition ?? (globalThis as { webkitSpeechRecognition?: new () => Recognition }).webkitSpeechRecognition

type PanelKind = 'project' | 'section' | 'labels'
interface ProjectSelection { id: ID | null; name: string; isNew: boolean }
interface SectionSelection { id: ID | null; name: string; isNew: boolean }

/** Snapshot handed to an opt-in AI entry; nothing is sent anywhere unless the caller supplies it. */
export interface QuickAddAISnapshot {
  text: string
  description: string
  parsed: Parsed
  fields: ComposerFields
}
export interface QuickAddAIAction {
  label: string
  title?: string
  disabled?: boolean
  run: (snapshot: QuickAddAISnapshot) => void | Promise<void>
}

const REPEAT_RULES = ['every day', 'every weekday', 'every week', 'every month', 'every year']
const KNOWN_REMINDERS = [0, 10, 30, 60, 1440]
const dateToken = (date: string, now = today()) => (date === now ? 'today' : date === addDays(now, 1) ? 'tomorrow' : date)
const reminderToken = (minutes: number) => {
  if (minutes === 0) return '!0m'
  if (minutes % 1440 === 0) return `!${minutes / 1440}d`
  if (minutes % 60 === 0) return `!${minutes / 60}h`
  return `!${minutes}m`
}
const tidy = (s: string) => s.replace(/[ \t]{2,}/g, ' ').replace(/^ +| +$/g, '')

export function QuickAdd({ context, onDone, autoFocus = true, initial = '', aiAction, aiSlot }: {
  context?: Partial<Task>
  onDone?: () => void
  autoFocus?: boolean
  initial?: string
  aiAction?: QuickAddAIAction
  aiSlot?: ReactNode
}) {
  const { state, people } = useStore()
  // Drop archived starting context so a hidden branch never prefills a new task.
  const safeContext = (source?: Partial<Task>): ComposerBase => {
    const next = normalizeContext(source)
    if (next.projectId && state.projects[next.projectId] && isProjectArchived(state, next.projectId)) {
      delete next.projectId
      delete next.sectionId
      delete next.parentId
    }
    if (next.sectionId) {
      const section = state.sections[next.sectionId]
      if (!section || (state.projects[section.projectId] && isProjectArchived(state, section.projectId))) delete next.sectionId
    }
    if (next.parentId) {
      const parent = state.tasks[next.parentId]
      if (parent && state.projects[parent.projectId] && isProjectArchived(state, parent.projectId)) delete next.parentId
    }
    return next
  }
  const [text, setText] = useState(initial)
  const [description, setDescription] = useState('')
  const [ignore, setIgnore] = useState<string[]>([])
  const [listening, setListening] = useState<Recognition | null>(null)
  const [speechNote, setSpeechNote] = useState('')
  const [base, setBase] = useState<ComposerBase>(() => safeContext(context))
  const [fields, setFields] = useState<ComposerFields>(() => initialFields(state, parseQuickAdd(initial, parseOptions(state, { people })), safeContext(context)))
  const [caret, setCaret] = useState<number | null>(initial.length)
  const [inputFocused, setInputFocused] = useState(false)
  const [closedSuggest, setClosedSuggest] = useState<string | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const [panel, setPanel] = useState<PanelKind | null>(null)
  const [panelQuery, setPanelQuery] = useState('')
  const [panelActive, setPanelActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const suggestRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelInputRef = useRef<HTMLInputElement>(null)
  const triggerRefs = useRef<Partial<Record<PanelKind, HTMLButtonElement | null>>>({})
  const pendingCaret = useRef<number | null>(null)
  const handleEscapeRef = useRef<() => boolean>(() => false)
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone
  const listeningRef = useRef<Recognition | null>(null)
  listeningRef.current = listening
  const latest = useRef({ text, ignore, state, people, base })
  latest.current = { text, ignore, state, people, base }

  const smartDates = state.settings.settings?.smartDates !== false
  const findProjectByName = (name: string) => taskProjectDestinations(state).find((p) => p.name.toLowerCase() === name.toLowerCase())
  const findSectionByName = (name: string) => Object.values(state.sections).find((s) => s.projectId === fields.project.id && s.name.toLowerCase() === name.toLowerCase())
  const findLabelByName = (name: string) => Object.values(state.labels).find((l) => l.name.toLowerCase() === name.toLowerCase())
  const defaultSection = (projectId: ID | null): ComposerFields['section'] => {
    if (!projectId || !base.sectionId) return null
    const section = state.sections[base.sectionId]
    return section && section.projectId === projectId ? { id: section.id, name: section.name, isNew: false } : null
  }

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
    const nextBase = safeContext(context)
    setBase(nextBase)
    setFields(initialFields(state, parseQuickAdd(text, parseOptions(state, { ignore, people })), nextBase))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextKey])

  const parsed = parseQuickAdd(text, parseOptions(state, { ignore, people }))

  const token = inputFocused ? activeTokenAt(text, caret) : null
  const tokenSignature = token ? `${token.start}:${token.end}:${text}` : null
  const suggestionKind: SuggestionKind | null = token ? (token.sigil === '#' ? 'project' : token.sigil === '/' ? 'section' : 'label') : null
  const suggestionSet = suggestionKind
    ? buildSuggestions(suggestionKind, state, {
        query: token!.query,
        projectId: fields.project.id,
        projectName: fields.project.name,
        sectionId: fields.section?.id ?? null,
        selectedLabels: fields.labels,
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
        projectId: fields.project.id,
        projectName: fields.project.name,
        sectionId: fields.section?.id ?? null,
        selectedLabels: fields.labels,
      })
    : null
  const panelChoices: Suggestion[] = panelSuggestions
    ? [
        ...(panel === 'section'
          ? [{ key: 'section:none', kind: 'existing' as const, label: 'No section', insert: '', selected: fields.section === null }]
          : []),
        ...panelSuggestions.existing,
        ...(panelSuggestions.create ? [panelSuggestions.create] : []),
      ]
    : []
  const panelActiveIndex = panelChoices.length ? Math.max(0, Math.min(panelActive, panelChoices.length - 1)) : -1

  useEffect(() => {
    setActiveIndex(0)
  }, [tokenSignature])

  // Keep the highlighted suggestion in view when arrowing through a long list.
  useEffect(() => {
    if (!showSuggest) return
    const active = suggestRef.current?.querySelector<HTMLElement>('[data-active="true"]')
    active?.scrollIntoView?.({ block: 'nearest' })
  }, [showSuggest, activeSuggestion])

  useEffect(() => () => {
    listeningRef.current?.stop()
  }, [])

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
      if (!handleEscapeRef.current()) {
        const dialogEl = formRef.current?.closest('dialog')
        if (onDoneRef.current) onDoneRef.current()
        else dialogEl?.close()
      }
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

  const updateBase = (patch: Partial<ComposerBase>) => setBase((prev) => ({ ...prev, ...patch }))

  const phraseIgnored = (phrase: string) => ignore.some((x) => x.toLowerCase() === phrase.toLowerCase())
  /**
   * A dismissed phrase stays in the title as plain text. When a control selects the same
   * value, keep that literal and let the structured field carry the selection; if the old
   * ignored literal was deleted manually, drop the stale ignore so a fresh token parses.
   */
  const tokenSuppressedByIgnored = (phrase: string): boolean => {
    if (!phraseIgnored(phrase)) return false
    if (hasPhrase(text, phrase)) return true
    setIgnore((prev) => prev.filter((x) => x.toLowerCase() !== phrase.toLowerCase()))
    return false
  }

  const create = (lines: string[], withDraft = true) => {
    const saveContext = contextForCommands(base)
    const draft = withDraft ? draftForCommands(fields) : undefined
    for (const line of lines) {
      const { commands } = quickAddCommands(dispatchedState(), line, {
        context: saveContext,
        ignore,
        people,
        description: lines.length === 1 ? description : '',
        draft,
      })
      dispatch(commands, 'Task added')
    }
    if (listeningRef.current) {
      try { listeningRef.current.stop() } catch { /* already stopped */ }
      listeningRef.current = null
      setListening(null)
    }
    setSpeechNote('')
    const nextBase = safeContext(context)
    setText('')
    setDescription('')
    setIgnore([])
    setBase(nextBase)
    setFields(initialFields(state, parseQuickAdd('', parseOptions(state, { people })), nextBase))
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
    if (listening) {
      try { listening.stop() } catch { setListening(null) }
      return
    }
    if (!Speech) return
    let r: Recognition
    try {
      r = new Speech()
    } catch {
      setSpeechNote('Dictation could not start in this browser.')
      return
    }
    r.lang = navigator.language || 'en'
    r.onresult = (e) => {
      const { text: currentText, ignore: currentIgnore, state: currentState, people: currentPeople, base: currentBase } = latest.current
      const transcript = Array.from(e.results, (x) => x[0]?.transcript ?? '').join(' ').trim()
      if (!transcript) return
      const nextText = `${currentText} ${transcript}`.trim()
      const opts = parseOptions(currentState, { ignore: currentIgnore, people: currentPeople })
      const prevParsed = parseQuickAdd(currentText, opts)
      const nextParsed = parseQuickAdd(nextText, opts)
      setFields((prev) => syncFieldsFromParsed(currentState, prev, prevParsed, nextParsed, currentBase))
      setText(nextText)
      setCaret(nextText.length)
      pendingCaret.current = nextText.length
      setClosedSuggest(null)
    }
    r.onerror = () => {
      setSpeechNote('Dictation stopped. Check microphone access and try again.')
      setListening((current) => (current === r ? null : current))
    }
    r.onend = () => {
      setListening((current) => (current === r ? null : current))
    }
    try {
      r.start()
      setListening(r)
      setSpeechNote('')
    } catch {
      setSpeechNote('Dictation could not start in this browser.')
      setListening(null)
    }
  }

  const selectProject = (target: ProjectSelection, active?: ActiveToken) => {
    const existing = target.id
      ? state.projects[target.id] && !isProjectArchived(state, target.id)
        ? state.projects[target.id]
        : undefined
      : target.isNew
        ? undefined
        : findProjectByName(target.name)
    const project: ProjectSelection = existing ? { id: existing.id, name: existing.name, isNew: false } : { id: null, name: target.name, isNew: true }
    if (project.isNew && /\s/.test(project.name)) return
    const defaultProjectId = base.projectId && state.projects[base.projectId] && !isProjectArchived(state, base.projectId) ? base.projectId : INBOX
    const same = project.id ? fields.project.id === project.id && !fields.project.isNew : fields.project.isNew && fields.project.name.toLowerCase() === project.name.toLowerCase()
    if (same && !active) return
    const phrase = `#${project.name}`
    const suppressed = tokenSuppressedByIgnored(phrase)
    let next = text
    if (active) {
      const activeRaw = next.slice(active.start, active.end)
      if (suppressed) {
        if (activeRaw.toLowerCase() === phrase.toLowerCase()) {
          const committed = commitActiveToken(next, active, project.name)
          next = committed.text
          pendingCaret.current = committed.caret
        } else {
          next = tidy(`${next.slice(0, active.start)}${next.slice(active.end)}`)
          pendingCaret.current = Math.max(0, active.start)
        }
      } else {
        const committed = commitActiveToken(next, active, project.name)
        next = committed.text
        pendingCaret.current = committed.caret
      }
    } else {
      const match = firstMatch(parsed, 'project')
      if (project.id === defaultProjectId) next = removeMatch(next, match)
      else if (suppressed) next = removeMatch(next, match)
      else next = match ? replacePhrase(next, match.text, phrase) : appendPhrase(next, phrase)
    }
    if (!same) next = removeMatchesKind(next, parsed, 'section')
    setText(next)
    setFields((prev) => ({ ...prev, project, section: same ? prev.section : defaultSection(project.id) }))
    setClosedSuggest(null)
  }

  const selectSection = (target: SectionSelection | null, active?: ActiveToken) => {
    if (target === null) {
      const next = removeMatchesKind(text, parsed, 'section')
      updateBase({ sectionId: null })
      setFields((prev) => ({ ...prev, section: null }))
      setText(next)
      setClosedSuggest(null)
      return
    }
    const existing = target.id
      ? state.sections[target.id]?.projectId === fields.project.id
        ? state.sections[target.id]
        : undefined
      : target.isNew
        ? undefined
        : findSectionByName(target.name)
    const section: SectionSelection = existing ? { id: existing.id, name: existing.name, isNew: false } : { id: null, name: target.name, isNew: true }
    if (section.isNew && /\s/.test(section.name)) return
    const same = section.id ? fields.section?.id === section.id : fields.section?.isNew && fields.section.name.toLowerCase() === section.name.toLowerCase()
    if (same && !active) return
    const phrase = `/${section.name}`
    const suppressed = tokenSuppressedByIgnored(phrase)
    let next = text
    if (active) {
      const activeRaw = next.slice(active.start, active.end)
      if (suppressed) {
        if (activeRaw.toLowerCase() === phrase.toLowerCase()) {
          const committed = commitActiveToken(next, active, section.name)
          next = committed.text
          pendingCaret.current = committed.caret
        } else {
          next = tidy(`${next.slice(0, active.start)}${next.slice(active.end)}`)
          pendingCaret.current = Math.max(0, active.start)
        }
      } else {
        const committed = commitActiveToken(next, active, section.name)
        next = committed.text
        pendingCaret.current = committed.caret
      }
    } else if (suppressed) {
      next = removeMatchesKind(next, parsed, 'section')
    } else {
      const match = firstMatch(parsed, 'section')
      next = match ? replacePhrase(next, match.text, phrase) : appendPhrase(next, phrase)
    }
    setFields((prev) => ({ ...prev, section }))
    setText(next)
    setClosedSuggest(null)
  }

  const selectLabel = (name: string, mode: 'toggle' | 'add', active?: ActiveToken) => {
    const existing = findLabelByName(name)
    const canonical = existing ? existing.name : name
    if (!existing && /\s/.test(canonical)) return
    const selected = fields.labels.some((l) => l.toLowerCase() === canonical.toLowerCase())
    if (mode === 'toggle' && selected) {
      const next = removeLabelToken(text, parsed, canonical)
      if ((base.labels ?? []).some((l) => l.toLowerCase() === canonical.toLowerCase())) {
        setBase((prev) => ({ ...prev, labels: (prev.labels ?? []).filter((l) => l.toLowerCase() !== canonical.toLowerCase()) }))
      }
      setFields((prev) => ({ ...prev, labels: prev.labels.filter((l) => l.toLowerCase() !== canonical.toLowerCase()) }))
      setText(next)
      setClosedSuggest(null)
      return
    }
    if (mode === 'add' && selected && !active) return
    const phrase = `@${canonical}`
    const suppressed = tokenSuppressedByIgnored(phrase)
    const partial = new Set<string>()
    let next = text
    if (active) {
      const activeRaw = next.slice(active.start, active.end)
      const partialName = activeRaw.slice(1)
      if (existing && partialName && canonical.toLowerCase().includes(partialName.toLowerCase()) && !findLabelByName(partialName)) {
        partial.add(partialName.toLowerCase())
      }
      if (suppressed) {
        if (activeRaw.toLowerCase() === phrase.toLowerCase()) {
          const committed = commitActiveToken(next, active, canonical)
          next = committed.text
          pendingCaret.current = committed.caret
        } else {
          next = tidy(`${next.slice(0, active.start)}${next.slice(active.end)}`)
          pendingCaret.current = Math.max(0, active.start)
        }
      } else {
        const committed = commitActiveToken(next, active, canonical)
        next = committed.text
        pendingCaret.current = committed.caret
      }
    } else {
      // Selecting an existing label upgrades a typed partial new-label phrase.
      if (existing) {
        for (const match of parsed.matches) {
          if (match.kind !== 'label') continue
          const raw = match.text.slice(1)
          if (!findLabelByName(raw) && canonical.toLowerCase().includes(raw.toLowerCase())) {
            partial.add(raw.toLowerCase())
            next = removePhrase(next, match.text)
          }
        }
      }
      if (!suppressed) {
        const already = parseQuickAdd(next, parseOptions(state, { ignore, people })).matches.some(
          (m) => m.kind === 'label' && m.text.slice(1).toLowerCase() === canonical.toLowerCase(),
        )
        if (!already) next = appendPhrase(next, phrase)
      }
    }
    setFields((prev) => {
      const kept = prev.labels.filter((l) => !partial.has(l.toLowerCase()))
      return kept.some((l) => l.toLowerCase() === canonical.toLowerCase()) ? { ...prev, labels: kept } : { ...prev, labels: [...kept, canonical] }
    })
    setText(next)
    setClosedSuggest(null)
  }

  const acceptSuggestion = (option: Suggestion, active: ActiveToken) => {
    if (active.sigil === '#') {
      const project = option.id ? state.projects[option.id] : undefined
      selectProject(project ? { id: project.id, name: project.name, isNew: false } : { id: null, name: option.insert, isNew: true }, active)
    } else if (active.sigil === '/') {
      const section = option.id ? state.sections[option.id] : undefined
      selectSection(section ? { id: section.id, name: section.name, isNew: false } : { id: null, name: option.insert, isNew: true }, active)
    } else {
      const label = option.id ? state.labels[option.id] : undefined
      selectLabel(label ? label.name : option.insert, 'add', active)
    }
    setActiveIndex(0)
  }

  const dismissMatch = (phrase: string) => {
    const nextIgnore = ignore.some((x) => x.toLowerCase() === phrase.toLowerCase()) ? ignore : [...ignore, phrase]
    const prevParsed = parseQuickAdd(text, parseOptions(state, { ignore, people }))
    const nextParsed = parseQuickAdd(text, parseOptions(state, { ignore: nextIgnore, people }))
    setFields((prev) => syncFieldsFromParsed(state, prev, prevParsed, nextParsed, base))
    setIgnore(nextIgnore)
    setClosedSuggest(null)
  }

  const choosePriority = (value: string) => {
    const priority = Number(value) as Priority
    const phrase = `p${priority}`
    let next = removeMatchesKind(text, parsed, 'priority')
    if (priority < 4) {
      if (!tokenSuppressedByIgnored(phrase)) next = appendPhrase(next, phrase)
    } else {
      setBase((prev) => {
        const copy = { ...prev }
        delete copy.priority
        return copy
      })
    }
    setFields((prev) => ({ ...prev, priority }))
    setText(next)
    setClosedSuggest(null)
  }

  const chooseDate = (value: string) => {
    const now = today()
    if (!value) {
      let next = text
      for (const kind of ['date', 'time', 'repeat', 'reminder'] as const) next = removeMatchesKind(next, parsed, kind)
      updateBase({ due: null })
      setFields((prev) => ({ ...prev, due: null, reminderMinutes: null, noReminder: false }))
      setText(next)
      setClosedSuggest(null)
      return
    }
    const due = dateDue(fields.due, value, now)
    let next = text
    if (smartDates) {
      const tokenValue = dateToken(value, now)
      const match = firstMatch(parsed, 'date')
      if (tokenSuppressedByIgnored(tokenValue)) next = removeMatch(next, match)
      else next = match ? replacePhrase(next, match.text, tokenValue) : appendPhrase(next, tokenValue)
    }
    setFields((prev) => ({ ...prev, due }))
    setText(next)
    setClosedSuggest(null)
  }

  const chooseTime = (value: string) => {
    const now = today()
    if (!value) {
      const next = removeMatch(text, firstMatch(parsed, 'time'))
      if (base.due?.time) setBase((prev) => (prev.due ? { ...prev, due: { ...prev.due, time: null } } : prev))
      setFields((prev) => ({ ...prev, due: prev.due ? { ...prev.due, time: null } : null }))
      setText(next)
      setClosedSuggest(null)
      return
    }
    const due = timeDue(fields.due, value, now)
    let next = text
    if (smartDates) {
      const match = firstMatch(parsed, 'time')
      if (tokenSuppressedByIgnored(value)) next = removeMatch(next, match)
      else next = match ? replacePhrase(next, match.text, value) : appendPhrase(next, value)
    }
    setFields((prev) => ({ ...prev, due }))
    setText(next)
    setClosedSuggest(null)
  }

  const chooseRepeat = (rule: string) => {
    const now = today()
    if (!rule) {
      const next = removeMatch(text, firstMatch(parsed, 'repeat'))
      if (base.due?.repeat) setBase((prev) => (prev.due ? { ...prev, due: { ...prev.due, repeat: null } } : prev))
      setFields((prev) => ({ ...prev, due: repeatDue(prev.due, '', now) }))
      setText(next)
      setClosedSuggest(null)
      return
    }
    const due = repeatDue(fields.due, rule, now)
    let next = text
    if (smartDates) {
      const match = firstMatch(parsed, 'repeat')
      if (tokenSuppressedByIgnored(rule)) next = removeMatch(next, match)
      else next = match ? replacePhrase(next, match.text, rule) : appendPhrase(next, rule)
    }
    setFields((prev) => ({ ...prev, due }))
    setText(next)
    setClosedSuggest(null)
  }

  const chooseReminder = (value: string) => {
    let next = removeMatchesKind(text, parsed, 'reminder')
    if (value === '') {
      setFields((prev) => ({ ...prev, reminderMinutes: null, noReminder: true }))
    } else {
      const minutes = Number(value)
      const tokenValue = reminderToken(minutes)
      if (!tokenSuppressedByIgnored(tokenValue)) next = appendPhrase(next, tokenValue)
      setFields((prev) => ({ ...prev, reminderMinutes: minutes, noReminder: false }))
    }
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
      const project = choice.id ? state.projects[choice.id] : undefined
      selectProject(project ? { id: project.id, name: project.name, isNew: false } : { id: null, name: choice.insert, isNew: true })
      setPanel(null)
      requestAnimationFrame(() => triggerRefs.current.project?.focus())
    } else if (panel === 'section') {
      if (choice.key === 'section:none') selectSection(null)
      else {
        const section = choice.id ? state.sections[choice.id] : undefined
        selectSection(section ? { id: section.id, name: section.name, isNew: false } : { id: null, name: choice.insert, isNew: true })
      }
      setPanel(null)
      requestAnimationFrame(() => triggerRefs.current.section?.focus())
    } else {
      selectLabel(choice.insert, choice.kind === 'create' ? 'add' : 'toggle')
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
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      if (parsed.title) create([text])
      return
    }
    if (e.key !== 'Escape') return
    // Resolve transient suggestions/panels before closing, and prevent the dialog's native
    // Escape default so a non-cancelable browser cancel event cannot dismiss it early.
    e.preventDefault()
    e.stopPropagation()
    if (handleEscapeRef.current()) return
    if (onDoneRef.current) onDoneRef.current()
    else formRef.current?.closest('dialog')?.close()
  }

  const isNewMatch = (match: Match) => {
    if (match.kind === 'project') return !findProjectByName(match.text.slice(1))
    if (match.kind === 'section') {
      const name = match.text.slice(1).toLowerCase()
      return !fields.project.id || !Object.values(state.sections).some((s) => s.projectId === fields.project.id && s.name.toLowerCase() === name)
    }
    if (match.kind === 'label') return !findLabelByName(match.text.slice(1))
    return false
  }

  const projectText = fields.project.isNew ? `New: ${fields.project.name}` : fields.project.name
  const sectionText = fields.section ? (fields.section.isNew ? `New: ${fields.section.name}` : fields.section.name) : 'No section'
  const labelsText = fields.labels.length ? fields.labels.map((name) => (findLabelByName(name) ? name : `New: ${name}`)).join(', ') : 'None'
  const repeatValue = fields.due?.repeat ?? ''
  const reminderValue = fields.noReminder ? '' : fields.reminderMinutes !== null ? String(fields.reminderMinutes) : fields.due?.time ? '0' : ''

  const trigger = (kind: PanelKind, label: string, value: string, wide = false): ReactNode => (
    <div className={`qa-field qa-field--trigger${wide ? ' qa-field--wide' : ''}`} data-field={kind}>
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
        <span className="qa-key" aria-hidden>{label}</span>
        <span className="qa-value">{value}</span>
        <span className="qa-caret" aria-hidden>▾</span>
      </button>
    </div>
  )

  const compactField = (kind: string, label: string, control: ReactNode): ReactNode => (
    <div className="qa-field qa-field--compact" data-field={kind}>
      <div className="qa-chip-control">
        <span className="qa-key" aria-hidden>{label}</span>
        {control}
      </div>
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
          className="qa-title-input"
          autoFocus={autoFocus}
          value={text}
          onChange={(e) => {
            const value = e.target.value
            const opts = parseOptions(state, { ignore, people })
            const prevParsed = parseQuickAdd(text, opts)
            const nextParsed = parseQuickAdd(value, opts)
            setFields((prev) => syncFieldsFromParsed(state, prev, prevParsed, nextParsed, base))
            setText(value)
            setCaret(e.target.selectionStart ?? value.length)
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
            if (lines.length > 1 && !text && confirm(`Create ${lines.length} tasks, one per line?`)) (e.preventDefault(), create(lines, false))
          }}
        />
        {showSuggest && token && suggestionSet && (
          <div id="qa-suggestions" ref={suggestRef} className="qa-suggest" role="listbox" aria-label="Task suggestions">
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
      <input className="qa-description" value={description} onChange={(e) => setDescription(e.target.value)} aria-label="Description" placeholder="Description" autoComplete="off" />
      <div className="qa-controls" role="group" aria-label="Task details">
        <div className="qa-triggers" role="group" aria-label="Project, section and labels">
          {trigger('project', 'Project', projectText)}
          {trigger('section', 'Section', sectionText)}
          {trigger('labels', 'Labels', labelsText, true)}
        </div>
        <div className="qa-details" role="group" aria-label="Schedule and priority">
          {compactField('priority', 'Priority', (
            <select className="qa-control" aria-label="Priority" value={String(fields.priority)} onChange={(e) => choosePriority(e.target.value)}>
              <option value="1">Priority 1</option>
              <option value="2">Priority 2</option>
              <option value="3">Priority 3</option>
              <option value="4">No priority</option>
            </select>
          ))}
          {compactField('due', 'Due', (
            <input className="qa-control" type="date" aria-label="Due date" value={fields.due?.date ?? ''} onChange={(e) => chooseDate(e.target.value)} />
          ))}
          {compactField('time', 'Time', (
            <input className="qa-control" type="time" aria-label="Time" value={fields.due?.time ?? ''} onChange={(e) => chooseTime(e.target.value)} />
          ))}
          {compactField('repeat', 'Repeat', (
            <select className="qa-control" aria-label="Recurrence" value={repeatValue} onChange={(e) => chooseRepeat(e.target.value)}>
              <option value="">No repeat</option>
              {REPEAT_RULES.map((rule) => (
                <option key={rule} value={rule}>{rule.replace(/^./, (c) => c.toUpperCase())}</option>
              ))}
              {repeatValue && !REPEAT_RULES.includes(repeatValue) && <option value={repeatValue}>Custom: {repeatValue}</option>}
            </select>
          ))}
          {compactField('reminder', 'Reminder', (
            <select className="qa-control" aria-label="Reminder" value={reminderValue} onChange={(e) => chooseReminder(e.target.value)}>
              <option value="">No reminder</option>
              <option value="0">At due time</option>
              <option value="10">10 minutes before</option>
              <option value="30">30 minutes before</option>
              <option value="60">1 hour before</option>
              <option value="1440">1 day before</option>
              {fields.reminderMinutes !== null && !KNOWN_REMINDERS.includes(fields.reminderMinutes) && (
                <option value={String(fields.reminderMinutes)}>{fields.reminderMinutes} minutes before</option>
              )}
            </select>
          ))}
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
            aria-label={`${m.kind}: ${m.text}. Keep as plain text`}
            onClick={() => dismissMatch(m.text)}
          >
            {m.kind}: {m.text} ×
          </button>
        ))}
      </div>
      {!fields.noReminder && fields.reminderMinutes !== null && !fields.due?.time && <p className="qa-note">A reminder needs a due time to notify.</p>}
      {(listening || speechNote) && (
        <p className={`qa-note qa-dictation${listening ? ' is-listening' : ''}`} role="status" aria-live="polite">
          {speechNote || 'Listening…'}
        </p>
      )}
      <div className="row qa-actions">
        {aiSlot}
        {aiAction && (
          <button
            type="button"
            className="ghost qa-ai"
            disabled={aiAction.disabled}
            title={aiAction.title}
            onClick={() => void aiAction.run({ text, description, parsed, fields })}
          >
            {aiAction.label}
          </button>
        )}
        {Speech && <button type="button" className="ghost qa-dictate" aria-pressed={!!listening} onClick={dictate}>{listening ? 'Stop' : 'Dictate'}</button>}
        <span className="grow" />
        <span className="qa-hint" aria-hidden="true">Enter adds · Esc closes</span>
        {onDone && <button type="button" onClick={onDone}>Cancel</button>}
        <button className="primary" disabled={!parsed.title}>Add task</button>
      </div>
    </form>
  )
}
