// Calendar dates are plain YYYY-MM-DD strings; arithmetic is done in UTC so DST never shifts a day.
export const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
export const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

const pad = (n: number) => String(n).padStart(2, '0')
export const isoDate = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10)
export const today = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
export const nowTime = (now = new Date()) => `${pad(now.getHours())}:${pad(now.getMinutes())}`
export const parts = (date: string) => date.split('-').map(Number) as [number, number, number]

export function addDays(date: string, n: number): string {
  const [y, m, d] = parts(date)
  return isoDate(y, m, d + n)
}

export const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

/** Adds months, keeping the day of month and clamping to the end of shorter months. */
export function addMonths(date: string, n: number, day = parts(date)[2]): string {
  const [y, m] = parts(date)
  const first = new Date(Date.UTC(y, m - 1 + n, 1))
  const ny = first.getUTCFullYear()
  const nm = first.getUTCMonth() + 1
  return isoDate(ny, nm, Math.min(day, daysInMonth(ny, nm)))
}

export const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()
export const diffDays = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000)

/** The first given weekday strictly after `date`. */
export const nextWeekday = (date: string, day: number) => addDays(date, ((day - weekday(date) + 6) % 7) + 1)
export const startOfWeek = (date: string, weekStart: number) => addDays(date, -((weekday(date) - weekStart + 7) % 7))

export function weekdayIndex(word: string): number {
  const w = word.toLowerCase()
  return WEEKDAYS.findIndex((d) => d === w || d.slice(0, 3) === w || (w === 'tues' && d === 'tuesday') || (w === 'thurs' && d === 'thursday'))
}

export function monthIndex(word: string): number {
  const w = word.toLowerCase()
  const i = MONTHS.findIndex((m) => m === w || m.slice(0, 3) === w || (w === 'sept' && m === 'september'))
  return i + 1
}

/** Human label relative to today. */
export function describeDate(date: string, from = today()): string {
  const delta = diffDays(date, from)
  if (delta === 0) return 'Today'
  if (delta === 1) return 'Tomorrow'
  if (delta === -1) return 'Yesterday'
  const [y, m, d] = parts(date)
  if (delta > 1 && delta < 7) return WEEKDAYS[weekday(date)]!.replace(/^./, (c) => c.toUpperCase())
  const month = MONTHS[m - 1]!.slice(0, 3).replace(/^./, (c) => c.toUpperCase())
  return y === parts(from)[0] ? `${d} ${month}` : `${d} ${month} ${y}`
}

/** The instant a wall-clock time names, in `tz` or else in this machine's zone. */
export function instant(date: string, time: string, tz?: string | null): Date {
  if (!tz) return new Date(`${date}T${time}:00`)
  const wall = Date.parse(`${date}T${time}:00Z`)
  if (Number.isNaN(wall)) return new Date(NaN)
  let format: Intl.DateTimeFormat
  try {
    format = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
  } catch {
    return new Date(`${date}T${time}:00`)
  }
  const offset = (at: number) => {
    const p = Object.fromEntries(format.formatToParts(at).map((x) => [x.type, x.value]))
    return Date.parse(`${p.year!.padStart(4, '0')}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`) - at
  }
  // Second pass settles times near a daylight-saving change.
  return new Date(wall - offset(wall - offset(wall)))
}
