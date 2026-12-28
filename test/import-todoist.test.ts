import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { instant } from '../src/core/dates.ts'
import { mapDue } from '../src/core/todoist-map.ts'
import { INBOX } from '../src/core/types.ts'
import { createApp } from '../src/server/app.ts'
import { importTodoist, parseCompletedDays } from '../src/server/import-todoist.ts'
import { openStore } from '../src/server/store.ts'

function listen(server: Server): Promise<string> {
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${(server.address() as { port: number }).port}`)))
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const c of req) chunks.push(c as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

async function withServers(
  todoistHandler: (req: IncomingMessage, res: ServerResponse, url: URL, body: string) => unknown,
  fn: (ctx: { todoistUrl: string; tickumamiUrl: string; store: ReturnType<typeof openStore>; token: string }) => Promise<void>,
) {
  const dir = mkdtempSync(join(tmpdir(), 'tickumami-import-'))
  const store = openStore(':memory:')
  const token = 'tick-secret'
  const app = createApp({ store, dataDir: dir, distDir: dir, token })
  const todoist = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const body = await readBody(req)
    await todoistHandler(req, res, url, body)
  })
  try {
    const [tickumamiUrl, todoistUrl] = await Promise.all([listen(app.server), listen(todoist)])
    await fn({ todoistUrl, tickumamiUrl, store, token })
  } finally {
    app.close()
    app.server.closeAllConnections()
    app.server.close()
    todoist.closeAllConnections()
    todoist.close()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

test('imports projects, sections, subtasks, labels, priorities, due dates, pagination and stays idempotent', async () => {
  const requests: { path: string; auth: string | undefined; body: string }[] = []
  const completedCalls: { since: string; until: string; cursor: string }[] = []
  const anchor = Date.parse('2026-12-28T10:00:00.000Z')

  const syncFixture = {
    projects: [
      { id: 'p-inbox', name: 'Inbox', inbox_project: true, color: 'grey' },
      { id: 'p-child', name: 'Platform', parent_id: 'p-work', color: 'blue', child_order: 2, view_style: 'board', is_favorite: true, description: 'Infra work' },
      { id: 'p-work', name: 'Work', color: 'red', child_order: 1, view_style: 'calendar' },
      { id: 'p-deleted', name: 'Gone', is_deleted: true },
    ],
    sections: [
      { id: 's-1', project_id: 'p-work', name: 'Backlog', description: 'Queue', section_order: 1 },
      { id: 's-inbox', project_id: 'p-inbox', name: 'Triage', section_order: 2 },
      { id: 's-del', project_id: 'p-work', name: 'Removed', is_deleted: true },
    ],
    labels: [
      { id: 'l-1', name: 'deep-work', color: 'green', item_order: 1, is_favorite: true },
      { id: 'l-del', name: 'old', is_deleted: true },
    ],
    filters: [
      { id: 'f-1', name: 'Urgent', query: 'p1', color: 'orange', item_order: 1, is_favorite: false },
    ],
    items: [
      // Child placed before parent to verify topological sort and project/section inheritance
      { id: 't-grandchild', project_id: 'p-inbox', content: 'Grandchild', parent_id: 't-child', priority: 2, child_order: 2, added_at: '2026-12-01T00:00:00.000Z' },
      { id: 't-child', project_id: 'p-inbox', content: 'Child', parent_id: 't-parent', priority: 3, child_order: 1, labels: ['deep-work'], added_at: '2026-12-01T00:00:00.000Z' },
      {
        id: 't-parent',
        project_id: 'p-work',
        section_id: 's-1',
        content: 'Parent task',
        description: 'Top-level notes',
        priority: 4,
        labels: ['deep-work'],
        due: { date: '2027-01-04T22:00:00Z', timezone: 'Australia/Melbourne', is_recurring: true, string: 'Every Tuesday' },
        deadline: { date: '2027-01-10' },
        duration: { amount: 45, unit: 'minute' },
        child_order: 1,
        added_at: '2026-11-20T08:00:00.000Z',
      },
      {
        id: 't-floating',
        project_id: 'p-inbox',
        content: 'Floating reminder',
        priority: 1,
        due: { date: '2027-02-01T09:30:00', is_recurring: true, string: 'every blue moon' },
        duration: { amount: 2, unit: 'day' },
        added_at: '2026-12-10T00:00:00.000Z',
      },
      { id: 't-deleted', project_id: 'p-work', content: 'Deleted task', is_deleted: true },
    ],
    notes: [
      {
        id: 'n-1',
        item_id: 't-parent',
        content: 'See spec',
        posted_at: '2026-12-02T12:00:00.000Z',
        file_attachment: { file_name: 'spec.pdf', file_url: 'https://files.example/spec.pdf', file_type: 'application/pdf', file_size: 2048 },
      },
    ],
    project_notes: [
      { id: 'pn-1', project_id: 'p-work', content: 'Project kickoff', posted_at: '2026-12-01T09:00:00.000Z' },
    ],
    reminders: [
      { id: 'r-rel', item_id: 't-parent', type: 'relative', minute_offset: 15, is_urgent: true },
      { id: 'r-abs', item_id: 't-floating', type: 'absolute', due: { date: '2027-02-01T09:00:00Z' } },
      { id: 'r-loc', item_id: 't-parent', type: 'location', name: 'Office' },
    ],
  }

  await withServers(
    (req, res, url, body) => {
      requests.push({ path: url.pathname + url.search, auth: req.headers.authorization, body })
      res.writeHead(200, { 'Content-Type': 'application/json' })
      if (url.pathname === '/sync') return res.end(JSON.stringify(syncFixture))
      if (url.pathname === '/tasks/completed/by_completion_date') {
        const since = url.searchParams.get('since') ?? ''
        const until = url.searchParams.get('until') ?? ''
        const cursor = url.searchParams.get('cursor') ?? ''
        completedCalls.push({ since, until, cursor })

        // First 90-day window has two paginated pages; second window has one page.
        const isFirstWindow = until === new Date(anchor).toISOString()
        if (isFirstWindow && !cursor) {
          return res.end(JSON.stringify({
            items: [
              // Historical completion of still-open recurring task t-parent must NOT mark t-parent completed!
              { id: 't-parent', project_id: 'p-work', content: 'Parent task', completed_at: '2026-12-20T05:00:00.000Z', checked: true },
              { id: 't-done-1', project_id: 'p-work', content: 'Shipped v1', priority: 3, completed_at: '2026-12-15T10:00:00.000Z', checked: true },
            ],
            next_cursor: 'page-2',
          }))
        }
        if (isFirstWindow && cursor === 'page-2') {
          return res.end(JSON.stringify({
            items: [
              { id: 't-done-2', project_id: 'p-inbox', content: 'Archived note', priority: 1, completed_at: '2026-11-01T10:00:00.000Z', checked: true },
            ],
            next_cursor: null,
          }))
        }
        return res.end(JSON.stringify({
          items: [
            { id: 't-done-old', project_id: 'p-work', content: 'Older milestone', completed_at: '2026-08-15T10:00:00.000Z', checked: true },
          ],
          next_cursor: null,
        }))
      }
      res.writeHead(404).end(JSON.stringify({ error: 'unknown route' }))
    },
    async ({ todoistUrl, tickumamiUrl, store, token }) => {
      const warnings: string[] = []
      const logs: string[] = []
      const result = await importTodoist({
        token: 'todoist-api-key',
        todoistBaseUrl: todoistUrl,
        tickumamiUrl,
        tickumamiToken: token,
        completedDays: 120,
        now: () => anchor,
        warn: (m) => warnings.push(m),
        log: (m) => logs.push(m),
      })

      // Auth header and sync POST body verified
      assert.ok(requests.every((r) => r.auth === 'Bearer todoist-api-key'))
      assert.equal(requests[0]!.path, '/sync')
      const syncForm = new URLSearchParams(requests[0]!.body)
      assert.equal(syncForm.get('sync_token'), '*')
      assert.equal(syncForm.get('resource_types'), '["all"]')
      // 120 days -> two 90-day windows; window 1 had 2 pages, window 2 had 1 page => 3 completed requests
      assert.equal(completedCalls.length, 3)
      assert.equal(completedCalls[1]!.cursor, 'page-2')

      assert.equal(result.projects, 2)
      assert.equal(result.sections, 2)
      assert.equal(result.labels, 1)
      assert.equal(result.filters, 1)
      assert.equal(result.tasks, 7) // 4 open + 3 completed (t-parent deduped, t-deleted excluded)
      assert.equal(result.comments, 2)
      assert.equal(result.reminders, 2) // location reminder skipped
      assert.equal(warnings.length, 1)
      assert.match(warnings[0]!, /every blue moon/)
      assert.equal(logs.length, 1)

      const { state } = store
      // Projects & hierarchy
      assert.equal(state.projects['td-p-work']!.layout, 'calendar')
      assert.equal(state.projects['td-p-child']!.parentId, 'td-p-work')
      assert.equal(state.projects['td-p-child']!.layout, 'board')
      assert.equal(state.projects['td-p-child']!.favorite, true)
      assert.equal(state.projects['td-p-deleted'], undefined)

      // Sections
      assert.equal(state.sections['td-s-1']!.projectId, 'td-p-work')
      assert.equal(state.sections['td-s-inbox']!.projectId, INBOX)

      // Subtask inheritance & priorities (Todoist 4->1, 3->2, 2->3, 1->4)
      const parent = state.tasks['td-t-parent']!
      const child = state.tasks['td-t-child']!
      const grandchild = state.tasks['td-t-grandchild']!
      assert.equal(parent.priority, 1)
      assert.equal(parent.completedAt, null, 'open recurring task must not be overwritten by historical completion')
      assert.equal(parent.deadline, '2027-01-10')
      assert.equal(parent.duration, 45)
      assert.deepEqual(parent.labels, ['deep-work'])
      assert.equal(child.priority, 2)
      assert.equal(child.parentId, 'td-t-parent')
      assert.equal(child.projectId, 'td-p-work')
      assert.equal(child.sectionId, 'td-s-1')
      assert.equal(grandchild.priority, 3)
      assert.equal(grandchild.parentId, 'td-t-child')
      assert.equal(grandchild.projectId, 'td-p-work')

      // Fixed-zone UTC due date converts to task timezone wall clock and round-trips through instant()
      assert.deepEqual(parent.due, { date: '2027-01-05', time: '09:00', tz: 'Australia/Melbourne', repeat: 'every tuesday' })
      assert.equal(instant(parent.due!.date, parent.due!.time!, parent.due!.tz).toISOString(), '2027-01-04T22:00:00.000Z')

      // Floating datetime and day duration
      const floating = state.tasks['td-t-floating']!
      assert.equal(floating.priority, 4)
      assert.equal(floating.projectId, INBOX)
      assert.deepEqual(floating.due, { date: '2027-02-01', time: '09:30', tz: null, repeat: 'every blue moon' })
      assert.equal(floating.duration, 2880)

      // Completed tasks imported across windows & cursors
      assert.equal(state.tasks['td-t-done-1']!.completedAt, '2026-12-15T10:00:00.000Z')
      assert.equal(state.tasks['td-t-done-2']!.projectId, INBOX)
      assert.equal(state.tasks['td-t-done-old']!.completedAt, '2026-08-15T10:00:00.000Z')

      // Comments & attachments
      assert.equal(state.comments['td-n-1']!.taskId, 'td-t-parent')
      assert.equal(state.comments['td-n-1']!.attachment!.name, 'spec.pdf')
      assert.equal(state.comments['td-pn-1']!.projectId, 'td-p-work')
      assert.equal(state.comments['td-pn-1']!.taskId, null)

      // Reminders
      assert.equal(state.reminders['td-r-rel']!.minutesBefore, 15)
      assert.equal(state.reminders['td-r-rel']!.urgent, true)
      assert.equal(state.reminders['td-r-abs']!.at, '2027-02-01T09:00:00Z')
      assert.equal(state.reminders['td-r-loc'], undefined)

      // Idempotent re-run: rev and record counts remain identical
      const revAfterFirst = store.rev
      const taskCountBefore = Object.keys(store.state.tasks).length
      const commentCountBefore = Object.keys(store.state.comments).length
      await importTodoist({
        token: 'todoist-api-key',
        todoistBaseUrl: todoistUrl,
        tickumamiUrl,
        tickumamiToken: token,
        completedDays: 120,
        now: () => anchor,
        warn: () => {},
        log: () => {},
      })
      assert.equal(store.rev, revAfterFirst)
      assert.equal(Object.keys(store.state.tasks).length, taskCountBefore)
      assert.equal(Object.keys(store.state.comments).length, commentCountBefore)
    },
  )
})

test('batches large imports in chunks of 500 commands', async () => {
  const items = Array.from({ length: 620 }, (_, i) => ({
    id: `bulk-${i}`,
    content: `Task ${i}`,
    priority: (i % 4) + 1,
    added_at: '2026-12-01T00:00:00.000Z',
  }))

  await withServers(
    (_req, res, url) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      if (url.pathname === '/sync') return res.end(JSON.stringify({ items }))
      res.end(JSON.stringify({ items: [] }))
    },
    async ({ todoistUrl, tickumamiUrl, store, token }) => {
      const result = await importTodoist({
        token: 'k',
        todoistBaseUrl: todoistUrl,
        tickumamiUrl,
        tickumamiToken: token,
        completedDays: 0,
        log: () => {},
      })
      assert.equal(result.tasks, 620)
      assert.equal(Object.keys(store.state.tasks).length, 620)
      assert.equal(store.rev, 2) // 500 + 120 -> 2 batches
    },
  )
})

test('sanitizes malformed task fields so server validation accepts the batch', async () => {
  const dirtySync = {
    projects: [null, { name: 'Missing id' }, { id: 'p1', name: 'Valid' }],
    items: [
      null,
      'not-an-object',
      { content: 'Missing id' },
      {
        id: 'dirty-1',
        project_id: 'p1',
        content: null,
        priority: 99,
        labels: ['ok', 42, null],
        due: { date: 'not-a-date', timezone: 'Mars/Olympus', is_recurring: true },
        deadline: { date: '0001-01-01' },
        duration: { amount: 9999999, unit: 'day' },
        child_order: 'bad',
        added_at: 'not-a-timestamp',
      },
      {
        id: 'dirty-2',
        project_id: 'p1',
        content: 'Valid date with bad timezone',
        priority: 0,
        due: { date: '2027-03-15', timezone: 'Invalid/Zone' },
      },
    ],
  }

  await withServers(
    (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(dirtySync))
    },
    async ({ todoistUrl, tickumamiUrl, store, token }) => {
      const result = await importTodoist({
        token: 'k',
        todoistBaseUrl: todoistUrl,
        tickumamiUrl,
        tickumamiToken: token,
        completedDays: 0,
        warn: () => {},
        log: () => {},
      })
      assert.equal(result.tasks, 2)
      const t1 = store.state.tasks['td-dirty-1']!
      assert.equal(t1.title, 'Untitled')
      assert.equal(t1.priority, 4)
      assert.deepEqual(t1.labels, ['ok'])
      assert.equal(t1.due, null)
      assert.equal(t1.deadline, null)
      assert.equal(t1.duration, null)
      assert.equal(t1.order, 0)
      assert.equal(typeof t1.createdAt, 'string')
      assert.ok(!Number.isNaN(Date.parse(t1.createdAt)))

      const t2 = store.state.tasks['td-dirty-2']!
      assert.equal(t2.priority, 4)
      assert.deepEqual(t2.due, { date: '2027-03-15', time: null, tz: null, repeat: null })
    },
  )
})

test('rejects malformed HTTP payloads, cursor loops, and HTTP errors without leaking token', async () => {
  const secretToken = 'super-secret-todoist-token-123'

  // 1. Invalid JSON from /sync
  await withServers(
    (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end('<html>gateway</html>')
    },
    async ({ todoistUrl, tickumamiUrl, token }) => {
      await assert.rejects(
        importTodoist({ token: secretToken, todoistBaseUrl: todoistUrl, tickumamiUrl, tickumamiToken: token, completedDays: 0 }),
        (err: Error) => {
          assert.match(err.message, /invalid JSON/i)
          assert.doesNotMatch(err.message, new RegExp(secretToken))
          return true
        },
      )
    },
  )

  // 2. Non-object JSON from /sync (array)
  await withServers(
    (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('[]')
    },
    async ({ todoistUrl, tickumamiUrl, token }) => {
      await assert.rejects(
        importTodoist({ token: secretToken, todoistBaseUrl: todoistUrl, tickumamiUrl, tickumamiToken: token, completedDays: 0 }),
        /unexpected response shape/i,
      )
    },
  )

  // 3. Non-array items in completed page
  await withServers(
    (_req, res, url) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      if (url.pathname === '/sync') return res.end(JSON.stringify({ items: [] }))
      res.end(JSON.stringify({ items: 'bad' }))
    },
    async ({ todoistUrl, tickumamiUrl, token }) => {
      await assert.rejects(
        importTodoist({ token: secretToken, todoistBaseUrl: todoistUrl, tickumamiUrl, tickumamiToken: token, completedDays: 30 }),
        /expected "items" to be an array/i,
      )
    },
  )

  // 4. Repeated pagination cursor loop guard
  await withServers(
    (_req, res, url) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      if (url.pathname === '/sync') return res.end(JSON.stringify({ items: [] }))
      res.end(JSON.stringify({ items: [], next_cursor: 'stuck-cursor' }))
    },
    async ({ todoistUrl, tickumamiUrl, token }) => {
      await assert.rejects(
        importTodoist({ token: secretToken, todoistBaseUrl: todoistUrl, tickumamiUrl, tickumamiToken: token, completedDays: 30 }),
        /repeated pagination cursor/i,
      )
    },
  )

  // 5. Todoist HTTP 401 and 500 errors
  for (const status of [401, 429, 500]) {
    await withServers(
      (_req, res) => {
        res.writeHead(status, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'nope' }))
      },
      async ({ todoistUrl, tickumamiUrl, token }) => {
        await assert.rejects(
          importTodoist({ token: secretToken, todoistBaseUrl: todoistUrl, tickumamiUrl, tickumamiToken: token, completedDays: 0 }),
          (err: Error) => {
            assert.match(err.message, new RegExp(`HTTP ${status}`))
            assert.doesNotMatch(err.message, new RegExp(secretToken))
            return true
          },
        )
      },
    )
  }

  // 6. Todoist completed endpoint returns 500 on second page
  await withServers(
    (_req, res, url) => {
      if (url.pathname === '/sync') return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ items: [] }))
      if (!url.searchParams.get('cursor')) return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ items: [], next_cursor: 'p2' }))
      res.writeHead(500).end('boom')
    },
    async ({ todoistUrl, tickumamiUrl, token }) => {
      await assert.rejects(
        importTodoist({ token: secretToken, todoistBaseUrl: todoistUrl, tickumamiUrl, tickumamiToken: token, completedDays: 30 }),
        /HTTP 500/,
      )
    },
  )

  // 7. Tickumami server rejects bad auth token
  await withServers(
    (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ items: [{ id: '1', content: 'Test' }] }))
    },
    async ({ todoistUrl, tickumamiUrl }) => {
      await assert.rejects(
        importTodoist({ token: secretToken, todoistBaseUrl: todoistUrl, tickumamiUrl, tickumamiToken: 'wrong-token', completedDays: 0 }),
        /Unauthorised/i,
      )
    },
  )
})

test('parseCompletedDays and mapDue edge cases', () => {
  assert.equal(parseCompletedDays([]), 365)
  assert.equal(parseCompletedDays(['--completed-days=0']), 0)
  assert.equal(parseCompletedDays(['--completed-days=90']), 90)
  for (const bad of ['--completed-days=', '--completed-days=abc', '--completed-days=-5', '--completed-days=Infinity']) {
    assert.throws(() => parseCompletedDays([bad]), /Invalid --completed-days/)
  }

  assert.equal(mapDue(null), null)
  assert.equal(mapDue({ date: 'bad-date' }), null)
  assert.equal(mapDue({ date: '1960-01-01' }), null)
  assert.deepEqual(mapDue({ date: '2027-06-15T14:30:00+02:00', timezone: 'Europe/Berlin' }), {
    date: '2027-06-15',
    time: '14:30',
    tz: 'Europe/Berlin',
    repeat: null,
  })
})
