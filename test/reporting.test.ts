import assert from 'node:assert/strict'
import { test } from 'node:test'
import { today } from '../src/core/dates.ts'
import { emptyState, run, type Command } from '../src/core/reducer.ts'
import { stats } from '../src/core/views.ts'
import { reportingState } from '../src/web/reporting.ts'

let n = 0
const at = '2026-12-30T00:00:00.000Z'
const day = today(new Date(at))
const command = (body: Record<string, unknown>): Command => ({ cid: `reporting-${n++}`, at, ...body } as Command)

test('reporting hides archived projects and every descendant branch from projects, tasks, activity and stats', () => {
  let state = emptyState()
  const apply = (cmd: Command) => {
    state = run(state, cmd).state
  }
  apply(command({ type: 'add', kind: 'projects', id: 'p-live', value: { name: 'Live', order: 1 } }))
  apply(command({ type: 'add', kind: 'projects', id: 'p-archived', value: { name: 'Archived', order: 2, archived: true } }))
  apply(command({ type: 'add', kind: 'projects', id: 'p-child', value: { name: 'Child of archived', order: 3, parentId: 'p-archived' } }))
  apply(command({ type: 'add', kind: 'projects', id: 'p-grandchild', value: { name: 'Grandchild', order: 4, parentId: 'p-child' } }))
  apply(command({ type: 'add', kind: 'tasks', id: 't-live', value: { title: 'Live task', projectId: 'p-live', order: 1 } }))
  apply(command({ type: 'add', kind: 'tasks', id: 't-child', value: { title: 'Hidden child task', projectId: 'p-child', order: 2 } }))
  apply(command({ type: 'add', kind: 'tasks', id: 't-grandchild', value: { title: 'Hidden grandchild task', projectId: 'p-grandchild', order: 3 } }))
  apply(command({ type: 'complete', id: 't-live' }))
  apply(command({ type: 'complete', id: 't-child' }))
  apply(command({ type: 'complete', id: 't-grandchild' }))

  assert.equal(Object.keys(state.tasks).length, 3)
  assert.equal(Object.values(state.activity).filter((entry) => entry.action === 'completed').length, 3)
  assert.equal(stats(state, day).today, 3)

  const report = reportingState(state)
  assert.deepEqual(Object.values(report.projects).map((p) => p.name).sort(), ['Inbox', 'Live'])
  assert.deepEqual(Object.keys(report.tasks), ['t-live'])
  assert.ok(Object.values(report.activity).every((entry) => !entry.projectId || entry.projectId === 'p-live'))
  assert.equal(Object.values(report.activity).filter((entry) => entry.action === 'completed').length, 1)
  assert.equal(stats(report, day).today, 1)

  // Original state stays untouched; reporting is a pure read view.
  assert.equal(Object.keys(state.projects).length, 5)
  assert.equal(Object.keys(state.tasks).length, 3)
})

test('reporting keeps direct archived projects out of the project list while retaining unarchived branches', () => {
  let state = emptyState()
  state = run(state, command({ type: 'add', kind: 'projects', id: 'p-active', value: { name: 'Active', order: 1 } })).state
  state = run(state, command({ type: 'add', kind: 'projects', id: 'p-old', value: { name: 'Old', order: 2, archived: true } })).state
  state = run(state, command({ type: 'add', kind: 'projects', id: 'p-old-child', value: { name: 'Old child', order: 3, parentId: 'p-old' } })).state
  state = run(state, command({ type: 'add', kind: 'tasks', id: 't-old', value: { title: 'Old work', projectId: 'p-old', order: 1 } })).state

  const report = reportingState(state)
  assert.equal(Object.values(report.projects).some((p) => p.name === 'Old'), false)
  assert.equal(Object.values(report.projects).some((p) => p.name === 'Old child'), false)
  assert.equal(Object.values(report.projects).some((p) => p.name === 'Active'), true)
  assert.equal(Object.keys(report.tasks).length, 0)
})
