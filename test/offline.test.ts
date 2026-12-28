import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { update } from '../src/core/actions.ts'
import { registerPush } from '../src/web/notifications.ts'
import { sendPrefix } from '../src/core/queue.ts'

test('a forbidden setting does not discard adjacent offline task edits', async () => {
  const queue = [update('tasks', 'a', { title: 'First' }), update('settings', 'settings', { theme: 'dark' }), update('tasks', 'b', { title: 'Last' })]
  const accepted: string[] = []
  const rejected: string[] = []
  while (queue.length) {
    const result = await sendPrefix(queue, async (batch) => {
      const ok = !batch.some(c => 'kind' in c && c.kind === 'settings')
      return { ok, status: ok ? 200 : 403 }
    })
    assert.ok(result.count > 0)
    for (const cmd of queue.splice(0, result.count)) (result.rejected ? rejected : accepted).push(cmd.id)
  }
  assert.deepEqual(accepted, ['a', 'b'])
  assert.deepEqual(rejected, ['settings'])
})

test('auth and transient failures leave the queue intact', async () => {
  const queue = [update('tasks', 'a', { title: 'First' })]
  const locked = await sendPrefix(queue, async () => ({ ok: false, status: 401 }))
  assert.equal(locked.count, 0)
  assert.equal(locked.locked, true)
  for (const status of [429, 503]) await assert.rejects(sendPrefix(queue, async () => ({ ok: false, status })))
  assert.equal(queue.length, 1)
})

test('first install waits for the built scripts, styles and HTML before activation', async () => {
  const markup = '<script type="module" src="/assets/app-123.js"></script><link rel="stylesheet" href="/assets/app-456.css">'
  const writes: string[] = []
  let install!: (event: { waitUntil: (work: Promise<void>) => void }) => void
  const cache = {
    async addAll(paths: string[]) {
      await new Promise(resolve => setImmediate(resolve))
      writes.push(...paths)
    },
    async put(path: string, response: Response) {
      assert.equal(await response.text(), markup)
      writes.push(path)
    },
  }
  runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), {
    self: {
      addEventListener(name: string, handler: typeof install) { if (name === 'install') install = handler },
      skipWaiting() { writes.push('activate') },
    },
    caches: { open: async () => cache },
    fetch: async () => new Response(markup),
  })
  let pending!: Promise<void>
  install({ waitUntil(work) { pending = work } })
  await pending
  assert.deepEqual(writes, ['/assets/app-123.js', '/assets/app-456.css', '/', 'activate'])
})

test('background reminders are confirmed only after successful server registration', async () => {
  const manager = { subscribe: async () => ({ endpoint: 'https://push.example/device' } as PushSubscription) }
  for (const status of [400, 503, 200]) {
    const message = await registerPush(manager, async url => {
      if (url === '/api/push/key') return Response.json({ key: 'fixture' })
      assert.equal(url, '/api/push/subscribe')
      return new Response(null, { status })
    })
    assert.match(message, status === 200 ? /including when the app is closed/ : /Try again/)
  }
  assert.match(await registerPush(manager, async () => new Response(null, { status: 401 })), /Try again/)
})
