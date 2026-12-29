import assert from 'node:assert/strict'
import { test } from 'node:test'
import { add, taskCommand, update } from '../src/core/actions.ts'
import {
  isProjectArchived,
  parentPath,
  projectAncestors,
  projectImpact,
  projectMoveChoices,
  projectMoveError,
  projectPath,
  projectSubtree,
  visibleProjects,
} from '../src/core/projects.ts'
import { emptyState, run, type Command } from '../src/core/reducer.ts'
import { INBOX } from '../src/core/types.ts'
import { openTasks } from '../src/core/views.ts'

const apply = (state: ReturnType<typeof emptyState>, commands: Command[]) => commands.reduce((s, c) => run(s, c).state, state)

test('duplicate project names are distinguished by parent path', () => {
  const work = add('projects', { name: 'Work', order: 1 })
  const personal = add('projects', { name: 'Personal', order: 2 })
  const workSite = add('projects', { name: 'Website', parentId: work.id, order: 1 })
  const personalSite = add('projects', { name: 'Website', parentId: personal.id, order: 1 })
  const state = apply(emptyState(), [work, personal, workSite, personalSite])

  assert.equal(parentPath(state, workSite.id), 'Work')
  assert.equal(parentPath(state, personalSite.id), 'Personal')
  assert.equal(projectPath(state, workSite.id), 'Work / Website')
  assert.equal(projectPath(state, personalSite.id), 'Personal / Website')

  const choices = projectMoveChoices(state, work.id)
  assert.equal(choices.find((c) => c.project.id === workSite.id)?.parentPath, 'Work')
  assert.equal(choices.find((c) => c.project.id === personalSite.id)?.parentPath, 'Personal')
})

test('project moves reject cycles, self parents and invalid destinations', () => {
  const work = add('projects', { name: 'Work' })
  const platform = add('projects', { name: 'Platform', parentId: work.id })
  const api = add('projects', { name: 'API', parentId: platform.id })
  const archive = add('projects', { name: 'Archive', archived: true })
  const state = apply(emptyState(), [work, platform, api, archive])

  assert.match(projectMoveError(state, work.id, work.id) ?? '', /itself/)
  assert.match(projectMoveError(state, work.id, platform.id) ?? '', /sub-projects/)
  assert.match(projectMoveError(state, work.id, api.id) ?? '', /sub-projects/)
  assert.match(projectMoveError(state, platform.id, api.id) ?? '', /sub-projects/)
  assert.match(projectMoveError(state, work.id, INBOX) ?? '', /Inbox/)
  assert.match(projectMoveError(state, work.id, archive.id) ?? '', /Restore/)
  assert.match(projectMoveError(state, work.id, 'missing') ?? '', /existing/)

  for (const parentId of [work.id, platform.id, api.id, INBOX, archive.id, 'missing']) {
    assert.deepEqual(run(state, update('projects', work.id, { parentId })).changes, [], `move to ${parentId} should be rejected`)
  }
  assert.deepEqual(run(state, update('projects', platform.id, { parentId: api.id })).changes, [])
  assert.equal(run(state, update('projects', INBOX, { parentId: work.id })).state.projects[INBOX]!.parentId, null)
  assert.deepEqual(run(state, add('projects', { name: 'Bad child', parentId: archive.id })).changes, [])

  const moved = run(state, update('projects', api.id, { parentId: work.id })).state
  assert.equal(moved.projects[api.id]!.parentId, work.id)
  assert.deepEqual(projectAncestors(moved, api.id).map((p) => p.id), [work.id])

  const top = run(state, update('projects', api.id, { parentId: null })).state
  assert.equal(top.projects[api.id]!.parentId, null)
  assert.equal(parentPath(top, api.id), '')
})

test('moving a project keeps sections, tasks, favourites and child projects attached', () => {
  const work = add('projects', { name: 'Work', order: 1 })
  const personal = add('projects', { name: 'Personal', order: 2 })
  const platform = add('projects', { name: 'Platform', parentId: work.id, favorite: true })
  const api = add('projects', { name: 'API', parentId: platform.id, favorite: true })
  const section = add('sections', { name: 'Launch', projectId: platform.id })
  const task = add('tasks', { title: 'Ship it', projectId: platform.id, sectionId: section.id })
  const childTask = add('tasks', { title: 'Document API', projectId: api.id })
  const state = apply(emptyState(), [work, personal, platform, api, section, task, childTask])

  const moved = run(state, update('projects', platform.id, { parentId: personal.id })).state
  assert.equal(moved.projects[platform.id]!.parentId, personal.id)
  assert.equal(moved.projects[platform.id]!.favorite, true)
  assert.equal(moved.projects[api.id]!.parentId, platform.id)
  assert.equal(moved.projects[api.id]!.favorite, true)
  assert.equal(moved.sections[section.id]!.projectId, platform.id)
  assert.equal(moved.tasks[task.id]!.projectId, platform.id)
  assert.equal(moved.tasks[task.id]!.sectionId, section.id)
  assert.equal(moved.tasks[childTask.id]!.projectId, api.id)
  assert.equal(projectPath(moved, api.id), 'Personal / Platform / API')
  assert.deepEqual(openTasks(moved).map((t) => t.id).sort(), [task.id, childTask.id].sort())
  assert.deepEqual(projectSubtree(moved, platform.id).map((p) => p.id).sort(), [platform.id, api.id].sort())
})

test('archive reports impact, hides the branch, and restores without losing contents', () => {
  const work = add('projects', { name: 'Work', favorite: true })
  const child = add('projects', { name: 'Platform', parentId: work.id, favorite: true })
  const section = add('sections', { name: 'Launch', projectId: work.id })
  const childSection = add('sections', { name: 'Docs', projectId: child.id })
  const open = add('tasks', { title: 'Open work', projectId: work.id, sectionId: section.id })
  const done = add('tasks', { title: 'Done work', projectId: work.id })
  const nested = add('tasks', { title: 'Nested work', projectId: child.id, sectionId: childSection.id })
  let state = apply(emptyState(), [work, child, section, childSection, open, done, nested])
  state = apply(state, [taskCommand('complete', done.id)])

  const impact = projectImpact(state, work.id)
  assert.deepEqual(impact, { tasks: 3, openTasks: 2, completedTasks: 1, sections: 2, childProjects: 1, subProjects: 1, favourites: 2 })

  state = run(state, update('projects', work.id, { archived: true })).state
  assert.equal(isProjectArchived(state, work.id), true)
  assert.equal(isProjectArchived(state, child.id), true)
  assert.equal(visibleProjects(state).length, 0)
  assert.deepEqual(openTasks(state), [])
  assert.equal(state.tasks[open.id]!.projectId, work.id)
  assert.equal(state.sections[section.id]!.projectId, work.id)
  assert.equal(state.projects[child.id]!.parentId, work.id)

  state = run(state, update('projects', work.id, { archived: false })).state
  assert.equal(isProjectArchived(state, work.id), false)
  assert.equal(isProjectArchived(state, child.id), false)
  assert.deepEqual(visibleProjects(state).map((p) => p.id).sort(), [work.id, child.id].sort())
  assert.deepEqual(openTasks(state).map((t) => t.id).sort(), [open.id, nested.id].sort())
  assert.equal(state.tasks[done.id]!.completedAt !== null, true)
  assert.equal(state.projects[work.id]!.favorite, true)
  assert.equal(state.projects[child.id]!.favorite, true)
})
