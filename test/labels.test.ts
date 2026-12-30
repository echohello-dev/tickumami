import assert from 'node:assert/strict'
import { test } from 'node:test'
import { add, quickAddCommands, remove, update } from '../src/core/actions.ts'
import { runFilter } from '../src/core/filter.ts'
import {
  filterReferencesLabel,
  hasLabelSyntax,
  labelFilters,
  labelManagerName,
  labelNameError,
  labelTasks,
  normalizeLabelName,
  openTaskCount,
  renameLabelInQuery,
} from '../src/core/labels.ts'
import { applyChanges, defaults, emptyState, run, type Command } from '../src/core/reducer.ts'
import { mapTodoist } from '../src/core/todoist-map.ts'
import type { State } from '../src/core/types.ts'
import { openTasks } from '../src/core/views.ts'

const apply = (state: State, commands: Command[]) => commands.reduce((s, c) => run(s, c).state, state)

test('label names are trimmed and case-only duplicates are rejected without losing other edits', () => {
  assert.equal(normalizeLabelName('  Errand  '), 'Errand')
  assert.equal(normalizeLabelName('  Deep   Work '), 'Deep   Work')
  assert.equal(labelManagerName('  Deep   Work '), 'Deep-Work')

  let state = emptyState()
  state = apply(state, [add('labels', { id: 'l1', name: '  Errand  ', color: 'yuzu' })])
  assert.equal(state.labels.l1!.name, 'Errand')

  assert.match(labelNameError(state.labels, '  errand ')!, /"Errand" already exists/)
  assert.equal(labelNameError(state.labels, 'Errands'), null)
  assert.equal(labelNameError(state.labels, '  errand ', 'l1'), null)
  assert.match(labelNameError(state.labels, '   ')!, /empty/i)
  const withHyphen = apply(emptyState(), [add('labels', { id: 'l3', name: 'Deep-Work' })])
  assert.match(labelNameError(withHyphen.labels, '  Deep   Work ')!, /"Deep-Work" already exists/)

  const duplicateAdd = run(state, add('labels', { id: 'l2', name: 'ERRAND' }))
  assert.equal(duplicateAdd.state.labels.l2, undefined)
  assert.equal(Object.keys(duplicateAdd.state.labels).length, 1)

  state = apply(state, [
    add('labels', { id: 'l2', name: 'Errands' }),
    add('tasks', { id: 't1', title: 'Sort receipts', labels: ['Errands'] }),
  ])
  const conflictingRename = run(state, update('labels', 'l1', { name: 'errands' }))
  assert.equal(conflictingRename.state.labels.l1!.name, 'Errand')
  assert.deepEqual(conflictingRename.state.tasks.t1!.labels, ['Errands'])
  assert.deepEqual(conflictingRename.changes, [])

  state = apply(state, [update('labels', 'l1', { color: 'plum' })])
  assert.equal(state.labels.l1!.color, 'plum')

  state = apply(state, [add('tasks', { id: 't2', title: 'Buy stamps', labels: ['Errand'] })])
  state = apply(state, [update('labels', 'l1', { name: 'ERRAND' })])
  assert.equal(state.labels.l1!.name, 'ERRAND')
  assert.deepEqual(state.tasks.t2!.labels, ['ERRAND'])
})

