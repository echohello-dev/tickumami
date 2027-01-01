import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { captureScreenshot, launchBrowser, localIsoDate, openApp, startServer, waitForSynced } from './helpers.mjs'

let browser

before(async () => {
  browser = await launchBrowser()
})

after(async () => {
  await browser?.close()
})

async function setupApp(t, env = {}, viewport, seed) {
  const server = await startServer({ env })
  let session = null
  t.after(async () => {
    await session?.close().catch(() => {})
    await server.close()
  })
  if (seed) await seed(server)
  session = await openApp(browser, server.url, viewport ? { viewport } : undefined)
  return { server, session, page: session.page }
}

const dialog = (page) => page.locator('dialog[open]')
const launcher = (page) => page.getByRole('button', { name: 'AI assist' })

async function openAssist(page) {
  await launcher(page).click()
  await dialog(page).waitFor({ state: 'visible' })
  return dialog(page)
}

async function openReadyAssist(page) {
  const d = await openAssist(page)
  await d.locator('textarea').waitFor({ state: 'visible' })
  return d
}

async function tasksOf(server) {
  const { state } = await server.apiState()
  return Object.values(state.tasks)
}

let seq = 0
const stamp = () => ({ cid: `assist-regression-${Date.now().toString(36)}-${seq++}`, at: new Date().toISOString() })
const addCmd = (kind, id, value) => ({ ...stamp(), type: 'add', kind, id, value })

