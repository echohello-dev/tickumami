import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import {
  captureScreenshot,
  launchBrowser,
  localIsoDate,
  openApp,
  quickAddViaModal,
  startServer,
  submitAskDialog,
  waitForSynced,
} from './helpers.mjs'

let browser

before(async () => {
  browser = await launchBrowser()
})

after(async () => {
  await browser?.close()
})

test('natural-language quick add parses metadata, allows dismissing chips, and saves tasks', async () => {
  const server = await startServer()
  const session = await openApp(browser, server.url)
  const { page } = session
  try {
    await page.locator('nav button', { hasText: '+ Add task' }).click()
    const form = page.locator('dialog[open] form.quick-add')
    await form.waitFor({ state: 'visible' })

    await form.locator('input[aria-label="Task"]').fill('Draft launch brief today 9:30am #Work @deepwork p1 for 45m')
    await form.locator('input[aria-label="Description"]').fill('Include Q4 milestones')

    const chips = await form.locator('.chips .chip').allTextContents()
    assert.ok(chips.some((c) => c.includes('project: #Work')), `expected project chip in ${JSON.stringify(chips)}`)
    assert.ok(chips.some((c) => c.includes('label: @deepwork')), `expected label chip in ${JSON.stringify(chips)}`)
    assert.ok(chips.some((c) => c.includes('priority: p1')), `expected priority chip in ${JSON.stringify(chips)}`)
    assert.ok(chips.some((c) => c.includes('duration: for 45m')), `expected duration chip in ${JSON.stringify(chips)}`)
    assert.ok(chips.some((c) => c.includes('date: today')), `expected date chip in ${JSON.stringify(chips)}`)
    assert.ok(chips.some((c) => c.includes('time: 9:30am')), `expected time chip in ${JSON.stringify(chips)}`)

    await form.locator('button.primary', { hasText: 'Add task' }).click()

    // Dismissing a recognised chip keeps that token in the literal task title.
    await form.locator('input[aria-label="Task"]').fill('Review p2 report today')
    const p2Chip = form.locator('.chips button.chip', { hasText: 'priority: p2' })
    await p2Chip.waitFor({ state: 'visible' })
    await p2Chip.click()
    assert.equal(await p2Chip.count(), 0)
    await form.locator('button.primary', { hasText: 'Add task' }).click()

    await form.locator('button', { hasText: 'Cancel' }).click()
    await form.waitFor({ state: 'detached' })
    await waitForSynced(page)

    const launchRow = page.locator('main li.task', { hasText: 'Draft launch brief' })
    await launchRow.waitFor({ state: 'visible' })
    assert.equal(await launchRow.locator('.check.p1').count(), 1)
    const launchText = await launchRow.textContent()
    assert.match(launchText, /Include Q4 milestones/)
    assert.match(launchText, /09:30/)
    assert.match(launchText, /45m/)
    assert.match(launchText, /@deepwork/)
    assert.match(launchText, /Work/)

    const literalRow = page.locator('main li.task', { hasText: 'Review p2 report' })
    await literalRow.waitFor({ state: 'visible' })
    assert.equal(await literalRow.locator('.check.p4').count(), 1)

    await page.locator('nav a', { hasText: 'Work' }).waitFor({ state: 'visible' })

    const { state } = await server.apiState()
    const savedLaunch = Object.values(state.tasks).find((t) => t.title === 'Draft launch brief')
    const savedLiteral = Object.values(state.tasks).find((t) => t.title === 'Review p2 report')
    assert.ok(savedLaunch)
    assert.equal(savedLaunch.priority, 1)
    assert.equal(savedLaunch.duration, 45)
    assert.equal(savedLaunch.due?.date, localIsoDate(0))
    assert.equal(savedLaunch.due?.time, '09:30')
    assert.deepEqual(savedLaunch.labels, ['deepwork'])
    assert.ok(savedLiteral)
    assert.equal(savedLiteral.priority, 4)

    session.assertNoErrors()
  } finally {
    await session.close()
    await server.close()
  }
})

