import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createPublicKey, verify } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'
import { defaults, emptyState } from '../src/core/reducer.ts'
import { toIcs } from '../src/core/views.ts'
import { instant } from '../src/core/dates.ts'
import { createApp, feedKey } from '../src/server/app.ts'
import { createPush } from '../src/server/push.ts'
import { isPublicUrl, safePost } from '../src/server/net.ts'
import { openStore } from '../src/server/store.ts'

const dir = mkdtempSync(join(tmpdir(), 'tickumami-'))
writeFileSync(join(dir, 'index.html'), '<title>ok</title>')
const store = openStore(join(dir, 'db.sqlite'))
const app = createApp({ store, dataDir: dir, distDir: dir })
const secured = createApp({ store: openStore(':memory:'), dataDir: dir, distDir: dir, token: 'sekrit', people: { sam: 'sam-token' } })
let url = ''
let securedUrl = ''

const listen = (s: typeof app.server) => new Promise<string>((done) => s.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${(s.address() as { port: number }).port}`)))
const post = (base: string, path: string, body: unknown, headers: Record<string, string> = {}) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })

before(async () => {
  url = await listen(app.server)
  securedUrl = await listen(secured.server)
})
after(() => {
  for (const a of [app, secured]) (a.close(), a.server.closeAllConnections(), a.server.close())
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

test('quick add, filter, resend and persistence', async () => {
  const made = await post(url, '/api/quickadd', { text: 'Ship it today p2 #Launch' })
  assert.equal(made.status, 201)
  const { lists } = (await (await fetch(`${url}/api/tasks?filter=${encodeURIComponent('today & #Launch')}`)).json()) as { lists: { tasks: unknown[] }[] }
  assert.equal(lists[0]!.tasks.length, 1)

  const command = { cid: 'once', at: new Date().toISOString(), type: 'add', kind: 'labels', id: 'l1', value: { name: 'x' } }
  await post(url, '/api/commands', { commands: [command] })
  const rev = store.rev
  await post(url, '/api/commands', { commands: [command] })
  assert.equal(store.rev, rev)

  const reopened = openStore(join(dir, 'db.sqlite'))
  assert.equal(reopened.state.labels.l1!.name, 'x')
  reopened.close()
})

test('rejects bad input, foreign hosts and form posts', async () => {
  assert.equal((await post(url, '/api/commands', { commands: [{ type: 'add' }] })).status, 400)
  assert.equal((await fetch(`${url}/api/commands`, { method: 'POST', body: '{}', headers: { 'Content-Type': 'text/plain' } })).status, 415)
  assert.equal((await fetch(`${url}/api/tasks?filter=nonsense`)).status, 400)
  const crossSite = await fetch(`${url}/api/files?name=x`, { method: 'POST', body: 'x', headers: { Origin: 'https://evil.example' } })
  assert.equal(crossSite.status, 403)
  const status = await new Promise((done) => request(`${url}/api/state`, { headers: { Host: 'evil.example' } }, (r) => done(r.statusCode)).end())
  assert.equal(status, 403)
  assert.equal((await fetch(`${url}/files/../db.sqlite`)).status, 200) // normalised to the app page
  assert.match(await (await fetch(`${url}/..%2f..%2fetc%2fpasswd`)).text(), /ok/)
})

test('token protects the API, files and feed', async () => {
  assert.equal((await fetch(`${securedUrl}/api/state`)).status, 401)
  assert.equal((await fetch(`${securedUrl}/api/calendar.ics`)).status, 401)
  assert.equal((await post(securedUrl, '/api/login', { token: 'nope' })).status, 401)
  const login = await post(securedUrl, '/api/login', { token: 'sekrit', people: { sam: 'sam-token' } })
  const cookie = login.headers.get('set-cookie')!.split(';')[0]!
  const state = (await (await fetch(`${securedUrl}/api/state`, { headers: { Cookie: cookie } })).json()) as { feed: string }
  assert.equal((await fetch(securedUrl + state.feed)).status, 200)
})

test('uploads that could run script are downloaded, not rendered', async () => {
  const saved = (await (await fetch(`${url}/api/files?name=a.html&type=text/html`, { method: 'POST', body: '<script>1</script>' })).json()) as { url: string }
  const res = await fetch(url + saved.url)
  assert.equal(res.headers.get('content-type'), 'application/octet-stream')
  assert.match(res.headers.get('content-disposition')!, /^attachment/)
})

test('MCP server adds and lists tasks', async () => {
  const child = spawn(process.execPath, [resolve('src/server/mcp.ts')], { env: { ...process.env, TICKUMAMI_URL: url, TICKUMAMI_TOKEN: '' } })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const call = async (id: number, method: string, params?: object) => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    return JSON.parse((await lines.next()).value!).result
  }
  assert.equal((await call(1, 'initialize', {})).serverInfo.name, 'tickumami')
  assert.ok((await call(2, 'tools/list')).tools.length > 5)
  await call(3, 'tools/call', { name: 'add_task', arguments: { text: 'From an agent @bot' } })
  const listed = await call(4, 'tools/call', { name: 'list_tasks', arguments: { filter: '@bot' } })
  assert.match(listed.content[0].text, /From an agent/)
  child.kill()
})

test('a named person signs in and cannot act as someone else', async () => {
  const auth = { Authorization: 'Bearer sam-token' }
  await post(securedUrl, '/api/commands', { commands: [{ cid: 's1', at: new Date().toISOString(), actor: 'owner', type: 'add', kind: 'tasks', id: 'sam-task', value: { title: 'by sam' } }] }, auth)
  const data = (await (await fetch(`${securedUrl}/api/state`, { headers: auth })).json()) as { me: string; state: { activity: Record<string, { actor: string }> } }
  assert.equal(data.me, 'sam')
  assert.deepEqual(Object.values(data.state.activity).map((a) => a.actor), ['sam'])
})

test('push is signed and forgets dead subscriptions', async () => {
  const sent: { url: string; auth: string }[] = []
  const push = createPush(dir, (async (url: string, init: RequestInit) => {
    sent.push({ url, auth: (init.headers as Record<string, string>).Authorization! })
    return new Response(null, { status: 410 })
  }) as typeof fetch)
  push.subscribe('https://push.example/abc', 'owner')
  await push.notify([{ assignee: null }])
  await push.notify([{ assignee: null }])
  assert.equal(sent.length, 1)
  const [header, claims, signature] = sent[0]!.auth.match(/t=([^,]+)/)![1]!.split('.') as [string, string, string]
  const raw = Buffer.from(push.publicKey, 'base64url')
  const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } })
  assert.ok(verify('sha256', Buffer.from(`${header}.${claims}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')))
  assert.equal(JSON.parse(Buffer.from(claims, 'base64url').toString()).aud, 'https://push.example')
})

