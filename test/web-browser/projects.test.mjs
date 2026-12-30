import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { captureScreenshot, launchBrowser, openApp, startServer, submitAskDialog, waitForSynced } from './support.mjs'

let browser

before(async () => {
  browser = await launchBrowser()
})

after(async () => {
  await browser?.close()
})

async function setupApp(t) {
  const server = await startServer()
  let session = null
  t.after(async () => {
    await session?.close().catch(() => {})
    await server.close()
  })
  session = await openApp(browser, server.url)
  return { server, session, page: session.page }
}

const getState = async (server) => (await server.apiState()).state
const topProject = (state, name) => Object.values(state.projects).find((p) => p.name === name && p.parentId === null)
const childProject = (state, name, parentId) => Object.values(state.projects).find((p) => p.name === name && p.parentId === parentId)

async function openProjectAction(page, label) {
  await page.locator('main button[aria-label="Project actions"]').click()
  const item = page.locator('.menu-list button[role="menuitem"]', { hasText: label }).first()
  await item.waitFor({ state: 'visible' })
  await item.click()
}

async function goProject(page, id, title) {
  await page.evaluate((projectId) => {
    location.hash = `#/project/${projectId}`
  }, id)
  await page.locator('main h1', { hasText: title }).waitFor({ state: 'visible' })
}

async function createTopLevel(page, name) {
  await page.locator('nav button[aria-label="Add project"]').click()
  const dialog = page.locator('dialog[open]').filter({ has: page.locator('h2', { hasText: 'New project' }) })
  await dialog.locator('input[name="project-name"]').fill(name)
  await dialog.locator('button[type="submit"]', { hasText: 'Create project' }).click()
  await dialog.waitFor({ state: 'detached' })
  await waitForSynced(page)
  await page.locator('main h1', { hasText: name }).waitFor({ state: 'visible' })
}

async function createSubproject(page, parentId, parentName, name) {
  await goProject(page, parentId, parentName)
  await openProjectAction(page, 'Add sub-project')
  const dialog = page.locator('dialog[open]').filter({ has: page.locator('h2', { hasText: 'New project' }) })
  await dialog.waitFor({ state: 'visible' })
  assert.match(await dialog.locator('.project-dialog-path').textContent(), /Inside /)
  await dialog.locator('input[name="project-name"]').fill(name)
  await dialog.locator('button[type="submit"]', { hasText: 'Create project' }).click()
  await dialog.waitFor({ state: 'detached' })
  await waitForSynced(page)
  await page.locator('main h1', { hasText: name }).waitFor({ state: 'visible' })
}

async function addTaskInline(page, text) {
  await page.locator('main button.add-here', { hasText: '+ Add task' }).first().click()
  const form = page.locator('main form.quick-add')
  await form.locator('input[aria-label="Task"]').fill(text)
  await form.locator('button.primary', { hasText: 'Add task' }).click()
  await form.locator('button', { hasText: 'Cancel' }).click()
  await form.waitFor({ state: 'detached' })
  await waitForSynced(page)
}

async function addSection(page, name) {
  await page.locator('main button.add-here', { hasText: '+ Add section' }).click()
  await submitAskDialog(page, name, 'Section name')
  await waitForSynced(page)
  await page.locator('main section h2', { hasText: name }).waitFor({ state: 'visible' })
}

async function openSearch(page, query) {
  await page.locator('nav button', { hasText: 'Search' }).click()
  const dialog = page.locator('dialog[open]')
  await dialog.locator('input[aria-label="Search"]').fill(query)
  return dialog
}

async function closeSearch(page) {
  await page.keyboard.press('Escape')
  await page.locator('dialog[open]').waitFor({ state: 'detached' })
}

async function navTree(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('nav[aria-label="Main"] .nav-row')].map((row) => ({
      href: row.querySelector('a')?.getAttribute('href') ?? '',
      text: row.querySelector('a span')?.textContent ?? '',
      pad: Number.parseFloat(row.style.paddingLeft || '0'),
    })),
  )
}