test('Inbox, Today, and Upcoming views route tasks by date and handle overdue and calendar toggle', async () => {
  const server = await startServer()
  const session = await openApp(browser, server.url)
  const { page } = session
  try {
    // Seed tasks across Inbox (no date), Overdue (yesterday), Today, and Tomorrow.
    await page.locator('nav a', { hasText: 'Inbox' }).click()
    await page.locator('main h1', { hasText: 'Inbox' }).waitFor({ state: 'visible' })
    await page.locator('main button.add-here', { hasText: '+ Add task' }).click()
    const inlineForm = page.locator('main form.quick-add')
    await inlineForm.locator('input[aria-label="Task"]').fill('Organise pantry shelves @home')
    await inlineForm.locator('button.primary', { hasText: 'Add task' }).click()
    await inlineForm.locator('button', { hasText: 'Cancel' }).click()
    await waitForSynced(page)

    await quickAddViaModal(page, 'Submit expense claim yesterday p1 #Finance @urgent')
    await quickAddViaModal(page, 'Prepare team standup notes today 10:00am p2 #Work @team')
    await quickAddViaModal(page, 'Book dental checkup tomorrow 2pm p3 #Personal @health')

    // Inbox contains the undated task and excludes tasks filed into named projects.
    await page.locator('main li.task', { hasText: 'Organise pantry shelves' }).waitFor({ state: 'visible' })
    assert.equal(await page.locator('main li.task', { hasText: 'Prepare team standup notes' }).count(), 0)

    // Today shows Overdue section and Today's task, excluding Inbox and Tomorrow tasks.
    await page.locator('nav a', { hasText: 'Today' }).click()
    await page.locator('main h1', { hasText: 'Today' }).waitFor({ state: 'visible' })
    await page.locator('main h2.overdue', { hasText: 'Overdue' }).waitFor({ state: 'visible' })
    await page.locator('main li.task', { hasText: 'Submit expense claim' }).waitFor({ state: 'visible' })
    await page.locator('main li.task', { hasText: 'Prepare team standup notes' }).waitFor({ state: 'visible' })
    assert.equal(await page.locator('main li.task', { hasText: 'Organise pantry shelves' }).count(), 0)
    assert.equal(await page.locator('main li.task', { hasText: 'Book dental checkup' }).count(), 0)
    assert.match(await page.locator('main .view-header').textContent(), /2 tasks/)

    await captureScreenshot(page, 'today')

    // Reschedule overdue tasks to today clears the Overdue section.
    await page.locator('main button', { hasText: 'Reschedule all to today' }).click()
    await waitForSynced(page)
    assert.equal(await page.locator('main h2.overdue').count(), 0)
    await page.locator('main li.task', { hasText: 'Submit expense claim' }).waitFor({ state: 'visible' })

    // Upcoming displays Today and Tomorrow buckets, and toggles to Calendar grid.
    await page.locator('nav a', { hasText: 'Upcoming' }).click()
    await page.locator('main h1', { hasText: 'Upcoming' }).waitFor({ state: 'visible' })
    const tomorrowSection = page.locator('main section', { has: page.locator('h3', { hasText: 'Tomorrow' }) })
    await tomorrowSection.locator('li.task', { hasText: 'Book dental checkup' }).waitFor({ state: 'visible' })
    const todaySection = page.locator('main section', { has: page.locator('h3', { hasText: 'Today' }) })
    await todaySection.locator('li.task', { hasText: 'Prepare team standup notes' }).waitFor({ state: 'visible' })

    await page.locator('main .view-header button', { hasText: 'Calendar' }).click()
    await page.locator('main .calendar .grid .day.is-today').waitFor({ state: 'visible' })
    await page.locator('main .calendar button.event', { hasText: 'Book dental checkup' }).waitFor({ state: 'visible' })
    await page.locator('main .view-header button', { hasText: 'List' }).click()
    await tomorrowSection.locator('li.task', { hasText: 'Book dental checkup' }).waitFor({ state: 'visible' })

    session.assertNoErrors()
  } finally {
    await session.close()
    await server.close()
  }
})

