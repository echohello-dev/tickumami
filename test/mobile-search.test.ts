import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildBoardColumns,
  filterQuickViews,
  isProjectBranchArchived,
  keyboardInsetForFrame,
  normalizeServerScope,
  parseRecentSearches,
  pushRecentSearch,
  recentSearchesKey,
  removeRecentSearch,
  resolveProjectLayout,
  searchWorkspace,
  toggleProjectLayout,
} from '../mobile/src/lib/search.ts'
import { add, taskCommand, update } from '../src/core/actions.ts'
import { emptyState, run, type Command } from '../src/core/reducer.ts'
import type { State } from '../src/core/types.ts'

function apply(state: State, commands: Command[]): State {
  let next = state
  for (const cmd of commands) next = run(next, cmd).state
  return next
}

function fixture(): State {
  return apply(emptyState(), [
    add('projects', { id: 'p-home', name: 'Home', description: 'House chores', order: 1 }),
    add('projects', { id: 'p-work', name: 'Work', description: 'Quarterly roadmap', order: 2, sort: 'priority' }),
    add('projects', { id: 'p-old', name: 'Archive Me', archived: true, order: 3 }),
    add('sections', { id: 's-todo', projectId: 'p-work', name: 'To do', order: 1 }),
    add('sections', { id: 's-doing', projectId: 'p-work', name: 'In progress', order: 2 }),
    add('sections', { id: 's-done', projectId: 'p-work', name: 'Review', order: 3, collapsed: true }),
    add('labels', { id: 'l-errand', name: 'errand', order: 1 }),
    add('labels', { id: 'l-urgent', name: 'urgent', order: 2 }),
    add('filters', { id: 'f-morning', name: 'Morning focus', query: 'today & p1', order: 1 }),
    add('tasks', {
      id: 't-milk',
      title: 'Buy oat milk',
      description: 'Check the corner market',
      projectId: 'p-home',
      labels: ['errand'],
      order: 1,
    }),
    add('tasks', {
      id: 't-spec',
      title: 'Write rollout notes',
      description: 'Share with engineering',
      projectId: 'p-work',
      sectionId: 's-todo',
      priority: 2,
      assignee: 'sam',
      order: 1,
    }),
    add('tasks', {
      id: 't-spec-sub1',
      title: 'Draft summary',
      projectId: 'p-work',
      sectionId: 's-todo',
      parentId: 't-spec',
      order: 1,
    }),
    add('tasks', {
      id: 't-spec-sub2',
      title: 'Proofread checklist',
      projectId: 'p-work',
      sectionId: 's-todo',
      parentId: 't-spec',
      order: 2,
    }),
    taskCommand('complete', 't-spec-sub1'),
    add('tasks', {
      id: 't-api',
      title: 'Audit API latency',
      projectId: 'p-work',
      sectionId: 's-todo',
      priority: 1,
      order: 2,
    }),
    add('tasks', {
      id: 't-unsectioned',
      title: 'Sort backlog',
      projectId: 'p-work',
      sectionId: null,
      priority: 3,
      order: 3,
    }),
    add('tasks', {
      id: 't-stale-sec',
      title: 'Orphaned section task',
      projectId: 'p-work',
      sectionId: 's-missing',
      priority: 4,
      order: 4,
    }),
    add('tasks', {
      id: 't-completed',
      title: 'Buy oat cookies',
      projectId: 'p-home',
      order: 5,
    }),
    taskCommand('complete', 't-completed'),
    add('tasks', {
      id: 't-archived',
      title: 'Buy oat flakes',
      projectId: 'p-old',
      order: 6,
    }),
    add('comments', {
      id: 'c-1',
      taskId: 't-api',
      body: 'Check p99 spike after deploy',
      createdAt: '2026-12-28T01:00:00.000Z',
    }),
    add('comments', {
      id: 'c-2',
      taskId: 't-completed',
      body: 'Bought oat brand from bakery',
      createdAt: '2026-12-28T02:00:00.000Z',
    }),
    add('comments', {
      id: 'c-3',
      projectId: 'p-work',
      body: 'Roadmap sync every Tuesday',
      createdAt: '2026-12-28T03:00:00.000Z',
    }),
  ])
}