async function postCommands(server, commands) {
  const res = await fetch(`${server.url}/api/commands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ commands }),
  })
  assert.equal(res.status, 200, await res.text())
}

test('unconfigured server shows a clear fallback and makes no model request', async (t) => {
  const { server, session, page } = await setupApp(t)
  const modelRequests = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/assist') && request.method() === 'POST') modelRequests.push(request.url())
  })

  const d = await openAssist(page)
  await d.getByText('AI assist is off.').waitFor({ state: 'visible' })
  assert.match(await d.textContent(), /isn't configured with a model endpoint/)
  assert.equal(await d.locator('textarea').count(), 0)
  assert.equal(await d.getByRole('button', { name: 'Generate preview' }).count(), 0)
  await captureScreenshot(page, 'assist-unconfigured')

  // Escape closes the native dialog without creating anything.
  await page.keyboard.press('Escape')
  await dialog(page).waitFor({ state: 'detached' })
  assert.equal(modelRequests.length, 0)
  assert.equal((await tasksOf(server)).length, 0)
  session.assertNoErrors()
})

test('typed capture shows an editable preview, cancel creates nothing, and confirm creates edited tasks', async (t) => {
  const { server, session, page } = await setupApp(t, { TICKUMAMI_AI_MOCK: '1' })
  const before = localIsoDate(0)
  assert.ok(before)

  let d = await openReadyAssist(page)
  await d.getByRole('radio', { name: 'Capture several tasks' }).check()
  const textarea = d.locator('textarea')
  assert.equal(await textarea.getAttribute('aria-label'), null)
  await textarea.fill('Call the bank tomorrow @phone p1\nBuy milk @home')
  await d.getByRole('button', { name: 'Generate preview' }).click()

  await d.getByText('Nothing is added until you confirm').waitFor({ state: 'visible' })
  assert.equal((await tasksOf(server)).length, 0, 'nothing is saved before confirmation')
  assert.equal(await d.getByLabel('Task 1 title').inputValue(), 'Call the bank')
  assert.equal(await d.getByLabel('Task 2 title').inputValue(), 'Buy milk')
  assert.equal(await d.getByLabel('Task 1 due date').inputValue(), localIsoDate(1))
  assert.equal(await d.getByLabel('Task 1 priority').inputValue(), '1')
  assert.equal(await d.getByLabel('Task 1 labels').inputValue(), 'phone')

  // Cancelling the preview discards the suggestions without creating anything.
  await d.getByRole('button', { name: 'Cancel' }).click()
  await dialog(page).waitFor({ state: 'detached' })
  assert.equal((await tasksOf(server)).length, 0)

  // Generate again, edit every editable part, remove one row, add a row and confirm explicitly.
  d = await openReadyAssist(page)
  await d.locator('textarea').fill('Call the bank tomorrow @phone p1\nBuy milk @home')
  await d.getByRole('button', { name: 'Generate preview' }).click()
  await d.getByText('Nothing is added until you confirm').waitFor({ state: 'visible' })

  await d.getByLabel('Task 1 title').fill('Call the bank about invoices')
  await d.getByLabel('Task 1 due date').fill(localIsoDate(2))
  await d.getByLabel('Task 1 time').fill('09:30')
  await d.getByLabel('Task 1 priority').selectOption('2')
  await d.getByLabel('Task 1 labels').fill('phone, urgent')
  await d.getByLabel('Task 1 description').fill('Synthetic fixture note')
  await d.getByRole('button', { name: 'Remove task 2' }).click()
  await d.getByRole('button', { name: '+ Add task' }).click()
  await d.getByLabel('Task 2 title').fill('Buy oat milk')
  await d.getByLabel('Task 2 labels').fill('home')
  await d.locator('.assist-preview').evaluate((el) => {
    el.scrollTop = 0
  })
  await captureScreenshot(page, 'assist-capture-preview')
  assert.equal((await tasksOf(server)).length, 0)

  await d.getByRole('button', { name: 'Create 2 tasks' }).click()
  await dialog(page).waitFor({ state: 'detached' })
  await waitForSynced(page)

  const tasks = await tasksOf(server)
  assert.equal(tasks.length, 2)
  const first = tasks.find((task) => task.title === 'Call the bank about invoices')
  assert.ok(first, 'edited title is stored verbatim')
  assert.equal(first.due.date, localIsoDate(2))
  assert.equal(first.due.time, '09:30')
  assert.equal(first.priority, 2)
  assert.equal(first.description, 'Synthetic fixture note')
  assert.deepEqual([...first.labels].sort(), ['phone', 'urgent'])
  assert.equal(first.parentId, null)
  const second = tasks.find((task) => task.title === 'Buy oat milk')
  assert.ok(second)
  assert.equal(second.due, null)
  assert.deepEqual(second.labels, ['home'])
  assert.match(await page.locator('.toast').textContent(), /2 tasks added/)
  session.assertNoErrors()
})

test('keyboard-only capture, Escape cancel and dictated multi-task capture work', async (t) => {
  const { server, session, page } = await setupApp(t, { TICKUMAMI_AI_MOCK: '1' })
  await page.addInitScript(() => {
    class FakeRecognition {
      constructor() {
        window.__fakeRecognition = this
      }
      start() {
        setTimeout(() => {
          this.onresult?.({ results: [[{ transcript: 'Pack bags tomorrow\nCharge camera' }]] })
          this.onend?.()
        }, 20)
      }
      stop() {
        this.onend?.()
      }
    }
    window.SpeechRecognition = FakeRecognition
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('nav[aria-label="Main"]').waitFor({ state: 'visible' })
  await waitForSynced(page)

  // Open and submit with the keyboard only, then cancel the preview with Escape.
  await launcher(page).focus()
  await page.keyboard.press('Enter')
  const d = dialog(page)
  await d.locator('textarea').waitFor({ state: 'visible' })
  await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA')
  await page.keyboard.type('Draft notes\nSend update')
  await page.keyboard.press('Control+Enter')
  await d.getByText('Nothing is added until you confirm').waitFor({ state: 'visible' })
  await page.keyboard.press('Escape')
  await dialog(page).waitFor({ state: 'detached' })
  assert.equal((await tasksOf(server)).length, 0)

  // Reopen, dictate a two-task note, review and confirm.
  const again = await openReadyAssist(page)
  const dictate = again.getByRole('button', { name: 'Dictate' })
  await dictate.waitFor({ state: 'visible' })
  assert.equal(await dictate.isDisabled(), false)
  await dictate.click()
  await page.waitForFunction(() => document.querySelector('dialog[open] textarea')?.value.includes('Charge camera'))
  assert.equal(await again.locator('textarea').inputValue(), 'Pack bags tomorrow\nCharge camera')
  await again.locator('textarea').press('Control+Enter')
  await again.getByText('Nothing is added until you confirm').waitFor({ state: 'visible' })
  assert.equal(await again.getByLabel('Task 1 title').inputValue(), 'Pack bags')
  assert.equal(await again.getByLabel('Task 2 title').inputValue(), 'Charge camera')
  assert.equal(await again.getByLabel('Task 1 due date').inputValue(), localIsoDate(1))
  await again.getByRole('button', { name: 'Create 2 tasks' }).click()
  await dialog(page).waitFor({ state: 'detached' })
  await waitForSynced(page)

  const tasks = await tasksOf(server)
  assert.deepEqual(tasks.map((task) => task.title).sort(), ['Charge camera', 'Pack bags'])
  session.assertNoErrors()
})

test('breaking a task into subtasks is editable and creates a parent with children', async (t) => {
  const { server, session, page } = await setupApp(t, { TICKUMAMI_AI_MOCK: '1' })
  const d = await openReadyAssist(page)
  await d.getByRole('radio', { name: 'Break a task into subtasks' }).check()
  assert.match(await d.locator('label.assist-input > span').textContent(), /Task to break into subtasks/)
  await d.locator('textarea').fill('Plan the launch')
  await d.getByRole('button', { name: 'Generate preview' }).click()
  await d.getByText('Nothing is added until you confirm').waitFor({ state: 'visible' })

  assert.equal(await d.getByLabel('Parent task title').inputValue(), 'Plan the launch')
  assert.equal(await d.getByLabel('Subtask 1 title').inputValue(), 'Plan: Plan the launch')
  assert.equal(await d.getByLabel('Subtask 3 title').inputValue(), 'Review: Plan the launch')
  assert.equal((await tasksOf(server)).length, 0)

  await d.getByLabel('Parent task title').fill('Launch checklist')
  await d.getByLabel('Subtask 1 title').fill('Draft checklist')
  await d.getByRole('button', { name: 'Remove subtask 3' }).click()
  await captureScreenshot(page, 'assist-subtasks-preview')
  await d.getByRole('button', { name: 'Create 2 subtasks' }).click()
  await dialog(page).waitFor({ state: 'detached' })
  await waitForSynced(page)

  const tasks = await tasksOf(server)
  const parent = tasks.find((task) => task.title === 'Launch checklist')
  assert.ok(parent, 'parent task created from the editable title')
  assert.equal(parent.parentId, null)
  const children = tasks.filter((task) => task.parentId === parent.id)
  assert.deepEqual(children.map((task) => task.title).sort(), ['Do: Plan the launch', 'Draft checklist'])
  assert.match(await page.locator('.toast').textContent(), /2 subtasks added/)
  session.assertNoErrors()
})

test('archived project and archived-ancestor contexts create Assist tasks in Inbox without duplicate projects', async (t) => {
  const { server, session, page } = await setupApp(t, { TICKUMAMI_AI_MOCK: '1' }, undefined, async (server) => {
    await postCommands(server, [
      addCmd('projects', 'p-archived', { name: 'Archived Direct', archived: true, order: 1 }),
      addCmd('projects', 'p-child', { name: 'Child Of Archived', parentId: 'p-archived', order: 2 }),
      addCmd('projects', 'p-active', { name: 'Active Project', order: 3 }),
      addCmd('sections', 's-archived', { name: 'Archived Section', projectId: 'p-archived', order: 1 }),
    ])
  })
  const baselineProjects = Object.keys((await server.apiState()).state.projects).sort()
  const cases = [
    { label: 'direct', projectId: 'p-archived', projectName: 'Archived Direct', title: 'Archived direct capture' },
    { label: 'nested', projectId: 'p-child', projectName: 'Child Of Archived', title: 'Archived nested capture' },
  ]
  for (const entry of cases) {
    await page.evaluate((id) => {
      location.hash = `#/project/${id}`
    }, entry.projectId)
    await page.locator('main h1', { hasText: entry.projectName }).waitFor({ state: 'visible' })
    assert.match(await page.locator('main h1').textContent(), /\(archived\)/, `${entry.label} project renders as archived`)

    await page.locator('nav button', { hasText: '+ Add task' }).click()
    const form = page.locator('dialog[open] form.quick-add')
    await form.waitFor({ state: 'visible' })
    await form.locator('input[aria-label="Task"]').fill(`${entry.title} today`)
    await form.locator('button.qa-ai').click()
    const assist = page.locator('dialog[open] .assist')
    await assist.locator('textarea').waitFor({ state: 'visible' })
    await assist.getByRole('button', { name: 'Generate preview' }).click()
    await assist.locator('.assist-preview .assist-item').first().waitFor({ state: 'visible' })
    await assist.getByRole('button', { name: /Create 1 task/ }).click()
    await assist.waitFor({ state: 'detached' })
    await form.locator('button', { hasText: 'Cancel' }).click()
    await form.waitFor({ state: 'detached' })
    await waitForSynced(page)

    const { state } = await server.apiState()
    const saved = Object.values(state.tasks).find((task) => task.title === entry.title)
    assert.ok(saved, `${entry.label} capture created ${entry.title}`)
    assert.equal(saved.projectId, 'inbox', `${entry.label} capture falls back to Inbox`)
    assert.equal(saved.sectionId, null, `${entry.label} capture drops the archived section`)
    assert.equal(saved.parentId, null)
    assert.deepEqual(Object.keys(state.projects).sort(), baselineProjects, `${entry.label} capture must not duplicate projects`)
  }
  session.assertNoErrors()
})

