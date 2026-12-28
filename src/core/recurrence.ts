import { addDays, addMonths, daysInMonth, isoDate, monthIndex, parts, weekday, weekdayIndex } from './dates.ts'
import { DATE_PATTERN, parseDate } from './parse-date.ts'

export interface Rule {
  fromCompletion: boolean
  unit: 'day' | 'week' | 'month' | 'year'
  every: number
  weekdays?: number[]
  monthDay?: number // -1 is the last day
  nth?: { n: number; day: number } // n = -1 is the last one
  month?: number
  until?: string
}

const ORDINALS: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, last: -1, '1st': 1, '2nd': 2, '3rd': 3, '4th': 4 }

export function parseRule(text: string, from: string): Rule | null {
  // Times live on the due date, and a start date is already reflected in it.
  let s = text.trim().toLowerCase().replace(/\s+(?:at\s+)?\d{1,2}(?::\d{2})?\s?(?:am|pm)\b|\s+at\s+\d{1,2}(?::\d{2})?\b/, '').replace(/\s+(?:starting|from)(?:\s+on)?\s+[\w/-]+(?:\s+[\w]+)?(?=\s+(?:until|ending)|$)/, '')
  let until: string | undefined
  const end = s.match(new RegExp(`\\s+(?:until|ending)\\s+(${DATE_PATTERN})$`))
  if (end) {
    until = parseDate(end[1]!, from) ?? undefined
    if (!until) return null
    s = s.slice(0, end.index)
  }
  const aliases: Record<string, string> = { daily: 'every day', weekly: 'every week', monthly: 'every month', yearly: 'every year', quarterly: 'every 3 months', fortnightly: 'every 2 weeks' }
  s = aliases[s] ?? s
  const head = s.match(/^(every!|every|after)\s+(.+)$/)
  if (!head) return null
  const base = { fromCompletion: head[1] !== 'every', until }
  const body = head[2]!.trim()
  let m: RegExpMatchArray | null

  if (body === 'weekday' || body === 'workday') return { ...base, unit: 'week', every: 1, weekdays: [1, 2, 3, 4, 5] }
  if (body === 'weekend') return { ...base, unit: 'week', every: 1, weekdays: [6] }
  if ((m = body.match(/^(?:(\d+|other) )?(day|week|month|year)s?$/))) {
    const every = m[1] === 'other' ? 2 : Number(m[1] ?? 1)
    return every > 0 ? { ...base, unit: m[2] as Rule['unit'], every } : null
  }
  if ((m = body.match(/^other ([a-z]+)$/)) && weekdayIndex(m[1]!) >= 0) return { ...base, unit: 'week', every: 2, weekdays: [weekdayIndex(m[1]!)] }
  const list = body.split(/\s*(?:,|and)\s*/).filter(Boolean)
  if (list.length && list.every((w) => weekdayIndex(w) >= 0)) return { ...base, unit: 'week', every: 1, weekdays: [...new Set(list.map(weekdayIndex))].sort() }
  if ((m = body.match(/^(?:month on the )?(\d{1,2})(?:st|nd|rd|th)$/))) {
    const d = Number(m[1])
    return d >= 1 && d <= 31 ? { ...base, unit: 'month', every: 1, monthDay: d } : null
  }
  if (body === 'last day' || body === 'month on the last day') return { ...base, unit: 'month', every: 1, monthDay: -1 }
  if ((m = body.match(/^(first|second|third|fourth|last|1st|2nd|3rd|4th) ([a-z]+)$/)) && weekdayIndex(m[2]!) >= 0)
    return { ...base, unit: 'month', every: 1, nth: { n: ORDINALS[m[1]!]!, day: weekdayIndex(m[2]!) } }
  if ((m = body.match(/^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)$/)) && monthIndex(m[2]!)) return { ...base, unit: 'year', every: 1, month: monthIndex(m[2]!), monthDay: Number(m[1]) }
  if ((m = body.match(/^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?$/)) && monthIndex(m[1]!)) return { ...base, unit: 'year', every: 1, month: monthIndex(m[1]!), monthDay: Number(m[2]) }
  return null
}

function nthWeekday(y: number, m: number, n: number, day: number): string {
  if (n < 0) {
    const last = isoDate(y, m, daysInMonth(y, m))
    return addDays(last, -((weekday(last) - day + 7) % 7))
  }
  const first = isoDate(y, m, 1)
  return addDays(first, ((day - weekday(first) + 7) % 7) + (n - 1) * 7)
}

/** The next occurrence strictly after `after`, or on it when `inclusive`. */
export function nextDate(rule: Rule, after: string, inclusive = false): string | null {
  const ok = (d: string) => (inclusive ? d >= after : d > after)
  // A date past year 9999 is not a date we can store.
  const done = (d: string) => (d.length !== 10 || (rule.until && d > rule.until) ? null : d)
  const [y, m] = parts(after)

  if (rule.weekdays) {
    for (let i = inclusive ? 0 : 1; i <= 7 * rule.every + 7; i++) {
      const d = addDays(after, i)
      const weeks = Math.floor((i + ((weekday(after) + 6) % 7)) / 7)
      if (rule.weekdays.includes(weekday(d)) && (weeks === 0 || weeks % rule.every === 0)) return done(d)
    }
    return null
  }
  if (rule.month) {
    for (let k = 0; k < 9; k++) {
      const d = isoDate(y + k, rule.month, Math.min(rule.monthDay!, daysInMonth(y + k, rule.month)))
      if (ok(d)) return done(d)
    }
    return null
  }
  if (rule.nth || rule.monthDay) {
    for (let k = 0; k < 3; k++) {
      const first = addMonths(isoDate(y, m, 1), k * rule.every)
      const [fy, fm] = parts(first)
      const d = rule.nth
        ? nthWeekday(fy, fm, rule.nth.n, rule.nth.day)
        : isoDate(fy, fm, rule.monthDay === -1 ? daysInMonth(fy, fm) : Math.min(rule.monthDay!, daysInMonth(fy, fm)))
      if (ok(d)) return done(d)
    }
    return null
  }
  if (inclusive) return done(after)
  if (rule.unit === 'day') return done(addDays(after, rule.every))
  if (rule.unit === 'week') return done(addDays(after, 7 * rule.every))
  return done(addMonths(after, rule.unit === 'month' ? rule.every : 12 * rule.every))
}

/**
 * Where a repeating task goes when completed. Fixed schedules step forward from the
 * scheduled date until they land after today; "every!" rules count from today.
 */
export function advance(text: string, scheduled: string, completedOn: string): string | null {
  const rule = parseRule(text, completedOn)
  if (!rule) return null
  if (rule.fromCompletion) return nextDate(rule, completedOn)
  let next = nextDate(rule, scheduled)
  for (let i = 0; next && next <= completedOn && i < 5000; i++) next = nextDate(rule, next)
  return next
}

/** Resolve relative cutoffs once and start on the first matching day. */
export function firstOccurrence(text: string, now: string, start = now) {
  const rule = parseRule(text, now)
  if (!rule) return null
  const date = nextDate(rule, start, true)
  if (!date) return null
  const expression = text.trim().toLowerCase()
  const repeat = rule.until ? expression.replace(/\s+(?:until|ending)\s+.+$/, ` until ${rule.until}`) : expression
  return { date, repeat }
}