test('searchWorkspace matches across tasks, labels, projects, filters and comments with completed toggle', () => {
  const state = fixture()

  const openOnly = searchWorkspace(state, 'oat')
  assert.deepEqual(
    openOnly.tasks.map((m) => m.task.id),
    ['t-milk'],
  )
  assert.equal(openOnly.hiddenCompletedCount, 1)
  assert.equal(openOnly.comments.length, 0)

  const withCompleted = searchWorkspace(state, 'oat', { includeCompleted: true })
  assert.deepEqual(
    withCompleted.tasks.map((m) => m.task.id),
    ['t-milk', 't-completed'],
  )
  assert.equal(withCompleted.hiddenCompletedCount, 0)
  assert.deepEqual(
    withCompleted.comments.map((c) => c.comment.id),
    ['c-2'],
  )

  // Multi-token search across title + comment / project / assignee
  const byComment = searchWorkspace(state, 'p99 latency')
  assert.deepEqual(
    byComment.tasks.map((m) => m.task.id),
    ['t-api'],
  )
  assert.equal(byComment.tasks[0]?.matchedComment, 'Check p99 spike after deploy')
  assert.ok(byComment.tasks[0]?.matchedIn.includes('comment'))
  assert.ok(byComment.tasks[0]?.matchedIn.includes('title'))

  const byLabel = searchWorkspace(state, 'errand')
  assert.deepEqual(
    byLabel.labels.map((l) => l.id),
    ['l-errand'],
  )
  assert.deepEqual(
    byLabel.tasks.map((m) => m.task.id),
    ['t-milk'],
  )

  const byFilter = searchWorkspace(state, 'morning')
  assert.deepEqual(
    byFilter.filters.map((f) => f.id),
    ['f-morning'],
  )

  const byProjectComment = searchWorkspace(state, 'tuesday')
  assert.deepEqual(
    byProjectComment.comments.map((c) => c.comment.id),
    ['c-3'],
  )
  assert.equal(byProjectComment.comments[0]?.project?.id, 'p-work')

  // Archived projects and tasks are excluded by default.
  assert.equal(searchWorkspace(state, 'Archive Me').projects.length, 0)
  assert.equal(searchWorkspace(state, 'flakes').tasks.length, 0)

  // Prefixed syntax (@label, +assignee, #project) matches naturally.
  assert.deepEqual(
    searchWorkspace(state, '@errand').labels.map((l) => l.id),
    ['l-errand'],
  )
  assert.deepEqual(
    searchWorkspace(state, '+sam').tasks.map((m) => m.task.id),
    ['t-spec'],
  )
  assert.deepEqual(
    searchWorkspace(state, '#work').projects.map((p) => p.id),
    ['p-work'],
  )
})