test('subtask Assist refuses archived parent tasks with a clear message in direct and nested projects', async (t) => {
  const { server, session, page } = await setupApp(t, { TICKUMAMI_AI_MOCK: '1' }, undefined, async (server) => {
    await postCommands(server, [
      addCmd('projects', 'p-archived', { name: 'Archived Parent Project', archived: true, order: 1 }),
      addCmd('projects', 'p-child', { name: 'Child Of Archived Parent', parentId: 'p-archived', order: 2 }),
      addCmd('tasks', 't-direct', { title: 'Direct archived parent', projectId: 'p-archived', priority: 1, order: 1, due: { date: localIsoDate(0) } }),
      addCmd('tasks', 't-nested', { title: 'Nested archived parent', projectId: 'p-child', priority: 1, order: 2, due: { date: localIsoDate(0) } }),
    ])
  })
  const baseline = (await server.apiState()).state
  const baselineTasks = Object.keys(baseline.tasks).sort()
  const baselineProjects = Object.keys(baseline.projects).sort()
  const cases = [
    { label: 'direct', projectId: 'p-archived', projectName: 'Archived Parent Project', parentTitle: 'Direct archived parent' },
    { label: 'nested', projectId: 'p-child', projectName: 'Child Of Archived Parent', parentTitle: 'Nested archived parent' },
  ]
  for (const entry of cases) {
    await page.evaluate((id) => {
      location.hash = `#/project/${id}`
    }, entry.projectId)
    await page.locator('main h1', { hasText: entry.projectName }).waitFor({ state: 'visible' })
    await page.locator('main li.task', { hasText: entry.parentTitle }).click()
    const detail = page.locator('dialog[open] .detail')
    await detail.waitFor({ state: 'visible' })
    await detail.locator('button[aria-label="Break into sub-tasks with AI"]').click()
    const assist = page.locator('dialog[open] .assist')
    await assist.locator('textarea').waitFor({ state: 'visible' })
    await assist.locator('textarea').fill(`Break down ${entry.label}`)
    await assist.getByRole('button', { name: 'Generate preview' }).click()
    await assist.locator('.assist-preview .assist-item').first().waitFor({ state: 'visible' })
    await assist.getByRole('button', { name: /Create 3 subtasks/ }).click()
    const alert = assist.getByRole('alert')
    await alert.waitFor({ state: 'visible' })
    assert.match(
      await alert.textContent(),
      /in an archived project\. Restore the project before adding subtasks\./i,
      `${entry.label} must explain archived parent refusal`,
    )
    const { state } = await server.apiState()
    assert.deepEqual(Object.keys(state.tasks).sort(), baselineTasks, `${entry.label} refusal must not add tasks`)
    assert.deepEqual(Object.keys(state.projects).sort(), baselineProjects, `${entry.label} refusal must not add projects`)

    await page.keyboard.press('Escape')
    await assist.waitFor({ state: 'detached' })
    await detail.waitFor({ state: 'visible' })
    await detail.locator('button[aria-label="Close"]').click()
    await detail.waitFor({ state: 'detached' })
  }
  session.assertNoErrors()
})

