import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'
import { createApp } from '../src/server/app.ts'
import { openStore } from '../src/server/store.ts'

const dir = mkdtempSync(join(tmpdir(), 'tickumami-'))
writeFileSync(join(dir, 'index.html'), '<title>ok</title>')
const store = openStore(join(dir, 'db.sqlite'))
const app = createApp({ store, dataDir: dir, distDir: dir })
const secured = createApp({ store: openStore(':memory:'), dataDir: dir, distDir: dir, token: 'sekrit' })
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
  const login = await post(securedUrl, '/api/login', { token: 'sekrit' })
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