function archivedBranchFixture(): State {
  return apply(emptyState(), [
    add('projects', { id: 'p-active', name: 'Oak Active Root', order: 1 }),
    add('projects', { id: 'p-active-child', name: 'Oak Active Child', parentId: 'p-active', order: 1 }),
    add('projects', { id: 'p-active-grandchild', name: 'Oak Active Grandchild', parentId: 'p-active-child', order: 1 }),
    add('projects', { id: 'p-archived-root', name: 'Oak Archived Root', archived: true, order: 2 }),
    add('projects', { id: 'p-archived-child', name: 'Oak Archived Child', parentId: 'p-archived-root', order: 1 }),
    add('projects', { id: 'p-archived-grandchild', name: 'Oak Archived Grandchild', parentId: 'p-archived-child', order: 1 }),
    // Broken cyclic data must terminate instead of hiding everything or hanging.
    add('projects', { id: 'p-cycle-a', name: 'Oak Cycle A', parentId: 'p-cycle-b', order: 3 }),
    add('projects', { id: 'p-cycle-b', name: 'Oak Cycle B', parentId: 'p-cycle-a', order: 2 }),
    add('projects', { id: 'p-dark-cycle-a', name: 'Oak Dark Cycle A', parentId: 'p-dark-cycle-b', archived: true, order: 4 }),
    add('projects', { id: 'p-dark-cycle-b', name: 'Oak Dark Cycle B', parentId: 'p-dark-cycle-a', order: 1 }),
    add('tasks', { id: 't-active-child', title: 'Oak active child task', projectId: 'p-active-child', order: 1 }),
    add('tasks', { id: 't-active-grandchild', title: 'Oak active grandchild task', projectId: 'p-active-grandchild', order: 2 }),
    add('tasks', { id: 't-archived-root', title: 'Oak archived root task', projectId: 'p-archived-root', order: 3 }),
    add('tasks', { id: 't-archived-child', title: 'Oak archived child task', projectId: 'p-archived-child', order: 4 }),
    add('tasks', { id: 't-archived-grandchild', title: 'Oak archived grandchild task', projectId: 'p-archived-grandchild', order: 5 }),
    add('tasks', { id: 't-cycle', title: 'Oak active cycle task', projectId: 'p-cycle-a', order: 6 }),
    add('tasks', { id: 't-dark-cycle', title: 'Oak archived cycle task', projectId: 'p-dark-cycle-b', order: 7 }),
    add('comments', { id: 'c-active-task', taskId: 't-active-child', body: 'Oak active task comment', createdAt: '2026-12-28T04:00:00.000Z' }),
    add('comments', { id: 'c-active-grandchild', taskId: 't-active-grandchild', body: 'Oak active grandchild comment', createdAt: '2026-12-28T04:01:00.000Z' }),
    add('comments', { id: 'c-archived-task', taskId: 't-archived-grandchild', body: 'Oak archived grandchild comment', createdAt: '2026-12-28T04:02:00.000Z' }),
    add('comments', { id: 'c-archived-project', projectId: 'p-archived-child', body: 'Oak archived child project comment', createdAt: '2026-12-28T04:03:00.000Z' }),
    add('comments', { id: 'c-archived-root-project', projectId: 'p-archived-root', body: 'Oak archived root project comment', createdAt: '2026-12-28T04:04:00.000Z' }),
    add('comments', { id: 'c-active-project', projectId: 'p-active-grandchild', body: 'Oak active project comment', createdAt: '2026-12-28T04:05:00.000Z' }),
    add('comments', { id: 'c-cycle', taskId: 't-cycle', body: 'Oak active cycle comment', createdAt: '2026-12-28T04:06:00.000Z' }),
    add('comments', { id: 'c-dark-cycle', projectId: 'p-dark-cycle-b', body: 'Oak archived cycle comment', createdAt: '2026-12-28T04:07:00.000Z' }),
  ])
}

test('searchWorkspace hides archived ancestors across tasks, projects and comments, including grandchildren and cycles', () => {
  const state = archivedBranchFixture()

  // Active controls, including a grandchild and a non-archived cycle, stay searchable.
  assert.equal(isProjectBranchArchived(state, 'p-active-grandchild'), false)
  assert.equal(isProjectBranchArchived(state, 'p-archived-grandchild'), true)
  assert.equal(isProjectBranchArchived(state, 'p-cycle-a'), false)
  assert.equal(isProjectBranchArchived(state, 'p-dark-cycle-b'), true)
  assert.equal(isProjectBranchArchived(state, 'missing'), false)

  const visible = searchWorkspace(state, 'oak')
  assert.deepEqual(
    visible.projects.map((p) => p.id).sort(),
    ['p-active', 'p-active-child', 'p-active-grandchild', 'p-cycle-a', 'p-cycle-b'],
  )
  assert.deepEqual(
    visible.tasks.map((m) => m.task.id).sort(),
    ['t-active-child', 't-active-grandchild', 't-cycle'],
  )
  assert.deepEqual(
    visible.comments.map((m) => m.comment.id).sort(),
    ['c-active-grandchild', 'c-active-project', 'c-active-task', 'c-cycle'],
  )

  // Descendants under an archived root or an archived cycle member stay hidden.
  const archivedGrandchild = searchWorkspace(state, 'archived grandchild')
  assert.equal(archivedGrandchild.projects.length, 0)
  assert.equal(archivedGrandchild.tasks.length, 0)
  assert.equal(archivedGrandchild.comments.length, 0)

  const activeGrandchild = searchWorkspace(state, 'active grandchild')
  assert.deepEqual(activeGrandchild.projects.map((p) => p.id), ['p-active-grandchild'])
  assert.deepEqual(activeGrandchild.tasks.map((m) => m.task.id), ['t-active-grandchild'])
  assert.deepEqual(activeGrandchild.comments.map((m) => m.comment.id), ['c-active-grandchild'])

  // Include archived restores the whole branch and both cyclic controls without looping.
  const all = searchWorkspace(state, 'oak', { includeArchived: true })
  assert.deepEqual(
    all.projects.map((p) => p.id).sort(),
    [
      'p-active',
      'p-active-child',
      'p-active-grandchild',
      'p-archived-child',
      'p-archived-grandchild',
      'p-archived-root',
      'p-cycle-a',
      'p-cycle-b',
      'p-dark-cycle-a',
      'p-dark-cycle-b',
    ],
  )
  assert.deepEqual(
    all.tasks.map((m) => m.task.id).sort(),
    ['t-active-child', 't-active-grandchild', 't-archived-child', 't-archived-grandchild', 't-archived-root', 't-cycle', 't-dark-cycle'],
  )
  assert.deepEqual(
    all.comments.map((m) => m.comment.id).sort(),
    [
      'c-active-grandchild',
      'c-active-project',
      'c-active-task',
      'c-archived-project',
      'c-archived-root-project',
      'c-archived-task',
      'c-cycle',
      'c-dark-cycle',
    ],
  )
})

