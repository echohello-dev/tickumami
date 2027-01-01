import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import {
  launchBrowser,
  localIsoDate,
  openApp,
  startServer,
  waitForSynced,
} from './helpers.mjs'

let browser
let seedNumber = 0

const isMac = process.platform === 'darwin'
const primary = isMac ? 'Meta' : 'Control'
const primaryName = isMac ? 'Command' : 'Control'

before(async () => {
  browser = await launchBrowser()
})

after(async () => {
  await browser?.close()
})

const stamp = () => ({
  cid: `shortcuts-seed-${Date.now().toString(36)}-${seedNumber++}`,
  at: new Date().toISOString(),
})

function seedTask(id, title, order, extra = {}) {
  return {
    ...stamp(),
    type: 'add',
    kind: 'tasks',
    id,
    value: { title, projectId: 'inbox', order, priority: 4, ...extra },
  }
}

async function sendCommands(server, commands) {
  const response = await fetch(`${server.url}/api/commands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ commands }),
  })
  assert.equal(response.status, 200, await response.text())
}

async function openNarrowApp(url) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  })
  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    await context.close()
  }
  try {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console.error: ${message.text()}`)
    })
    await page.goto(`${url}/#/project/inbox`, { waitUntil: 'domcontentloaded' })
    await page.locator('main h1', { hasText: 'Inbox' }).waitFor({ state: 'visible' })
    await page.locator('main li.task').first().waitFor({ state: 'visible' })
    return {
      context,
      page,
      errors,
      assertNoErrors() {
        assert.deepEqual(errors, [], `Unexpected browser errors:\n${errors.join('\n')}`)
      },
      close,
    }
  } catch (error) {
    await close().catch(() => {})
    throw error
  }
}

async function setupApp(t, { narrow = false, extraCommands = [] } = {}) {
  const server = await startServer()
  let session = null
  t.after(async () => {
    await session?.close().catch(() => {})
    await server.close()
  })
  await sendCommands(server, [
    seedTask('t-alpha', 'Synthetic alpha', 1),
    seedTask('t-beta', 'Synthetic beta', 2),
    seedTask('t-gamma', 'Synthetic gamma', 3),
    ...extraCommands,
  ])
  session = narrow ? await openNarrowApp(server.url) : await openApp(browser, server.url)
  return { server, session, page: session.page }
}

async function goInbox(page) {
  await page.evaluate(() => {
    location.hash = '#/project/inbox'
  })
  await page.locator('main h1', { hasText: 'Inbox' }).waitFor({ state: 'visible' })
}

const taskRow = (page, id) => page.locator(`main li.task[data-task="${id}"]`)

async function focusTask(page, id) {
  await taskRow(page, id).focus()
  await page.waitForFunction(
    (taskId) => document.activeElement?.getAttribute('data-task') === taskId,
    id,
  )
}

const activeTask = (page) => page.evaluate(() => document.activeElement?.getAttribute('data-task'))

async function apiTask(server, id) {
  const { state } = await server.apiState()
  return state.tasks[id]
}

async function openHelp(page) {
  await page.keyboard.press('?')
  const dialog = page.locator('dialog[open].shortcuts-dialog')
  await dialog.waitFor({ state: 'visible' })
  return dialog
}

async function closeHelp(page, dialog) {
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('data-task') === 't-alpha',
  )
}

async function capture(page, name) {
  const dir = process.env.TICKUMAMI_E2E_SCREENSHOTS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  // Keep modal captures at viewport size so the native dialog's own scrolling is not perturbed.
  await page.screenshot({ path: join(dir, `${name}.png`), fullPage: false })
}