test('projects and sections support creating, adding sectioned tasks, notes, and collapsing', async () => {
  const server = await startServer()
  const session = await openApp(browser, server.url)
  const { page } = session
  try {
    await page.locator('nav button[aria-label="Add project"]').click()
    await submitAskDialog(page, 'Product Roadmap')
    await page.locator('main h1', { hasText: 'Product Roadmap' }).waitFor({ state: 'visible' })
    await waitForSynced(page)

    const notes = page.locator('main textarea[aria-label="Project notes"]')
    await notes.fill('Key milestones for the upcoming release')
    await notes.blur()
    await waitForSynced(page)

    await page.locator('main button', { hasText: '+ Add section' }).click()
    await submitAskDialog(page, 'Planning')
    await page.locator('main header.section h2', { hasText: 'Planning' }).waitFor({ state: 'visible' })

    await page.locator('main button', { hasText: '+ Add section' }).click()
    await submitAskDialog(page, 'In Progress')
    await page.locator('main header.section h2', { hasText: 'In Progress' }).waitFor({ state: 'visible' })
    await waitForSynced(page)

    // Add a task directly under the Planning section.
    const planningSection = page.locator('main > section', { has: page.locator('header.section h2', { hasText: 'Planning' }) })
    await planningSection.locator('button.add-here').click()
    await planningSection.locator('form.quick-add input[aria-label="Task"]').fill('Write API design doc tomorrow p1 @docs')
    await planningSection.locator('form.quick-add button.primary').click()
    await planningSection.locator('form.quick-add button', { hasText: 'Cancel' }).click()

    // Add a task directly under the In Progress section.
    const inProgressSection = page.locator('main > section', { has: page.locator('header.section h2', { hasText: 'In Progress' }) })
    await inProgressSection.locator('button.add-here').click()
    await inProgressSection.locator('form.quick-add input[aria-label="Task"]').fill('Implement keyboard shortcuts today p2 @frontend')
    await inProgressSection.locator('form.quick-add button.primary').click()
    await inProgressSection.locator('form.quick-add button', { hasText: 'Cancel' }).click()
    await waitForSynced(page)

    await planningSection.locator('li.task', { hasText: 'Write API design doc' }).waitFor({ state: 'visible' })
    await inProgressSection.locator('li.task', { hasText: 'Implement keyboard shortcuts' }).waitFor({ state: 'visible' })

    // Collapse and expand the Planning section.
    await planningSection.locator('header.section button[aria-label="Collapse section"]').click()
    await waitForSynced(page)
    assert.equal(await planningSection.locator('li.task', { hasText: 'Write API design doc' }).count(), 0)

    await planningSection.locator('header.section button[aria-label="Collapse section"]').click()
    await waitForSynced(page)
    await planningSection.locator('li.task', { hasText: 'Write API design doc' }).waitFor({ state: 'visible' })

    session.assertNoErrors()
  } finally {
    await session.close()
    await server.close()
  }
})