test('timed Assist capture and subtasks persist default at-time reminders', async (t) => {
  const { server, session, page } = await setupApp(t, { TICKUMAMI_AI_MOCK: '1' }, undefined, async (server) => {
    await postCommands(server, [
      addCmd('projects', 'p-active', { name: 'Active Project', order: 1 }),
      addCmd('tasks', 't-parent', { title: 'Active timed parent', projectId: 'p-active', priority: 1, order: 1, due: { date: localIsoDate(0) } }),
    ])
  })
  const dueDate = localIsoDate(1)

  await page.evaluate(() => {
    location.hash = '#/project/p-active'
  })
  await page.locator('main h1', { hasText: 'Active Project' }).waitFor({ state: 'visible' })
  await page.locator('nav button', { hasText: '+ Add task' }).click()
  const form = page.locator('dialog[open] form.quick-add')
  await form.waitFor({ state: 'visible' })
  await form.locator('input[aria-label="Task"]').fill('Timed capture tomorrow')
  await form.locator('button.qa-ai').click()
  let assist = page.locator('dialog[open] .assist')
  await assist.locator('textarea').waitFor({ state: 'visible' })
  await assist.getByRole('button', { name: 'Generate preview' }).click()
  await assist.locator('.assist-preview .assist-item').first().waitFor({ state: 'visible' })
  assert.equal(await assist.getByLabel('Task 1 due date').inputValue(), dueDate)
  await assist.getByLabel('Task 1 time').fill('09:30')
  await assist.getByRole('button', { name: /Create 1 task/ }).click()
  await assist.waitFor({ state: 'detached' })
  await form.locator('button', { hasText: 'Cancel' }).click()
  await form.waitFor({ state: 'detached' })
  await waitForSynced(page)

  let state = (await server.apiState()).state
  const captured = Object.values(state.tasks).find((task) => task.title === 'Timed capture')
  assert.ok(captured)
  assert.equal(captured.due?.time, '09:30')
  const capturedReminders = Object.values(state.reminders).filter((reminder) => reminder.taskId === captured.id)
  assert.equal(capturedReminders.length, 1)
  assert.equal(capturedReminders[0].minutesBefore, 0)

  await page.locator('main li.task', { hasText: 'Active timed parent' }).click()
  const detail = page.locator('dialog[open] .detail')
  await detail.waitFor({ state: 'visible' })
  await detail.locator('button[aria-label="Break into sub-tasks with AI"]').click()
  assist = page.locator('dialog[open] .assist')
  await assist.locator('textarea').waitFor({ state: 'visible' })
  await assist.locator('textarea').fill('Timed breakdown')
  await assist.getByRole('button', { name: 'Generate preview' }).click()
  await assist.locator('.assist-preview .assist-item').first().waitFor({ state: 'visible' })
  await assist.getByLabel('Subtask 1 due date').fill(dueDate)
  await assist.getByLabel('Subtask 1 time').fill('14:15')
  await assist.getByRole('button', { name: /Create 3 subtasks/ }).click()
  await assist.waitFor({ state: 'detached' })
  await waitForSynced(page)

  state = (await server.apiState()).state
  const children = Object.values(state.tasks).filter((task) => task.parentId === 't-parent')
  assert.equal(children.length, 3)
  const timedChild = children.find((task) => task.title.includes('Timed breakdown') && task.due?.time === '14:15')
  assert.ok(timedChild)
  const timedReminders = Object.values(state.reminders).filter((reminder) => reminder.taskId === timedChild.id)
  assert.equal(timedReminders.length, 1)
  assert.equal(timedReminders[0].minutesBefore, 0)
  for (const child of children.filter((task) => task.id !== timedChild.id)) {
    assert.equal(Object.values(state.reminders).filter((reminder) => reminder.taskId === child.id).length, 0)
  }
  assert.equal(Object.values(state.reminders).filter((reminder) => reminder.taskId === 't-parent').length, 0)
  session.assertNoErrors()
})