test('server-side requests stay off private networks', async () => {
  for (const url of ['http://127.0.0.1/x', 'http://169.254.169.254/', 'http://192.168.1.1', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://localhost/', 'file:///etc/passwd', 'http://user:pw@example.com', 'http://2130706433/'])
    assert.equal(await isPublicUrl(url), false, url)
  assert.equal(await isPublicUrl('https://93.184.215.14/hook'), true)
})

test('only the owner can change settings', async () => {
  const command = { cid: 's2', at: new Date().toISOString(), type: 'update', kind: 'settings', id: 'settings', value: { webhooks: ['http://10.0.0.1'] } }
  assert.equal((await post(securedUrl, '/api/commands', { commands: [command] }, { Authorization: 'Bearer sam-token' })).status, 403)
  const restore = { cid: 's3', at: new Date().toISOString(), type: 'restore', changes: [{ kind: 'settings', id: 'settings', value: null }] }
  assert.equal((await post(securedUrl, '/api/commands', { commands: [restore] }, { Authorization: 'Bearer sam-token' })).status, 403)
})

test('rejects forged activity and malformed dates, and keys feeds per person', async () => {
  const at = new Date().toISOString()
  const forged = { cid: 'forge', at, type: 'add', kind: 'activity', id: 'a1', value: { actor: 'owner' } }
  assert.equal((await post(url, '/api/commands', { commands: [forged] })).status, 400)
  const bad = { cid: 'bad', at, type: 'add', kind: 'tasks', id: 't-bad', value: { due: { date: 'soon', time: '9', tz: 'Europe/Berlin' } } }
  assert.equal((await post(url, '/api/commands', { commands: [bad] })).status, 400)
  assert.ok(Number.isNaN(instant('soon', '9', 'Europe/Berlin').getTime()))

  const sam = { Authorization: 'Bearer sam-token' }
  const rewrite = { cid: 'rw', at, type: 'restore', changes: [{ kind: 'activity', id: 'x', value: { id: 'x', actor: 'owner' } }] }
  assert.equal((await post(securedUrl, '/api/commands', { commands: [rewrite] }, sam)).status, 403)
  const { feed } = (await (await fetch(`${securedUrl}/api/state`, { headers: sam })).json()) as { feed: string }
  assert.equal(feed, `/api/calendar.ics?key=${feedKey('sam-token')}`)
  assert.equal((await fetch(securedUrl + feed)).status, 200)
})

test('safePost refuses private addresses, including by name, and follows no redirects', async () => {
  await assert.rejects(safePost(url), /public/)
  await assert.rejects(safePost(url.replace('127.0.0.1', 'localhost')), /public/)
  const hop = createServer((_req, res) => res.writeHead(302, { Location: 'http://169.254.169.254/' }).end())
  const from = await listen(hop)
  assert.equal((await safePost(from, { allowPrivate: true })).status, 302)
  hop.close()
})

test('refuses task fields that would break timers, and the feed skips bad records', async () => {
  const at = new Date().toISOString()
  for (const [i, value] of [{ duration: 1e300 }, { due: { date: '0001-01-01', time: '09:00', tz: 'Europe/Berlin' } }, { labels: 'x' }, { title: 5 }].entries()) {
    const c = { cid: `field-${i}`, at, type: 'add', kind: 'tasks', id: `f${i}`, value }
    assert.equal((await post(url, '/api/commands', { commands: [c] })).status, 400, JSON.stringify(value))
  }
  // Records stored before this check existed must still not take the feed down.
  const state = emptyState()
  state.tasks.a = defaults.tasks({ id: 'a', title: 'Broken', due: { date: '2026-01-01', time: '09:00' }, duration: 1e300 })
  state.tasks.b = defaults.tasks({ id: 'b', title: 'Fine', due: { date: '2026-01-01' } })
  assert.match(toIcs(state), /SUMMARY:Fine/)
})

test('restored records are completed, and odd stored dates stay out of the feed', async () => {
  const at = new Date().toISOString()
  const restore = { cid: 'partial', at, type: 'restore', changes: [{ kind: 'tasks', id: 'p1', value: { id: 'p1' } }] }
  assert.equal((await post(url, '/api/commands', { commands: [restore] })).status, 200)
  assert.deepEqual(store.state.tasks.p1!.labels, [])
  assert.equal(store.state.tasks.p1!.title, 'Untitled')

  const state = emptyState()
  state.tasks.a = defaults.tasks({ id: 'a', title: 'Far', due: { date: '+010000-01' } })
  state.tasks.b = { id: 'b', completedAt: null, due: { date: '2026-01-01' } } as never
  state.tasks.c = defaults.tasks({ id: 'c', title: 'Fine', due: { date: '2026-01-01' } })
  assert.match(toIcs(state), /SUMMARY:Fine/)
})

test('a named account cannot use the reserved owner identity', () => {
  assert.throws(() => createApp({
    store, dataDir: dir, distDir: dir, token: 'primary', people: { owner: 'secondary' },
  }), /owner is reserved/)
})

test('push targets the subscribed person after restart and broadcasts shared reminders once', async () => {
  const sent: string[] = []
  const send = (async (url: string) => {
    sent.push(url)
    return new Response(null, { status: 201 })
  }) as typeof fetch
  const path = mkdtempSync(join(dir, 'push-'))
  const legacy = 'https://push.example/legacy'
  const a = 'https://push.example/device-a'
  const b = 'https://push.example/device-b'
  writeFileSync(join(path, 'push.json'), JSON.stringify([legacy]))
  const push = createPush(path, send)
  push.subscribe(a, 'sam')
  push.subscribe(b, 'alex')
  const restored = createPush(path, send)
  await restored.notify([{ assignee: 'alex' }])
  assert.deepEqual(sent.splice(0), [b])
  restored.subscribe(b, 'sam')
  await restored.notify([{ assignee: 'alex' }])
  assert.deepEqual(sent, [])
  await restored.notify([{ assignee: null }, { assignee: 'sam' }])
  assert.deepEqual(sent, [legacy, a, b])
})