test('board, calendar, and table view switching renders layouts, supports column/sort controls, and persists layout', async () => {
  const server = await startServer()
  const session = await openApp(browser, server.url)
  const { page } = session
  try {
    await page.locator('nav button[aria-label="Add project"]').click()
    await submitAskDialog(page, 'Launch Plan')
    await page.locator('main h1', { hasText: 'Launch Plan' }).waitFor({ state: 'visible' })

    await page.locator('main button', { hasText: '+ Add section' }).click()
    await submitAskDialog(page, 'Backlog')
    await page.locator('main button', { hasText: '+ Add section' }).click()
    await submitAskDialog(page, 'Active')
    await waitForSynced(page)

    // Unsectioned task
    await page.locator('main > button.add-here', { hasText: '+ Add task' }).click()
    await page.locator('main > form.quick-add input[aria-label="Task"]').fill('Confirm release checklist today p3 @ops')
    await page.locator('main > form.quick-add button.primary').click()
    await page.locator('main > form.quick-add button', { hasText: 'Cancel' }).click()

    // Backlog section task
    const backlogSec = page.locator('main > section', { has: page.locator('header.section h2', { hasText: 'Backlog' }) })
    await backlogSec.locator('button.add-here').click()
    await backlogSec.locator('form.quick-add input[aria-label="Task"]').fill('Draft release notes tomorrow p2 @docs')
    await backlogSec.locator('form.quick-add button.primary').click()
    await backlogSec.locator('form.quick-add button', { hasText: 'Cancel' }).click()

    // Active section task
    const activeSec = page.locator('main > section', { has: page.locator('header.section h2', { hasText: 'Active' }) })
    await activeSec.locator('button.add-here').click()
    await activeSec.locator('form.quick-add input[aria-label="Task"]').fill('Verify browser E2E suite today 11am p1 @qa')
    await activeSec.locator('form.quick-add button.primary').click()
    await activeSec.locator('form.quick-add button', { hasText: 'Cancel' }).click()
    await waitForSynced(page)

    const layoutSelect = page.locator('main select[aria-label="Layout"]')

    // Switch to Board view.
    await layoutSelect.selectOption('board')
    await waitForSynced(page)
    const noSectionCol = page.locator('main .board section.column', { has: page.locator('h2', { hasText: 'No section' }) })
    const backlogCol = page.locator('main .board section.column', { has: page.locator('h2', { hasText: 'Backlog' }) })
    const activeCol = page.locator('main .board section.column', { has: page.locator('h2', { hasText: 'Active' }) })
    await noSectionCol.locator('article.card', { hasText: 'Confirm release checklist' }).waitFor({ state: 'visible' })
    await backlogCol.locator('article.card', { hasText: 'Draft release notes' }).waitFor({ state: 'visible' })
    await activeCol.locator('article.card', { hasText: 'Verify browser E2E suite' }).waitFor({ state: 'visible' })
    await captureScreenshot(page, 'board')

    // Switch to Calendar view.
    await layoutSelect.selectOption('calendar')
    await waitForSynced(page)
    await page.locator('main .calendar .grid .day.is-today').waitFor({ state: 'visible' })
    assert.equal(await page.locator('main .calendar .grid .day').count(), 42)
    await page.locator('main .calendar button.event', { hasText: 'Verify browser E2E suite' }).waitFor({ state: 'visible' })
    await page.locator('main .calendar button.event', { hasText: 'Draft release notes' }).waitFor({ state: 'visible' })
    await captureScreenshot(page, 'calendar')

    const initialMonth = await page.locator('main .calendar h2').textContent()
    await page.locator('main .calendar button[aria-label="Next month"]').click()
    const nextMonth = await page.locator('main .calendar h2').textContent()
    assert.notEqual(nextMonth, initialMonth)
    await page.locator('main .calendar button', { hasText: 'Today' }).click()
    assert.equal(await page.locator('main .calendar h2').textContent(), initialMonth)

    // Switch to Table view, toggle a column, and sort by priority.
    await layoutSelect.selectOption('table')
    await waitForSynced(page)
    const table = page.locator('main .table-wrap table')
    await table.waitFor({ state: 'visible' })

    await page.locator('main .table-wrap button[aria-label="Columns"]').click()
    await page.locator('span[role="menu"] button[role="menuitem"]', { hasText: 'project' }).click()
    await table.locator('thead th', { hasText: 'project' }).waitFor({ state: 'visible' })
    assert.match(await table.locator('tbody').textContent(), /Launch Plan/)

    await table.locator('thead th button', { hasText: 'priority' }).click()
    const orderedRows = await table.locator('tbody tr').allTextContents()
    assert.equal(orderedRows.length, 3)
    assert.match(orderedRows[0], /Verify browser E2E suite/)
    assert.match(orderedRows[1], /Draft release notes/)
    assert.match(orderedRows[2], /Confirm release checklist/)
    await captureScreenshot(page, 'table')

    // Reload verifies layout selection is saved per project.
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('main .table-wrap table').waitFor({ state: 'visible' })
    assert.equal(await page.locator('main select[aria-label="Layout"]').inputValue(), 'table')

    session.assertNoErrors()
  } finally {
    await session.close()
    await server.close()
  }
})