test('Q, A, slash, primary+K, chords and task keys work with focus retained', async (t) => {
  const { server, session, page } = await setupApp(t)
  await goInbox(page)

  // Q and A open the capture surface, then Escape closes it.
  await focusTask(page, 't-alpha')
  await page.keyboard.press('q')
  let quickAdd = page.locator('dialog[open] form.quick-add')
  await quickAdd.waitFor({ state: 'visible' })
  await quickAdd.locator('input[aria-label="Task"]').waitFor({ state: 'visible' })
  await page.keyboard.press('Escape')
  await quickAdd.waitFor({ state: 'detached' })

  await focusTask(page, 't-alpha')
  await page.keyboard.press('a')
  quickAdd = page.locator('dialog[open] form.quick-add')
  await quickAdd.waitFor({ state: 'visible' })
  await page.keyboard.press('Escape')
  await quickAdd.waitFor({ state: 'detached' })

  // Slash and the platform primary modifier + K open search.
  await focusTask(page, 't-alpha')
  await page.keyboard.press('/')
  let search = page.locator('dialog[open] input[aria-label="Search"]')
  await search.waitFor({ state: 'visible' })
  await page.keyboard.press('Escape')
  await search.waitFor({ state: 'detached' })

  await focusTask(page, 't-alpha')
  await page.keyboard.press(`${primary}+k`)
  search = page.locator('dialog[open] input[aria-label="Search"]')
  await search.waitFor({ state: 'visible' })
  await page.keyboard.press('Escape')
  await search.waitFor({ state: 'detached' })

  // G navigation chords.
  for (const [key, hash] of [
    ['t', '#/today'],
    ['i', '#/project/inbox'],
    ['u', '#/upcoming'],
    ['l', '#/labels'],
    ['r', '#/reporting'],
    ['s', '#/settings'],
  ]) {
    await page.keyboard.press('g')
    await page.keyboard.press(key)
    await page.waitForFunction((expected) => location.hash === expected, hash)
  }

  // An invalid second key is consumed instead of running the action.
  await goInbox(page)
  await focusTask(page, 't-alpha')
  await page.keyboard.press('g')
  await page.keyboard.press('q')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  assert.equal(await page.evaluate(() => location.hash), '#/project/inbox')

  // Task navigation with j/k and arrows, including when focus starts on a row.
  await focusTask(page, 't-alpha')
  await page.keyboard.press('j')
  assert.equal(await activeTask(page), 't-beta')
  await page.keyboard.press('ArrowDown')
  assert.equal(await activeTask(page), 't-gamma')
  await page.keyboard.press('k')
  assert.equal(await activeTask(page), 't-beta')
  await page.keyboard.press('ArrowUp')
  assert.equal(await activeTask(page), 't-alpha')

  // Selection toggles with X; Escape clears it and keeps row focus.
  await page.keyboard.press('x')
  await page.locator('.bulk', { hasText: '1 selected' }).waitFor({ state: 'visible' })
  await page.keyboard.press('Escape')
  await page.locator('.bulk').waitFor({ state: 'detached' })
  assert.equal(await activeTask(page), 't-alpha')

  // Priority and date keys apply to the focused task.
  await page.keyboard.press('1')
  await page.locator('main li.task[data-task="t-alpha"] .check.p1').waitFor({ state: 'visible' })
  await waitForSynced(page)
  assert.equal((await apiTask(server, 't-alpha')).priority, 1)

  await page.keyboard.press('t')
  await waitForSynced(page)
  assert.equal((await apiTask(server, 't-alpha')).due?.date, localIsoDate(0))
  await page.keyboard.press('m')
  await waitForSynced(page)
  assert.equal((await apiTask(server, 't-alpha')).due?.date, localIsoDate(1))

  // Enter opens the focused task.
  await page.keyboard.press('Enter')
  const detail = page
    .locator('dialog[open]')
    .filter({ has: page.locator('input[aria-label="Title"]') })
  await detail.waitFor({ state: 'visible' })
  await page.keyboard.press('Escape')
  await detail.waitFor({ state: 'detached' })

  // Complete removes the row and keeps focus on the next task.
  await focusTask(page, 't-alpha')
  await page.keyboard.press('e')
  await taskRow(page, 't-alpha').waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-task') === 't-beta')
  await waitForSynced(page)
  assert.ok((await apiTask(server, 't-alpha')).completedAt)

  // Undo with the platform primary modifier restores the row.
  await page.keyboard.press(`${primary}+z`)
  await taskRow(page, 't-alpha').waitFor({ state: 'visible' })
  await waitForSynced(page)
  assert.equal((await apiTask(server, 't-alpha')).completedAt, null)

  // Delete removes the focused row and moves focus to its neighbour.
  await focusTask(page, 't-beta')
  await page.keyboard.press('Delete')
  await taskRow(page, 't-beta').waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-task') === 't-gamma')
  await waitForSynced(page)
  assert.equal(await apiTask(server, 't-beta'), undefined)

  session.assertNoErrors()
})

