import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { after, before, test } from 'node:test'

const ROOT = resolve(import.meta.dirname, '../..')

async function loadPlaywright() {
  const explicit = process.env.PLAYWRIGHT_MODULE
  if (explicit) {
    const mod = await import(existsSync(explicit) ? pathToFileURL(resolve(explicit)).href : explicit)
    return mod.chromium ? mod : mod.default
  }
  for (const name of ['playwright', 'playwright-core']) {
    try {
      const mod = await import(name)
      if (mod.chromium || mod.default?.chromium) return mod.chromium ? mod : mod.default
    } catch {
      // Try the global installations below.
    }
  }
  const dirs = [
    '/opt/homebrew/lib/node_modules/playwright',
    '/usr/local/lib/node_modules/playwright',
    '/opt/homebrew/lib/node_modules/playwright-core',
    '/usr/local/lib/node_modules/playwright-core',
  ]
  for (const dir of dirs) {
    if (!existsSync(dir)) continue
    for (const entry of ['index.mjs', 'index.js']) {
      const candidate = join(dir, entry)
      if (!existsSync(candidate)) continue
      const mod = await import(pathToFileURL(candidate).href)
      if (mod.chromium || mod.default?.chromium) return mod.chromium ? mod : mod.default
    }
  }
  throw new Error('Playwright is unavailable. Install it globally or set PLAYWRIGHT_MODULE.')
}

function findChromium(pw) {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  try {
    const expected = pw.chromium.executablePath()
    if (expected && existsSync(expected)) return expected
  } catch {
    // Fall back to the common system locations.
  }
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ]
  return candidates.find((candidate) => existsSync(candidate))
}

const freePort = () =>
  new Promise((resolvePort, reject) => {
    const server = createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close((error) => (error ? reject(error) : resolvePort(port)))
    })
  })

async function startServer() {
  assert.ok(existsSync(join(ROOT, 'dist', 'index.html')), 'dist/index.html is missing; run `pnpm build` first.')
  const dataDir = mkdtempSync(join(tmpdir(), 'tickumami-labels-e2e-'))
  const port = await freePort()
  const url = `http://127.0.0.1:${port}`
  let logs = ''
  const child = spawn(process.execPath, [join(ROOT, 'src', 'server', 'main.ts')], {
    cwd: ROOT,
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), TICKUMAMI_DATA: dataDir, TICKUMAMI_TOKEN: '', TICKUMAMI_PEOPLE: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', (chunk) => (logs += chunk.toString()))
  child.stderr.on('data', (chunk) => (logs += chunk.toString()))
  const exited = () => child.exitCode !== null || child.signalCode !== null
  const deadline = Date.now() + 10_000
  for (;;) {
    if (exited()) throw new Error(`tickumami server exited early (${child.signalCode ?? child.exitCode}).\n${logs}`)
    try {
      if ((await fetch(`${url}/api/state`)).ok) break
    } catch {
      // Keep waiting for the server to bind.
    }
    if (Date.now() > deadline) throw new Error(`Timed out waiting for tickumami at ${url}.\n${logs}`)
    await new Promise((resolveWait) => setTimeout(resolveWait, 50))
  }
  return {
    url,
    async apiState() {
      const response = await fetch(`${url}/api/state`)
      assert.equal(response.status, 200)
      return response.json()
    },
    async close() {
      if (!exited()) {
        child.kill('SIGTERM')
        await new Promise((resolveExit) => {
          const timer = setTimeout(() => {
            if (!exited()) child.kill('SIGKILL')
            resolveExit()
          }, 5_000)
          child.once('exit', () => {
            clearTimeout(timer)
            resolveExit()
          })
        })
      }
      rmSync(dataDir, { recursive: true, force: true })
    },
  }
}

async function waitForSynced(page) {
  await page.waitForFunction(() => {
    const status = document.querySelector('nav .status')?.textContent?.trim()
    if (status !== 'Synced') return false
    try {
      const queued = JSON.parse(localStorage.getItem('tk.queue') ?? '[]')
      return Array.isArray(queued) && queued.length === 0
    } catch {
      return true
    }
  })
}

async function openApp(browser, url) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light', serviceWorkers: 'block' })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console.error: ${message.text()}`)
  })
  await page.goto(`${url}/#/labels`, { waitUntil: 'domcontentloaded' })
  await page.locator('nav[aria-label="Main"]').waitFor({ state: 'visible' })
  await waitForSynced(page)
  return { context, page, errors }
}

