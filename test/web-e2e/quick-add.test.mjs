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

let seedNumber = 0
const stamp = () => ({ cid: `seed-${Date.now().toString(36)}-${seedNumber++}`, at: new Date().toISOString() })
const addCmd = (kind, id, value) => ({ ...stamp(), type: 'add', kind, id, value })
const projectCmd = (id, name, order, extra = {}) => addCmd('projects', id, { name, order, ...extra })
const sectionCmd = (id, name, projectId, order) => addCmd('sections', id, { name, projectId, order })
const labelCmd = (id, name, order) => addCmd('labels', id, { name, order })
const updateCmd = (kind, id, value) => ({ ...stamp(), type: 'update', kind, id, value })

async function seedWorkspace(server, extra = []) {
  const commands = [
    projectCmd('p-field', 'Fieldwork', 1),
    projectCmd('p-studio', 'Studio', 2),
    projectCmd('p-web', 'Website', 3, { parentId: 'p-studio' }),
    sectionCmd('s-prep', 'Prep', 'p-field', 1),
    sectionCmd('s-review', 'Review', 'p-field', 2),
    sectionCmd('s-design', 'Design', 'p-studio', 3),
    labelCmd('l-phone', 'phone', 1),
    labelCmd('l-home', 'home', 2),
    labelCmd('l-urgent', 'urgent', 3),
    ...extra,
  ]
  const res = await fetch(`${server.url}/api/commands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ commands }),
  })
  assert.equal(res.status, 200, await res.text())
}

async function setupApp(t, { extra = [] } = {}) {
  const server = await startServer()
  let session = null
  t.after(async () => {
    await session?.close().catch(() => {})
    await server.close()
  })
  await seedWorkspace(server, extra)
  session = await openApp(browser, server.url)
  return { server, session, page: session.page }
}

const modal = (page) => page.locator('dialog[open] form.quick-add')
const inlineForm = (page) => page.locator('main form.quick-add')
const field = (form, name) => form.locator(`[data-field="${name}"]`)
const trigger = (form, name) => field(form, name).locator('button.qa-trigger')
const waitForFocus = (page, pattern) =>
  page.waitForFunction((source) => new RegExp(source).test(document.activeElement?.getAttribute('aria-label') ?? ''), pattern)

async function gotoInbox(page) {
  await page.locator('nav a', { hasText: 'Inbox' }).click()
  await page.locator('main h1', { hasText: 'Inbox' }).waitFor({ state: 'visible' })
}

test('keyboard-only capture selects suggestions, edits controls and saves without a pointer', async (t) => {
  const { server, session, page } = await setupApp(t)

  // Leader shortcut g then i reaches Inbox without a pointer, giving a clean starting context.
  await page.keyboard.press('g')
  await page.keyboard.press('i')
  await page.locator('main h1', { hasText: 'Inbox' }).waitFor({ state: 'visible' })

  await page.keyboard.press('q')
  const form = modal(page)
  await form.waitFor({ state: 'visible' })
  await waitForFocus(page, '^Task$')
  const input = form.locator('input[aria-label="Task"]')

  // Project suggestion: existing match and explicit creation are separate groups.
  await page.keyboard.type('Water the plants #fie')
  const suggestions = form.getByRole('listbox', { name: 'Task suggestions' })
  await suggestions.waitFor({ state: 'visible' })
  const existingProjects = suggestions.getByRole('group', { name: 'Existing projects' })
  await existingProjects.getByRole('option', { name: /Fieldwork/ }).waitFor({ state: 'visible' })
  assert.match(await suggestions.getByRole('group', { name: 'Create' }).textContent(), /Create project "fie"/)

  // Arrow keys move the highlight; Enter accepts it instead of submitting the task.
  await page.keyboard.press('ArrowDown')
  assert.match(await suggestions.locator('[role="option"][aria-selected="true"]').textContent(), /Create project "fie"/)
  await page.keyboard.press('ArrowUp')
  assert.match(await suggestions.locator('[role="option"][aria-selected="true"]').textContent(), /Fieldwork/)
  await page.keyboard.press('Enter')
  await suggestions.waitFor({ state: 'detached' })
  assert.match(await input.inputValue(), /#Fieldwork\b/)
  const { state: afterSuggestion } = await server.apiState()
  assert.equal(Object.values(afterSuggestion.tasks).length, 0, 'Enter selecting a suggestion must not submit the form')

  // Two labels selected through keyboard suggestions.
  await page.keyboard.type('@ph')
  await suggestions.waitFor({ state: 'visible' })
  await page.keyboard.press('Enter')
  await suggestions.waitFor({ state: 'detached' })
  await page.keyboard.type('@hom')
  await suggestions.waitFor({ state: 'visible' })
  await page.keyboard.press('Enter')
  await suggestions.waitFor({ state: 'detached' })
  assert.match(await input.inputValue(), /@phone\b/)
  assert.match(await input.inputValue(), /@home\b/)

  // Section search is scoped to Fieldwork: Review exists, Design from Studio does not.
  await page.keyboard.type('/rev')
  await suggestions.waitFor({ state: 'visible' })
  assert.equal(await suggestions.getByRole('option', { name: /Design/ }).count(), 0)
  assert.equal(await suggestions.getByRole('option', { name: /Review/ }).count(), 1)
  await page.keyboard.press('Enter')
  await suggestions.waitFor({ state: 'detached' })
  assert.match(await input.inputValue(), /\/Review\b/)

  // Remaining details via keyboard tokens; controls stay in sync.
  await page.keyboard.type('p1 tomorrow 9:30am every day !10m')
  assert.equal(await field(form, 'priority').locator('select').inputValue(), '1')
  assert.equal(await field(form, 'due').locator('input').inputValue(), localIsoDate(1))
  assert.equal(await field(form, 'time').locator('input').inputValue(), '09:30')
  assert.equal(await field(form, 'repeat').locator('select').inputValue(), 'every day')
  assert.equal(await field(form, 'reminder').locator('select').inputValue(), '10')
  assert.match(await trigger(form, 'project').textContent(), /Fieldwork/)
  assert.match(await trigger(form, 'section').textContent(), /Review/)
  assert.match(await trigger(form, 'labels').textContent(), /phone, home/)

  // Tab from the title through Description to the Labels trigger, open the panel by keyboard and toggle urgent.
  await page.keyboard.press('Tab')
  await waitForFocus(page, '^Description$')
  await page.keyboard.type('Keyboard-only synthetic note')
  await page.keyboard.press('Tab')
  await waitForFocus(page, '^Project:')
  await page.keyboard.press('Tab')
  await waitForFocus(page, '^Section:')
  await page.keyboard.press('Tab')
  await waitForFocus(page, '^Labels:')
  await page.keyboard.press('Enter')
  const labelsPanel = form.getByRole('dialog', { name: 'Choose labels' })
  await labelsPanel.waitFor({ state: 'visible' })
  await waitForFocus(page, '^Search or create label$')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  assert.match(await labelsPanel.locator('[role="option"][aria-selected="true"]').textContent(), /urgent/)
  await page.keyboard.press('Enter')
  await labelsPanel.waitFor({ state: 'visible' })
  assert.match(await input.inputValue(), /@urgent\b/)
  assert.match(await trigger(form, 'labels').textContent(), /phone, home, urgent/)
  await page.keyboard.press('Escape')
  await labelsPanel.waitFor({ state: 'detached' })
  assert.equal(await form.count(), 1, 'Escape closes the panel before cancelling')
  await waitForFocus(page, '^Labels:')

  // Back to the title by keyboard and submit with Enter.
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+Tab')
  await waitForFocus(page, '^Task$')
  await page.keyboard.press('Enter')
  await waitForSynced(page)
  await waitForFocus(page, '^Task$')
  assert.equal(await input.inputValue(), '')
  assert.match(await trigger(form, 'project').textContent(), /Inbox/)
  assert.match(await trigger(form, 'section').textContent(), /No section/)
  assert.match(await trigger(form, 'labels').textContent(), /None/)
  assert.equal(await field(form, 'priority').locator('select').inputValue(), '4')
  assert.equal(await field(form, 'due').locator('input').inputValue(), '')
  assert.equal(await field(form, 'time').locator('input').inputValue(), '')
  assert.equal(await field(form, 'repeat').locator('select').inputValue(), '')
  assert.equal(await field(form, 'reminder').locator('select').inputValue(), '')

  // Second save in the same open composer with no stale fields.
  await page.keyboard.type('Second keyboard task')
  await page.keyboard.press('Enter')
  await waitForSynced(page)
  await waitForFocus(page, '^Task$')
  assert.equal(await input.inputValue(), '')

  await page.keyboard.press('Escape')
  await form.waitFor({ state: 'detached' })

  const { state } = await server.apiState()
  const tasks = Object.values(state.tasks)
  assert.equal(tasks.length, 2)
  const first = tasks.find((x) => x.title === 'Water the plants')
  assert.ok(first, `expected first task in ${JSON.stringify(tasks)}`)
  assert.equal(first.description, 'Keyboard-only synthetic note')
  assert.equal(first.projectId, 'p-field')
  assert.equal(first.sectionId, 's-review')
  assert.deepEqual([...first.labels].sort(), ['home', 'phone', 'urgent'])
  assert.equal(first.priority, 1)
  assert.equal(first.due?.date, localIsoDate(1))
  assert.equal(first.due?.time, '09:30')
  assert.equal(first.due?.repeat, 'every day')
  const reminder = Object.values(state.reminders).find((r) => r.taskId === first.id)
  assert.equal(reminder?.minutesBefore, 10)

  const second = tasks.find((x) => x.title === 'Second keyboard task')
  assert.ok(second)
  assert.equal(second.projectId, 'inbox')
  assert.equal(second.sectionId, null)
  assert.deepEqual(second.labels, [])
  assert.equal(second.priority, 4)
  assert.equal(second.due, null)
  assert.equal(Object.values(state.reminders).filter((r) => r.taskId === second.id).length, 0)

  session.assertNoErrors()
})

test('pointer selection keeps controls in sync, dismisses a phrase to plain text, and saves', async (t) => {
  const { server, session, page } = await setupApp(t)
  await gotoInbox(page)
  await page.locator('nav button', { hasText: '+ Add task' }).click()
  const form = modal(page)
  await form.waitFor({ state: 'visible' })
  const input = form.locator('input[aria-label="Task"]')

  // Suggestions show parent paths and separate "Create project" from existing matches.
  await input.fill('Prepare launch notes #St')
  const suggestions = form.getByRole('listbox', { name: 'Task suggestions' })
  await suggestions.waitFor({ state: 'visible' })
  const existingProjects = suggestions.getByRole('group', { name: 'Existing projects' })
  assert.match(await existingProjects.textContent(), /Studio/)
  assert.match(await existingProjects.textContent(), /Studio \/ Website/)
  assert.match(await suggestions.getByRole('group', { name: 'Create' }).textContent(), /Create project "St"/)
  await page.waitForTimeout(220)
  await captureScreenshot(page, 'quick-add-suggestions')

  await existingProjects.locator('.qa-option').filter({ hasText: 'Studio' }).first().click()
  await suggestions.waitFor({ state: 'detached' })
  assert.match(await input.inputValue(), /#Studio\b/)
  assert.match(await trigger(form, 'project').textContent(), /Studio/)

  // Label suggestion via pointer.
  await page.keyboard.type('@ph')
  await suggestions.waitFor({ state: 'visible' })
  await suggestions.getByRole('option', { name: /@phone/ }).click()
  await suggestions.waitFor({ state: 'detached' })
  assert.match(await input.inputValue(), /@phone\b/)
  assert.match(await trigger(form, 'labels').textContent(), /phone/)

  // Section suggestions are scoped to Studio (Design only).
  await page.keyboard.type('/de')
  await suggestions.waitFor({ state: 'visible' })
  assert.equal(await suggestions.getByRole('option', { name: /Prep|Review/ }).count(), 0)
  await suggestions.getByRole('option', { name: /Design/ }).click()
  await suggestions.waitFor({ state: 'detached' })
  assert.match(await trigger(form, 'section').textContent(), /Design/)

  // Pointer multi-select labels: add home and urgent, then toggle phone off. Panel stays open.
  await trigger(form, 'labels').click()
  const labelsPanel = form.getByRole('dialog', { name: 'Choose labels' })
  await labelsPanel.waitFor({ state: 'visible' })
  await waitForFocus(page, '^Search or create label$')
  await labelsPanel.locator('.qa-option').filter({ hasText: '@home' }).click()
  await labelsPanel.locator('.qa-option').filter({ hasText: '@urgent' }).click()
  await labelsPanel.locator('.qa-option').filter({ hasText: '@phone' }).click()
  await labelsPanel.waitFor({ state: 'visible' })
  assert.match(await trigger(form, 'labels').textContent(), /home, urgent/)
  assert.doesNotMatch(await input.inputValue(), /@phone\b/)
  await trigger(form, 'labels').click()
  await labelsPanel.waitFor({ state: 'detached' })

  // Native keyboard/pointer controls for priority, date, time, recurrence and reminder.
  await field(form, 'priority').locator('select').selectOption('2')
  const dueDate = localIsoDate(2)
  await field(form, 'due').locator('input').fill(dueDate)
  await field(form, 'time').locator('input').fill('14:30')
  await field(form, 'repeat').locator('select').selectOption('every day')
  await field(form, 'reminder').locator('select').selectOption('10')
  assert.match(await input.inputValue(), /p2\b/)
  assert.equal(await field(form, 'due').locator('input').inputValue(), dueDate)
  assert.equal(await field(form, 'time').locator('input').inputValue(), '14:30')
  assert.equal(await field(form, 'repeat').locator('select').inputValue(), 'every day')
  assert.equal(await field(form, 'reminder').locator('select').inputValue(), '10')
  await captureScreenshot(page, 'quick-add-draft')

  // Dismissing a recognised phrase keeps it as ordinary title text.
  const priorityChip = form.locator('.chips button.chip', { hasText: 'priority: p2' })
  await priorityChip.waitFor({ state: 'visible' })
  await priorityChip.click()
  assert.equal(await priorityChip.count(), 0)
  assert.match(await input.inputValue(), /p2\b/)
  assert.equal(await field(form, 'priority').locator('select').inputValue(), '4')

  await form.locator('button.primary', { hasText: 'Add task' }).click()
  await waitForSynced(page)
  await waitForFocus(page, '^Task$')
  assert.equal(await input.inputValue(), '')
  await form.locator('button', { hasText: 'Cancel' }).click()
  await form.waitFor({ state: 'detached' })

  const { state } = await server.apiState()
  const saved = Object.values(state.tasks).find((x) => x.title.includes('Prepare launch notes'))
  assert.ok(saved, `expected saved task in ${JSON.stringify(Object.values(state.tasks).map((x) => x.title))}`)
  assert.equal(saved.title, 'Prepare launch notes p2')
  assert.equal(saved.projectId, 'p-studio')
  assert.equal(saved.sectionId, 's-design')
  assert.deepEqual([...saved.labels].sort(), ['home', 'urgent'])
  assert.equal(saved.priority, 4)
  assert.equal(saved.due?.date, dueDate)
  assert.equal(saved.due?.time, '14:30')
  assert.equal(saved.due?.repeat, 'every day')
  const reminder = Object.values(state.reminders).find((r) => r.taskId === saved.id)
  assert.equal(reminder?.minutesBefore, 10)

  // Saved task is visible in its project with its metadata.
  await page.locator('nav a', { hasText: 'Studio' }).click()
  await page.locator('main h1', { hasText: 'Studio' }).waitFor({ state: 'visible' })
  const row = page.locator('main li.task', { hasText: 'Prepare launch notes p2' })
  await row.waitFor({ state: 'visible' })
  const meta = await row.locator('.meta').textContent()
  assert.match(meta, /14:30/)
  assert.match(meta, /@home/)
  assert.match(meta, /@urgent/)
  await captureScreenshot(page, 'quick-add-saved')

  session.assertNoErrors()
})

test('explicit creation rows create a new project and label from suggestions', async (t) => {
  const { server, session, page } = await setupApp(t)
  await gotoInbox(page)
  await page.locator('nav button', { hasText: '+ Add task' }).click()
  const form = modal(page)
  await form.waitFor({ state: 'visible' })
  const input = form.locator('input[aria-label="Task"]')

  await input.fill('Try new things #Ghost')
  const suggestions = form.getByRole('listbox', { name: 'Task suggestions' })
  await suggestions.waitFor({ state: 'visible' })
  assert.equal(await suggestions.getByRole('group', { name: 'Existing projects' }).count(), 0)
  await suggestions.getByRole('group', { name: 'Create' }).getByRole('option', { name: /Create project "Ghost"/ }).click()
  await suggestions.waitFor({ state: 'detached' })
  assert.match(await trigger(form, 'project').textContent(), /New: Ghost/)
  assert.equal(await form.locator('.chips button.chip.project.new', { hasText: '#Ghost' }).count(), 1)

  await page.keyboard.type('@errand')
  await suggestions.waitFor({ state: 'visible' })
  assert.equal(await suggestions.getByRole('group', { name: 'Existing labels' }).count(), 0)
  await suggestions.getByRole('group', { name: 'Create' }).getByRole('option', { name: /Create label "errand"/ }).click()
  await suggestions.waitFor({ state: 'detached' })
  assert.match(await trigger(form, 'labels').textContent(), /New: errand/)

  await page.keyboard.press('Enter')
  await waitForSynced(page)
  await waitForFocus(page, '^Task$')
  await form.locator('button', { hasText: 'Cancel' }).click()
  await form.waitFor({ state: 'detached' })

  const { state } = await server.apiState()
  const ghost = Object.values(state.projects).find((p) => p.name === 'Ghost')
  assert.ok(ghost, 'expected the explicit new project to exist')
  const errand = Object.values(state.labels).find((l) => l.name === 'errand')
  assert.ok(errand, 'expected the explicit new label to exist')
  const task = Object.values(state.tasks).find((x) => x.title === 'Try new things')
  assert.ok(task)
  assert.equal(task.projectId, ghost.id)
  assert.equal(task.sectionId, null)
  assert.deepEqual(task.labels, ['errand'])
  session.assertNoErrors()
})

test('composer starts in the current section and overriding project clears the section', async (t) => {
  const { server, session, page } = await setupApp(t)

  await page.locator('nav a', { hasText: 'Fieldwork' }).click()
  await page.locator('main h1', { hasText: 'Fieldwork' }).waitFor({ state: 'visible' })
  const prepSection = page.locator('main section', { has: page.locator('h2', { hasText: 'Prep' }) })
  await prepSection.locator('button.add-here', { hasText: '+ Add task' }).click()
  const form = inlineForm(page)
  await form.waitFor({ state: 'visible' })
  assert.match(await trigger(form, 'project').textContent(), /Fieldwork/)
  assert.match(await trigger(form, 'section').textContent(), /Prep/)

  const input = form.locator('input[aria-label="Task"]')
  await input.fill('Draft section brief /re')
  const suggestions = form.getByRole('listbox', { name: 'Task suggestions' })
  await suggestions.waitFor({ state: 'visible' })
  await suggestions.getByRole('option', { name: /Review/ }).click()
  await suggestions.waitFor({ state: 'detached' })
  assert.match(await trigger(form, 'section').textContent(), /Review/)
  assert.match(await input.inputValue(), /\/Review\b/)

  // Override the starting project to Studio: the Fieldwork section token is dropped.
  await trigger(form, 'project').click()
  const projectPanel = form.getByRole('dialog', { name: 'Choose project' })
  await projectPanel.waitFor({ state: 'visible' })
  await projectPanel.locator('input[aria-label="Search or create project"]').fill('Studio')
  const panelSuggestions = projectPanel.getByRole('listbox', { name: 'Project options' })
  await panelSuggestions.getByRole('option', { name: /Studio/ }).first().click()
  await projectPanel.waitFor({ state: 'detached' })
  assert.match(await trigger(form, 'project').textContent(), /Studio/)
  assert.match(await trigger(form, 'section').textContent(), /No section/)
  assert.doesNotMatch(await input.inputValue(), /\/Review\b/)

  // Section choices now belong to Studio only.
  await trigger(form, 'section').click()
  const sectionPanel = form.getByRole('dialog', { name: 'Choose section' })
  await sectionPanel.waitFor({ state: 'visible' })
  const sectionOptions = sectionPanel.getByRole('listbox', { name: 'Section options' })
  assert.match(await sectionOptions.textContent(), /Design/)
  assert.doesNotMatch(await sectionOptions.textContent(), /Prep|Review/)
  await sectionOptions.getByRole('option', { name: /Design/ }).click()
  await sectionPanel.waitFor({ state: 'detached' })
  assert.match(await trigger(form, 'section').textContent(), /Design/)

  await form.locator('button.primary', { hasText: 'Add task' }).click()
  await waitForSynced(page)

  const { state } = await server.apiState()
  const saved = Object.values(state.tasks).find((x) => x.title === 'Draft section brief')
  assert.ok(saved, `expected saved task in ${JSON.stringify(Object.values(state.tasks).map((x) => x.title))}`)
  assert.equal(saved.projectId, 'p-studio')
  assert.equal(saved.sectionId, 's-design')
  assert.equal(saved.description, '')

  // Inline cancellation discards the draft and closes the inline composer.
  await input.fill('Cancel inline draft #St')
  await form.getByRole('listbox', { name: 'Task suggestions' }).waitFor({ state: 'visible' })
  await page.keyboard.press('Escape')
  await form.getByRole('listbox', { name: 'Task suggestions' }).waitFor({ state: 'detached' })
  assert.equal(await form.count(), 1, 'Escape closes suggestions before cancelling inline')
  await page.keyboard.press('Escape')
  await form.waitFor({ state: 'detached' })
  const afterCancel = await server.apiState()
  assert.equal(Object.values(afterCancel.state.tasks).filter((x) => x.title.includes('Cancel inline')).length, 0)

  session.assertNoErrors()
})

test('Escape closes suggestions and panels before cancelling without saving', async (t) => {
  const { server, session, page } = await setupApp(t)
  await gotoInbox(page)
  await page.locator('nav button', { hasText: '+ Add task' }).click()
  const form = modal(page)
  await form.waitFor({ state: 'visible' })
  const input = form.locator('input[aria-label="Task"]')

  await input.fill('Cancel me #St')
  const suggestions = form.getByRole('listbox', { name: 'Task suggestions' })
  await suggestions.waitFor({ state: 'visible' })
  await page.keyboard.press('Escape')
  await suggestions.waitFor({ state: 'detached' })
  assert.equal(await form.count(), 1, 'first Escape closes suggestions only')
  assert.equal(await input.inputValue(), 'Cancel me #St')

  await trigger(form, 'project').click()
  const panel = form.getByRole('dialog', { name: 'Choose project' })
  await panel.waitFor({ state: 'visible' })
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  assert.equal(await form.count(), 1, 'Escape closes the panel before cancelling')

  await page.keyboard.press('Escape')
  await form.waitFor({ state: 'detached' })

  const { state } = await server.apiState()
  assert.equal(Object.values(state.tasks).filter((x) => x.title.includes('Cancel me')).length, 0)
  session.assertNoErrors()
})

test('two consecutive saves reset every field and focus the next entry', async (t) => {
  const { server, session, page } = await setupApp(t)
  await gotoInbox(page)
  await page.locator('nav button', { hasText: '+ Add task' }).click()
  const form = modal(page)
  await form.waitFor({ state: 'visible' })
  const input = form.locator('input[aria-label="Task"]')

  await input.fill('First synthetic task #Fieldwork /Prep @phone p1')
  assert.match(await trigger(form, 'project').textContent(), /Fieldwork/)
  assert.match(await trigger(form, 'section').textContent(), /Prep/)
  assert.match(await trigger(form, 'labels').textContent(), /phone/)
  assert.equal(await field(form, 'priority').locator('select').inputValue(), '1')
  const dueDate = localIsoDate(3)
  await field(form, 'due').locator('input').fill(dueDate)
  await field(form, 'time').locator('input').fill('11:15')
  await field(form, 'repeat').locator('select').selectOption('every week')
  await field(form, 'reminder').locator('select').selectOption('30')

  await form.locator('button.primary', { hasText: 'Add task' }).click()
  await waitForSynced(page)
  await waitForFocus(page, '^Task$')
  assert.equal(await input.inputValue(), '')
  assert.match(await trigger(form, 'project').textContent(), /Inbox/)
  assert.match(await trigger(form, 'section').textContent(), /No section/)
  assert.match(await trigger(form, 'labels').textContent(), /None/)
  assert.equal(await field(form, 'priority').locator('select').inputValue(), '4')
  assert.equal(await field(form, 'due').locator('input').inputValue(), '')
  assert.equal(await field(form, 'time').locator('input').inputValue(), '')
  assert.equal(await field(form, 'repeat').locator('select').inputValue(), '')
  assert.equal(await field(form, 'reminder').locator('select').inputValue(), '')

  // The next entry is ready: focus is in the cleared title and nothing carried over.
  await page.keyboard.type('Second synthetic task')
  await page.keyboard.press('Enter')
  await waitForSynced(page)
  await waitForFocus(page, '^Task$')
  assert.equal(await input.inputValue(), '')
  await form.locator('button', { hasText: 'Cancel' }).click()
  await form.waitFor({ state: 'detached' })

  const { state } = await server.apiState()
  const tasks = Object.values(state.tasks)
  const first = tasks.find((x) => x.title === 'First synthetic task')
  assert.ok(first)
  assert.equal(first.projectId, 'p-field')
  assert.equal(first.sectionId, 's-prep')
  assert.deepEqual(first.labels, ['phone'])
  assert.equal(first.priority, 1)
  assert.equal(first.due?.date, dueDate)
  assert.equal(first.due?.time, '11:15')
  assert.equal(first.due?.repeat, 'every week')
  assert.equal(Object.values(state.reminders).find((r) => r.taskId === first.id)?.minutesBefore, 30)

  const second = tasks.find((x) => x.title === 'Second synthetic task')
  assert.ok(second)
  assert.equal(second.projectId, 'inbox')
  assert.equal(second.sectionId, null)
  assert.deepEqual(second.labels, [])
  assert.equal(second.priority, 4)
  assert.equal(second.due, null)
  assert.equal(second.deadline, null)
  assert.equal(second.duration, null)
  assert.equal(second.description, '')
  assert.equal(Object.values(state.reminders).filter((r) => r.taskId === second.id).length, 0)

  session.assertNoErrors()
})

test('exact name matches are highlighted first for projects, sections and labels', async (t) => {
  const { server, session, page } = await setupApp(t, {
    extra: [
      projectCmd('p-homework', 'Homework', 5),
      projectCmd('p-work', 'Work', 6),
      sectionCmd('s-designing', 'Designing', 'p-studio', 0),
      labelCmd('l-smartphone', 'smartphone', 0),
    ],
  })
  await gotoInbox(page)
  await page.locator('nav button', { hasText: '+ Add task' }).click()
  const form = modal(page)
  await form.waitFor({ state: 'visible' })
  const input = form.locator('input[aria-label="Task"]')
  const suggestions = form.getByRole('listbox', { name: 'Task suggestions' })

  await input.fill('Ranking project #Work')
  await suggestions.waitFor({ state: 'visible' })
  assert.match(await suggestions.locator('[role="option"][aria-selected="true"]').textContent(), /^Work\b/)
  await page.keyboard.press('Enter')
  await suggestions.waitFor({ state: 'detached' })
  assert.match(await input.inputValue(), /#Work\b/)
  await page.keyboard.press('Enter')
  await waitForSynced(page)
  await waitForFocus(page, '^Task$')
  assert.equal(await input.inputValue(), '')

  await page.keyboard.type('Ranking section #Studio')
  await suggestions.waitFor({ state: 'visible' })
  assert.match(await suggestions.locator('[role="option"][aria-selected="true"]').textContent(), /^Studio/)
  await page.keyboard.press('Enter')
  await suggestions.waitFor({ state: 'detached' })
  await page.keyboard.type('/Design')
  await suggestions.waitFor({ state: 'visible' })
  assert.match(await suggestions.locator('[role="option"][aria-selected="true"]').textContent(), /^Design\b/)
  assert.match(await suggestions.getByRole('group', { name: 'Existing sections in Studio' }).textContent(), /Designing/)
  await page.keyboard.press('Enter')
  await suggestions.waitFor({ state: 'detached' })
  await page.keyboard.type('@phone')
  await suggestions.waitFor({ state: 'visible' })
  assert.match(await suggestions.locator('[role="option"][aria-selected="true"]').textContent(), /^@phone\b/)
  assert.match(await suggestions.getByRole('group', { name: 'Existing labels' }).textContent(), /smartphone/)
  await page.keyboard.press('Enter')
  await suggestions.waitFor({ state: 'detached' })
  await page.keyboard.press('Enter')
  await waitForSynced(page)
  await form.locator('button', { hasText: 'Cancel' }).click()
  await form.waitFor({ state: 'detached' })

  const { state } = await server.apiState()
  const tasks = Object.values(state.tasks)
  const first = tasks.find((x) => x.title === 'Ranking project')
  assert.ok(first)
  assert.equal(first.projectId, 'p-work')
  const second = tasks.find((x) => x.title === 'Ranking section')
  assert.ok(second)
  assert.equal(second.projectId, 'p-studio')
  assert.equal(second.sectionId, 's-design')
  assert.deepEqual(second.labels, ['phone'])

  session.assertNoErrors()
})

test('duplicate project paths keep the picked project id through save', async (t) => {
  const { server, session, page } = await setupApp(t, {
    extra: [
      projectCmd('p-parent-work', 'Workplace', 7),
      projectCmd('p-parent-home', 'Homestead', 8),
      projectCmd('p-admin-work', 'Admin', 9, { parentId: 'p-parent-work' }),
      projectCmd('p-admin-home', 'Admin', 10, { parentId: 'p-parent-home' }),
    ],
  })
  await gotoInbox(page)
  await page.locator('nav button', { hasText: '+ Add task' }).click()
  const form = modal(page)
  await form.waitFor({ state: 'visible' })
  const input = form.locator('input[aria-label="Task"]')

  await input.fill('Duplicate pick #Admin')
  const suggestions = form.getByRole('listbox', { name: 'Task suggestions' })
  await suggestions.waitFor({ state: 'visible' })
  const existing = suggestions.getByRole('group', { name: 'Existing projects' })
  assert.match(await existing.textContent(), /Workplace \/ Admin/)
  assert.match(await existing.textContent(), /Homestead \/ Admin/)
  await existing.locator('.qa-option').filter({ hasText: 'Homestead / Admin' }).click()
  await suggestions.waitFor({ state: 'detached' })
  assert.match(await trigger(form, 'project').textContent(), /Admin/)
  await page.keyboard.press('Enter')
  await waitForSynced(page)
  await form.locator('button', { hasText: 'Cancel' }).click()
  await form.waitFor({ state: 'detached' })

  const { state } = await server.apiState()
  const saved = Object.values(state.tasks).find((x) => x.title === 'Duplicate pick')
  assert.ok(saved)
  assert.equal(saved.projectId, 'p-admin-home')
  session.assertNoErrors()
})

test('multi-word existing names round-trip and unparsable new names are not offered', async (t) => {
  const { server, session, page } = await setupApp(t, {
    extra: [
      projectCmd('p-home-bills', 'Home Bills', 11),
      sectionCmd('s-phase-one', 'Phase One', 'p-home-bills', 1),
      labelCmd('l-home-office', 'home office', 4),
    ],
  })
  await gotoInbox(page)
  await page.locator('nav button', { hasText: '+ Add task' }).click()
  const form = modal(page)
  await form.waitFor({ state: 'visible' })
  const input = form.locator('input[aria-label="Task"]')
  const suggestions = form.getByRole('listbox', { name: 'Task suggestions' })

  await input.fill('Multi word synthetic @office')
  await suggestions.waitFor({ state: 'visible' })
  await suggestions.getByRole('option', { name: /@home office/ }).click()
  await suggestions.waitFor({ state: 'detached' })
  assert.match(await trigger(form, 'labels').textContent(), /home office/)
  assert.match(await input.inputValue(), /@home office\b/)

  await trigger(form, 'project').click()
  const projectPanel = form.getByRole('dialog', { name: 'Choose project' })
  await projectPanel.waitFor({ state: 'visible' })
  await projectPanel.locator('input[aria-label="Search or create project"]').fill('Home Bills')
  await projectPanel.getByRole('listbox', { name: 'Project options' }).getByRole('option', { name: /Home Bills/ }).click()
  await projectPanel.waitFor({ state: 'detached' })
  assert.match(await trigger(form, 'project').textContent(), /Home Bills/)

  await trigger(form, 'section').click()
  const sectionPanel = form.getByRole('dialog', { name: 'Choose section' })
  await sectionPanel.waitFor({ state: 'visible' })
  await sectionPanel.locator('input[aria-label="Search or create section"]').fill('Phase One')
  await sectionPanel.getByRole('listbox', { name: 'Section options' }).getByRole('option', { name: /Phase One/ }).click()
  await sectionPanel.waitFor({ state: 'detached' })
  assert.match(await trigger(form, 'section').textContent(), /Phase One/)

  // Whitespace queries do not offer creation for names the parser cannot round-trip.
  await trigger(form, 'project').click()
  const blockedPanel = form.getByRole('dialog', { name: 'Choose project' })
  await blockedPanel.waitFor({ state: 'visible' })
  await blockedPanel.locator('input[aria-label="Search or create project"]').fill('Home Reno')
  assert.equal(await blockedPanel.locator('.qa-option[data-kind="create"]').count(), 0)
  await page.keyboard.press('Escape')
  await blockedPanel.waitFor({ state: 'detached' })

  await form.locator('button.primary', { hasText: 'Add task' }).click()
  await waitForSynced(page)
  await form.locator('button', { hasText: 'Cancel' }).click()
  await form.waitFor({ state: 'detached' })

  const { state } = await server.apiState()
  const saved = Object.values(state.tasks).find((x) => x.title === 'Multi word synthetic')
  assert.ok(saved)
  assert.equal(saved.projectId, 'p-home-bills')
  assert.equal(saved.sectionId, 's-phase-one')
  assert.deepEqual(saved.labels, ['home office'])

  session.assertNoErrors()
})

test('detail controls apply due date, time and recurrence when smart dates are off', async (t) => {
  const { server, session, page } = await setupApp(t, { extra: [updateCmd('settings', 'settings', { smartDates: false })] })
  await gotoInbox(page)
  await page.locator('nav button', { hasText: '+ Add task' }).click()
  const form = modal(page)
  await form.waitFor({ state: 'visible' })
  const input = form.locator('input[aria-label="Task"]')
  const dueDate = localIsoDate(4)

  await input.fill('Smart dates off synthetic')
  await field(form, 'due').locator('input').fill(dueDate)
  await field(form, 'time').locator('input').fill('16:45')
  await field(form, 'repeat').locator('select').selectOption('every week')
  assert.equal(await field(form, 'due').locator('input').inputValue(), dueDate)
  assert.equal(await field(form, 'time').locator('input').inputValue(), '16:45')
  assert.equal(await field(form, 'repeat').locator('select').inputValue(), 'every week')
  assert.equal(await input.inputValue(), 'Smart dates off synthetic')

  await form.locator('button.primary', { hasText: 'Add task' }).click()
  await waitForSynced(page)
  await form.locator('button', { hasText: 'Cancel' }).click()
  await form.waitFor({ state: 'detached' })

  const { state } = await server.apiState()
  const saved = Object.values(state.tasks).find((x) => x.title === 'Smart dates off synthetic')
  assert.ok(saved)
  assert.equal(saved.due?.date, dueDate)
  assert.equal(saved.due?.time, '16:45')
  assert.equal(saved.due?.repeat, 'every week')

  session.assertNoErrors()
})

test('an explicit control selection overrides an earlier dismissed phrase', async (t) => {
  const { server, session, page } = await setupApp(t)
  await gotoInbox(page)
  await page.locator('nav button', { hasText: '+ Add task' }).click()
  const form = modal(page)
  await form.waitFor({ state: 'visible' })
  const input = form.locator('input[aria-label="Task"]')

  await input.fill('Email #Studio p1 tomorrow')
  const chip = (text) => form.locator('.chips button.chip', { hasText: text })
  await chip('project: #Studio').click()
  await chip('project: #Studio').waitFor({ state: 'detached' })
  await chip('priority: p1').click()
  await chip('priority: p1').waitFor({ state: 'detached' })
  await chip('date: tomorrow').click()
  await chip('date: tomorrow').waitFor({ state: 'detached' })
  assert.match(await trigger(form, 'project').textContent(), /Inbox/)
  assert.equal(await field(form, 'priority').locator('select').inputValue(), '4')
  assert.equal(await field(form, 'due').locator('input').inputValue(), '')

  await trigger(form, 'project').click()
  const projectPanel = form.getByRole('dialog', { name: 'Choose project' })
  await projectPanel.waitFor({ state: 'visible' })
  await projectPanel.locator('.qa-option').filter({ hasText: 'Studio' }).first().click()
  await projectPanel.waitFor({ state: 'detached' })
  assert.match(await trigger(form, 'project').textContent(), /Studio/)
  await field(form, 'priority').locator('select').selectOption('1')
  const dueDate = localIsoDate(1)
  await field(form, 'due').locator('input').fill(dueDate)
  assert.equal(await field(form, 'due').locator('input').inputValue(), dueDate)
  assert.equal(await field(form, 'priority').locator('select').inputValue(), '1')
  assert.equal(await input.inputValue(), 'Email #Studio p1 tomorrow')

  await form.locator('button.primary', { hasText: 'Add task' }).click()
  await waitForSynced(page)
  await form.locator('button', { hasText: 'Cancel' }).click()
  await form.waitFor({ state: 'detached' })

  const { state } = await server.apiState()
  const saved = Object.values(state.tasks).find((x) => x.title === 'Email #Studio p1 tomorrow')
  assert.ok(saved, `expected dismissed phrases to stay in title, got ${JSON.stringify(Object.values(state.tasks).map((x) => x.title))}`)
  assert.equal(saved.projectId, 'p-studio')
  assert.equal(saved.priority, 1)
  assert.equal(saved.due?.date, dueDate)
  session.assertNoErrors()
})

test('choosing no reminder works for a timed task and persists across time edits', async (t) => {
  const { server, session, page } = await setupApp(t)
  await gotoInbox(page)
  await page.locator('nav button', { hasText: '+ Add task' }).click()
  const form = modal(page)
  await form.waitFor({ state: 'visible' })
  const input = form.locator('input[aria-label="Task"]')

  await input.fill('Timed task no reminder #Studio')
  const dueDate = localIsoDate(1)
  await field(form, 'due').locator('input').fill(dueDate)
  await field(form, 'time').locator('input').fill('09:00')
  assert.equal(await field(form, 'reminder').locator('select').inputValue(), '0')

  await field(form, 'reminder').locator('select').selectOption('10')
  assert.equal(await field(form, 'reminder').locator('select').inputValue(), '10')
  await field(form, 'reminder').locator('select').selectOption('')
  assert.equal(await field(form, 'reminder').locator('select').inputValue(), '')
  assert.doesNotMatch(await input.inputValue(), /!10m/)
  await field(form, 'time').locator('input').fill('10:15')
  assert.equal(await field(form, 'time').locator('input').inputValue(), '10:15')
  assert.equal(await field(form, 'reminder').locator('select').inputValue(), '')

  await form.locator('button.primary', { hasText: 'Add task' }).click()
  await waitForSynced(page)
  await form.locator('button', { hasText: 'Cancel' }).click()
  await form.waitFor({ state: 'detached' })

  const { state } = await server.apiState()
  const saved = Object.values(state.tasks).find((x) => x.title === 'Timed task no reminder')
  assert.ok(saved)
  assert.equal(saved.projectId, 'p-studio')
  assert.equal(saved.due?.date, dueDate)
  assert.equal(saved.due?.time, '10:15')
  assert.equal(Object.values(state.reminders).filter((r) => r.taskId === saved.id).length, 0)
  session.assertNoErrors()
})

test('dictation appends to the latest text and syncs fields', async (t) => {
  const { session, page } = await setupApp(t)
  await page.addInitScript(() => {
    class FakeSpeech {
      constructor() {
        window.__lastSpeech = this
      }
      start() {
        this.started = true
      }
      stop() {
        this.stopped = true
        this.onend?.()
      }
    }
    window.SpeechRecognition = FakeSpeech
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('nav[aria-label="Main"]').waitFor({ state: 'visible' })
  await waitForSynced(page)
  await gotoInbox(page)
  await page.locator('nav button', { hasText: '+ Add task' }).click()
  const form = modal(page)
  await form.waitFor({ state: 'visible' })
  const input = form.locator('input[aria-label="Task"]')

  await form.locator('button', { hasText: 'Dictate' }).click()
  await input.click()
  await page.keyboard.type('typed while listening')
  await page.evaluate(() => window.__lastSpeech.onresult({ results: [[{ transcript: 'dictated words p1' }]] }))
  await page.waitForFunction(
    () => document.querySelector('dialog[open] input[aria-label="Task"]')?.value === 'typed while listening dictated words p1',
  )
  assert.equal(await input.inputValue(), 'typed while listening dictated words p1')
  assert.equal(await field(form, 'priority').locator('select').inputValue(), '1')

  await form.locator('button', { hasText: 'Cancel' }).click()
  await form.waitFor({ state: 'detached' })
  session.assertNoErrors()
})

test('a typed date keeps control-held time and repeat whose literals were dismissed', async (t) => {
  const { server, session, page } = await setupApp(t)
  await gotoInbox(page)
  await page.locator('nav button', { hasText: '+ Add task' }).click()
  const form = modal(page)
  await form.waitFor({ state: 'visible' })
  const input = form.locator('input[aria-label="Task"]')
  const dueDate = localIsoDate(1)

  await input.fill('Held time 17:00')
  const timeChip = form.locator('.chips button.chip', { hasText: 'time: 17:00' })
  await timeChip.click()
  await timeChip.waitFor({ state: 'detached' })
  await field(form, 'time').locator('input').fill('17:00')
  assert.equal(await field(form, 'time').locator('input').inputValue(), '17:00')
  await input.click()
  await page.keyboard.press('End')
  await page.keyboard.type(' tomorrow')
  assert.equal(await field(form, 'time').locator('input').inputValue(), '17:00')
  assert.equal(await field(form, 'due').locator('input').inputValue(), dueDate)
  for (let i = 0; i < 9; i++) await page.keyboard.press('Backspace')
  assert.equal(await field(form, 'due').locator('input').inputValue(), localIsoDate(0))
  assert.equal(await field(form, 'time').locator('input').inputValue(), '17:00')
  await page.keyboard.type(' tomorrow')
  assert.equal(await field(form, 'due').locator('input').inputValue(), dueDate)
  await form.locator('button.primary', { hasText: 'Add task' }).click()
  await waitForSynced(page)
  await waitForFocus(page, '^Task$')

  await input.fill('Held repeat every day')
  const repeatChip = form.locator('.chips button.chip', { hasText: 'repeat: every day' })
  await repeatChip.click()
  await repeatChip.waitFor({ state: 'detached' })
  await field(form, 'repeat').locator('select').selectOption('every day')
  assert.equal(await field(form, 'repeat').locator('select').inputValue(), 'every day')
  await input.click()
  await page.keyboard.press('End')
  await page.keyboard.type(' tomorrow')
  assert.equal(await field(form, 'repeat').locator('select').inputValue(), 'every day')
  assert.equal(await field(form, 'due').locator('input').inputValue(), dueDate)
  for (let i = 0; i < 9; i++) await page.keyboard.press('Backspace')
  assert.equal(await field(form, 'due').locator('input').inputValue(), localIsoDate(0))
  assert.equal(await field(form, 'repeat').locator('select').inputValue(), 'every day')
  await page.keyboard.type(' tomorrow')
  assert.equal(await field(form, 'due').locator('input').inputValue(), dueDate)
  await form.locator('button.primary', { hasText: 'Add task' }).click()
  await waitForSynced(page)
  await form.locator('button', { hasText: 'Cancel' }).click()
  await form.waitFor({ state: 'detached' })

  const { state } = await server.apiState()
  const timeTask = Object.values(state.tasks).find((x) => x.title.startsWith('Held time'))
  assert.ok(timeTask)
  assert.equal(timeTask.due?.date, dueDate)
  assert.equal(timeTask.due?.time, '17:00')
  const repeatTask = Object.values(state.tasks).find((x) => x.title.startsWith('Held repeat'))
  assert.ok(repeatTask)
  assert.equal(repeatTask.due?.date, dueDate)
  assert.equal(repeatTask.due?.repeat, 'every day')
  session.assertNoErrors()
})

test('pointer and inline duplicate-name selections save the chosen parent and survive reload', async (t) => {
  const { server, session, page } = await setupApp(t, {
    extra: [
      projectCmd('p-portfolio', 'Portfolio', 4),
      projectCmd('p-beacon', 'Beacon', 5),
      projectCmd('p-portfolio-launch', 'Launch', 6, { parentId: 'p-portfolio' }),
      projectCmd('p-beacon-launch', 'Launch', 7, { parentId: 'p-beacon' }),
    ],
  })
  await gotoInbox(page)
  await page.locator('nav button', { hasText: '+ Add task' }).click()
  const form = modal(page)
  await form.waitFor({ state: 'visible' })
  const input = form.locator('input[aria-label="Task"]')

  // Pointer path: choose Beacon / Launch from the project panel.
  await input.fill('Pointer duplicate pick')
  await trigger(form, 'project').click()
  const panel = form.getByRole('dialog', { name: 'Choose project' })
  await panel.waitFor({ state: 'visible' })
  await panel.locator('input[aria-label="Search or create project"]').fill('Launch')
  const projectOptions = panel.getByRole('listbox', { name: 'Project options' })
  assert.match(await projectOptions.textContent(), /Beacon \/ Launch/)
  assert.match(await projectOptions.textContent(), /Portfolio \/ Launch/)
  await projectOptions.locator('.qa-option').filter({ hasText: 'Beacon / Launch' }).click()
  await panel.waitFor({ state: 'detached' })
  assert.match(await trigger(form, 'project').textContent(), /Launch/)
  await form.locator('button.primary', { hasText: 'Add task' }).click()
  await waitForSynced(page)
  await waitForFocus(page, '^Task$')

  // Inline path: choose Beacon / Launch from the #Launch suggestions.
  await page.keyboard.type('Inline duplicate pick #Launch')
  const suggestions = form.getByRole('listbox', { name: 'Task suggestions' })
  await suggestions.waitFor({ state: 'visible' })
  const existing = suggestions.getByRole('group', { name: 'Existing projects' })
  assert.match(await existing.textContent(), /Beacon \/ Launch/)
  assert.match(await existing.textContent(), /Portfolio \/ Launch/)
  await existing.locator('.qa-option').filter({ hasText: 'Beacon / Launch' }).click()
  await suggestions.waitFor({ state: 'detached' })
  assert.match(await trigger(form, 'project').textContent(), /Launch/)
  await page.keyboard.press('Enter')
  await waitForSynced(page)
  await form.locator('button', { hasText: 'Cancel' }).click()
  await form.waitFor({ state: 'detached' })

  const before = await server.apiState()
  for (const title of ['Pointer duplicate pick', 'Inline duplicate pick']) {
    const saved = Object.values(before.state.tasks).find((x) => x.title === title)
    assert.ok(saved, `expected ${title}`)
    assert.equal(saved.projectId, 'p-beacon-launch')
  }

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('nav[aria-label="Main"]').waitFor({ state: 'visible' })
  await waitForSynced(page)
  const after = await server.apiState()
  for (const title of ['Pointer duplicate pick', 'Inline duplicate pick']) {
    assert.equal(Object.values(after.state.tasks).find((x) => x.title === title)?.projectId, 'p-beacon-launch')
  }
  await page.locator('nav a[href="#/project/p-beacon-launch"]').click()
  await page.waitForFunction(() => location.hash === '#/project/p-beacon-launch')
  await page.locator('main h1', { hasText: 'Launch' }).waitFor({ state: 'visible' })
  await page.locator('main li.task', { hasText: 'Pointer duplicate pick' }).waitFor({ state: 'visible' })
  await page.locator('main li.task', { hasText: 'Inline duplicate pick' }).waitFor({ state: 'visible' })
  await page.locator('nav a[href="#/project/p-portfolio-launch"]').click()
  await page.waitForFunction(() => location.hash === '#/project/p-portfolio-launch')
  await page.waitForFunction(() => !document.querySelector('main li.task'))
  assert.equal(await page.locator('main li.task', { hasText: 'duplicate pick' }).count(), 0)

  session.assertNoErrors()
})

test('archived branches stay hidden from project picker, inline suggestions and parsed quick add', async (t) => {
  const { server, session, page } = await setupApp(t, {
    extra: [
      projectCmd('p-archive', 'Archive Shelf', 20, { archived: true }),
      projectCmd('p-hidden', 'Hidden', 21, { parentId: 'p-archive' }),
      projectCmd('p-visible', 'Visible', 22),
      sectionCmd('s-hidden', 'Secret Section', 'p-hidden', 1),
    ],
  })
  await gotoInbox(page)
  await page.locator('nav button', { hasText: '+ Add task' }).click()
  const form = modal(page)
  await form.waitFor({ state: 'visible' })

  // Picker panel omits archived ancestors and children.
  await trigger(form, 'project').click()
  const projectPanel = form.getByRole('dialog', { name: 'Choose project' })
  await projectPanel.waitFor({ state: 'visible' })
  const projectOptions = projectPanel.getByRole('listbox', { name: 'Project options' })
  await projectOptions.getByRole('option', { name: /Visible/ }).waitFor({ state: 'visible' })
  assert.doesNotMatch(await projectOptions.textContent(), /Archive Shelf|Hidden/)
  await page.waitForTimeout(220)
  await captureScreenshot(page, 'quick-add-archived-picker')
  await page.keyboard.press('Escape')
  await projectPanel.waitFor({ state: 'detached' })
  await waitForFocus(page, '^Project:')

  // Inline # suggestions offer creation instead of resolving the archived child.
  const input = form.locator('input[aria-label="Task"]')
  await input.fill('Inline archived leak #Hidden')
  const suggestions = form.getByRole('listbox', { name: 'Task suggestions' })
  await suggestions.waitFor({ state: 'visible' })
  assert.equal(await suggestions.getByRole('group', { name: 'Existing projects' }).count(), 0)
  assert.match(await suggestions.getByRole('group', { name: 'Create' }).textContent(), /Create project "Hidden"/)
  await page.waitForTimeout(220)
  await captureScreenshot(page, 'quick-add-archived-create')
  await page.keyboard.press('Escape')
  await suggestions.waitFor({ state: 'detached' })

  // Parsed quick add also fails over to an active project rather than filing into the hidden branch.
  await input.fill('Parsed archived leak #Hidden')
  await suggestions.waitFor({ state: 'visible' })
  await page.keyboard.press('Escape')
  await suggestions.waitFor({ state: 'detached' })
  await form.locator('button.primary', { hasText: 'Add task' }).click()
  await waitForSynced(page)
  await form.locator('button', { hasText: 'Cancel' }).click()
  await form.waitFor({ state: 'detached' })

  const { state } = await server.apiState()
  const saved = Object.values(state.tasks).find((x) => x.title === 'Parsed archived leak')
  assert.ok(saved, `expected parsed task in ${JSON.stringify(Object.values(state.tasks).map((x) => x.title))}`)
  assert.notEqual(saved.projectId, 'p-hidden')
  const visibleHidden = Object.values(state.projects).find((p) => p.name === 'Hidden' && !p.archived && !p.parentId)
  assert.ok(visibleHidden, 'expected a new top-level active project')
  assert.equal(saved.projectId, visibleHidden.id)
  session.assertNoErrors()
})

test('compact composer fits narrow layouts, captures inline state and respects reduced motion', async (t) => {
  const { session, page } = await setupApp(t)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.keyboard.press('q')
  const form = modal(page)
  await form.waitFor({ state: 'visible' })
  await form.locator('input[aria-label="Task"]').fill('Narrow layout check tomorrow 9am p1 #Fieldwork @phone')
  await form.locator('input[aria-label="Description"]').fill('Synthetic narrow note')
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(overflow <= 1, `page overflows narrow viewport by ${overflow}px`)
  const formOverflow = await form.evaluate((el) => el.scrollWidth - el.clientWidth)
  assert.ok(formOverflow <= 1, `composer overflows its box by ${formOverflow}px`)
  await page.waitForTimeout(220)
  await captureScreenshot(page, 'quick-add-modal-narrow')

  const dialogAnimation = await page.locator('dialog[open]').evaluate((el) => getComputedStyle(el).animationName)
  assert.notEqual(dialogAnimation, 'none')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const reducedAnimation = await page.locator('dialog[open]').evaluate((el) => getComputedStyle(el).animationName)
  assert.equal(reducedAnimation, 'none')
  const reducedTransition = await form.locator('button.qa-trigger').first().evaluate((el) => getComputedStyle(el).transitionDuration)
  assert.match(reducedTransition, /^0s/)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.keyboard.press('Escape')
  await form.waitFor({ state: 'detached' })

  await page.setViewportSize({ width: 1280, height: 800 })
  await gotoInbox(page)
  await page.locator('main button.add-here', { hasText: '+ Add task' }).click()
  const inline = inlineForm(page)
  await inline.waitFor({ state: 'visible' })
  await inline.locator('input[aria-label="Task"]').fill('Inline compact check today p2 #Fieldwork /Prep @phone')
  await inline.locator('input[aria-label="Description"]').fill('Synthetic inline note')
  await page.waitForTimeout(220)
  await captureScreenshot(page, 'quick-add-inline-compact')
  await inline.locator('button', { hasText: 'Cancel' }).click()
  await inline.waitFor({ state: 'detached' })
  session.assertNoErrors()
})