test('editors, IME, browser shortcuts, menus and stacked dialogs stay protected', async (t) => {
  const { session, page } = await setupApp(t)
  await goInbox(page)

  // A real text input keeps ordinary keys, including Q, A, slash and question mark.
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.id = 'shortcut-editor-fixture'
    input.setAttribute('aria-label', 'Synthetic editor')
    document.querySelector('main')?.prepend(input)
  })
  const editor = page.locator('#shortcut-editor-fixture')
  await editor.focus()
  await page.keyboard.type('qa/?x')
  assert.equal(await editor.inputValue(), 'qa/?x')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  assert.equal(await page.evaluate(() => location.hash), '#/project/inbox')

  // IME composition and repeats are ignored without preventing native behavior.
  const synthetic = await page.evaluate(() => {
    const ime = new KeyboardEvent('keydown', {
      key: 'q',
      bubbles: true,
      cancelable: true,
      isComposing: true,
    })
    document.body.dispatchEvent(ime)
    const repeat = new KeyboardEvent('keydown', {
      key: 'q',
      bubbles: true,
      cancelable: true,
      repeat: true,
    })
    document.body.dispatchEvent(repeat)
    return { ime: ime.defaultPrevented, repeat: repeat.defaultPrevented }
  })
  assert.deepEqual(synthetic, { ime: false, repeat: false })
  assert.equal(await page.locator('dialog[open]').count(), 0)

  // Browser-owned modifier combinations are never prevented.
  const browserComboPrevented = await page.evaluate(() => {
    const event = new KeyboardEvent('keydown', {
      key: 'r',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    })
    document.body.dispatchEvent(event)
    return event.defaultPrevented
  })
  assert.equal(browserComboPrevented, false)

  // Shift+Q is not the Q shortcut.
  await editor.blur()
  await focusTask(page, 't-alpha')
  await page.keyboard.press('Shift+Q')
  assert.equal(await page.locator('dialog[open]').count(), 0)

  // A stacked quick-add dialog owns every key; no help/search dialog opens behind or above it.
  await page.keyboard.press('q')
  let quickAdd = page.locator('dialog[open] form.quick-add')
  await quickAdd.waitFor({ state: 'visible' })
  await quickAdd.locator('button', { hasText: 'Cancel' }).focus()
  await page.keyboard.press('?')
  await page.keyboard.press('/')
  await page.keyboard.press('q')
  await page.keyboard.press(`${primary}+k`)
  assert.equal(await page.locator('dialog[open]').count(), 1)
  assert.equal(await page.locator('dialog[open] form.quick-add').count(), 1)
  assert.equal(await page.locator('dialog[open].shortcuts-dialog').count(), 0)
  await page.keyboard.press('Escape')
  await quickAdd.waitFor({ state: 'detached' })

  // An inline composer protects its input and closes on Escape through its own handler.
  await page.locator('main button.add-here').first().click()
  const inline = page.locator('main form.quick-add')
  await inline.waitFor({ state: 'visible' })
  const taskInput = inline.locator('input[aria-label="Task"]')
  await taskInput.focus()
  await page.keyboard.type('Synthetic draft qa/? ')
  assert.equal(await taskInput.inputValue(), 'Synthetic draft qa/? ')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  await page.keyboard.press('Escape')
  await inline.waitFor({ state: 'detached' })

  // An open menu also owns single-key presses.
  await taskRow(page, 't-alpha').locator('button[aria-label="More actions"]').click()
  await page.getByRole('menu').waitFor({ state: 'visible' })
  await page.keyboard.press('q')
  await page.keyboard.press('/')
  await page.keyboard.press('?')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  await page.locator('main h1').click()

  session.assertNoErrors()
})

