import { sendPrefix } from '../../src/core/queue.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emptyState } from '../../src/core/reducer.ts'
import { checkAddress } from '../src/lib/address.ts'
import { changeAddress, pin, readConnection, replay } from '../src/lib/sync.ts'
import { upcoming } from '../src/lib/upcoming.ts'

test('address preserves path case and limits plain HTTP to local hosts', () => {
  assert.equal(checkAddress(' HTTPS://Example.org/Tasks/// ').url, 'https://example.org/Tasks')
  assert.equal(checkAddress('http://172.31.0.1').problem, '')
  for (const url of ['http://172.32.0.1', 'http://example.org', 'https://user@example.org'])
    assert.equal(checkAddress(url).url, '')
})

test('sync pins credentials and rejects stale responses even after reconnecting', () => {
  const config = { url: 'https://a.example/', token: 'first' }
  const request = pin(config)
  assert.equal(request.server, 'https://a.example')
  assert.equal(request.auth.Authorization, 'Bearer first')
  assert.equal(request.moved(config), false)
  assert.ok(request.moved({ ...config, token: 'second' }))
  assert.ok(request.moved({ ...config, url: 'https://b.example' }))
  assert.ok(request.moved({ ...config }))
  assert.equal(pin({ ...config, token: '' }).auth.Authorization, undefined)
})

test('pending edits replay in order without changing the server snapshot', () => {
  const remote = emptyState()
  const queue = ['one', 'two'].map(title => ({
    cid: title, at: '2026-12-28T00:00:00Z', type: 'restore' as const,
    changes: [{ kind: 'tasks' as const, id: 't', value: { id: 't', title } }],
  }))
  assert.equal(replay(remote, queue).tasks.t.title, 'two')
  assert.equal(remote.tasks.t, undefined)
})

test('only the earliest 60 future reminders for open tasks are scheduled', () => {
  const state = emptyState()
  const now = Date.parse('2026-12-28T00:00:00Z')
  state.tasks.t = { id: 't', title: 'Read' }
  state.tasks.done = { id: 'done', completedAt: new Date(now).toISOString() }
  for (const taskId of ['missing', 'done', 't']) {
    for (let i = 61; i >= 0; i--) {
      const id = taskId + i
      state.reminders[id] = { id, taskId, at: new Date(now + i * 1000).toISOString() }
    }
  }
  assert.deepEqual(upcoming(state, now, 'sam').map(r => r.id), Array.from({ length: 60 }, (_, i) => 't' + (i + 1)))
})

test('address edits clear the token and a restart restores only a complete pair', () => {
  const old = { url: 'https://a.example', token: 'first' }
  const next = changeAddress(old, 'https://b.example')
  assert.equal(next.token, '')
  assert.equal(readConnection(null, old.url).token, '')
  assert.deepEqual(readConnection(JSON.stringify(old), next.url), old)
  assert.deepEqual(readConnection(JSON.stringify(next), old.url), next)
})

test('local reminders include only unassigned tasks and the current person’s tasks', () => {
  const state = emptyState()
  for (const assignee of [null, 'sam', 'alex']) {
    const id = assignee ?? 'shared'
    state.tasks[id] = { id, title: id, assignee }
    state.reminders[id] = { id, taskId: id, at: '2027-01-01T12:00:00Z' }
  }
  assert.deepEqual(upcoming(state, 0, 'sam').map(r => r.id), ['shared', 'sam'])
  assert.deepEqual(upcoming(state, 0, '').map(r => r.id), ['shared'])
})

test('mobile queue isolates invalid durations and retries throttled edits later', async () => {
  const queue = [10, 600000, 20].map(duration => ({
    cid: String(duration), at: '2026-12-28T00:00:00Z', type: 'update' as const,
    kind: 'tasks' as const, id: String(duration), value: { duration },
  }))
  await assert.rejects(sendPrefix(queue, async () => ({ status: 429, ok: false })))
  const accepted: number[] = []
  while (queue.length) {
    const result = await sendPrefix(queue, async batch => {
      const ok = !batch.some(c => c.cid === '600000')
      return { ok, status: ok ? 200 : 400 }
    })
    assert.ok(result.count)
    const removed = queue.splice(0, result.count)
    if (!result.rejected) accepted.push(...removed.map(c => c.value.duration))
  }
  assert.deepEqual(accepted, [10, 20])
})