test('cancel and stop while waiting are under user control and never create tasks', async (t) => {
  const { server, session, page } = await setupApp(t, { TICKUMAMI_AI_MOCK: '1', TICKUMAMI_AI_MOCK_DELAY_MS: '1200' })
  let d = await openReadyAssist(page)
  await d.locator('textarea').fill('Slow task')
  await d.getByRole('button', { name: 'Generate preview' }).click()
  await d.getByText('Asking the model…').waitFor({ state: 'visible' })
  await d.getByRole('button', { name: 'Stop waiting' }).click()
  await d.getByText('Asking the model…').waitFor({ state: 'detached' })
  assert.equal(await d.locator('textarea').inputValue(), 'Slow task')
  assert.equal(await d.getByText('Nothing is added until you confirm').count(), 0)
  assert.equal(await d.getByRole('button', { name: 'Generate preview' }).isEnabled(), true)

  // Start again, then close with Cancel while the request is still in flight.
  await d.getByRole('button', { name: 'Generate preview' }).click()
  await d.getByText('Asking the model…').waitFor({ state: 'visible' })
  await d.getByRole('button', { name: 'Cancel' }).click()
  await dialog(page).waitFor({ state: 'detached' })
  await page.waitForTimeout(1400)
  assert.equal((await tasksOf(server)).length, 0)
  session.assertNoErrors()
})