test('Enter activates controls inside task rows while focused row Enter still opens detail', async (t) => {
  const { server, session, page } = await setupApp(t, {
    extraCommands: [
      seedTask('t-child', 'Synthetic child', 2, { parentId: 't-alpha' }),
      seedTask('t-controls', 'Synthetic controls', 4),
      seedTask('t-board', 'Synthetic board', 5),
    ],
  })
  await goInbox(page)
  const assertNoDialog = async () => assert.equal(await page.locator('dialog[open]').count(), 0)

  // Twisty toggles its nested task with native Enter instead of opening the parent.
  const twisty = taskRow(page, 't-alpha').locator('button.twisty')
  await twisty.focus()
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Hide sub-tasks')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Show sub-tasks')
  await taskRow(page, 't-child').waitFor({ state: 'detached' })
  await assertNoDialog()
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Hide sub-tasks')
  await taskRow(page, 't-child').waitFor({ state: 'visible' })

  // Complete checkbox activates natively and removes the row.
  const check = taskRow(page, 't-beta').locator('button[role="checkbox"]')
  await check.focus()
  await page.keyboard.press('Enter')
  await taskRow(page, 't-beta').waitFor({ state: 'detached' })
  await assertNoDialog()
  await waitForSynced(page)
  assert.ok((await apiTask(server, 't-beta')).completedAt)

  // Schedule and More actions open their menus natively and return focus on Escape.
  const schedule = taskRow(page, 't-gamma').locator('button[aria-label="Schedule"]')
  await schedule.focus()
  await page.keyboard.press('Enter')
  const menu = page.getByRole('menu')
  await menu.waitFor({ state: 'visible' })
  await assertNoDialog()
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Schedule')

  const more = taskRow(page, 't-controls').locator('button[aria-label="More actions"]')
  await more.focus()
  await page.keyboard.press('Enter')
  await menu.waitFor({ state: 'visible' })
  await assertNoDialog()
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'More actions')

  // A focused row still opens Task Detail on Enter and restores row focus on Escape.
  await focusTask(page, 't-gamma')
  await page.keyboard.press('Enter')
  let detail = page.locator('dialog[open].task-detail-dialog')
  await detail.waitFor({ state: 'visible' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Title')
  await page.keyboard.press('Escape')
  await detail.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.dataset?.task === 't-gamma')

  // Board cards share the task selector, so their checkbox keeps native Enter too.
  await page.locator('select[aria-label="Layout"]').selectOption('board')
  const card = page.locator('main article.card[data-task="t-board"]')
  await card.waitFor({ state: 'visible' })
  await card.locator('button[role="checkbox"]').focus()
  await page.keyboard.press('Enter')
  await card.waitFor({ state: 'detached' })
  await assertNoDialog()
  await waitForSynced(page)
  assert.ok((await apiTask(server, 't-board')).completedAt)

  session.assertNoErrors()
})

test('outside menu clicks keep field focus and typing, and Escape restores trigger focus', async (t) => {
  const { session, page } = await setupApp(t)
  await goInbox(page)
  await focusTask(page, 't-alpha')
  await page.keyboard.press('Enter')

  const detail = page.locator('dialog[open].task-detail-dialog')
  await detail.waitFor({ state: 'visible' })
  const title = detail.locator('input[aria-label="Title"]')
  const description = detail.locator('textarea[aria-label="Description"]')
  const actions = detail.locator('button[aria-label="Task actions"]')
  const menu = detail.getByRole('menu')
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Title')

  // Clicking the title closes the menu but keeps focus and typing in the field.
  await actions.click()
  await menu.waitFor({ state: 'visible' })
  await title.click({ position: { x: 20, y: 12 } })
  await menu.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Title')
  const titleBefore = await title.inputValue()
  await page.keyboard.press('End')
  await page.keyboard.type(' updated')
  assert.equal(await title.inputValue(), `${titleBefore} updated`)
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Title')

  // The same holds for the description field.
  await actions.click()
  await menu.waitFor({ state: 'visible' })
  await description.click({ position: { x: 20, y: 12 } })
  await menu.waitFor({ state: 'detached' })
  const descriptionBefore = await description.inputValue()
  await page.keyboard.press('End')
  await page.keyboard.type('Synthetic notes')
  assert.equal(await description.inputValue(), `${descriptionBefore}Synthetic notes`)
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Description')

  // Escape closes the menu, restores trigger focus, and leaves Task Detail open.
  await actions.click()
  await menu.waitFor({ state: 'visible' })
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Task actions')
  assert.equal(await page.locator('dialog[open].task-detail-dialog').count(), 1)

  await detail.locator('button[aria-label="Close"]').click()
  await detail.waitFor({ state: 'detached' })
  session.assertNoErrors()
})

