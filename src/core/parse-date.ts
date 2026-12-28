import { addDays, addMonths, daysInMonth, isoDate, monthIndex, nextWeekday, parts, weekday, weekdayIndex } from './dates.ts'

const DAY = '(?:mon|tue|tues|wed|thu|thurs|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?'
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)(?:uary|ruary|ch|il|e|y|ust|tember|ober|ember)?'

/** One date expression, without time. Also used to find dates inside free text. */
export const DATE_PATTERN = [
  '\\d{4}-\\d{2}-\\d{2}',
  'today', 'tod', 'tomorrow', 'tom', 'yesterday',
  'next week', 'next month', 'next year', '(?:this |next )?weekend', 'end of month',
  'in \\d+ (?:days?|weeks?|months?|years?)',
  `(?:next )?${DAY}`,
  `\\d{1,2}(?:st|nd|rd|th)? ${MONTH}(?: \\d{4})?`,
  `${MONTH} \\d{1,2}(?:st|nd|rd|th)?(?: \\d{4})?`,
  '\\d{1,2}/\\d{1,2}(?:/\\d{4})?',
].join('|')

export function parseDate(text: string, from: string): string | null {
  const s = text.trim().toLowerCase()
  const [year] = parts(from)
  let m: RegExpMatchArray | null

  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, mo, d] = parts(s)
    return isoDate(y, mo, d) === s ? s : null
  }
  if (s === 'today' || s === 'tod') return from
  if (s === 'tomorrow' || s === 'tom') return addDays(from, 1)
  if (s === 'yesterday') return addDays(from, -1)
  if (s === 'next week') return nextWeekday(from, 1)
  if (s === 'next month') return addMonths(from, 1, 1)
  if (s === 'next year') return isoDate(year + 1, 1, 1)
  if (s === 'end of month') return isoDate(year, parts(from)[1], daysInMonth(year, parts(from)[1]))
  if (s.endsWith('weekend')) {
    const sat = weekday(from) === 6 && !s.startsWith('next') ? from : nextWeekday(from, 6)
    return s.startsWith('next') && weekday(from) !== 6 && weekday(from) !== 0 ? addDays(sat, 7) : sat
  }
  if ((m = s.match(/^in (\d+) (day|week|month|year)s?$/))) {
    const n = Number(m[1])
    if (m[2] === 'day') return addDays(from, n)
    if (m[2] === 'week') return addDays(from, n * 7)
    return addMonths(from, m[2] === 'month' ? n : n * 12)
  }
  if ((m = s.match(/^(?:next )?([a-z]+)$/))) {
    const day = weekdayIndex(m[1]!)
    return day < 0 ? null : nextWeekday(from, day)
  }

  // Day-and-month forms. Without a year, take the next occurrence.
  let d = 0
  let mo = 0
  let y: number | null = null
  if ((m = s.match(/^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)(?: (\d{4}))?$/))) [d, mo, y] = [Number(m[1]), monthIndex(m[2]!), m[3] ? Number(m[3]) : null]
  else if ((m = s.match(/^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/))) [d, mo, y] = [Number(m[2]), monthIndex(m[1]!), m[3] ? Number(m[3]) : null]
  else if ((m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/))) [d, mo, y] = [Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : null]
  else return null
  if (mo < 1 || mo > 12 || d < 1) return null
  const build = (yy: number) => (d <= daysInMonth(yy, mo) ? isoDate(yy, mo, d) : null)
  if (y !== null) return build(y)
  const thisYear = build(year)
  return thisYear && thisYear >= from ? thisYear : build(year + 1)
}

export function parseTime(text: string): string | null {
  const m = text.trim().toLowerCase().match(/^(?:at )?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/)
  if (!m) return null
  let h = Number(m[1])
  const min = Number(m[2] ?? 0)
  if (m[3]) {
    if (h < 1 || h > 12) return null
    h = (h % 12) + (m[3] === 'pm' ? 12 : 0)
  }
  return h < 24 && min < 60 ? `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}` : null
}