test('searchWorkspace returns empty results and default quick views for blank query', () => {
  const state = fixture()
  const blank = searchWorkspace(state, '   ')
  assert.equal(blank.query, '')
  assert.equal(blank.tasks.length, 0)
  assert.equal(blank.projects.length, 0)
  assert.equal(blank.views.length, 4)

  const viewOnly = filterQuickViews('sync')
  assert.deepEqual(
    viewOnly.map((v) => v.id),
    ['settings'],
  )
})

test('recent search helpers deduplicate, trim, cap and parse safely', () => {
  let recent: string[] = []
  recent = pushRecentSearch(recent, '  Milk ')
  recent = pushRecentSearch(recent, 'Roadmap')
  recent = pushRecentSearch(recent, 'milk')
  assert.deepEqual(recent, ['milk', 'Roadmap'])

  recent = pushRecentSearch(recent, '   ')
  assert.deepEqual(recent, ['milk', 'Roadmap'])

  recent = pushRecentSearch(['a', 'b', 'c'], 'd', 3)
  assert.deepEqual(recent, ['d', 'a', 'b'])

  assert.deepEqual(removeRecentSearch(recent, 'A'), ['d', 'b'])
  assert.deepEqual(parseRecentSearches('["One", "one", "", 42, " Two "]'), ['One', 'Two'])
  assert.deepEqual(parseRecentSearches('{bad json'), [])
  assert.deepEqual(parseRecentSearches(null), [])
})

test('recent searches are scoped per normalized server address and isolated across server switches', () => {
  assert.equal(normalizeServerScope(''), '')
  assert.equal(normalizeServerScope('   '), '')
  assert.equal(normalizeServerScope(null), '')
  assert.equal(normalizeServerScope(' HTTPS://Tasks.Example.COM:4747/// '), 'https://tasks.example.com:4747')
  assert.equal(normalizeServerScope('http://192.168.1.10:4747/TeamA/'), 'http://192.168.1.10:4747/TeamA')

  // Equivalent server addresses share one key; distinct servers and local mode stay isolated.
  const keyA1 = recentSearchesKey('https://server-a.example.com')
  const keyA2 = recentSearchesKey(' HTTPS://Server-A.Example.COM/// ')
  const keyB = recentSearchesKey('https://server-b.example.com')
  const keyLocal = recentSearchesKey('')
  const keyLiteralLocal = recentSearchesKey('local')

  assert.equal(keyA1, keyA2)
  assert.notEqual(keyA1, keyB)
  assert.notEqual(keyA1, keyLocal)
  assert.notEqual(keyLocal, keyLiteralLocal)

  // Simulate persisted per-server storage across server switches.
  const storage = new Map<string, string>()
  const read = (url: string) => parseRecentSearches(storage.get(recentSearchesKey(url)) ?? null)
  const write = (url: string, query: string) => {
    const next = pushRecentSearch(read(url), query)
    storage.set(recentSearchesKey(url), JSON.stringify(next))
  }

  write('https://server-a.example.com/', 'payroll')
  write('HTTPS://SERVER-A.EXAMPLE.COM', 'q4 budget')
  assert.deepEqual(read('https://server-a.example.com'), ['q4 budget', 'payroll'])

  // Switching to server B sees none of server A's recent queries.
  assert.deepEqual(read('https://server-b.example.com'), [])
  write('https://server-b.example.com', 'groceries')
  assert.deepEqual(read('https://server-b.example.com'), ['groceries'])

  // Server A and local-only storage remain unaffected.
  assert.deepEqual(read('https://server-a.example.com'), ['q4 budget', 'payroll'])
  assert.deepEqual(read(''), [])
})