test('help guide shows OS hints, traps and restores focus, and fits narrow reduced-motion layouts', async (t) => {
  const { session, page } = await setupApp(t, { narrow: true })

  await focusTask(page, 't-alpha')
  let dialog = await openHelp(page)

  assert.equal(await dialog.locator('h2').textContent(), 'Keyboard shortcuts')
  const titleId = await dialog.locator('h2').getAttribute('id')
  assert.equal(await dialog.getAttribute('aria-labelledby'), titleId)
  assert.ok(await dialog.getAttribute('aria-describedby'))

  const badge = await dialog.locator('.shortcuts-os-badge').textContent()
  const hint = await dialog.locator('.shortcuts-os-hint').textContent()
  assert.match(badge, /(macOS|Windows|Linux)/)
  assert.match(hint, /(Ctrl|Command)/)
  assert.match(hint, /(macOS|Windows|Linux)/)

  const undoLabel = await dialog
    .locator('.shortcuts-row', { hasText: 'Undo the last change' })
    .locator('dt')
    .getAttribute('aria-label')
  assert.equal(undoLabel, `${primaryName} plus Z`)

  // Focus starts on the close button.
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('aria-label') === 'Close keyboard shortcuts',
  )

  // Narrow single-column layout stays inside the viewport with no horizontal overflow.
  const narrow = await dialog.evaluate((element) => {
    const groups = element.querySelector('.shortcuts-groups')
    const style = groups ? getComputedStyle(groups) : null
    const rect = element.getBoundingClientRect()
    return {
      width: rect.width,
      left: rect.left,
      right: rect.right,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      columns: style?.gridTemplateColumns ?? '',
      animation: getComputedStyle(element).animationName,
    }
  })
  assert.ok(narrow.width <= 390 - 8, JSON.stringify(narrow))
  assert.ok(narrow.left >= 0 && narrow.right <= 390, JSON.stringify(narrow))
  assert.ok(narrow.scrollWidth <= narrow.clientWidth + 1, JSON.stringify(narrow))
  assert.ok(!narrow.columns.includes(' '), `expected one column, got ${JSON.stringify(narrow.columns)}`)
  assert.equal(narrow.animation, 'none')
  await capture(page, 'shortcuts-help-narrow')

  // Tab reaches the scrollable list, PageDown scrolls it, and focus stays trapped.
  await page.keyboard.press('Tab')
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute('aria-label')),
    'Shortcut list',
  )
  await page.keyboard.press('PageDown')
  await page.waitForFunction(() => (document.querySelector('.shortcuts-groups')?.scrollTop ?? 0) > 0)
  await page.keyboard.press('Tab')
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute('aria-label')),
    'Close keyboard shortcuts',
  )
  await page.keyboard.press('Shift+Tab')
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute('aria-label')),
    'Shortcut list',
  )
  await closeHelp(page, dialog)

  // Desktop capture for the visual record.
  await page.setViewportSize({ width: 1280, height: 900 })
  await focusTask(page, 't-alpha')
  dialog = await openHelp(page)
  await capture(page, 'shortcuts-help-desktop')
  await closeHelp(page, dialog)

  session.assertNoErrors()
})