test('duplicate project names, path-aware search and destination picker, create, rename, cycle rejection and moves refresh without reload', async (t) => {
  const { server, session, page } = await setupApp(t)

  await createTopLevel(page, 'Work')
  await createTopLevel(page, 'Personal')
  let state = await getState(server)
  const work = topProject(state, 'Work')
  const personal = topProject(state, 'Personal')
  assert.ok(work && personal)

  await createSubproject(page, work.id, 'Work', 'Website')
  state = await getState(server)
  const workWebsite = childProject(state, 'Website', work.id)
  assert.ok(workWebsite)

  await openProjectAction(page, 'Add to favourites')
  await waitForSynced(page)
  await addTaskInline(page, 'Ship synthetic launch')
  await addSection(page, 'Launch')
  await createSubproject(page, workWebsite.id, 'Website', 'API')
  await createSubproject(page, personal.id, 'Personal', 'Website')

  await createTopLevel(page, 'Scratch')
  await openProjectAction(page, 'Rename')
  const renameDialog = page.locator('dialog[open]').filter({ has: page.locator('h2', { hasText: 'Rename project' }) })
  await renameDialog.locator('input[name="project-name"]').fill('Notes')
  await renameDialog.locator('button[type="submit"]', { hasText: 'Save name' }).click()
  await renameDialog.waitFor({ state: 'detached' })
  await waitForSynced(page)
  await page.locator('main h1', { hasText: 'Notes' }).waitFor({ state: 'visible' })

  state = await getState(server)
  const personalWebsite = childProject(state, 'Website', personal.id)
  const api = childProject(state, 'API', workWebsite.id)
  const notes = topProject(state, 'Notes')
  assert.ok(personalWebsite && api && notes)
  assert.equal(Object.values(state.projects).filter((p) => p.name === 'Website').length, 2)
  assert.equal(notes.name, 'Notes')

  await goProject(page, workWebsite.id, 'Website')
  const beforeMove = await navTree(page)
  assert.equal(beforeMove.find((row) => row.href === `#/project/${workWebsite.id}`)?.pad, 14)
  assert.equal(beforeMove.find((row) => row.href === `#/project/${api.id}`)?.pad, 28)
  assert.equal(beforeMove.find((row) => row.href === `#/project/${personalWebsite.id}`)?.pad, 14)
  await page.locator('nav a', { hasText: '★ Website · Work' }).waitFor({ state: 'visible' })
  await captureScreenshot(page, 'project-tree-before')

  const search = await openSearch(page, 'Website')
  assert.equal(await search.locator('ul.results button', { hasText: 'Project: Website — Work' }).count(), 1)
  assert.equal(await search.locator('ul.results button', { hasText: 'Project: Website — Personal' }).count(), 1)
  await captureScreenshot(page, 'project-search-paths')
  await closeSearch(page)

  // The server and shared reducer reject a move into a descendant even when sent directly.
  const cycle = await fetch(`${server.url}/api/commands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      commands: [{ cid: 'browser-cycle-rejected', at: new Date().toISOString(), type: 'update', kind: 'projects', id: work.id, value: { parentId: api.id } }],
    }),
  })
  assert.equal(cycle.status, 200)
  state = await getState(server)
  assert.equal(state.projects[work.id].parentId, null)
  assert.equal(state.projects[api.id].parentId, workWebsite.id)

  await openProjectAction(page, 'Move project…')
  const moveDialog = page.locator('dialog[open]').filter({ has: page.locator('h2', { hasText: 'Move project' }) })
  await moveDialog.waitFor({ state: 'visible' })
  assert.equal(await moveDialog.locator(`.project-choice[data-project-id="${workWebsite.id}"] input`).isDisabled(), true)
  assert.match(await moveDialog.locator(`.project-choice[data-project-id="${workWebsite.id}"] .project-choice-reason`).textContent(), /itself/)
  assert.equal(await moveDialog.locator(`.project-choice[data-project-id="${api.id}"] input`).isDisabled(), true)
  assert.match(await moveDialog.locator(`.project-choice[data-project-id="${api.id}"] .project-choice-reason`).textContent(), /sub-projects/)
  assert.equal(await moveDialog.locator(`.project-choice[data-project-id="${work.id}"] .project-choice-path`).textContent(), 'Top level')
  assert.equal(await moveDialog.locator(`.project-choice[data-project-id="${personalWebsite.id}"] .project-choice-path`).textContent(), 'Personal')
  assert.equal(await moveDialog.locator('.project-choice-name').filter({ hasText: /^Website$/ }).count(), 2)
  await captureScreenshot(page, 'destination-picker')

  await moveDialog.locator(`.project-choice[data-project-id="${personal.id}"] input`).check()
  assert.match(await moveDialog.locator('.project-destination-preview').textContent(), /Personal \/ Website/)
  await page.evaluate(() => {
    window.__tkNoReload = 'alive'
  })
  await moveDialog.locator('button[type="submit"]', { hasText: 'Move project' }).click()
  await moveDialog.waitFor({ state: 'detached' })
  await waitForSynced(page)
  assert.equal(await page.evaluate(() => window.__tkNoReload), 'alive')

  const crumb = page.locator('main .project-breadcrumb')
  assert.equal(await crumb.locator('a', { hasText: 'Personal' }).count(), 1)
  assert.equal(await crumb.locator('a', { hasText: 'Work' }).count(), 0)
  await page.locator('main section h2', { hasText: 'Launch' }).waitFor({ state: 'visible' })
  await page.locator('main li.task', { hasText: 'Ship synthetic launch' }).waitFor({ state: 'visible' })

  const afterMove = await navTree(page)
  const indexOf = (id) => afterMove.findIndex((row) => row.href === `#/project/${id}`)
  assert.equal(afterMove.find((row) => row.href === `#/project/${workWebsite.id}`)?.pad, 14)
  assert.equal(afterMove.find((row) => row.href === `#/project/${api.id}`)?.pad, 28)
  assert.ok(indexOf(personal.id) < indexOf(workWebsite.id))
  assert.ok(indexOf(workWebsite.id) < indexOf(api.id))
  assert.equal((await page.locator(`nav .nav-row a[href="#/project/${workWebsite.id}"] small`).textContent()).trim(), '1')
  assert.equal(await page.locator('nav a', { hasText: '★ Website · Personal' }).count(), 1)
  assert.equal(await page.locator('nav a', { hasText: '★ Website · Work' }).count(), 0)
  await captureScreenshot(page, 'project-tree-after')

  state = await getState(server)
  const section = Object.values(state.sections).find((s) => s.name === 'Launch')
  const task = Object.values(state.tasks).find((x) => x.title === 'Ship synthetic launch')
  assert.ok(section && task)
  assert.equal(state.projects[workWebsite.id].parentId, personal.id)
  assert.equal(state.projects[workWebsite.id].favorite, true)
  assert.equal(state.projects[api.id].parentId, workWebsite.id)
  assert.equal(section.projectId, workWebsite.id)
  assert.equal(task.projectId, workWebsite.id)
  assert.equal(task.sectionId, null)

  await openProjectAction(page, 'Move project…')
  const topDialog = page.locator('dialog[open]').filter({ has: page.locator('h2', { hasText: 'Move project' }) })
  await topDialog.locator('.project-choice input[value=""]').check()
  assert.match(await topDialog.locator('.project-destination-preview').textContent(), /New path: Website/)
  await topDialog.locator('button[type="submit"]', { hasText: 'Move project' }).click()
  await topDialog.waitFor({ state: 'detached' })
  await waitForSynced(page)
  assert.equal(await page.evaluate(() => window.__tkNoReload), 'alive')
  assert.equal(await page.locator('main .project-breadcrumb').count(), 0)
  assert.equal(await page.locator('nav a', { hasText: '★ Website' }).count(), 1)
  assert.equal((await page.locator(`nav .nav-row a[href="#/project/${workWebsite.id}"] small`).textContent()).trim(), '1')

  state = await getState(server)
  assert.equal(state.projects[workWebsite.id].parentId, null)
  assert.equal(state.projects[api.id].parentId, workWebsite.id)
  assert.equal(state.sections[section.id].projectId, workWebsite.id)
  assert.equal(state.tasks[task.id].projectId, workWebsite.id)
  assert.equal(state.projects[workWebsite.id].favorite, true)

  session.assertNoErrors()
})

test('archive impact dialog hides a branch while preserving contents and restores it after reload', async (t) => {
  const { server, session, page } = await setupApp(t)

  await createTopLevel(page, 'Family')
  let state = await getState(server)
  const family = topProject(state, 'Family')
  assert.ok(family)
  await createSubproject(page, family.id, 'Family', 'Garden')
  state = await getState(server)
  const garden = childProject(state, 'Garden', family.id)
  assert.ok(garden)

  await openProjectAction(page, 'Add to favourites')
  await waitForSynced(page)
  await addTaskInline(page, 'Plant synthetic bulbs today')
  await addSection(page, 'Spring')
  await createSubproject(page, garden.id, 'Garden', 'Tools')
  state = await getState(server)
  const tools = childProject(state, 'Tools', garden.id)
  assert.ok(tools)

  await page.locator('nav a', { hasText: 'Today' }).click()
  await page.locator('main h1', { hasText: 'Today' }).waitFor({ state: 'visible' })
  await page.locator('main li.task', { hasText: 'Plant synthetic bulbs' }).waitFor({ state: 'visible' })

  await page.locator('nav a', { hasText: 'Filters & labels' }).click()
  await page.locator('main h1', { hasText: 'Filters & labels' }).waitFor({ state: 'visible' })
  await page.locator('main button', { hasText: '+ Filter' }).click()
  await submitAskDialog(page, 'Branch tasks', 'Filter name')
  await submitAskDialog(page, 'view all', 'Query.')
  await waitForSynced(page)
  await page.locator('main li.row button', { hasText: 'Branch tasks' }).waitFor({ state: 'visible' })

  await goProject(page, garden.id, 'Garden')
  await openProjectAction(page, 'Archive')
  const archiveDialog = page.locator('dialog[open]').filter({ has: page.locator('h2', { hasText: 'Archive' }) })
  await archiveDialog.waitFor({ state: 'visible' })
  assert.match(await archiveDialog.locator('.project-dialog-path').textContent(), /Family \/ Garden/)
  const impact = await archiveDialog.locator('.project-impact div').evaluateAll((rows) =>
    Object.fromEntries(rows.map((row) => [row.querySelector('dt')?.textContent, row.querySelector('dd')?.textContent])),
  )
  assert.deepEqual(impact, {
    Tasks: '1 total (1 open, 0 completed)',
    Sections: '1',
    'Sub-projects': '1 (1 direct)',
    Favourites: '1',
  })
  await captureScreenshot(page, 'archive-impact')

  await archiveDialog.locator('button', { hasText: 'Cancel' }).click()
  await archiveDialog.waitFor({ state: 'detached' })
  state = await getState(server)
  assert.equal(state.projects[garden.id].archived, false)

  await openProjectAction(page, 'Archive')
  const confirmDialog = page.locator('dialog[open]').filter({ has: page.locator('h2', { hasText: 'Archive' }) })
  await confirmDialog.locator('button.danger', { hasText: 'Archive project' }).click()
  await confirmDialog.waitFor({ state: 'detached' })
  await waitForSynced(page)

  assert.equal(await page.locator(`nav a[href="#/project/${garden.id}"]`).count(), 0)
  assert.equal(await page.locator(`nav a[href="#/project/${tools.id}"]`).count(), 0)
  assert.equal(await page.locator('nav a', { hasText: '★ Garden' }).count(), 0)
  assert.match(await page.locator('main h1').textContent(), /Garden \(archived\)/)
  await page.locator('.project-archived-banner').waitFor({ state: 'visible' })
  await page.locator('main section h2', { hasText: 'Spring' }).waitFor({ state: 'visible' })
  await page.locator('main li.task', { hasText: 'Plant synthetic bulbs' }).waitFor({ state: 'visible' })

  const hiddenSearch = await openSearch(page, 'Garden')
  assert.equal(await hiddenSearch.locator('ul.results button', { hasText: 'Project: Garden' }).count(), 0)
  await closeSearch(page)
  const hiddenTaskSearch = await openSearch(page, 'Plant synthetic bulbs')
  assert.equal(await hiddenTaskSearch.locator('ul.results button', { hasText: 'Plant synthetic bulbs' }).count(), 0)
  await closeSearch(page)

  const apiFiltered = await (await fetch(`${server.url}/api/tasks?filter=${encodeURIComponent('view all')}`)).json()
  assert.equal(apiFiltered.lists[0].tasks.some((t) => t.title === 'Plant synthetic bulbs'), false)

  // Archived branch is not a task/section destination while its child is still unarchived.
  const dismissToast = page.locator('.toast button[aria-label="Dismiss"]')
  if (await dismissToast.count()) await dismissToast.click()
  const archivedTask = page.locator('main li.task', { hasText: 'Plant synthetic bulbs' })
  await archivedTask.click({ modifiers: ['Meta'] })
  const bulk = page.locator('.bulk[role="toolbar"]')
  await bulk.waitFor({ state: 'visible' })
  await bulk.locator('button', { hasText: 'Move ▾' }).click()
  await page.locator('.menu-list').waitFor({ state: 'visible' })
  const bulkLabels = await page.locator('.menu-list button[role="menuitem"]').allTextContents()
  assert.ok(bulkLabels.includes('Family'), `expected active Family destination in ${JSON.stringify(bulkLabels)}`)
  assert.ok(!bulkLabels.some((label) => /Garden|Tools/.test(label)), `archived branch leaked into bulk destinations: ${JSON.stringify(bulkLabels)}`)
  await page.locator('main h1').click()
  await bulk.locator('button', { hasText: 'Cancel' }).click()
  await bulk.waitFor({ state: 'detached' })

  await page.locator('main button[aria-label="Section actions"]').click()
  await page.locator('.menu-list').waitFor({ state: 'visible' })
  const sectionLabels = await page.locator('.menu-list button[role="menuitem"]').allTextContents()
  assert.ok(sectionLabels.includes('Move to Family'), `expected active Family section destination in ${JSON.stringify(sectionLabels)}`)
  assert.ok(!sectionLabels.some((label) => /Garden|Tools/.test(label)), `archived branch leaked into section destinations: ${JSON.stringify(sectionLabels)}`)
  await captureScreenshot(page, 'archived-task-destinations')
  await page.locator('main h1').click()

  await archivedTask.click()
  const detail = page.locator('dialog[open] .detail')
  await detail.waitFor({ state: 'visible' })
  const projectSelect = detail.locator('aside label', { hasText: 'Project' }).locator('select')
  const optionLabels = await projectSelect.locator('option').allTextContents()
  assert.ok(optionLabels.includes('Family'), `expected active Family project option in ${JSON.stringify(optionLabels)}`)
  assert.ok(!optionLabels.some((label) => /Tools/.test(label)), `archived branch leaked into task detail destinations: ${JSON.stringify(optionLabels)}`)
  assert.ok(optionLabels.includes('Family / Garden'), 'current archived project should remain selected in task detail')
  assert.equal(await projectSelect.inputValue(), `${garden.id}:`)
  await detail.locator('button[aria-label="Close"]').click()
  await page.locator('dialog[open]').waitFor({ state: 'detached' })

  await page.locator('nav a', { hasText: 'Today' }).click()
  await page.locator('main h1', { hasText: 'Today' }).waitFor({ state: 'visible' })
  assert.equal(await page.locator('main li.task', { hasText: 'Plant synthetic bulbs' }).count(), 0)

  await page.locator('nav a', { hasText: 'Filters & labels' }).click()
  await page.locator('main li.row button', { hasText: 'Branch tasks' }).click()
  await page.locator('main h1', { hasText: 'Branch tasks' }).waitFor({ state: 'visible' })
  assert.equal(await page.locator('main li.task', { hasText: 'Plant synthetic bulbs' }).count(), 0)

  await page.evaluate((id) => {
    location.hash = `#/project/${id}`
  }, garden.id)
  await page.locator('main h1', { hasText: 'Garden (archived)' }).waitFor({ state: 'visible' })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('nav[aria-label="Main"]').waitFor({ state: 'visible' })
  await waitForSynced(page)
  assert.match(await page.locator('main h1').textContent(), /Garden \(archived\)/)
  await page.locator('.project-archived-banner').waitFor({ state: 'visible' })
  await page.locator('main section h2', { hasText: 'Spring' }).waitFor({ state: 'visible' })
  await page.locator('main li.task', { hasText: 'Plant synthetic bulbs' }).waitFor({ state: 'visible' })
  assert.equal(await page.locator(`nav a[href="#/project/${garden.id}"]`).count(), 0)

  state = await getState(server)
  const section = Object.values(state.sections).find((s) => s.name === 'Spring')
  const task = Object.values(state.tasks).find((x) => x.title === 'Plant synthetic bulbs')
  assert.ok(section && task)
  assert.equal(state.projects[garden.id].archived, true)
  assert.equal(state.projects[garden.id].favorite, true)
  assert.equal(state.projects[tools.id].parentId, garden.id)
  assert.equal(section.projectId, garden.id)
  assert.equal(task.projectId, garden.id)

  await page.locator('.project-archived-banner button', { hasText: 'Restore project' }).click()
  await waitForSynced(page)
  assert.equal(await page.locator('.project-archived-banner').count(), 0)
  assert.doesNotMatch(await page.locator('main h1').textContent(), /archived/)
  assert.equal(await page.locator(`nav .nav-row a[href="#/project/${garden.id}"]`).count(), 1)
  assert.equal(await page.locator(`nav .nav-row a[href="#/project/${tools.id}"]`).count(), 1)
  assert.equal(await page.locator('nav a', { hasText: '★ Garden · Family' }).count(), 1)
  await page.locator('main section h2', { hasText: 'Spring' }).waitFor({ state: 'visible' })
  await page.locator('main li.task', { hasText: 'Plant synthetic bulbs' }).waitFor({ state: 'visible' })

  state = await getState(server)
  assert.equal(state.projects[garden.id].archived, false)
  assert.equal(state.projects[garden.id].favorite, true)
  assert.equal(state.projects[tools.id].parentId, garden.id)
  assert.equal(state.sections[section.id].projectId, garden.id)
  assert.equal(state.tasks[task.id].projectId, garden.id)

  await page.locator('nav a', { hasText: 'Today' }).click()
  await page.locator('main li.task', { hasText: 'Plant synthetic bulbs' }).waitFor({ state: 'visible' })

  await page.locator('nav a', { hasText: 'Filters & labels' }).click()
  await page.locator('main li.row button', { hasText: 'Branch tasks' }).click()
  await page.locator('main h1', { hasText: 'Branch tasks' }).waitFor({ state: 'visible' })
  await page.locator('main li.task', { hasText: 'Plant synthetic bulbs' }).waitFor({ state: 'visible' })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('nav[aria-label="Main"]').waitFor({ state: 'visible' })
  await waitForSynced(page)
  assert.equal(await page.locator('nav a', { hasText: '★ Garden · Family' }).count(), 1)
  await page.locator('main li.task', { hasText: 'Plant synthetic bulbs' }).waitFor({ state: 'visible' })

  session.assertNoErrors()
})
