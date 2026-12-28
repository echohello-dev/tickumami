import assert from 'node:assert/strict'
import { test } from 'node:test'
import { add, quickAddCommands, remove, taskCommand } from '../src/core/actions.ts'
import { runFilter } from '../src/core/filter.ts'
import { parseDate } from '../src/core/parse-date.ts'
import { parseQuickAdd } from '../src/core/quickadd.ts'
import { advance, firstOccurrence } from '../src/core/recurrence.ts'
import { applyChanges, emptyState, run, type Command } from '../src/core/reducer.ts'
import { csvToTasks, projectToCsv } from '../src/core/templates.ts'
import { mapTodoist } from '../src/core/todoist-map.ts'
import { INBOX } from '../src/core/types.ts'
import { reminderTime, toIcs } from '../src/core/views.ts'

const NOW = '2026-12-28' // a Monday
const apply = (state: ReturnType<typeof emptyState>, commands: Command[]) => commands.reduce((s, c) => run(s, c).state, state)

test('dates', () => {
  assert.equal(parseDate('tomorrow', NOW), '2026-12-29')
  assert.equal(parseDate('friday', NOW), '2027-01-01')
  assert.equal(parseDate('monday', NOW), '2027-01-04')
  assert.equal(parseDate('next week', NOW), '2027-01-04')
  assert.equal(parseDate('in 3 weeks', NOW), '2027-01-18')
  assert.equal(parseDate('2 jan', NOW), '2027-01-02')
  assert.equal(parseDate('31/2', NOW), null)
})

test('recurrence', () => {
  assert.equal(advance('every day', '2026-12-20', NOW), '2026-12-29')
  assert.equal(advance('every friday', '2026-12-25', NOW), '2027-01-01')
  assert.equal(advance('every mon, wed', '2026-12-28', NOW), '2026-12-30')
  assert.equal(advance('every 2 weeks', '2026-12-21', NOW), '2027-01-04')
  assert.equal(advance('every! 3 days', '2026-12-01', NOW), '2026-12-31')
  assert.equal(advance('every month on the 31st', '2027-01-31', '2027-01-31'), '2027-02-28')
  assert.equal(advance('every day at 9am', '2026-12-28', NOW), '2026-12-29')
  assert.equal(advance('every week starting 3 jan', '2026-12-28', NOW), '2027-01-04')
  assert.equal(advance('every blue moon', '2026-12-28', NOW), null)
  assert.equal(advance('every 31st', '2027-01-31', '2027-01-31'), '2027-02-28')
  assert.equal(advance('every last friday', '2026-12-25', NOW), '2027-01-29')
  assert.equal(advance('every day until 29 dec', '2026-12-29', '2026-12-29'), null)
})

test('quick add', () => {
  const p = parseQuickAdd('Pay rent every 1st at 9am #Home Bills @money p1 for 30m {31 dec}', { now: NOW, projects: ['Home Bills'] })
  assert.equal(p.title, 'Pay rent')
  assert.equal(p.project, 'Home Bills')
  assert.deepEqual(p.labels, ['money'])
  assert.equal(p.priority, 1)
  assert.equal(p.duration, 30)
  assert.equal(p.deadline, '2026-12-31')
  assert.deepEqual(p.due, { date: '2027-01-01', repeat: 'every 1st', time: '09:00' })
  assert.equal(parseQuickAdd('Read "today" paper', { now: NOW }).title, 'Read "today" paper')
  assert.equal(parseQuickAdd('Watch tomorrow never dies', { now: NOW, ignore: ['tomorrow'] }).due, null)
})

test('complete, repeat, undo and cascade', () => {
  let state = emptyState()
  const made = quickAddCommands(state, 'Water plants every day', { actor: 'test' })
  state = apply(state, made.commands)
  const due = state.tasks[made.taskId]!.due!.date
  const child = add('tasks', { title: 'Fill can', parentId: made.taskId })
  state = apply(state, [child])
  state = apply(state, [taskCommand('complete', child.id), taskCommand('complete', made.taskId)])
  assert.ok(state.tasks[made.taskId]!.due!.date > due)
  assert.equal(state.tasks[child.id]!.completedAt, null)

  const removed = run(state, remove('tasks', made.taskId))
  assert.equal(Object.keys(removed.state.tasks).length, 0)
  assert.equal(Object.keys(applyChanges(removed.state, removed.inverse).state.tasks).length, 2)
})

test('a task cannot become its own descendant', () => {
  const a = add('tasks', { title: 'a' })
  const b = add('tasks', { title: 'b', parentId: a.id })
  const state = apply(emptyState(), [a, b])
  assert.deepEqual(run(state, { cid: 'x', at: new Date().toISOString(), type: 'update', kind: 'tasks', id: a.id, value: { parentId: b.id } }).changes, [])
})

test('filters', () => {
  const work = add('projects', { name: 'Work' })
  const sub = add('projects', { name: 'Platform', parentId: work.id })
  const state = apply(emptyState(), [
    work,
    sub,
    add('tasks', { title: 'late', projectId: work.id, priority: 1, due: { date: '2026-12-01' } }),
    add('tasks', { title: 'soon', projectId: sub.id, labels: ['deep-work'], due: { date: '2026-12-30' } }),
    add('tasks', { title: 'someday', projectId: INBOX }),
  ])
  const titles = (q: string) => runFilter(q, state, NOW).map((l) => l.tasks.map((t) => t.title).sort())
  assert.deepEqual(titles('overdue | no date'), [['late', 'someday']])
  assert.deepEqual(titles('##Work & !p1'), [['soon']])
  assert.deepEqual(titles('(p1 | @deep*) & 7 days'), [['soon']])
  assert.deepEqual(titles('#Work, #Inbox'), [['late'], ['someday']])
  assert.throws(() => titles('(p1 |'), /incomplete/i)
  assert.throws(() => titles('banana'), /Unrecognised/)
})

