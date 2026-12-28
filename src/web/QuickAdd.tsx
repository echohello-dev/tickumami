import { useRef, useState } from 'react'
import { parseOptions, quickAddCommands } from '../core/actions.ts'
import { parseQuickAdd } from '../core/quickadd.ts'
import type { Task } from '../core/types.ts'
import { dispatch, useStore } from './store.ts'

type Recognition = { lang: string; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; start: () => void; stop: () => void }
const Speech = (globalThis as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }).SpeechRecognition ?? (globalThis as { webkitSpeechRecognition?: new () => Recognition }).webkitSpeechRecognition

export function QuickAdd({ context, onDone, autoFocus = true, initial = '' }: { context?: Partial<Task>; onDone?: () => void; autoFocus?: boolean; initial?: string }) {
  const { state, people } = useStore()
  const [text, setText] = useState(initial)
  const [description, setDescription] = useState('')
  const [ignore, setIgnore] = useState<string[]>([])
  const [listening, setListening] = useState<Recognition | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const parsed = parseQuickAdd(text, parseOptions(state, { ignore, people }))

  const create = (lines: string[]) => {
    for (const line of lines) {
      const { commands } = quickAddCommands(dispatchedState(), line, { context, ignore, people, description: lines.length === 1 ? description : '' })
      dispatch(commands, 'Task added')
    }
    setText('')
    setDescription('')
    setIgnore([])
    input.current?.focus()
  }

  const dictate = () => {
    if (listening) return listening.stop()
    const r = new Speech!()
    r.lang = navigator.language
    r.onresult = (e) => setText((t) => `${t} ${Array.from(e.results, (x) => x[0]!.transcript).join(' ')}`.trim())
    r.onend = () => setListening(null)
    r.start()
    setListening(r)
  }

  return (
    <form className="quick-add" onSubmit={(e) => (e.preventDefault(), parsed.title && create([text]))} onKeyDown={(e) => e.key === 'Escape' && onDone?.()}>
      <input ref={input} autoFocus={autoFocus} value={text} onChange={(e) => setText(e.target.value)} aria-label="Task" placeholder="Call the bank tomorrow 10am #Home @phone p2"
        onPaste={(e) => {
          const lines = e.clipboardData.getData('text').split('\n').map((l) => l.replace(/^\s*(?:[-*]|\d+\.)\s+/, '').trim()).filter(Boolean)
          if (lines.length > 1 && !text && confirm(`Create ${lines.length} tasks, one per line?`)) (e.preventDefault(), create(lines))
        }} />
      <input value={description} onChange={(e) => setDescription(e.target.value)} aria-label="Description" placeholder="Description" />
      <div className="chips">
        {parsed.matches.map((m) => (
          <button type="button" key={m.text} className={`chip ${m.kind}`} title="Keep as plain text" onClick={() => setIgnore([...ignore, m.text])}>{m.kind}: {m.text} ×</button>
        ))}
      </div>
      <div className="row">
        {Speech && <button type="button" className="ghost" onClick={dictate}>{listening ? 'Stop' : 'Dictate'}</button>}
        <span className="grow" />
        {onDone && <button type="button" onClick={onDone}>Cancel</button>}
        <button className="primary" disabled={!parsed.title}>Add task</button>
      </div>
    </form>
  )
}

// Read the store directly so consecutive pasted lines see each other's new projects and labels.
import { getState as dispatchedState } from './store.ts'
