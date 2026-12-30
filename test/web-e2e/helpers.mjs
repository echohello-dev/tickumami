import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const REPO_ROOT = resolve(import.meta.dirname, '../..')

let playwrightPromise = null

function findPackageRoot(startPath, expectedNames) {
  let current = startPath
  while (true) {
    const pkgPath = join(current, 'package.json')
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
        if (expectedNames.includes(pkg.name)) return current
      } catch {
        // Ignore malformed package.json while walking up.
      }
    }
    const parent = dirname(current)
    if (parent === current) return null
    current = parent
  }
}

async function importFromDir(pkgDir) {
  for (const entry of ['index.mjs', 'index.js']) {
    const candidate = join(pkgDir, entry)
    if (existsSync(candidate)) {
      const mod = await import(pathToFileURL(candidate).href)
      return mod.chromium ? mod : mod.default
    }
  }
  return null
}

function commandOutput(bin, args) {
  try {
    return execFileSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

/** Resolves Playwright from local node_modules, PLAYWRIGHT_MODULE, or global installation. */
export async function loadPlaywright() {
  if (playwrightPromise) return playwrightPromise
  playwrightPromise = (async () => {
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
        // Fall through to global lookup.
      }
    }

    const tryDir = async (dir) => {
      if (!dir || !existsSync(dir)) return null
      const mod = await importFromDir(dir)
      return mod?.chromium ? mod : null
    }

    const cliPath = commandOutput(process.platform === 'win32' ? 'where' : 'which', ['playwright']).split(/\r?\n/)[0]
    if (cliPath && existsSync(cliPath)) {
      const realCli = realpathSync(cliPath)
      const pkgDir = findPackageRoot(dirname(realCli), ['playwright', 'playwright-core'])
      const mod = await tryDir(pkgDir)
      if (mod) return mod
    }

    for (const dir of [
      '/opt/homebrew/lib/node_modules/playwright',
      '/usr/local/lib/node_modules/playwright',
      '/opt/homebrew/lib/node_modules/playwright-core',
      '/usr/local/lib/node_modules/playwright-core',
    ]) {
      const mod = await tryDir(dir)
      if (mod) return mod
    }

    const npmRoot = commandOutput('npm', ['root', '-g'])
    if (npmRoot) {
      for (const name of ['playwright', 'playwright-core']) {
        const mod = await tryDir(join(npmRoot, name))
        if (mod) return mod
      }
    }

    throw new Error(
      'Playwright could not be loaded. Install Playwright locally or globally (e.g. `npm i -g playwright && playwright install chromium`) or set PLAYWRIGHT_MODULE.',
    )
  })()
  return playwrightPromise
}

function findCachedChromium() {
  const cacheDirs = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    join(homedir(), 'Library', 'Caches', 'ms-playwright'),
    join(homedir(), '.cache', 'ms-playwright'),
  ].filter((d) => d && existsSync(d))

  const relativeExecutables = [
    ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell'],
    ['chrome-headless-shell-mac-x64', 'chrome-headless-shell'],
    ['chrome-headless-shell-linux64', 'chrome-headless-shell'],
    ['chrome-linux', 'headless_shell'],
    ['chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
    ['chrome-mac-x64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
    ['chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'],
    ['chrome-linux', 'chrome'],
    ['chrome-linux64', 'chrome'],
  ]

  for (const cacheDir of cacheDirs) {
    let entries = []
    try {
      entries = readdirSync(cacheDir)
    } catch {
      continue
    }
    const candidates = entries
      .filter((name) => /^(?:chromium_headless_shell|chromium)-\d+$/.test(name))
      .sort((a, b) => Number(b.split('-').pop()) - Number(a.split('-').pop()))

    for (const folder of candidates) {
      for (const rel of relativeExecutables) {
        const full = join(cacheDir, folder, ...rel)
        if (existsSync(full)) return full
      }
    }
  }

  const systemCandidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ]
  return systemCandidates.find((p) => existsSync(p))
}

function resolveChromiumExecutable(pw) {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  try {
    const defaultPath = pw.chromium.executablePath()
    if (defaultPath && existsSync(defaultPath)) return defaultPath
  } catch {
    // Fall back to cache / system Chromium lookup.
  }
  return findCachedChromium()
}

export async function launchBrowser() {
  const pw = await loadPlaywright()
  const executablePath = resolveChromiumExecutable(pw)
  return pw.chromium.launch({ headless: true, executablePath })
}

export function localIsoDate(offsetDays = 0) {
  const now = new Date()
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays)).toISOString().slice(0, 10)
}

function getFreePort() {
  return new Promise((resolvePort, reject) => {
    const srv = createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address()
      const port = typeof address === 'object' && address ? address.port : 0
      srv.close((err) => (err ? reject(err) : resolvePort(port)))
    })
  })
}

async function waitForServerReady(url, child, getLogs, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (hasExited(child)) {
      throw new Error(`tickumami server exited early (${exitDescription(child)}).\n${getLogs()}`)
    }
    try {
      const res = await fetch(`${url}/api/state`)
      if (res.ok) return
    } catch {
      // Server is still starting up.
    }
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`Timed out waiting for tickumami server at ${url}.\n${getLogs()}`)
}

// A child killed by a signal has exitCode null and signalCode set, so check both.
const hasExited = (child) => child.exitCode !== null || child.signalCode !== null
const exitDescription = (child) => (child.signalCode ? `signal ${child.signalCode}` : `code ${child.exitCode}`)

