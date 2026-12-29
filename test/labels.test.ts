import assert from 'node:assert/strict'
import { test } from 'node:test'
import { add, remove, update } from '../src/core/actions.ts'
import { runFilter } from '../src/core/filter.ts'
import {
  filterReferencesLabel,
  labelFilters,
  labelNameError,
  labelTasks,
  normalizeLabelName,
  openTaskCount,
  renameLabelInQuery,
} from '../src/core/labels.ts'
import { applyChanges, emptyState, run, type Command } from '../src/core/reducer.ts'
import type { State } from '../src/core/types.ts'

const apply = (state: State, commands: Command[]) => commands.reduce((s, c) => run(s, c).state, state)

test('label names are trimmed and case-only duplicates are rejected without losing other edits', () => {
  assert.equal(normalizeLabelName('  Errand  '), 'Errand')
  assert.equal(normalizeLabelName('  Deep   Work '), 'Deep-Work')

  let state = emptyState()
  state = apply(state, [add('labels', { id: 'l1', name: '  Errand  ', color: 'yuzu' })])
  assert.equal(state.labels.l1!.name, 'Errand')

  assert.match(labelNameError(state.labels, '  errand ')!, /"Errand" already exists/)
  assert.equal(labelNameError(state.labels, 'Errands'), null)
  assert.equal(labelNameError(state.labels, '  errand ', 'l1'), null)
  assert.match(labelNameError(state.labels, '   ')!, /empty/i)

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