test('templates round trip', () => {
  const section = add('sections', { name: 'Prep, "first"', projectId: INBOX })
  const parent = add('tasks', { title: 'Plan', sectionId: section.id, priority: 2, order: 2 })
  const state = apply(emptyState(), [section, parent, add('tasks', { title: 'Book', parentId: parent.id, order: 3 })])
  const items = csvToTasks(projectToCsv(state, INBOX), 'seed', INBOX, emptyState(), new Date().toISOString())
  assert.deepEqual(items.map((i) => ('name' in i.value ? i.value.name : i.value.title)), ['Prep, "first"', 'Plan', 'Book'])
  const book = items[2]!.value as { parentId: string }
  assert.equal(book.parentId, items[1]!.value.id)
})

test('todoist import is idempotent and maps priority', () => {
  const data = {
    projects: [{ id: '1', name: 'Inbox', inbox_project: true }, { id: '2', name: 'Home', color: 'red' }],
    items: [
      { id: '11', project_id: '2', content: 'child', parent_id: '10', priority: 1 },
      { id: '10', project_id: '2', content: 'parent', priority: 4, due: { date: '2027-01-05', is_recurring: true, string: 'Every Tuesday' } },
    ],
  }
  let state = apply(emptyState(), mapTodoist(data))
  state = apply(state, mapTodoist(data))
  assert.equal(Object.keys(state.tasks).length, 2)
  assert.equal(state.tasks['td-10']!.priority, 1)
  assert.equal(state.tasks['td-10']!.due!.repeat, 'every tuesday')
  assert.equal(state.tasks['td-11']!.parentId, 'td-10')
  assert.match(toIcs(state), /SUMMARY:parent/)
})

test('fixed time zones, assignees', () => {
  const task = add('tasks', { title: 'call', due: { date: '2027-01-05', time: '09:00', tz: 'Australia/Melbourne' } })
  const state = apply(emptyState(), [task, add('reminders', { id: 'r', taskId: task.id, minutesBefore: 0 }), add('tasks', { title: 'theirs', assignee: 'sam' })])
  assert.equal(reminderTime(state, state.reminders.r!)!.toISOString(), '2027-01-04T22:00:00.000Z')
  assert.match(toIcs(state), /DTSTART:20270104T220000Z/)
  assert.deepEqual(runFilter('assigned to: sam', state)[0]!.tasks.map((t) => t.title), ['theirs'])
  assert.equal(parseQuickAdd('Review +sam', { people: ['sam'] }).assignee, 'sam')
  assert.equal(parseQuickAdd('Do 1 +1 review', { people: ['sam'] }).title, 'Do 1 +1 review')
})

test('relative reminders need a timed task, absolute reminders stand alone', () => {
  const state = emptyState()
  const reminder = { id: 'r', taskId: 'missing', minutesBefore: 10, urgent: false, at: null }
  assert.equal(reminderTime(state, reminder), null)
  const at = '2026-12-28T10:00:00.000Z'
  assert.equal(reminderTime(state, { ...reminder, at })?.toISOString(), at)
})

test('quick add anchors a relative repeat cutoff to the creation date', () => {
  for (const end of ['until tomorrow', 'ending in 1 day']) {
    const due = parseQuickAdd(`Water plants every day ${end}`, { now: NOW }).due!
    assert.equal(due.repeat, 'every day until 2026-12-29')
    assert.equal(advance(due.repeat!, NOW, NOW), '2026-12-29')
    assert.equal(advance(due.repeat!, '2026-12-29', '2026-12-29'), null)
  }
})

test('import retains the original instant for a fixed-zone reminder and calendar event', () => {
  const at = '2027-01-04T22:00:00Z'
  const state = apply(emptyState(), mapTodoist({
    items: [{ id: '1', content: 'Call', priority: 1, due: { date: at, timezone: 'Australia/Melbourne' } }],
    reminders: [{ id: '2', item_id: '1', type: 'relative', minute_offset: 0 }],
  }))
  const due = state.tasks['td-1']!.due!
  assert.equal(due.date, '2027-01-05')
  assert.equal(due.time, '09:00')
  assert.equal(due.tz, 'Australia/Melbourne')
  assert.equal(reminderTime(state, state.reminders['td-2']!)!.getTime(), Date.parse(at))
  assert.match(toIcs(state), /DTSTART:20270104T220000Z/)
})

test('detail and quick add start on the first matching day and keep the same cutoff', () => {
  const text = 'every friday until next week'
  const schedule = firstOccurrence(text, NOW)
  assert.deepEqual(schedule, { date: '2027-01-01', repeat: 'every friday until 2027-01-04' })
  assert.deepEqual(parseQuickAdd('Review ' + text, { now: NOW }).due, schedule)
  assert.equal(firstOccurrence('every friday', NOW, '2027-01-02')?.date, '2027-01-08')
  assert.equal(firstOccurrence('every friday until tomorrow', NOW), null)
})