test('narrow layout, focus order and reduced motion stay usable', async (t) => {
  const { server, session, page } = await setupApp(t, { TICKUMAMI_AI_MOCK: '1' })
  await page.setViewportSize({ width: 390, height: 844 })
  if (await page.locator('nav[aria-label="Main"]').isVisible()) await page.locator('button.menu-toggle').click()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const launcherBox = await launcher(page).boundingBox()
  assert.ok(launcherBox && launcherBox.x >= 0 && launcherBox.x + launcherBox.width <= 390)
  const fabBox = await page.getByRole('button', { name: 'Add task', exact: true }).boundingBox()
  if (fabBox) {
    const overlaps = !(
      launcherBox.x + launcherBox.width <= fabBox.x ||
      fabBox.x + fabBox.width <= launcherBox.x ||
      launcherBox.y + launcherBox.height <= fabBox.y ||
      fabBox.y + fabBox.height <= launcherBox.y
    )
    assert.equal(overlaps, false, 'launcher must not overlap the floating add button')
  }

  const d = await openReadyAssist(page)
  const box = await d.boundingBox()
  assert.ok(box && box.width <= 390 && box.x >= 0)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(overflow <= 1, `horizontal overflow of ${overflow}px`)

  const motion = await page.evaluate(() => {
    const item = document.createElement('div')
    item.className = 'assist-item'
    const probe = document.createElement('div')
    probe.className = 'assist'
    probe.append(item)
    document.body.append(probe)
    const itemStyle = getComputedStyle(item)
    const launcherStyle = getComputedStyle(document.querySelector('.assist-launcher'))
    const result = {
      animation: itemStyle.animationName,
      transition: itemStyle.transitionDuration,
      launcherAnimation: launcherStyle.animationName,
      launcherTransition: launcherStyle.transitionDuration,
    }
    probe.remove()
    return result
  })
  assert.equal(motion.animation, 'none')
  assert.equal(motion.launcherAnimation, 'none')
  assert.ok(motion.transition === '0s' || motion.transition === '0s, 0s')
  assert.ok(motion.launcherTransition === '0s' || motion.launcherTransition === '0s, 0s')

  // Keyboard order reaches the mode choices, text area, dictation and actions.
  await d.locator('textarea').fill('Narrow task tomorrow')
  await d.locator('textarea').press('Control+Enter')
  await d.getByText('Nothing is added until you confirm').waitFor({ state: 'visible' })
  const previewBox = await d.boundingBox()
  assert.ok(previewBox && previewBox.width <= 390 && previewBox.x >= 0)
  const previewOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(previewOverflow <= 1, `horizontal overflow of ${previewOverflow}px in preview`)
  assert.equal(await d.getByLabel('Task 1 title').isVisible(), true)
  assert.equal(await d.getByRole('button', { name: 'Create 1 task' }).isVisible(), true)
  await captureScreenshot(page, 'assist-narrow-preview')
  await d.getByRole('button', { name: 'Cancel' }).click()
  await dialog(page).waitFor({ state: 'detached' })
  assert.equal((await tasksOf(server)).length, 0)
  session.assertNoErrors()
})
