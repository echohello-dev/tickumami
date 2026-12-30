import { today } from './dates.ts'
import { DATE_PATTERN, parseDate, parseTime } from './parse-date.ts'
import { firstOccurrence, parseRule } from './recurrence.ts'
import type { Due, Priority } from './types.ts'

export interface Match { text: string; kind: 'project' | 'section' | 'assignee' | 'label' | 'priority' | 'date' | 'time' | 'repeat' | 'deadline' | 'duration' | 'reminder' }

export interface Parsed {
  title: string
  project: string | null
  section: string | null
  labels: string[]
  priority: Priority | null
  assignee: string | null
  due: Due | null
  deadline: string | null
  duration: number | null
  reminderMinutes: number | null
  matches: Match[]
}

export interface ParseOptions {
  now?: string
  projects?: string[]
  sections?: string[]
  labels?: string[]
  people?: string[] // names that "+name" may assign to
  ignore?: string[] // recognised phrases the user chose to keep as plain text
  smartDates?: boolean
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const TIME = '(?:at )?(?:\\d{1,2}(?::\\d{2})?\\s?(?:am|pm)|\\d{1,2}:\\d{2})|at \\d{1,2}'
const DAYS = '(?:mon|tues?|wed|thu(?:rs)?|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?'
const UNIT = '(?:day|week|month|year)s?'
const REPEAT = [
  `(?:every!|every|after)\\s+(?:(?:\\d+|other)\\s+)?(?:weekday|workday|weekend|${UNIT})`,
  `(?:every!|every)\\s+(?:month on the\\s+)?(?:last day|\\d{1,2}(?:st|nd|rd|th)?\\s+[a-z]{3,9}|\\d{1,2}(?:st|nd|rd|th))`,
  `(?:every!|every)\\s+(?:first|second|third|fourth|last|1st|2nd|3rd|4th)\\s+${DAYS}`,
  `(?:every!|every)\\s+(?:other\\s+)?${DAYS}(?:\\s*(?:,|and)\\s*${DAYS})*`,
  '(?:every!|every)\\s+[a-z]{3,9}\\s+\\d{1,2}(?:st|nd|rd|th)?',
  'daily|weekly|monthly|yearly|quarterly|fortnightly',
].join('|')

export function parseQuickAdd(input: string, opts: ParseOptions = {}): Parsed {
  const now = opts.now ?? today()
  const out: Parsed = { title: '', project: null, section: null, labels: [], priority: null, assignee: null, due: null, deadline: null, duration: null, reminderMinutes: null, matches: [] }
  let text = ` ${input} `
  const ignored = new Set((opts.ignore ?? []).map((s) => s.toLowerCase()))

  // Removes the first acceptable match of `source` (bounded by whitespace) and returns its groups.
  const take = (source: string, kind: Match['kind'], accept: (m: RegExpExecArray) => boolean = () => true): RegExpExecArray | null => {
    const re = new RegExp(`(?<=\\s)(?:${source})(?=[\\s,.;]|$)`, 'gi')
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (ignored.has(m[0].toLowerCase()) || !accept(m)) continue
      out.matches.push({ text: m[0], kind })
      text = text.slice(0, m.index) + text.slice(m.index + m[0].length)
      return m
    }
    return null
  }

  // Known names may contain spaces, so try them longest first before falling back to one word.
  const named = (sigil: string, names: string[], kind: Match['kind']) => {
    for (const name of [...names].sort((a, b) => b.length - a.length)) if (take(`${sigil}${esc(name)}`, kind)) return name
    return take(`${sigil}([^\\s#@/{}]+)`, kind)?.[1] ?? null
  }
  out.project = named('#', opts.projects ?? [], 'project')
  out.section = named('/', opts.sections ?? [], 'section')
  // Known labels may contain spaces and are matched longest first before a one-word new label.
  const knownLabels = [...new Set(opts.labels ?? [])].sort((a, b) => b.length - a.length)
  const labelSource = [...knownLabels.map((name) => `@${esc(name)}`), '@([^\\s#@]+)'].join('|')
  for (let m = take(labelSource, 'label'); m; m = take(labelSource, 'label')) {
    const token = m[0]!
    const known = knownLabels.find((name) => `@${name}`.toLowerCase() === token.toLowerCase())
    out.labels.push(known ?? m[1]!)
  }
  for (const person of opts.people ?? []) if (!out.assignee && take(`\\+${esc(person)}`, 'assignee')) out.assignee = person
  const p = take('p([1-4])', 'priority')
  if (p) out.priority = Number(p[1]) as Priority

  const deadline = take('\\{([^}]+)\\}', 'deadline', (m) => parseDate(m[1]!, now) !== null)
  if (deadline) out.deadline = parseDate(deadline[1]!, now)

  const reminder = take('!(\\d+)\\s?(m|min|h|d)', 'reminder')
  if (reminder) out.reminderMinutes = Number(reminder[1]) * ({ m: 1, min: 1, h: 60, d: 1440 }[reminder[2]!.toLowerCase()] ?? 1)

  const duration = take('for (\\d+(?:\\.\\d+)?)\\s?(minutes?|mins?|m|hours?|hrs?|h)(?:\\s?(\\d+)\\s?m(?:in)?)?', 'duration')
  if (duration) out.duration = Math.round(Number(duration[1]) * (duration[2]!.startsWith('h') ? 60 : 1)) + Number(duration[3] ?? 0)

  if (opts.smartDates !== false) {
    const repeat = take(`(?:${REPEAT})(?:\\s+(?:until|ending)\\s+(?:${DATE_PATTERN}))?`, 'repeat', (m) => parseRule(m[0], now) !== null)
    // "starting <date>" anchors a repeat; a bare date does the same.
    const date = take(`(?:(?:on|starting|from)\\s+)?(${DATE_PATTERN})`, 'date', (m) => parseDate(m[1]!, now) !== null)
    const time = take(TIME, 'time', (m) => parseTime(m[0]) !== null)
    const day = date ? parseDate(date[1]!, now) : null
    if (repeat) {
      const due = firstOccurrence(repeat[0], now, day ?? now)
      if (due) out.due = due
    } else if (day) out.due = { date: day }
    else if (time) out.due = { date: now }
    if (out.due && time) out.due.time = parseTime(time[0])
  }

  out.title = text.replace(/\s+/g, ' ').trim()
  return out
}