test('renaming updates open and completed assignments and only exact saved filter terms', () => {
  let state = apply(emptyState(), [
    add('labels', { id: 'l1', name: 'errand', color: 'yuzu' }),
    add('labels', { id: 'l2', name: 'errands', color: 'plum' }),
    add('tasks', { id: 'open', title: 'Buy stamps', labels: ['errand'] }),
    add('tasks', { id: 'done', title: 'Return parcel', labels: ['errand'], completedAt: '2026-12-28T10:00:00.000Z' }),
    add('tasks', { id: 'similar', title: 'Sort receipts', labels: ['errands'] }),
    add('filters', { id: 'f1', name: 'Errand only', query: '@errand & !@errands' }),
    add('filters', { id: 'f2', name: 'Mixed', query: '@errand*, search:@errand | (@errand)' }),
    add('filters', { id: 'f3', name: 'Similar', query: '@errands' }),
  ])

  assert.equal(openTaskCount(state, 'errand'), 1)
  assert.equal(openTaskCount(state, 'errands'), 1)
  assert.deepEqual(labelTasks(state, 'errand').map((t) => t.id), ['open', 'done'])
  assert.deepEqual(labelFilters(state, 'errand').map((f) => f.id), ['f1', 'f2'])
  assert.equal(filterReferencesLabel('@errands', 'errand'), false)
  assert.equal(filterReferencesLabel('@errand', 'errand'), true)
  assert.equal(filterReferencesLabel('(!@errand)|@home', 'errand'), true)
  assert.equal(
    renameLabelInQuery('!@errand & @errands, @errand | @errand*', 'errand', 'personal'),
    '!@personal & @errands, @personal | @errand*',
  )
  assert.equal(renameLabelInQuery('@home bills | !@home', 'home bills', 'family'), '@family | !@home')

  state = apply(state, [update('labels', 'l1', { name: '  personal  ' })])
  assert.equal(state.labels.l1!.name, 'personal')
  assert.equal(state.labels.l2!.name, 'errands')
  assert.deepEqual(state.tasks.open!.labels, ['personal'])
  assert.deepEqual(state.tasks.done!.labels, ['personal'])
  assert.deepEqual(state.tasks.similar!.labels, ['errands'])
  assert.equal(state.filters.f1!.query, '@personal & !@errands')
  assert.equal(state.filters.f2!.query, '@errand*, search:@errand | (@personal)')
  assert.equal(state.filters.f3!.query, '@errands')

  const titles = (query: string) => runFilter(query, state, '2026-12-28')[0]!.tasks.map((t) => t.id)
  assert.deepEqual(titles('@personal'), ['open'])
  assert.deepEqual(titles('@errand & !@errands'), [])
  assert.deepEqual(titles('@errands'), ['similar'])
})

test('renaming and removing can be undone without losing assignments or filter terms', () => {
  const state = apply(emptyState(), [
    add('labels', { id: 'l1', name: 'errand' }),
    add('tasks', { id: 'open', title: 'Buy stamps', labels: ['errand'] }),
    add('tasks', { id: 'done', title: 'Return parcel', labels: ['errand'], completedAt: '2026-12-28T10:00:00.000Z' }),
    add('filters', { id: 'f1', name: 'Errand only', query: '@errand & today' }),
  ])

  const renamed = run(state, update('labels', 'l1', { name: 'personal' }))
  assert.equal(renamed.state.filters.f1!.query, '@personal & today')
  const undoneRename = applyChanges(renamed.state, renamed.inverse).state
  assert.equal(undoneRename.labels.l1!.name, 'errand')
  assert.deepEqual(undoneRename.tasks.open!.labels, ['errand'])
  assert.deepEqual(undoneRename.tasks.done!.labels, ['errand'])
  assert.equal(undoneRename.filters.f1!.query, '@errand & today')

  const removed = run(state, remove('labels', 'l1'))
  assert.deepEqual(Object.keys(removed.state.tasks).sort(), ['done', 'open'])
  assert.deepEqual(removed.state.tasks.open!.labels, [])
  assert.deepEqual(removed.state.tasks.done!.labels, [])
  const undoneRemove = applyChanges(removed.state, removed.inverse).state
  assert.equal(undoneRemove.labels.l1!.name, 'errand')
  assert.deepEqual(undoneRemove.tasks.open!.labels, ['errand'])
  assert.deepEqual(undoneRemove.tasks.done!.labels, ['errand'])
})

test('removing a label strips assignments from open and completed tasks without deleting tasks or similar labels', () => {
  let state = apply(emptyState(), [
    add('labels', { id: 'l1', name: 'errand' }),
    add('labels', { id: 'l2', name: 'errands' }),
    add('tasks', { id: 'open', title: 'Buy stamps', labels: ['errand'] }),
    add('tasks', { id: 'done', title: 'Return parcel', labels: ['errand', 'errands'], completedAt: '2026-12-28T10:00:00.000Z' }),
    add('tasks', { id: 'other', title: 'Sort receipts', labels: ['errands'] }),
    add('filters', { id: 'f1', name: 'Errand only', query: '@errand & !@errands' }),
    add('filters', { id: 'f2', name: 'Similar', query: '@errands' }),
  ])

  assert.deepEqual(labelTasks(state, 'errand').map((t) => t.id), ['open', 'done'])
  assert.deepEqual(labelFilters(state, 'errand').map((f) => f.id), ['f1'])

  state = apply(state, [remove('labels', 'l1')])
  assert.equal(state.labels.l1, undefined)
  assert.equal(state.labels.l2!.name, 'errands')
  assert.deepEqual(state.tasks.open!.labels, [])
  assert.deepEqual(state.tasks.done!.labels, ['errands'])
  assert.deepEqual(state.tasks.other!.labels, ['errands'])
  assert.deepEqual(Object.keys(state.tasks).sort(), ['done', 'open', 'other'])
  assert.equal(state.filters.f1!.query, '@errand & !@errands')
  assert.equal(state.filters.f2!.query, '@errands')
})

