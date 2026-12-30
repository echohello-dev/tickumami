import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { launchBrowser, localIsoDate, openApp, startServer, waitForSynced } from './helpers.mjs'

let browser

before(async () => {
  browser = await launchBrowser()
})

after(async () => {
  await browser?.close()
})

let seq = 0
const stamp = () => ({ cid: `redesign-${Date.now().toString(36)}-${seq++}`, at: new Date().toISOString() })
const addCmd = (kind, id, value) => ({ ...stamp(), type: 'add', kind, id, value })
const updateCmd = (kind, id, value) => ({ ...stamp(), type: 'update', kind, id, value })
const completeCmd = (id) => ({ ...stamp(), type: 'complete', id })

async function post(server, commands) {
  const res = await fetch(`${server.url}/api/commands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ commands }),
  })
  assert.equal(res.status, 200, await res.text())
}

async function seed(server) {
  const day = localIsoDate(0)
  const tomorrow = localIsoDate(1)
  await post(server, [
    updateCmd('settings', 'settings', { theme: 'light', dailyGoal: 5, weeklyGoal: 30 }),
    addCmd('labels', 'l-deep', { name: 'deep-work', color: 'nori', order: 1 }),
    addCmd('labels', 'l-urgent', { name: 'urgent', color: 'chili', order: 2 }),
    addCmd('projects', 'p-launch', { name: 'Nori Launch', color: 'nori', order: 1 }),
    addCmd('projects', 'p-old', { name: 'Old Studio', color: 'sesame', order: 8, archived: true }),
    addCmd('projects', 'p-old-child', { name: 'Legacy site', color: 'sesame', order: 9, parentId: 'p-old' }),
    addCmd('tasks', 't-review', { title: 'Review launch messaging', description: 'Tighten the opening.', projectId: 'p-launch', priority: 1, labels: ['deep-work'], order: 1, due: { date: day, time: '09:30' } }),
    addCmd('tasks', 't-collect', { title: 'Collect sidebar references', projectId: 'p-launch', priority: 2, labels: ['urgent'], order: 2, due: { date: tomorrow } }),
    addCmd('tasks', 't-done', { title: 'Ship active work', projectId: 'p-launch', priority: 4, order: 3 }),
    addCmd('tasks', 't-archived-open', { title: 'Ship legacy site', projectId: 'p-old-child', priority: 2, order: 4, due: { date: day } }),
    addCmd('tasks', 't-archived-done', { title: 'Retire old landing page', projectId: 'p-old-child', priority: 4, order: 5 }),
  ])
  await post(server, [completeCmd('t-archived-done'), completeCmd('t-done')])
}

function narrowSession(url) {
  return browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' }).then(async (context) => {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`) })
    await page.goto(`${url}/#/today`, { waitUntil: 'domcontentloaded' })
    await page.locator('main h1', { hasText: 'Today' }).waitFor({ state: 'visible' })
    return {
      context,
      page,
      assertNoErrors() { assert.deepEqual(errors, [], `Unexpected browser errors:\n${errors.join('\n')}`) },
      close: () => context.close(),
    }
  })
}

