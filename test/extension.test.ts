import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import {
  buildActionPayload,
  buildAuthHeaders,
  buildContextMenuPayload,
  captureTask,
  DEFAULT_SERVER_URL,
  MAX_TITLE_LENGTH,
  normalizeServerUrl,
  validateToken,
} from '../extension/capture.js'
import { createApp } from '../src/server/app.ts'
import { openStore } from '../src/server/store.ts'

const extDir = resolve('extension')
const dir = mkdtempSync(join(tmpdir(), 'tickumami-ext-'))
const openApp = createApp({ store: openStore(':memory:'), dataDir: dir, distDir: dir })
const securedStore = openStore(':memory:')
const securedApp = createApp({ store: securedStore, dataDir: dir, distDir: dir, token: 'ext-secret' })
let openUrl = ''
let securedUrl = ''

const listen = (s: typeof openApp.server) =>
  new Promise<string>((done) => s.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${(s.address() as { port: number }).port}`)))

before(async () => {
  openUrl = await listen(openApp.server)
  securedUrl = await listen(securedApp.server)
})

after(() => {
  for (const a of [openApp, securedApp]) {
    a.close()
    a.server.closeAllConnections()
    a.server.close()
  }
  securedStore.close()
  rmSync(dir, { recursive: true, force: true })
})

test('manifest.json declares valid MV3 module service worker, options page, and permissions', () => {
  const manifest = JSON.parse(readFileSync(join(extDir, 'manifest.json'), 'utf8'))
  assert.equal(manifest.manifest_version, 3)
  assert.equal(manifest.background.service_worker, 'background.js')
  assert.equal(manifest.background.type, 'module')
  assert.equal(manifest.options_page, 'options.html')
  assert.ok(existsSync(join(extDir, manifest.background.service_worker)))
  assert.ok(existsSync(join(extDir, manifest.options_page)))
  assert.ok(existsSync(join(extDir, 'options.js')))
  assert.ok(existsSync(join(extDir, 'capture.js')))
  assert.deepEqual(manifest.host_permissions, ['http://127.0.0.1/*', 'http://localhost/*'])
  assert.deepEqual(manifest.optional_host_permissions, ['https://*/*'])
})

test('normalizeServerUrl accepts localhost/127.0.0.1 http and https origins, rejects unsafe URLs', () => {
  assert.deepEqual(normalizeServerUrl(''), {
    ok: true,
    url: DEFAULT_SERVER_URL,
    isDefault: true,
    originPattern: null,
    error: '',
  })
  assert.deepEqual(normalizeServerUrl(undefined), {
    ok: true,
    url: DEFAULT_SERVER_URL,
    isDefault: true,
    originPattern: null,
    error: '',
  })

  const local = normalizeServerUrl('  HTTP://Localhost:4747/// ')
  assert.equal(local.ok, true)
  assert.equal(local.url, 'http://localhost:4747')
  assert.equal(local.isDefault, false)
  assert.equal(local.originPattern, null)

  const remote = normalizeServerUrl('https://Tasks.Example.com/app///')
  assert.equal(remote.ok, true)
  assert.equal(remote.url, 'https://tasks.example.com/app')
  assert.equal(remote.originPattern, 'https://tasks.example.com/*')

  const rejected = [
    'http://tasks.example.com',
    'http://192.168.1.10:4747',
    'http://127.0.0.2:4747',
    'ftp://localhost:4747',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'https://user:pass@tasks.example.com',
    'https://tasks.example.com?foo=bar',
    'https://tasks.example.com#section',
    'https://tasks.example.com\\evil',
    'https://',
    'not a url',
  ]
  for (const bad of rejected) {
    const res = normalizeServerUrl(bad)
    assert.equal(res.ok, false, `expected rejection for ${bad}`)
    assert.ok(res.error.length > 0, `expected error message for ${bad}`)
  }
})

test('validateToken and buildAuthHeaders trim tokens and block header injection', () => {
  assert.deepEqual(validateToken(''), { ok: true, token: '', error: '' })
  assert.deepEqual(validateToken('  abc-123  '), { ok: true, token: 'abc-123', error: '' })
  assert.deepEqual(buildAuthHeaders(''), { 'Content-Type': 'application/json' })
  assert.deepEqual(buildAuthHeaders('  abc-123  '), {
    'Content-Type': 'application/json',
    Authorization: 'Bearer abc-123',
  })

  for (const bad of ['tok\r\nX-Injected: 1', 'tok\nnext', 'tok\0null']) {
    assert.equal(validateToken(bad).ok, false)
    assert.throws(() => buildAuthHeaders(bad), /control characters/i)
  }
})

test('buildActionPayload and buildContextMenuPayload handle tabs, selections, links, and edge cases', () => {
  assert.deepEqual(buildActionPayload({ title: 'Ship today #Work p1', url: 'https://example.com/docs' }), {
    text: 'Read page',
    actor: 'browser',
    title: 'Ship today #Work p1',
    description: 'https://example.com/docs',
  })
  assert.deepEqual(buildActionPayload({ title: '   ', url: 'https://example.com' }), {
    text: 'Read page',
    actor: 'browser',
    title: 'https://example.com',
    description: 'https://example.com',
  })
  assert.deepEqual(buildActionPayload(undefined), {
    text: 'Read page',
    actor: 'browser',
    title: 'Read page',
    description: '',
  })

  assert.deepEqual(
    buildContextMenuPayload(
      { selectionText: '  Quoted passage  ', linkUrl: 'https://example.com/article' },
      { title: 'Page title', url: 'https://example.com' },
    ),
    {
      text: 'Read page',
      actor: 'browser',
      title: 'Quoted passage',
      description: 'https://example.com/article\n\nQuoted passage',
    },
  )
  // Whitespace-only selection falls back to tab title
  assert.deepEqual(
    buildContextMenuPayload({ selectionText: '   ' }, { title: 'Tab title', url: 'https://example.com' }),
    {
      text: 'Read page',
      actor: 'browser',
      title: 'Tab title',
      description: 'https://example.com',
    },
  )
  // Missing tab does not throw
  assert.deepEqual(buildContextMenuPayload({ linkUrl: 'https://example.com/link' }, undefined), {
    text: 'Read page',
    actor: 'browser',
    title: 'https://example.com/link',
    description: 'https://example.com/link',
  })
  // Long titles truncated to server max
  const longTitle = 'a'.repeat(MAX_TITLE_LENGTH + 50)
  assert.equal(buildActionPayload({ title: longTitle, url: '' }).title.length, MAX_TITLE_LENGTH)
})

test('captureTask integrates with tickumami server with and without auth and never leaks tokens to invalid URLs', async () => {
  // 1. Unsecured local server preserves verbatim page title containing quick-add syntax
  const okOpen = await captureTask({
    url: `${openUrl}///`,
    token: '',
    title: 'Review roadmap today #Work p1',
    description: 'https://example.com/roadmap',
  })
  assert.equal(okOpen.ok, true)
  assert.equal(okOpen.status, 201)
  assert.equal(okOpen.code, 'ok')

  // 2. Secured server rejects missing or wrong token
  const unauth = await captureTask({
    url: securedUrl,
    token: 'wrong-token',
    title: 'Private page',
    description: 'https://example.com/private',
  })
  assert.equal(unauth.ok, false)
  assert.equal(unauth.status, 401)
  assert.equal(unauth.code, 'unauthorized')

  // 3. Secured server accepts valid Bearer token and stores task verbatim
  const okSecured = await captureTask({
    url: securedUrl,
    token: '  ext-secret  ',
    title: 'Check invoice tomorrow #Finance p1',
    description: 'https://example.com/invoice',
  })
  assert.equal(okSecured.ok, true)
  assert.equal(okSecured.status, 201)
  const tasks = Object.values(securedStore.state.tasks)
  assert.equal(tasks.length, 1)
  assert.equal(tasks[0]!.title, 'Check invoice tomorrow #Finance p1')
  assert.equal(tasks[0]!.description, 'https://example.com/invoice')
  assert.equal(tasks[0]!.due, null, 'page title must not be parsed as a due date')

  // 4. Disallowed URL never invokes fetch (token cannot leak over plain http to remote host)
  let fetchCalled = false
  const blocked = await captureTask({
    url: 'http://evil.example.com',
    token: 'ext-secret',
    title: 'Test',
    description: '',
    fetchImpl: (async () => {
      fetchCalled = true
      return new Response(null, { status: 200 })
    }) as typeof fetch,
  })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.code, 'invalid_url')
  assert.equal(fetchCalled, false)

  // 5. Invalid token never invokes fetch
  const badToken = await captureTask({
    url: securedUrl,
    token: 'bad\ntoken',
    title: 'Test',
    description: '',
    fetchImpl: (async () => {
      fetchCalled = true
      return new Response(null, { status: 200 })
    }) as typeof fetch,
  })
  assert.equal(badToken.ok, false)
  assert.equal(badToken.code, 'invalid_token')
  assert.equal(fetchCalled, false)

  // 6. Network failure returns network_error cleanly without throwing
  const netFail = await captureTask({
    url: securedUrl,
    token: 'ext-secret',
    title: 'Offline',
    description: '',
    fetchImpl: (async () => {
      throw new Error('ECONNREFUSED')
    }) as typeof fetch,
  })
  assert.equal(netFail.ok, false)
  assert.equal(netFail.code, 'network_error')
  assert.match(netFail.error, /ECONNREFUSED/)
})