test('imported labels with spaces keep their tasks, filters, renames and removals attached', () => {
  const now = '2026-12-28'
  const state = apply(emptyState(), mapTodoist({
    labels: [{ id: '1', name: 'waiting for' }],
    filters: [{ id: '20', name: 'Waiting', query: '@waiting for' }],
    items: [{ id: '10', content: 'Chase parcel', labels: ['waiting for'] }],
  }))
  const label = state.labels['td-1']!
  assert.equal(label.name, 'waiting for')
  assert.deepEqual(state.tasks['td-10']!.labels, ['waiting for'])
  assert.equal(openTaskCount(state, 'waiting for'), 1)
  assert.deepEqual(labelTasks(state, 'waiting for').map((t) => t.id), ['td-10'])
  assert.deepEqual(labelFilters(state, 'waiting for').map((f) => f.id), ['td-20'])
  assert.deepEqual(runFilter('@waiting for', state, now)[0]!.tasks.map((t) => t.id), ['td-10'])

  const renamed = run(state, update('labels', 'td-1', { name: 'waiting on' }))
  assert.equal(renamed.state.labels['td-1']!.name, 'waiting on')
  assert.deepEqual(renamed.state.tasks['td-10']!.labels, ['waiting on'])
  assert.equal(renamed.state.filters['td-20']!.query, '@waiting on')
  assert.deepEqual(runFilter('@waiting on', renamed.state, now)[0]!.tasks.map((t) => t.id), ['td-10'])

  const removed = run(renamed.state, remove('labels', 'td-1'))
  assert.deepEqual(removed.state.tasks['td-10']!.labels, [])
  assert.equal(Object.keys(removed.state.tasks).length, 1)
})

test('case variants on tasks follow the label record through counts, renames, filters and removals', () => {
  // Offline clients and one-line duplicate tags can send a case variant that loses to an existing record.
  let conflicting = apply(emptyState(), [add('labels', { id: 'l1', name: 'Work' })])
  conflicting = apply(conflicting, [
    add('labels', { id: 'l2', name: 'work' }),
    add('tasks', { id: 'offline', title: 'Offline task', labels: ['work', 'Work'] }),
  ])
  assert.equal(Object.keys(conflicting.labels).length, 1)
  assert.deepEqual(conflicting.tasks.offline!.labels, ['Work'])
  assert.equal(openTaskCount(conflicting, 'Work'), 1)

  const made = quickAddCommands(emptyState(), 'Call @foo @Foo')
  const quick = apply(emptyState(), made.commands)
  assert.deepEqual(Object.values(quick.labels).map((label) => label.name), ['foo'])
  assert.deepEqual(quick.tasks[made.taskId]!.labels, ['foo'])

  // Legacy state may already hold case variants; helpers, rename and removal still match them.
  let legacy = apply(emptyState(), [
    add('labels', { id: 'l1', name: 'Work' }),
    add('tasks', { id: 'open', title: 'Fix', labels: ['work'] }),
    add('tasks', { id: 'done', title: 'Ship', labels: ['work', 'WORK'], completedAt: '2026-12-28T10:00:00.000Z' }),
    add('tasks', { id: 'other', title: 'Rest', labels: ['Workout'] }),
    add('filters', { id: 'f1', name: 'Work', query: '@work' }),
  ])
  legacy = {
    ...legacy,
    tasks: {
      ...legacy.tasks,
      open: { ...legacy.tasks.open!, labels: ['work'] },
      done: { ...legacy.tasks.done!, labels: ['work', 'WORK'] },
    },
  }
  assert.equal(openTaskCount(legacy, 'Work'), 1)
  assert.deepEqual(labelTasks(legacy, 'Work').map((t) => t.id), ['open', 'done'])
  assert.deepEqual(labelFilters(legacy, 'Work').map((f) => f.id), ['f1'])

  const renamed = run(legacy, update('labels', 'l1', { name: 'Job' }))
  assert.deepEqual(renamed.state.tasks.open!.labels, ['Job'])
  assert.deepEqual(renamed.state.tasks.done!.labels, ['Job'])
  assert.deepEqual(renamed.state.tasks.other!.labels, ['Workout'])
  assert.equal(renamed.state.filters.f1!.query, '@Job')
  assert.deepEqual(runFilter('@Job', renamed.state, '2026-12-28')[0]!.tasks.map((t) => t.id), ['open'])

  const removed = run(legacy, remove('labels', 'l1'))
  assert.deepEqual(removed.state.tasks.open!.labels, [])
  assert.deepEqual(removed.state.tasks.done!.labels, [])
  assert.deepEqual(removed.state.tasks.other!.labels, ['Workout'])
  assert.equal(Object.keys(removed.state.tasks).length, 3)

  // A record arriving later canonicalises matching task labels too.
  let late = apply(emptyState(), [add('tasks', { id: 'legacy', title: 'Legacy', labels: ['work'] })])
  late = apply(late, [add('labels', { id: 'l1', name: 'Work' })])
  assert.deepEqual(late.tasks.legacy!.labels, ['Work'])
})