/** Resolves true once the child has exited, or false if `ms` elapses first. */
function waitForExit(child, ms) {
  if (hasExited(child)) return Promise.resolve(true)
  return new Promise((resolveExit) => {
    const timer = setTimeout(() => {
      child.off('exit', onExit)
      resolveExit(false)
    }, ms)
    const onExit = () => {
      clearTimeout(timer)
      resolveExit(true)
    }
    child.once('exit', onExit)
  })
}

export async function stopChild(child) {
  if (hasExited(child)) return
  child.kill('SIGTERM')
  if (await waitForExit(child, 5_000)) return
  if (!hasExited(child)) child.kill('SIGKILL')
  await waitForExit(child, 5_000)
}

/**
 * Starts the real tickumami server against an isolated temporary TICKUMAMI_DATA directory
 * on an ephemeral localhost port.
 */
export async function startServer({ dataDir, keepDataDir = false, env = {} } = {}) {
  const distIndex = join(REPO_ROOT, 'dist', 'index.html')
  assert.ok(existsSync(distIndex), 'dist/index.html is missing; run `pnpm build` first.')

  const dir = dataDir ?? mkdtempSync(join(tmpdir(), 'tickumami-e2e-'))
  const ownedDir = !dataDir

  let lastError = null
  for (let attempt = 0; attempt < 3; attempt++) {
    const port = await getFreePort()
    const url = `http://127.0.0.1:${port}`
    let logs = ''
    const child = spawn(process.execPath, [join(REPO_ROOT, 'src', 'server', 'main.ts')], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        HOST: '127.0.0.1',
        PORT: String(port),
        TICKUMAMI_DATA: dir,
        TICKUMAMI_TOKEN: '',
        TICKUMAMI_PEOPLE: '',
        TICKUMAMI_AI_MOCK: '',
        TICKUMAMI_AI_ENDPOINT: '',
        TICKUMAMI_AI_MODEL: '',
        TICKUMAMI_AI_KEY: '',
        TICKUMAMI_AI_MOCK_DELAY_MS: '',
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout.on('data', (chunk) => {
      logs += chunk.toString()
    })
    child.stderr.on('data', (chunk) => {
      logs += chunk.toString()
    })

    try {
      await waitForServerReady(url, child, () => logs)
      let stopped = false
      return {
        url,
        port,
        dataDir: dir,
        async apiState() {
          const res = await fetch(`${url}/api/state`)
          assert.equal(res.status, 200)
          return res.json()
        },
        async close({ removeData = ownedDir && !keepDataDir } = {}) {
          if (!stopped) {
            stopped = true
            await stopChild(child)
          }
          if (removeData) rmSync(dir, { recursive: true, force: true })
        },
      }
    } catch (err) {
      lastError = err
      await stopChild(child)
    }
  }

  if (ownedDir && !keepDataDir) rmSync(dir, { recursive: true, force: true })
  throw lastError
}

export async function waitForSynced(page) {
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

export async function openApp(browser, url, { viewport = { width: 1280, height: 800 } } = {}) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' })
  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    await context.close()
  }
  try {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
    })

    await page.goto(url, { waitUntil: 'domcontentloaded' })
    await page.locator('nav[aria-label="Main"]').waitFor({ state: 'visible' })
    await waitForSynced(page)

    return {
      context,
      page,
      errors,
      assertNoErrors() {
        assert.deepEqual(errors, [], `Unexpected browser errors:\n${errors.join('\n')}`)
      },
      close,
    }
  } catch (err) {
    await close().catch(() => {})
    throw err
  }
}

export async function createProjectViaDialog(page, name) {
  await page.locator('nav button[aria-label="Add project"]').click()
  const dialog = page.locator('dialog[open]').filter({ has: page.locator('h2', { hasText: 'New project' }) })
  await dialog.waitFor({ state: 'visible' })
  const input = dialog.locator('input[name="project-name"]')
  await input.waitFor({ state: 'visible' })
  await input.fill(name)
  await dialog.locator('button[type="submit"]', { hasText: 'Create project' }).click()
  await dialog.waitFor({ state: 'detached' })
}

export async function submitAskDialog(page, value, expectedPrompt) {
  const form = expectedPrompt
    ? page.locator('dialog[open] form.ask', { has: page.locator('span', { hasText: expectedPrompt }) })
    : page.locator('dialog[open] form.ask')
  const input = form.locator('input[name="answer"]')
  await input.waitFor({ state: 'visible' })
  const handle = await form.elementHandle()
  try {
    await input.fill(value)
    await form.locator('button[value="ok"]').click()
    if (handle) await page.waitForFunction((el) => !el.isConnected, handle)
  } finally {
    await handle?.dispose()
  }
}

export async function quickAddViaModal(page, text, { description = '', dismissChips = [] } = {}) {
  const modal = page.locator('dialog[open] form.quick-add')
  if ((await modal.count()) === 0) {
    await page.locator('nav button', { hasText: '+ Add task' }).click()
    await modal.waitFor({ state: 'visible' })
  }
  await modal.locator('input[aria-label="Task"]').fill(text)
  if (description) await modal.locator('input[aria-label="Description"]').fill(description)
  for (const chipText of dismissChips) {
    await modal.locator('.chips button.chip', { hasText: chipText }).click()
  }
  await modal.locator('button.primary', { hasText: 'Add task' }).click()
  await modal.locator('button', { hasText: 'Cancel' }).click()
  await modal.waitFor({ state: 'detached' })
  await waitForSynced(page)
}

export async function captureScreenshot(page, name) {
  const dir = process.env.TICKUMAMI_E2E_SCREENSHOTS
  if (!dir) return null
  mkdirSync(dir, { recursive: true })
  const outPath = join(dir, `${name}.png`)
  await page.screenshot({ path: outPath, fullPage: true })
  return outPath
}
