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
const stamp = () => ({ cid: `assist-wiring-${Date.now().toString(36)}-${seq++}`, at: new Date().toISOString() })
const addCmd = (kind, id, value) => ({ ...stamp(), type: 'add', kind, id, value })

async function post(server, commands) {
  const res = await fetch(`${server.url}/api/commands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ commands }),
  })
  assert.equal(res.status, 200, await res.text())
}

async function tasksOf(server) {
  const { state } = await server.apiState()
  return Object.values(state.tasks)
}

async function setupApp(t) {
  const server = await startServer({ env: { TICKUMAMI_AI_MOCK: '1' } })
  let session = null
  t.after(async () => {
    await session?.close().catch(() => {})
    await server.close()
  })
  await post(server, [
    addCmd('labels', 'l-home', { name: 'home', color: 'shiso', order: 1 }),
    addCmd('projects', 'p-launch', { name: 'Nori Launch', color: 'nori', order: 1 }),
    addCmd('tasks', 't-review', { title: 'Review launch messaging', projectId: 'p-launch', priority: 1, order: 1, due: { date: localIsoDate(0) } }),
  ])
  session = await openApp(browser, server.url)
  await session.page.evaluate(() => { location.hash = '#/today' })
  await session.page.locator('main h1', { hasText: 'Today' }).waitFor({ state: 'visible' })
  await session.page.locator('main li.task', { hasText: 'Review launch messaging' }).waitFor({ state: 'visible' })
  return { server, session, page: session.page }
}

test('Quick Add opens Assist with one floating launcher, suppresses shortcuts in editors/preview, confirms before writing and returns focus', async (t) => {
  const { server, session, page } = await setupApp(t)
  const form = page.locator('dialog[open] form.quick-add')
  const assist = page.locator('dialog[open] .assist')

  assert.equal(await page.locator('.assist-launcher').count(), 1)
  assert.equal(await page.getByRole('button', { name: 'AI assist' }).count(), 1)

  // Escape from Assist keeps the Quick Add draft open and returns to its Assist button.
  await page.locator('nav button', { hasText: '+ Add task' }).click()
  await form.waitFor({ state: 'visible' })
  await form.locator('input[aria-label="Task"]').fill('Plan synthetic launch tomorrow @home')
  await form.locator('button.qa-ai').click()
  await assist.waitFor({ state: 'visible' })
  await assist.locator('textarea').waitFor({ state: 'visible' })
  assert.equal(await assist.locator('textarea').inputValue(), 'Plan synthetic launch tomorrow @home')
  assert.equal(await page.locator('.assist-launcher').count(), 1)
  assert.equal(await page.getByRole('button', { name: 'AI assist' }).count(), 1)
  assert.equal(await page.locator('dialog[open]').count(), 2)
  await page.keyboard.press('Escape')
  await assist.waitFor({ state: 'detached' })
  await form.waitFor({ state: 'visible' })
  assert.equal(await page.locator('dialog[open]').count(), 1)
  await page.waitForFunction(() => document.activeElement?.classList?.contains('qa-ai'))
  await form.locator('button', { hasText: 'Cancel' }).click()
  await form.waitFor({ state: 'detached' })

  // Preview does not write until confirmed, and single-key shortcuts stay suppressed.
  await page.locator('nav button', { hasText: '+ Add task' }).click()
  await form.waitFor({ state: 'visible' })
  await form.locator('input[aria-label="Task"]').fill('Plan synthetic launch tomorrow @home')
  await form.locator('button.qa-ai').click()
  await assist.waitFor({ state: 'visible' })
  const textarea = assist.locator('textarea')
  await textarea.waitFor({ state: 'visible' })
  await textarea.focus()
  await page.keyboard.type(' q/?')
  assert.match(await textarea.inputValue(), /q\/\?/)
  assert.match(await textarea.inputValue(), /Plan synthetic launch tomorrow @home/)
  await page.waitForTimeout(120)
  assert.equal(await page.locator('dialog[open]').count(), 2)
  assert.equal(await page.locator('dialog[open].shortcuts-dialog').count(), 0)
  assert.equal(await page.locator('dialog[open] input[aria-label="Search"]').count(), 0)

  const before = (await tasksOf(server)).length
  await page.getByRole('button', { name: 'Generate preview' }).click()
  await assist.locator('.assist-preview .assist-item').first().waitFor({ state: 'visible' })
  assert.equal((await tasksOf(server)).length, before, 'preview must not write tasks')

  const titleInput = assist.getByLabel('Task 1 title')
  await titleInput.focus()
  await titleInput.press('End')
  await page.keyboard.type(' q?')
  assert.match(await titleInput.inputValue(), /q\?$/)
  await page.waitForTimeout(120)
  assert.equal(await page.locator('dialog[open]').count(), 2)
  assert.equal(await page.locator('dialog[open].shortcuts-dialog').count(), 0)
  assert.equal((await tasksOf(server)).length, before, 'editing preview must not write tasks')

  await assist.getByRole('button', { name: /Create 1 task/ }).click()
  await assist.waitFor({ state: 'detached' })
  await waitForSynced(page)
  assert.equal((await tasksOf(server)).length, before + 1)
  assert.equal(await page.locator('dialog[open] form.quick-add').count(), 1, 'Quick Add draft remains after Assist closes')
  await form.locator('button', { hasText: 'Cancel' }).click()
  await form.waitFor({ state: 'detached' })

  session.assertNoErrors()
})

test('Task Detail opens Assist in subtask mode, returns focus on Escape, and creates subtasks only after confirmation', async (t) => {
  const { server, session, page } = await setupApp(t)
  const row = page.locator('main li.task', { hasText: 'Review launch messaging' })
  await row.click()
  const detail = page.locator('dialog[open] .detail')
  await detail.waitFor({ state: 'visible' })
  const assistButton = detail.locator('button[aria-label="Break into sub-tasks with AI"]')
  await assistButton.click()
  const assist = page.locator('dialog[open] .assist')
  await assist.waitFor({ state: 'visible' })
  await assist.locator('textarea').waitFor({ state: 'visible' })
  assert.equal(await page.getByRole('radio', { name: 'Break a task into subtasks' }).isChecked(), true)
  assert.equal(await page.locator('.assist-launcher').count(), 1)
  assert.equal(await page.locator('dialog[open]').count(), 2)

  // Escape closes only the Assist layer and returns focus to its Task Detail trigger.
  await page.keyboard.press('Escape')
  await assist.waitFor({ state: 'detached' })
  await detail.waitFor({ state: 'visible' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Break into sub-tasks with AI')
  assert.equal((await tasksOf(server)).length, 1)

  // Confirm creates the mocked subtasks under the open task and leaves Task Detail visible.
  await assistButton.click()
  await assist.waitFor({ state: 'visible' })
  await assist.locator('textarea').fill('Plan synthetic launch')
  await page.getByRole('button', { name: 'Generate preview' }).click()
  await assist.locator('.assist-preview .assist-item').first().waitFor({ state: 'visible' })
  assert.equal((await tasksOf(server)).length, 1, 'preview must not write subtasks')
  await assist.getByRole('button', { name: /Create 3 subtasks/ }).click()
  await assist.waitFor({ state: 'detached' })
  await waitForSynced(page)
  const tasks = await tasksOf(server)
  assert.equal(tasks.length, 4)
  const children = tasks.filter((task) => task.parentId === 't-review')
  assert.equal(children.length, 3)
  assert.ok(children.every((task) => task.title.includes('Plan synthetic launch')))
  await detail.waitFor({ state: 'visible' })
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Break into sub-tasks with AI')
  await page.locator('dialog[open] .detail').waitFor({ state: 'visible' })

  // Close Task Detail and return to the originating row.
  await detail.locator('button[aria-label="Close"]').click()
  await page.locator('dialog[open]').waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.dataset?.task === 't-review')

  session.assertNoErrors()
})