test('filter syntax is blocked in the label manager while imported and quick-add records stay attached', () => {
  let state = apply(emptyState(), [
    add('labels', { id: 'l1', name: 'errand' }),
    add('labels', { id: 'l2', name: 'home' }),
    add('tasks', { id: 't1', title: 'Buy stamps', labels: ['errand', 'home'] }),
    add('filters', { id: 'f1', name: 'Errand', query: '@errand' }),
  ])
  for (const bad of ['R&D', 'a|b', 'a!b', 'a(b)', 'a,b', 'a*b']) {
    assert.match(labelNameError(state.labels, bad)!, /cannot contain/)
    assert.deepEqual(run(state, update('labels', 'l1', { name: bad })).changes, [])
  }
  assert.equal(hasLabelSyntax('waiting for'), false)
  assert.equal(hasLabelSyntax('home-2'), false)

  state = apply(state, [update('labels', 'l1', { color: 'sea' })])
  assert.equal(state.labels.l1!.color, 'sea')
  assert.equal(state.filters.f1!.query, '@errand')
  assert.deepEqual(state.tasks.t1!.labels, ['errand', 'home'])
  assert.deepEqual(runFilter('@errand', state, '2026-12-28')[0]!.tasks.map((t) => t.id), ['t1'])

  const imported = apply(emptyState(), mapTodoist({
    labels: [{ id: '1', name: 'R&D' }, { id: '2', name: 'home (old)' }],
    items: [{ id: '10', content: 'Chase parcel', labels: ['r&d', 'home (old)'] }],
  }))
  assert.deepEqual(Object.values(imported.labels).map((label) => label.name).sort(), ['R&D', 'home (old)'])
  assert.deepEqual(imported.tasks['td-10']!.labels, ['R&D', 'home (old)'])
  assert.equal(openTaskCount(imported, 'R&D'), 1)
  assert.deepEqual(labelTasks(imported, 'home (old)').map((t) => t.id), ['td-10'])

  const quick = quickAddCommands(emptyState(), 'Call @bob, @alice')
  const quickState = apply(emptyState(), quick.commands)
  assert.deepEqual(Object.values(quickState.labels).map((label) => label.name).sort(), ['alice', 'bob,'])
  assert.deepEqual(quickState.tasks[quick.taskId]!.labels, ['bob,', 'alice'])
  assert.equal(openTaskCount(quickState, 'bob,'), 1)

  const renamed = run(imported, update('labels', 'td-1', { name: 'RnD' }))
  assert.equal(renamed.state.labels['td-1']!.name, 'RnD')
  assert.deepEqual(renamed.state.tasks['td-10']!.labels, ['RnD', 'home (old)'])
})