test('search command menu and saved filters locate matching tasks, projects, and labels', async () => {
  const server = await startServer()
  const session = await openApp(browser, server.url)
  const { page } = session
  try {
    await quickAddViaModal(page, 'Audit accessibility contrast today p1 #Design @a11y')
    await quickAddViaModal(page, 'Refine colour tokens tomorrow p2 #Design @tokens')
    await quickAddViaModal(page, 'Renew domain registration today p3 #Admin @ops')

    // Open search via sidebar button and jump straight to a task detail modal.
    await page.locator('nav button', { hasText: 'Search' }).click()
    const searchDialog = page.locator('dialog[open]')
    await searchDialog.locator('input[aria-label="Search"]').fill('accessibility')
    await searchDialog.locator('.results button', { hasText: 'Audit accessibility contrast' }).click()

    const titleInput = page.locator('dialog[open] input[aria-label="Title"]')
    await titleInput.waitFor({ state: 'visible' })
    assert.equal(await titleInput.inputValue(), 'Audit accessibility contrast')
    await page.locator('dialog[open] button[aria-label="Close"]').click()
    await titleInput.waitFor({ state: 'detached' })

    // Open search with "/" keyboard shortcut and navigate to a project.
    await page.keyboard.press('/')
    await page.locator('dialog[open] input[aria-label="Search"]').fill('Design')
    await page.locator('dialog[open] .results button', { hasText: 'Project: Design' }).click()
    await page.locator('main h1', { hasText: 'Design' }).waitFor({ state: 'visible' })

    // Create a custom saved filter in Filters & labels and verify its results.
    await page.locator('nav a', { hasText: 'Filters & labels' }).click()
    await page.locator('main h1', { hasText: 'Filters & labels' }).waitFor({ state: 'visible' })

    await page.locator('main button', { hasText: '+ Filter' }).click()
    await submitAskDialog(page, 'Urgent Design', 'Filter name')
    await submitAskDialog(page, '#Design & (p1 | today)', 'Query.')
    await waitForSynced(page)

    await page.locator('main button', { hasText: 'Urgent Design' }).click()
    await page.locator('main h1', { hasText: 'Urgent Design' }).waitFor({ state: 'visible' })
    await page.locator('main li.task', { hasText: 'Audit accessibility contrast' }).waitFor({ state: 'visible' })
    assert.equal(await page.locator('main li.task', { hasText: 'Refine colour tokens' }).count(), 0)
    assert.equal(await page.locator('main li.task', { hasText: 'Renew domain registration' }).count(), 0)

    // Filter view supports switching to Table layout too.
    await page.locator('main select[aria-label="Layout"]').selectOption('table')
    await page.locator('main .table-wrap tbody tr', { hasText: 'Audit accessibility contrast' }).waitFor({ state: 'visible' })

    // Label view shows only tasks carrying that label.
    await page.locator('nav a', { hasText: 'Filters & labels' }).click()
    await page.locator('main button', { hasText: 'tokens' }).click()
    await page.locator('main h1', { hasText: '@tokens' }).waitFor({ state: 'visible' })
    await page.locator('main li.task', { hasText: 'Refine colour tokens' }).waitFor({ state: 'visible' })
    assert.equal(await page.locator('main li.task', { hasText: 'Audit accessibility contrast' }).count(), 0)

    session.assertNoErrors()
  } finally {
    await session.close()
    await server.close()
  }
})

test('completing normal and repeating tasks advances repeats, shows completed items, and supports undo', async () => {
  const server = await startServer()
  const session = await openApp(browser, server.url)
  const { page } = session
  try {
    await quickAddViaModal(page, 'Mail signed lease today p2')
    await quickAddViaModal(page, 'Water houseplants today every day')

    const leaseRow = page.locator('main li.task', { hasText: 'Mail signed lease' })
    const repeatRow = page.locator('main li.task', { hasText: 'Water houseplants' })
    await leaseRow.waitFor({ state: 'visible' })
    await repeatRow.waitFor({ state: 'visible' })
    assert.match(await repeatRow.textContent(), /↻/)

    // Complete normal task, then undo via toast button.
    await leaseRow.locator('button[role="checkbox"]').click()
    await leaseRow.waitFor({ state: 'detached' })
    const toast = page.locator('.toast[role="status"]')
    await toast.waitFor({ state: 'visible' })
    assert.match(await toast.textContent(), /Task completed/)

    await toast.locator('button', { hasText: 'Undo' }).click()
    await leaseRow.waitFor({ state: 'visible' })
    await waitForSynced(page)

    // Complete normal task again and verify it appears when "completed" is toggled on.
    await leaseRow.locator('button[role="checkbox"]').click()
    await leaseRow.waitFor({ state: 'detached' })
    await waitForSynced(page)

    await page.locator('main label', { hasText: 'completed' }).locator('input[type="checkbox"]').check()
    const doneRow = page.locator('main li.task.done', { hasText: 'Mail signed lease' })
    await doneRow.waitFor({ state: 'visible' })
    assert.equal(await doneRow.locator('button[role="checkbox"]').getAttribute('aria-checked'), 'true')

    // Complete repeating task: advances due date to tomorrow instead of marking completedAt.
    await repeatRow.locator('button[role="checkbox"]').click()
    await repeatRow.waitFor({ state: 'detached' })
    await waitForSynced(page)

    const afterRepeatComplete = await server.apiState()
    const repeatedTask = Object.values(afterRepeatComplete.state.tasks).find((t) => t.title === 'Water houseplants')
    assert.ok(repeatedTask)
    assert.equal(repeatedTask.completedAt, null)
    assert.equal(repeatedTask.due?.date, localIsoDate(1))

    // Verify the advanced repeating task appears under Tomorrow in Upcoming.
    await page.locator('nav a', { hasText: 'Upcoming' }).click()
    const tomorrowSection = page.locator('main section', { has: page.locator('h3', { hasText: 'Tomorrow' }) })
    await tomorrowSection.locator('li.task', { hasText: 'Water houseplants' }).waitFor({ state: 'visible' })

    // Undo repeating completion (via keyboard shortcut) restores it back to Today.
    await page.locator('nav a', { hasText: 'Today' }).click()
    await page.locator('main h1', { hasText: 'Today' }).waitFor({ state: 'visible' })
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    await page.locator('main li.task', { hasText: 'Water houseplants' }).waitFor({ state: 'visible' })
    await waitForSynced(page)

    const afterRepeatUndo = await server.apiState()
    const restoredTask = Object.values(afterRepeatUndo.state.tasks).find((t) => t.title === 'Water houseplants')
    assert.equal(restoredTask?.due?.date, localIsoDate(0))

    session.assertNoErrors()
  } finally {
    await session.close()
    await server.close()
  }
})