test('Nori Fold shell, priority rings, accessible task detail with focus return, and animations', async (t) => {
  const server = await startServer()
  let session = null
  t.after(async () => {
    await session?.close().catch(() => {})
    await server.close()
  })
  await seed(server)
  session = await openApp(browser, server.url)
  const { page } = session

  // Sidebar lockup, warm surface and clear active state.
  const brand = page.locator('nav a.nav-brand')
  await brand.locator('.brand-mark').waitFor({ state: 'visible' })
  assert.equal(await brand.locator('.wordmark').textContent(), 'tickumami')
  const navBg = await page.locator('nav[aria-label="Main"]').evaluate((el) => getComputedStyle(el).backgroundColor)
  assert.equal(navBg, 'rgb(250, 249, 247)')
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(255, 255, 255)')
  assert.equal(await page.locator('nav a[aria-current="page"]').textContent().then((x) => x?.includes('Today')), true)

  // Centered readable list with priority rings and metadata.
  const listWidth = await page.locator('main').evaluate((el) => getComputedStyle(el).maxWidth)
  assert.equal(listWidth, '900px')
  const review = page.locator('main li.task', { hasText: 'Review launch messaging' })
  await review.waitFor({ state: 'visible' })
  await review.locator('.check.p1').waitFor({ state: 'visible' })
  assert.equal(await review.locator('.check.p1').evaluate((el) => getComputedStyle(el).borderTopWidth), '2px')
  assert.match(await review.locator('.meta').textContent(), /Today 09:30/)
  assert.match(await review.locator('.meta').textContent(), /@deep-work/)

  // Keyboard Enter opens a labeled modal, focuses the title, and Escape returns focus to the row.
  await review.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Review launch messaging' })
  await dialog.waitFor({ state: 'visible' })
  await page.locator('dialog[open] .detail').waitFor({ state: 'visible' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Title')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.dataset?.task === 't-review')
  await waitForSynced(page)

  // Completion shows animated toast; undo restores the row with its entrance animation.
  await review.locator('button[role="checkbox"]').click()
  await review.waitFor({ state: 'detached' })
  const toast = page.locator('.toast[role="status"]')
  await toast.waitFor({ state: 'visible' })
  assert.match(await toast.evaluate((el) => getComputedStyle(el).animationName), /toast-in/)
  await toast.locator('button', { hasText: 'Undo' }).click()
  await review.waitFor({ state: 'visible' })
  assert.match(await review.evaluate((el) => getComputedStyle(el).animationName), /task-in/)
  await waitForSynced(page)

  // Reduced motion collapses animations.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const duration = await review.evaluate((el) => getComputedStyle(el).animationDuration)
  assert.ok(duration === '1e-06s' || duration === '0.001ms' || duration === '0s', `reduced motion duration was ${duration}`)
  await page.emulateMedia({ reducedMotion: 'no-preference' })

  // Quick Add dialog has an accessible name and closes cleanly with Escape.
  await page.keyboard.press('q')
  const quickAdd = page.getByRole('dialog', { name: 'Add task' })
  await quickAdd.waitFor({ state: 'visible' })
  await page.keyboard.press('Escape')
  await quickAdd.waitFor({ state: 'detached' })

  session.assertNoErrors()
})

test('reporting hides archived projects and descendant branches from progress, completed, activity and filters', async (t) => {
  const server = await startServer()
  let session = null
  t.after(async () => {
    await session?.close().catch(() => {})
    await server.close()
  })
  await seed(server)
  session = await openApp(browser, server.url)
  const { page } = session

  await page.evaluate(() => { location.hash = '#/reporting' })
  await page.locator('main h1', { hasText: 'Reporting' }).waitFor({ state: 'visible' })
  const mainText = await page.locator('main').textContent()
  assert.doesNotMatch(mainText, /Legacy site/)
  assert.doesNotMatch(mainText, /Old Studio/)
  assert.doesNotMatch(mainText, /Ship legacy site/)
  assert.doesNotMatch(mainText, /Retire old landing page/)
  assert.match(mainText, /Nori Launch/)
  assert.match(mainText, /Ship active work/)

  const projectFilter = page.locator('main select[aria-label="Project"] option').allTextContents()
  const options = await projectFilter
  assert.ok(options.includes('Nori Launch'))
  assert.ok(!options.some((name) => /Legacy site|Old Studio/.test(name)))
  assert.equal(await page.locator('main .stats div').first().textContent().then((text) => text?.startsWith('1/5')), true)

  session.assertNoErrors()
})

test('narrow layout opens the sidebar as a drawer, closes via scrim, and keeps detail usable', async (t) => {
  const server = await startServer()
  let session = null
  t.after(async () => {
    await session?.close().catch(() => {})
    await server.close()
  })
  await seed(server)
  session = await narrowSession(server.url)
  const { page } = session

  // Closed sidebar by default, with top menu toggle, bottom tabs and FAB.
  assert.equal(await page.locator('nav[aria-label="Main"]').count(), 0)
  await page.locator('button.menu-toggle').waitFor({ state: 'visible' })
  await page.locator('.tabs a', { hasText: 'Today' }).waitFor({ state: 'visible' })
  await page.locator('button.fab[aria-label="Add task"]').waitFor({ state: 'visible' })

  // Drawer with scrim and close button; active state is visible.
  await page.locator('button.menu-toggle').click()
  await page.locator('nav[aria-label="Main"]').waitFor({ state: 'visible' })
  await page.locator('nav a.nav-brand .brand-mark').waitFor({ state: 'visible' })
  await page.locator('nav a[aria-current="page"]', { hasText: 'Today' }).waitFor({ state: 'visible' })
  const scrim = page.locator('button.sidebar-scrim')
  await scrim.waitFor({ state: 'visible' })
  await page.mouse.click(370, 420)
  await page.locator('nav[aria-label="Main"]').waitFor({ state: 'detached' })

  // Row actions stay visible on touch widths, use comfortable targets, and open in-viewport menus.
  const row = page.locator('main li.task', { hasText: 'Review launch messaging' })
  await row.waitFor({ state: 'visible' })
  const actions = row.locator('.actions')
  await actions.waitFor({ state: 'visible' })
  assert.equal(await actions.evaluate((el) => getComputedStyle(el).opacity), '1')
  const scheduleButton = row.locator('button[aria-label="Schedule"]')
  const moreButton = row.locator('button[aria-label="More actions"]')
  for (const button of [scheduleButton, moreButton]) {
    const box = await button.boundingBox()
    assert.ok(box && box.width >= 34 && box.height >= 34, `expected >=34px row action target, got ${JSON.stringify(box)}`)
    assert.ok(box.x >= 0 && box.x + box.width <= 390)
  }
  const bodyBox = await row.locator('.body').boundingBox()
  const actionsBox = await actions.boundingBox()
  assert.ok(bodyBox && actionsBox && actionsBox.x >= bodyBox.x + bodyBox.width - 1, 'row actions must not overlap task text')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))

  await scheduleButton.click()
  const scheduleMenu = page.locator('span[role="menu"]')
  await scheduleMenu.waitFor({ state: 'visible' })
  assert.match(await scheduleMenu.textContent(), /Today/)
  const scheduleBox = await scheduleMenu.boundingBox()
  assert.ok(scheduleBox && scheduleBox.x >= 0 && scheduleBox.x + scheduleBox.width <= 390 && scheduleBox.y >= 0 && scheduleBox.y + scheduleBox.height <= 844)
  await page.keyboard.press('Escape')
  await scheduleMenu.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Schedule')

  await moreButton.click()
  const moreMenu = page.locator('span[role="menu"]')
  await moreMenu.waitFor({ state: 'visible' })
  assert.match(await moreMenu.textContent(), /Open/)
  assert.match(await moreMenu.textContent(), /Delete/)
  const moreBox = await moreMenu.boundingBox()
  assert.ok(moreBox && moreBox.x >= 0 && moreBox.x + moreBox.width <= 390 && moreBox.y >= 0 && moreBox.y + moreBox.height <= 844)
  await page.keyboard.press('Escape')
  await moreMenu.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'More actions')

  // Task detail modal stays within the phone viewport and closes back to the row.
  await row.click()
  const detail = page.locator('dialog[open] .detail')
  await detail.waitFor({ state: 'visible' })
  const box = await page.locator('dialog[open]').boundingBox()
  assert.ok(box && box.width <= 390 && box.x >= 0)
  const closeBox = await detail.locator('button[aria-label="Close"]').boundingBox()
  assert.ok(closeBox && closeBox.y >= 0 && closeBox.y < 844)
  await detail.locator('button[aria-label="Close"]').click()
  await page.locator('dialog[open]').waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.dataset?.task === 't-review')

  session.assertNoErrors()
})