test('label open counts use openTasks for archived project ancestry', () => {
  const state = apply(emptyState(), [
    add('projects', { id: 'portfolio', name: 'Portfolio', archived: true, order: 1 }),
    add('projects', { id: 'child', name: 'Child', parentId: 'portfolio', order: 2 }),
    add('labels', { id: 'l1', name: 'focus' }),
    add('tasks', { id: 'parent-task', title: 'Parent task', projectId: 'portfolio', labels: ['focus'] }),
    add('tasks', { id: 'child-task', title: 'Child task', projectId: 'child', labels: ['focus'] }),
    add('tasks', { id: 'inbox-task', title: 'Inbox task', labels: ['focus'] }),
    add('tasks', { id: 'done-task', title: 'Done task', labels: ['focus'], completedAt: '2026-12-28T10:00:00.000Z' }),
  ])
  assert.equal(openTasks(state).some((t) => t.id === 'parent-task'), false)
  assert.equal(openTaskCount(state, 'focus'), openTasks(state).filter((t) => t.labels.includes('focus')).length)
})

test('legacy label records that differ only by case stay separate through edits, rename and removal', () => {
  const base = emptyState()
  const task = (id: string, title: string, labels: string[]) => ({ ...defaults.tasks({ id, title, labels }), createdAt: '2026-12-28T00:00:00.000Z' })
  const filter = (id: string, name: string, query: string) => defaults.filters({ id, name, query })
  const legacy: State = {
    ...base,
    labels: {
      lower: { id: 'lower', name: 'work', color: 'sesame', order: 1, favorite: false },
      upper: { id: 'upper', name: 'Work', color: 'plum', order: 2, favorite: false },
    },
    tasks: {
      lowerTask: task('lowerTask', 'Lower task', ['work', 'Work']),
      upperTask: task('upperTask', 'Upper task', ['Work']),
    },
    filters: {
      lowerFilter: filter('lowerFilter', 'Lower filter', '@work'),
      upperFilter: filter('upperFilter', 'Upper filter', '@Work'),
    },
  }
  assert.equal(openTaskCount(legacy, 'work'), 1)
  assert.equal(openTaskCount(legacy, 'Work'), 2)
  assert.deepEqual(labelTasks(legacy, 'work').map((t) => t.id), ['lowerTask'])
  assert.deepEqual(labelTasks(legacy, 'Work').map((t) => t.id), ['lowerTask', 'upperTask'])
  assert.deepEqual(labelFilters(legacy, 'work').map((f) => f.id), ['lowerFilter'])
  assert.deepEqual(labelFilters(legacy, 'Work').map((f) => f.id), ['upperFilter'])

  const reordered = run(legacy, update('tasks', 'lowerTask', { order: 5 }))
  assert.deepEqual(reordered.state.tasks.lowerTask!.labels, ['work', 'Work'])
  assert.deepEqual(reordered.state.tasks.upperTask!.labels, ['Work'])

  const renamed = run(legacy, update('labels', 'lower', { name: 'personal' }))
  assert.equal(renamed.state.labels.lower!.name, 'personal')
  assert.equal(renamed.state.labels.upper!.name, 'Work')
  assert.deepEqual(renamed.state.tasks.lowerTask!.labels, ['personal', 'Work'])
  assert.deepEqual(renamed.state.tasks.upperTask!.labels, ['Work'])
  assert.equal(renamed.state.filters.lowerFilter!.query, '@personal')
  assert.equal(renamed.state.filters.upperFilter!.query, '@Work')

  const removed = run(legacy, remove('labels', 'lower'))
  assert.deepEqual(removed.state.tasks.lowerTask!.labels, ['Work'])
  assert.deepEqual(removed.state.tasks.upperTask!.labels, ['Work'])
  assert.equal(removed.state.labels.upper!.name, 'Work')
  assert.equal(removed.state.filters.lowerFilter!.query, '@work')
  assert.equal(removed.state.filters.upperFilter!.query, '@Work')

  let fallback = apply(emptyState(), [
    add('labels', { id: 'l', name: 'Work' }),
    add('tasks', { id: 't', title: 'Fix', labels: ['work'] }),
  ])
  assert.deepEqual(fallback.tasks.t!.labels, ['Work'])
  fallback = { ...fallback, tasks: { ...fallback.tasks, t: { ...fallback.tasks.t!, labels: ['WORK'] } } }
  fallback = apply(fallback, [update('tasks', 't', { order: 4 })])
  assert.deepEqual(fallback.tasks.t!.labels, ['Work'])

  const ambiguous: State = { ...legacy, tasks: { ...legacy.tasks, odd: task('odd', 'Odd task', ['WORK']) } }
  const oddUpdated = run(ambiguous, update('tasks', 'odd', { order: 6 }))
  assert.deepEqual(oddUpdated.state.tasks.odd!.labels, ['WORK'])
})