test('reload, fresh browser context, and server restart persist data in TICKUMAMI_DATA SQLite', async () => {
  const server1 = await startServer({ keepDataDir: true })
  const dataDir = server1.dataDir
  let server2 = null
  const session1 = await openApp(browser, server1.url)
  try {
    const { page } = session1
    await page.locator('nav button[aria-label="Add project"]').click()
    await submitAskDialog(page, 'Home Maintenance')
    await page.locator('main h1', { hasText: 'Home Maintenance' }).waitFor({ state: 'visible' })

    await page.locator('main button', { hasText: '+ Add section' }).click()
    await submitAskDialog(page, 'Seasonal')
    const seasonal = page.locator('main > section', { has: page.locator('header.section h2', { hasText: 'Seasonal' }) })
    await seasonal.locator('button.add-here').click()
    await seasonal.locator('form.quick-add input[aria-label="Task"]').fill('Clean roof gutters today p1 @exterior')
    await seasonal.locator('form.quick-add button.primary').click()
    await seasonal.locator('form.quick-add button', { hasText: 'Cancel' }).click()

    await page.locator('main select[aria-label="Layout"]').selectOption('board')
    await waitForSynced(page)

    // Same-session browser reload retains board view and task.
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('main .board section.column', { has: page.locator('h2', { hasText: 'Seasonal' }) })
      .locator('article.card', { hasText: 'Clean roof gutters' })
      .waitFor({ state: 'visible' })
    session1.assertNoErrors()
    await session1.close()

    // Restart server on a new ephemeral port using the same TICKUMAMI_DATA SQLite directory,
    // and open a fresh browser context with empty localStorage to prove server-side persistence.
    await server1.close({ removeData: false })
    server2 = await startServer({ dataDir, keepDataDir: false })

    const session2 = await openApp(browser, server2.url)
    try {
      const page2 = session2.page
      await page2.locator('main li.task', { hasText: 'Clean roof gutters' }).waitFor({ state: 'visible' })
      await page2.locator('nav a', { hasText: 'Home Maintenance' }).click()
      await page2.locator('main .board section.column', { has: page2.locator('h2', { hasText: 'Seasonal' }) })
        .locator('article.card', { hasText: 'Clean roof gutters' })
        .waitFor({ state: 'visible' })
      assert.equal(await page2.locator('main select[aria-label="Layout"]').inputValue(), 'board')
      session2.assertNoErrors()
    } finally {
      await session2.close()
    }
  } finally {
    await session1.close().catch(() => {})
    await server1.close({ removeData: !server2 }).catch(() => {})
    if (server2) await server2.close({ removeData: true })
  }
})