async function postCommands(server, commands) {
  const response = await fetch(`${server.url}/api/commands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      commands: commands.map((command, index) => ({
        cid: `seed-${index}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        at: new Date().toISOString(),
        ...command,
      })),
    }),
  })
  assert.equal(response.status, 200)
}

async function capture(page, name, fullPage = false) {
  const dir = process.env.TICKUMAMI_E2E_SCREENSHOTS
  if (!dir) return null
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${name}.png`)
  await page.screenshot({ path: file, fullPage })
  return file
}

async function submitAsk(page, promptPart, value) {
  const dialog = page.locator('dialog[open] form.ask', { has: page.locator('span', { hasText: promptPart }) })
  await dialog.waitFor({ state: 'visible' })
  await dialog.locator('input[name="answer"]').fill(value)
  const handle = await dialog.elementHandle()
  await dialog.locator('button[value="ok"]').click()
  await page.waitForFunction((element) => !element.isConnected, handle)
  await handle.dispose()
}

const labelRow = (page, name) => page.locator(`main li.label-row[data-label-name="${name}"]`)

async function dismissToast(page) {
  const button = page.locator('.toast button[aria-label="Dismiss"]')
  if (await button.count()) await button.click()
}

async function openLabelEditor(page, name) {
  await labelRow(page, name).locator(`button[aria-label="${name} actions"]`).click()
  await page.getByRole('menuitem', { name: 'Edit label' }).click()
  const dialog = page.locator('dialog[open] form.label-editor')
  await dialog.waitFor({ state: 'visible' })
  return dialog
}

async function quickAdd(page, text) {
  const modal = page.locator('dialog[open] form.quick-add')
  if ((await modal.count()) === 0) {
    await page.locator('nav button', { hasText: '+ Add task' }).click()
    await modal.waitFor({ state: 'visible' })
  }
  await modal.locator('input[aria-label="Task"]').fill(text)
  await modal.locator('button.primary', { hasText: 'Add task' }).click()
  await page.waitForFunction(() => document.querySelector('dialog[open] form.quick-add input[aria-label="Task"]')?.value === '')
}

async function closeQuickAdd(page) {
  const modal = page.locator('dialog[open] form.quick-add')
  await modal.locator('button', { hasText: 'Cancel' }).click()
  await modal.waitFor({ state: 'detached' })
  await waitForSynced(page)
}

async function createFilter(page, name, query) {
  await page.locator('main button', { hasText: '+ Filter' }).click()
  await submitAsk(page, 'Filter name', name)
  await submitAsk(page, 'Query.', query)
  await waitForSynced(page)
  await page.locator('main li.row', { hasText: name }).waitFor({ state: 'visible' })
}

let browser

before(async () => {
  const pw = await loadPlaywright()
  browser = await pw.chromium.launch({ headless: true, executablePath: findChromium(pw) })
})

after(async () => {
  await browser?.close()
})

test('manage labels, rename inside saved filters, and preview removals safely', async (t) => {
  const server = await startServer()
  let app
  t.after(async () => {
    await app?.context.close().catch(() => {})
    await server.close()
  })
  app = await openApp(browser, server.url)
  const { page } = app

  // Creation trims names, and a case-only conflict explains itself while keeping the draft.
  await page.locator('main button', { hasText: '+ Label' }).click()
  let editor = page.locator('dialog[open] form.label-editor')
  await editor.waitFor({ state: 'visible' })
  await editor.locator('input[name="label-name"]').fill('  errand  ')
  await editor.locator('button[role="radio"][aria-label="yuzu"]').click()
  await editor.locator('input[type="checkbox"]').check()
  await editor.locator('button[type="submit"]').click()
  await editor.waitFor({ state: 'detached' })

  const errand = labelRow(page, 'errand')
  await errand.waitFor({ state: 'visible' })
  assert.equal(await errand.locator('.label-name').textContent(), 'errand')
  assert.equal(await errand.locator('.label-count').textContent(), '0 open')
  assert.equal(await errand.locator('.label-star').getAttribute('aria-pressed'), 'true')
  assert.equal(await errand.locator('.label-link .dot.c-yuzu').count(), 1)

  await dismissToast(page)
  await page.locator('main button', { hasText: '+ Label' }).click()
  editor = page.locator('dialog[open] form.label-editor')
  await editor.waitFor({ state: 'visible' })
  await editor.locator('input[name="label-name"]').fill('  ERRAND  ')
  await editor.locator('button[type="submit"]').click()
  const conflict = editor.locator('.label-error')
  await conflict.waitFor({ state: 'visible' })
  assert.match(await conflict.textContent(), /A label named "errand" already exists/)
  assert.equal(await editor.locator('input[name="label-name"]').inputValue(), '  ERRAND  ')
  await capture(page, 'label-conflict')
  await editor.locator('input[name="label-name"]').fill('errands')
  await editor.locator('button[role="radio"][aria-label="plum"]').click()
  await editor.locator('button[type="submit"]').click()
  await editor.waitFor({ state: 'detached' })
  await labelRow(page, 'errands').waitFor({ state: 'visible' })
  assert.equal(await labelRow(page, 'errands').locator('.label-star').getAttribute('aria-pressed'), 'false')

  // Synthetic tasks, including a completed one, give realistic open counts.
  await quickAdd(page, 'Buy stamps @errand')
  await quickAdd(page, 'Post parcel @errand')
  await quickAdd(page, 'Sort receipts @errands')
  await quickAdd(page, 'Return library book @errand')
  await closeQuickAdd(page)

  await page.locator('nav a', { hasText: 'Inbox' }).click()
  const book = page.locator('main li.task', { hasText: 'Return library book' })
  await book.waitFor({ state: 'visible' })
  await book.locator('button[aria-label="Complete Return library book"]').click()
  await book.waitFor({ state: 'detached' })
  await waitForSynced(page)

  await page.locator('nav a', { hasText: 'Filters & labels' }).click()
  await page.locator('h1', { hasText: 'Filters & labels' }).waitFor({ state: 'visible' })
  assert.equal(await labelRow(page, 'errand').locator('.label-count').textContent(), '2 open')
  assert.equal(await labelRow(page, 'errands').locator('.label-count').textContent(), '1 open')

  // Colour and favourite status can be edited inline.
  await labelRow(page, 'errand').locator('button[role="radio"][aria-label="sea"]').click()
  assert.equal(await labelRow(page, 'errand').locator('.label-link .dot.c-sea').count(), 1)
  await labelRow(page, 'errand').locator('.label-star').click()
  assert.equal(await labelRow(page, 'errand').locator('.label-star').getAttribute('aria-pressed'), 'false')
  await labelRow(page, 'errand').locator('.label-star').click()
  assert.equal(await labelRow(page, 'errand').locator('.label-star').getAttribute('aria-pressed'), 'true')
  await waitForSynced(page)
  await dismissToast(page)
  await capture(page, 'label-management', true)

  await createFilter(page, 'Exact errand filter', '@errand & !@errands')
  await createFilter(page, 'Errands only', '@errands')

  // Rename trims the new name and updates tasks plus only the exact filter term.
  editor = await openLabelEditor(page, 'errand')
  await editor.locator('input[name="label-name"]').fill('  personal  ')
  await editor.locator('button[type="submit"]').click()
  await editor.waitFor({ state: 'detached' })
  await labelRow(page, 'personal').waitFor({ state: 'visible' })
  assert.equal(await labelRow(page, 'errand').count(), 0)
  assert.equal(await labelRow(page, 'errands').count(), 1)
  assert.equal(await labelRow(page, 'personal').locator('.label-count').textContent(), '2 open')
  await waitForSynced(page)

  let { state } = await server.apiState()
  assert.deepEqual(Object.values(state.labels).map((label) => label.name).sort(), ['errands', 'personal'])
  assert.equal(state.labels[Object.values(state.labels).find((label) => label.name === 'personal').id].favorite, true)
  assert.equal(state.labels[Object.values(state.labels).find((label) => label.name === 'personal').id].color, 'sea')
  assert.deepEqual(state.tasks[Object.values(state.tasks).find((task) => task.title === 'Buy stamps').id].labels, ['personal'])
  assert.deepEqual(state.tasks[Object.values(state.tasks).find((task) => task.title === 'Post parcel').id].labels, ['personal'])
  assert.deepEqual(state.tasks[Object.values(state.tasks).find((task) => task.title === 'Sort receipts').id].labels, ['errands'])
  const completed = state.tasks[Object.values(state.tasks).find((task) => task.title === 'Return library book').id]
  assert.ok(completed.completedAt)
  assert.deepEqual(completed.labels, ['personal'])
  assert.equal(state.filters[Object.values(state.filters).find((filter) => filter.name === 'Exact errand filter').id].query, '@personal & !@errands')
  assert.equal(state.filters[Object.values(state.filters).find((filter) => filter.name === 'Errands only').id].query, '@errands')

  // Reload and confirm replayed tasks, labels and saved filter terms kept their state.
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('nav[aria-label="Main"]').waitFor({ state: 'visible' })
  await waitForSynced(page)
  assert.equal(await labelRow(page, 'personal').locator('.label-count').textContent(), '2 open')
  assert.equal(await labelRow(page, 'errands').locator('.label-count').textContent(), '1 open')
  ;({ state } = await server.apiState())
  assert.deepEqual(state.tasks[Object.values(state.tasks).find((task) => task.title === 'Return library book').id].labels, ['personal'])
  assert.equal(state.filters[Object.values(state.filters).find((filter) => filter.name === 'Exact errand filter').id].query, '@personal & !@errands')

  const savedFilter = page.locator('main li.row', { hasText: 'Exact errand filter' })
  await savedFilter.locator('button.grow.left').click()
  await page.locator('h1', { hasText: 'Exact errand filter' }).waitFor({ state: 'visible' })
  const rows = page.locator('main li.task')
  assert.equal(await rows.count(), 2)
  const filterText = await page.locator('main').textContent()
  assert.match(filterText, /Buy stamps/)
  assert.match(filterText, /Post parcel/)
  assert.match(filterText, /@personal/)
  assert.doesNotMatch(filterText, /Sort receipts/)
  await capture(page, 'rename-in-saved-filter', true)

  // The edit dialog shows the rewritten query while the similarly named term stays intact.
  await page.locator('nav a', { hasText: 'Filters & labels' }).click()
  await page.locator('h1', { hasText: 'Filters & labels' }).waitFor({ state: 'visible' })
  await page.locator('main li.row', { hasText: 'Exact errand filter' }).locator('button[aria-label="More actions"]').click()
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  const nameDialog = page.locator('dialog[open] form.ask')
  await nameDialog.waitFor({ state: 'visible' })
  await nameDialog.locator('input[name="answer"]').fill('Exact errand filter')
  await nameDialog.locator('button[value="ok"]').click()
  const queryDialog = page.locator('dialog[open] form.ask', { has: page.locator('span', { hasText: 'Query.' }) })
  await queryDialog.waitFor({ state: 'visible' })
  assert.equal(await queryDialog.locator('input[name="answer"]').inputValue(), '@personal & !@errands')
  await capture(page, 'saved-filter-query')
  await queryDialog.locator('button[value="cancel"]').click()
  await queryDialog.waitFor({ state: 'detached' })

  // Removal preview lists affected tasks and filters; cancel leaves everything intact.
  await labelRow(page, 'errands').locator('button[aria-label="errands actions"]').click()
  await page.getByRole('menuitem', { name: 'Remove label' }).click()
  let removal = page.locator('dialog[open] .label-remove')
  await removal.waitFor({ state: 'visible' })
  const previewText = await removal.textContent()
  assert.match(previewText, /Remove label "errands"\?/)
  assert.match(previewText, /never deleted/)
  assert.match(previewText, /Sort receipts/)
  assert.match(previewText, /Errands only/)
  await capture(page, 'label-removal-preview')
  await removal.locator('button', { hasText: 'Cancel' }).click()
  await removal.waitFor({ state: 'detached' })
  assert.equal(await labelRow(page, 'errands').count(), 1)
  ;({ state } = await server.apiState())
  assert.deepEqual(state.tasks[Object.values(state.tasks).find((task) => task.title === 'Sort receipts').id].labels, ['errands'])

  await labelRow(page, 'errands').locator('button[aria-label="errands actions"]').click()
  await page.getByRole('menuitem', { name: 'Remove label' }).click()
  removal = page.locator('dialog[open] .label-remove')
  await removal.waitFor({ state: 'visible' })
  await removal.locator('button.danger', { hasText: 'Remove label' }).click()
  await removal.waitFor({ state: 'detached' })
  await waitForSynced(page)

  assert.equal(await labelRow(page, 'errands').count(), 0)
  assert.equal(await labelRow(page, 'personal').count(), 1)
  ;({ state } = await server.apiState())
  assert.deepEqual(Object.values(state.labels).map((label) => label.name), ['personal'])
  assert.equal(Object.keys(state.tasks).length, 4)
  assert.deepEqual(state.tasks[Object.values(state.tasks).find((task) => task.title === 'Sort receipts').id].labels, [])
  assert.equal(state.filters[Object.values(state.filters).find((filter) => filter.name === 'Errands only').id].query, '@errands')

  // Confirm the removal survives a reload and tasks still exist.
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('nav[aria-label="Main"]').waitFor({ state: 'visible' })
  await waitForSynced(page)
  assert.equal(await labelRow(page, 'errands').count(), 0)
  assert.equal(await labelRow(page, 'personal').count(), 1)
  ;({ state } = await server.apiState())
  assert.equal(Object.keys(state.tasks).length, 4)
  assert.equal(Object.values(state.tasks).some((task) => task.title === 'Sort receipts'), true)

  assert.deepEqual(app.errors, [], `Unexpected browser errors:\n${app.errors.join('\n')}`)
})

test('imported spaced labels, task case variants and filter syntax validation work in the UI', async (t) => {
  const server = await startServer()
  let app
  t.after(async () => {
    await app?.context.close().catch(() => {})
    await server.close()
  })
  await postCommands(server, [
    { type: 'add', kind: 'labels', id: 'l-space', value: { name: 'waiting for', color: 'yuzu', favorite: true, order: 1 } },
    { type: 'add', kind: 'labels', id: 'l-work', value: { name: 'Work', color: 'plum', order: 2 } },
    { type: 'add', kind: 'labels', id: 'l-dup', value: { name: 'work', color: 'plum', order: 3 } },
    { type: 'add', kind: 'labels', id: 'l-syntax', value: { name: 'home (old)', color: 'sea', order: 4 } },
    { type: 'add', kind: 'tasks', id: 't-open', value: { title: 'Chase parcel', labels: ['waiting for', 'work'], order: 1 } },
    { type: 'add', kind: 'tasks', id: 't-done', value: { title: 'Return parcel', labels: ['Waiting For', 'WORK'], order: 2, completedAt: '2026-12-28T10:00:00.000Z' } },
    { type: 'add', kind: 'tasks', id: 't-syntax', value: { title: 'Check keys', labels: ['home (old)'], order: 3 } },
    { type: 'add', kind: 'filters', id: 'f-waiting', value: { name: 'Waiting work', query: '@waiting for & @work', order: 1 } },
  ])
  let { state } = await server.apiState()
  assert.deepEqual(Object.values(state.labels).map((label) => label.name).sort(), ['Work', 'home (old)', 'waiting for'])
  assert.deepEqual(state.tasks['t-open'].labels, ['waiting for', 'Work'])
  assert.deepEqual(state.tasks['t-done'].labels, ['waiting for', 'Work'])
  assert.deepEqual(state.tasks['t-syntax'].labels, ['home (old)'])

  app = await openApp(browser, server.url)
  const { page } = app
  const spaced = labelRow(page, 'waiting for')
  await spaced.waitFor({ state: 'visible' })
  assert.equal(await spaced.locator('.label-count').textContent(), '1 open')
  assert.equal(await spaced.locator('.label-star').getAttribute('aria-pressed'), 'true')
  assert.equal(await spaced.locator('.label-link .dot.c-yuzu').count(), 1)
  assert.equal(await labelRow(page, 'Work').locator('.label-count').textContent(), '1 open')
  assert.equal(await labelRow(page, 'Work').locator('.label-link .dot.c-plum').count(), 1)
  assert.equal(await labelRow(page, 'home (old)').locator('.label-count').textContent(), '1 open')
  assert.equal(await labelRow(page, 'home (old)').locator('.label-link .dot.c-sea').count(), 1)

  await page.locator('main li.row', { hasText: 'Waiting work' }).locator('button.grow.left').click()
  await page.locator('h1', { hasText: 'Waiting work' }).waitFor({ state: 'visible' })
  assert.equal(await page.locator('main li.task').count(), 1)
  const filterText = await page.locator('main').textContent()
  assert.match(filterText, /Chase parcel/)
  assert.match(filterText, /@waiting for/)
  assert.match(filterText, /@Work/)
  assert.doesNotMatch(filterText, /Return parcel/)
  await capture(page, 'imported-spaces-case-variants-filter', true)

  await page.locator('nav a', { hasText: 'Filters & labels' }).click()
  await page.locator('h1', { hasText: 'Filters & labels' }).waitFor({ state: 'visible' })
  let editor = await openLabelEditor(page, 'waiting for')
  assert.equal(await editor.locator('input[name="label-name"]').inputValue(), 'waiting for')
  await editor.locator('button[role="radio"][aria-label="plum"]').click()
  await editor.locator('button[type="submit"]').click()
  await editor.waitFor({ state: 'detached' })
  await waitForSynced(page)
  ;({ state } = await server.apiState())
  assert.equal(state.labels['l-space'].name, 'waiting for')
  assert.equal(state.labels['l-space'].color, 'plum')
  await dismissToast(page)

  editor = await openLabelEditor(page, 'waiting for')
  await editor.locator('input[name="label-name"]').fill('  waiting on  ')
  await editor.locator('button[type="submit"]').click()
  await editor.waitFor({ state: 'detached' })
  await labelRow(page, 'waiting-on').waitFor({ state: 'visible' })
  await waitForSynced(page)
  ;({ state } = await server.apiState())
  assert.equal(state.filters['f-waiting'].query, '@waiting-on & @work')
  assert.deepEqual(state.tasks['t-open'].labels, ['waiting-on', 'Work'])
  assert.deepEqual(state.tasks['t-done'].labels, ['waiting-on', 'Work'])
  await dismissToast(page)

  await page.locator('main li.row', { hasText: 'Waiting work' }).locator('button.grow.left').click()
  await page.locator('h1', { hasText: 'Waiting work' }).waitFor({ state: 'visible' })
  assert.equal(await page.locator('main li.task').count(), 1)
  assert.match(await page.locator('main').textContent(), /@waiting-on/)
  await capture(page, 'imported-spaces-renamed-filter', true)

  await page.locator('nav a', { hasText: 'Filters & labels' }).click()
  await page.locator('h1', { hasText: 'Filters & labels' }).waitFor({ state: 'visible' })
  editor = await openLabelEditor(page, 'Work')
  await editor.locator('input[name="label-name"]').fill('R&D')
  await editor.locator('button[type="submit"]').click()
  const syntaxError = editor.locator('.label-error')
  await syntaxError.waitFor({ state: 'visible' })
  assert.match(await syntaxError.textContent(), /cannot contain/)
  assert.equal(await editor.locator('input[name="label-name"]').inputValue(), 'R&D')
  await capture(page, 'filter-syntax-error')
  await editor.locator('button', { hasText: 'Cancel' }).click()
  await editor.waitFor({ state: 'detached' })
  assert.equal(await labelRow(page, 'Work').count(), 1)

  await page.locator('main button', { hasText: '+ Label' }).click()
  editor = page.locator('dialog[open] form.label-editor')
  await editor.waitFor({ state: 'visible' })
  await editor.locator('input[name="label-name"]').fill('a,b')
  await editor.locator('button[type="submit"]').click()
  await editor.locator('.label-error').waitFor({ state: 'visible' })
  assert.equal(await editor.locator('input[name="label-name"]').inputValue(), 'a,b')
  await editor.locator('button', { hasText: 'Cancel' }).click()
  await editor.waitFor({ state: 'detached' })

  await page.locator('main button', { hasText: '+ Label' }).click()
  editor = page.locator('dialog[open] form.label-editor')
  await editor.waitFor({ state: 'visible' })
  await editor.locator('input[name="label-name"]').fill('  deep work  ')
  await editor.locator('button[type="submit"]').click()
  await editor.waitFor({ state: 'detached' })
  await labelRow(page, 'deep-work').waitFor({ state: 'visible' })
  assert.equal(await labelRow(page, 'deep-work').locator('.label-count').textContent(), '0 open')
  await waitForSynced(page)
  ;({ state } = await server.apiState())
  assert.equal(state.labels['l-work'].name, 'Work')
  assert.equal(state.filters['f-waiting'].query, '@waiting-on & @work')
  assert.equal(Object.values(state.labels).some((label) => label.name === 'deep-work'), true)

  assert.deepEqual(app.errors, [], `Unexpected browser errors:\n${app.errors.join('\n')}`)
})

test('saving a colour from a stale edit draft does not revert another client rename', async (t) => {
  const server = await startServer()
  let app
  t.after(async () => {
    await app?.context.close().catch(() => {})
    await server.close()
  })
  await postCommands(server, [
    { type: 'add', kind: 'labels', id: 'l1', value: { name: 'Work', color: 'plum', order: 1 } },
    { type: 'add', kind: 'tasks', id: 't1', value: { title: 'Fix bundle', labels: ['Work'], order: 1 } },
    { type: 'add', kind: 'filters', id: 'f1', value: { name: 'Work filter', query: '@Work', order: 1 } },
  ])
  app = await openApp(browser, server.url)
  const { page, context } = app
  const editor = await openLabelEditor(page, 'Work')

  const other = await context.newPage()
  await other.goto(`${server.url}/#/labels`, { waitUntil: 'domcontentloaded' })
  await other.locator('nav[aria-label="Main"]').waitFor({ state: 'visible' })
  await waitForSynced(other)
  const otherEditor = await openLabelEditor(other, 'Work')
  await otherEditor.locator('input[name="label-name"]').fill('Job')
  await otherEditor.locator('button[type="submit"]').click()
  await otherEditor.waitFor({ state: 'detached' })
  await waitForSynced(other)
  await labelRow(other, 'Job').waitFor({ state: 'visible' })
  await page.waitForFunction(() => [...document.querySelectorAll('main li.label-row')].some((row) => row.getAttribute('data-label-name') === 'Job'))

  await editor.locator('button[role="radio"][aria-label="sea"]').click()
  await editor.locator('button[type="submit"]').click()
  await editor.waitFor({ state: 'detached' })
  await waitForSynced(page)
  const { state } = await server.apiState()
  assert.equal(state.labels.l1.name, 'Job')
  assert.equal(state.labels.l1.color, 'sea')
  assert.deepEqual(state.tasks.t1.labels, ['Job'])
  assert.equal(state.filters.f1.query, '@Job')
  await labelRow(page, 'Job').waitFor({ state: 'visible' })
  await other.close()

  assert.deepEqual(app.errors, [], `Unexpected browser errors:\n${app.errors.join('\n')}`)
})