test('project layout helpers resolve and toggle cleanly', () => {
  assert.equal(resolveProjectLayout('board'), 'board')
  assert.equal(resolveProjectLayout('list'), 'list')
  assert.equal(resolveProjectLayout('calendar'), 'list')
  assert.equal(resolveProjectLayout('table'), 'list')
  assert.equal(resolveProjectLayout(undefined), 'list')

  assert.equal(toggleProjectLayout('list'), 'board')
  assert.equal(toggleProjectLayout('board'), 'list')
  assert.equal(toggleProjectLayout('calendar'), 'board')
})

test('keyboardInsetForFrame keeps a view above the keyboard and ignores hidden or invalid frames', () => {
  // Board below a 116pt header on a phone with keyboard top at 539pt.
  assert.equal(keyboardInsetForFrame(116, 758, 539), 335)
  // Full-screen view and fractional keyboard positions round up to the nearest point.
  assert.equal(keyboardInsetForFrame(0, 758, 539), 219)
  assert.equal(keyboardInsetForFrame(116, 758, 539.2), 335)
  // No keyboard, hidden keyboard below the view, unmeasured/invalid frames.
  assert.equal(keyboardInsetForFrame(116, 758, null), 0)
  assert.equal(keyboardInsetForFrame(116, 758, 874), 0)
  assert.equal(keyboardInsetForFrame(0, 0, 539), 0)
  assert.equal(keyboardInsetForFrame(Number.NaN, 758, 539), 0)
  assert.equal(keyboardInsetForFrame(116, 758, Number.POSITIVE_INFINITY), 0)
})

test('buildBoardColumns groups tasks by section, respects project sort, counts subtasks/comments and handles unsectioned tasks', () => {
  const state = fixture()
  const cols = buildBoardColumns(state, 'p-work')

  assert.deepEqual(
    cols.map((c) => ({ key: c.key, title: c.title, collapsed: c.collapsed })),
    [
      { key: 'unsectioned', title: 'No section', collapsed: false },
      { key: 's-todo', title: 'To do', collapsed: false },
      { key: 's-doing', title: 'In progress', collapsed: false },
      { key: 's-done', title: 'Review', collapsed: true },
    ],
  )

  // Unsectioned includes both sectionId: null and stale/missing sectionId, sorted by project sort ('priority').
  assert.deepEqual(
    cols[0]?.cards.map((c) => c.task.id),
    ['t-unsectioned', 't-stale-sec'],
  )

  // 'To do' excludes nested sub-tasks from top-level cards, sorts by priority (p1 before p2), and aggregates counts.
  assert.deepEqual(
    cols[1]?.cards.map((c) => ({
      id: c.task.id,
      subtaskDone: c.subtaskDone,
      subtaskTotal: c.subtaskTotal,
      commentCount: c.commentCount,
    })),
    [
      { id: 't-api', subtaskDone: 0, subtaskTotal: 0, commentCount: 1 },
      { id: 't-spec', subtaskDone: 1, subtaskTotal: 2, commentCount: 0 },
    ],
  )

  // When all unsectioned tasks move into sections, the empty unsectioned column is omitted by default.
  const organized = apply(state, [
    update('tasks', 't-unsectioned', { sectionId: 's-doing' }),
    update('tasks', 't-stale-sec', { sectionId: 's-doing' }),
  ])
  const organizedCols = buildBoardColumns(organized, 'p-work')
  assert.deepEqual(
    organizedCols.map((c) => c.key),
    ['s-todo', 's-doing', 's-done'],
  )
  assert.equal(organizedCols[1]?.cards.length, 2)

  // A project with no sections still renders the 'No section' column.
  const homeCols = buildBoardColumns(state, 'p-home')
  assert.deepEqual(
    homeCols.map((c) => c.key),
    ['unsectioned'],
  )
  assert.deepEqual(
    homeCols[0]?.cards.map((c) => c.task.id),
    ['t-milk'],
  )

  // Missing project returns empty columns.
  assert.deepEqual(buildBoardColumns(state, 'nonexistent'), [])
})
