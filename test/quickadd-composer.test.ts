import assert from 'node:assert/strict'
import { test } from 'node:test'
import { add, parseOptions, quickAddCommands } from '../src/core/actions.ts'
import { isProjectArchived } from '../src/core/projects.ts'
import { parseQuickAdd } from '../src/core/quickadd.ts'
import { emptyState, run, type Command } from '../src/core/reducer.ts'
import { INBOX } from '../src/core/types.ts'
import {
  activeTokenAt,
  appendPhrase,
  buildSuggestions,
  commitActiveToken,
  contextForCommands,
  dateDue,
  deriveDraft,
  draftForCommands,
  initialFields,
  normalizeContext,
  projectPath,
  removeLabelToken,
  removePhrase,
  repeatDue,
  replacePhrase,
  syncFieldsFromParsed,
  timeDue,
} from '../src/web/composer.ts'

const apply = (state: ReturnType<typeof emptyState>, commands: Command[]) => commands.reduce((s, c) => run(s, c).state, state)

function seeded() {
  return apply(emptyState(), [
    add('projects', { id: 'work', name: 'Work', order: 1 }),
    add('projects', { id: 'platform', name: 'Platform', parentId: 'work', order: 2 }),
    add('projects', { id: 'home', name: 'Home', order: 3 }),
    add('projects', { id: 'old', name: 'Old', order: 4, archived: true }),
    add('sections', { id: 'design', name: 'Design', projectId: 'platform', order: 1 }),
    add('sections', { id: 'prep', name: 'Prep', projectId: 'work', order: 2 }),
    add('labels', { id: 'l-phone', name: 'phone', order: 1 }),
    add('labels', { id: 'l-home', name: 'home', order: 2 }),
  ])
}

const projectNames = ['Work', 'Platform', 'Home']
const sectionNames = ['Design', 'Prep']

test('active tokens are found under the caret and committed with a trailing space', () => {
  const token = activeTokenAt('Call #Work', 8)
  assert.deepEqual(token, { sigil: '#', query: 'Work', start: 5, end: 10 })
  assert.equal(activeTokenAt('Call #Work ', 11), null)
  assert.equal(activeTokenAt('Call #Work,', 11), null)
  assert.equal(activeTokenAt('Call @phone', 11)?.sigil, '@')
  assert.equal(activeTokenAt('/Design review', 3)?.query, 'Design')
  assert.deepEqual(commitActiveToken('Call #Wo', { sigil: '#', query: 'Wo', start: 5, end: 8 }, 'Work'), {
    text: 'Call #Work ',
    caret: 11,
  })
  assert.equal(commitActiveToken('Call #Wo milk', { sigil: '#', query: 'Wo', start: 5, end: 8 }, 'Work').text, 'Call #Work milk')
})

test('phrase helpers replace, remove and append bounded tokens without touching ordinary text', () => {
  assert.equal(removePhrase('Buy #Home milk', '#Home'), 'Buy milk')
  assert.equal(removePhrase('Buy milk', '#Home'), 'Buy milk')
  assert.equal(replacePhrase('Buy #Home milk', '#Home', '#Work'), 'Buy #Work milk')
  assert.equal(replacePhrase('Buy milk', '#Home', '#Work'), 'Buy milk #Work')
  assert.equal(replacePhrase('Buy #Home milk', '#Home', ''), 'Buy milk')
  assert.equal(appendPhrase('', 'p1'), 'p1')
  assert.equal(appendPhrase('Call', 'p1'), 'Call p1')

  const parsed = parseQuickAdd('Call @phone @home', { now: '2026-12-28' })
  assert.equal(removeLabelToken('Call @phone @home', parsed, 'home'), 'Call @phone')
})

test('suggestions separate existing matches from explicit creation', () => {
  const state = seeded()
  assert.equal(projectPath(state, state.projects.platform!), 'Work / Platform')

  const partial = buildSuggestions('project', state, { query: 'Plat' })
  assert.equal(partial.existingTitle, 'Existing projects')
  assert.equal(partial.createTitle, 'Create')
  assert.deepEqual(partial.existing.map((x) => x.label), ['Work / Platform'])
  assert.equal(partial.create?.kind, 'create')
  assert.equal(partial.create?.label, 'Create project "Plat"')
  assert.equal(partial.create?.insert, 'Plat')

  const exact = buildSuggestions('project', state, { query: 'Platform' })
  assert.deepEqual(exact.existing.map((x) => x.label), ['Work / Platform'])
  assert.equal(exact.create, null)

  const fresh = buildSuggestions('project', state, { query: 'Ghost' })
  assert.deepEqual(fresh.existing, [])
  assert.equal(fresh.create?.label, 'Create project "Ghost"')

  const all = buildSuggestions('project', state, { query: '' })
  assert.ok(all.existing.some((x) => x.label === 'Work / Platform'))
  assert.ok(!all.existing.some((x) => x.label === 'Old'), 'archived projects should not be suggested')
  assert.equal(all.create, null)
})

test('section suggestions are scoped to the effective project', () => {
  const state = seeded()
  const work = buildSuggestions('section', state, { query: '', projectId: 'work', projectName: 'Work' })
  assert.deepEqual(work.existing.map((x) => x.label), ['Prep'])
  assert.equal(work.existingTitle, 'Existing sections in Work')

  const missing = buildSuggestions('section', state, { query: 'Des', projectId: 'work', projectName: 'Work' })
  assert.deepEqual(missing.existing, [])
  assert.equal(missing.create?.label, 'Create section "Des"')
  assert.equal(missing.create?.detail, 'New section in Work')

  const found = buildSuggestions('section', state, { query: 'Des', projectId: 'platform', projectName: 'Platform' })
  assert.deepEqual(found.existing.map((x) => x.label), ['Design'])
  assert.equal(found.create?.label, 'Create section "Des"')
  assert.equal(found.create?.detail, 'New section in Platform')

  const exact = buildSuggestions('section', state, { query: 'Design', projectId: 'platform', projectName: 'Platform' })
  assert.deepEqual(exact.existing.map((x) => x.label), ['Design'])
  assert.equal(exact.create, null)

  const newProject = buildSuggestions('section', state, { query: 'Phase', projectId: null, projectName: 'Ghost' })
  assert.deepEqual(newProject.existing, [])
  assert.equal(newProject.create?.label, 'Create section "Phase"')
})

test('label suggestions mark selected labels and offer creation', () => {
  const state = seeded()
  const all = buildSuggestions('label', state, { query: '', selectedLabels: ['phone'] })
  assert.deepEqual(all.existing.map((x) => [x.label, x.selected]), [['@phone', true], ['@home', false]])
  assert.equal(all.create, null)

  const partial = buildSuggestions('label', state, { query: 'ph' })
  assert.deepEqual(partial.existing.map((x) => x.label), ['@phone'])
  assert.equal(partial.create?.label, 'Create label "ph"')

  const exact = buildSuggestions('label', state, { query: 'phone' })
  assert.equal(exact.create, null)

  const fresh = buildSuggestions('label', state, { query: 'errand' })
  assert.deepEqual(fresh.existing, [])
  assert.equal(fresh.create?.label, 'Create label "errand"')
})

test('deriveDraft merges typed phrases with the starting context', () => {
  const state = seeded()
  const base = normalizeContext({
    projectId: 'work',
    sectionId: 'prep',
    labels: ['phone'],
    priority: 2,
    due: { date: '2026-12-30' },
  })
  const parsed = parseQuickAdd('Review #Platform /Design @phone @home p1 tomorrow 9am every day !10m', {
    now: '2026-12-28',
    projects: projectNames,
    sections: sectionNames,
  })
  const draft = deriveDraft(state, parsed, base)
  assert.deepEqual(draft.project, { id: 'platform', name: 'Platform', isNew: false })
  assert.deepEqual(draft.section, { id: 'design', name: 'Design', isNew: false })
  assert.deepEqual(
    draft.labels.map((l) => [l.name, l.existing, l.fromContext, l.fromText]),
    [
      ['phone', true, true, true],
      ['home', true, false, true],
    ],
  )
  assert.equal(draft.priority, 1)
  assert.equal(draft.priorityFromText, true)
  assert.deepEqual(draft.due, { date: '2026-12-29', time: '09:00', repeat: 'every day' })
  assert.equal(draft.dueFromText, true)
  assert.equal(draft.reminderMinutes, 10)
})

test('deriveDraft falls back to context and drops a section when project is overridden', () => {
  const state = seeded()
  const base = normalizeContext({
    projectId: 'work',
    sectionId: 'prep',
    labels: ['phone'],
    priority: 2,
    due: { date: '2026-12-30' },
  })

  const fallback = deriveDraft(state, parseQuickAdd('Review', { now: '2026-12-28' }), base)
  assert.deepEqual(fallback.project, { id: 'work', name: 'Work', isNew: false })
  assert.deepEqual(fallback.section, { id: 'prep', name: 'Prep', isNew: false })
  assert.deepEqual(fallback.labels.map((l) => [l.name, l.fromContext, l.fromText]), [['phone', true, false]])
  assert.equal(fallback.priority, 2)
  assert.equal(fallback.due?.date, '2026-12-30')
  assert.equal(fallback.dueFromText, false)

  const sameProject = deriveDraft(state, parseQuickAdd('Review #Work', { now: '2026-12-28', projects: projectNames }), base)
  assert.deepEqual(sameProject.section, { id: 'prep', name: 'Prep', isNew: false })

  const moved = deriveDraft(state, parseQuickAdd('Review #Home', { now: '2026-12-28', projects: projectNames }), base)
  assert.deepEqual(moved.project, { id: 'home', name: 'Home', isNew: false })
  assert.equal(moved.section, null)

  const fresh = deriveDraft(state, parseQuickAdd('Review #Ghost /Phase @errand', { now: '2026-12-28' }), base)
  assert.deepEqual(fresh.project, { id: null, name: 'Ghost', isNew: true })
  assert.deepEqual(fresh.section, { id: null, name: 'Phase', isNew: true })
  assert.deepEqual(fresh.labels.map((l) => [l.name, l.existing, l.fromText]), [['phone', true, false], ['errand', false, true]])
})

test('dismissing a recognised phrase leaves it as ordinary title text', () => {
  const state = seeded()
  const dismissed = parseQuickAdd('Email #Work', { now: '2026-12-28', projects: projectNames, ignore: ['#Work'] })
  assert.equal(dismissed.title, 'Email #Work')
  assert.equal(dismissed.project, null)
  const draft = deriveDraft(state, dismissed, { projectId: 'home' })
  assert.deepEqual(draft.project, { id: 'home', name: 'Home', isNew: false })

  const recognised = parseQuickAdd('Email #Work', { now: '2026-12-28', projects: projectNames })
  assert.equal(recognised.title, 'Email')
  assert.equal(recognised.project, 'Work')
})

test('context passed to commands omits undefined keys and defaults to Inbox without context', () => {
  const ctx = contextForCommands(normalizeContext({ projectId: 'work', priority: undefined }))
  assert.equal('priority' in ctx, false)
  assert.equal(ctx.projectId, 'work')
  const state = seeded()
  const bare = deriveDraft(state, parseQuickAdd('Review', { now: '2026-12-28' }), {})
  assert.equal(bare.project.id, INBOX)
})

test('exact names rank before substring matches for projects, sections and labels', () => {
  const state = apply(emptyState(), [
    add('projects', { id: 'p-homework', name: 'Homework', order: 1 }),
    add('projects', { id: 'p-work', name: 'Work', order: 2 }),
    add('sections', { id: 's-planning', name: 'Planning', projectId: 'p-work', order: 1 }),
    add('sections', { id: 's-plan', name: 'Plan', projectId: 'p-work', order: 2 }),
    add('labels', { id: 'l-smartphone', name: 'smartphone', order: 1 }),
    add('labels', { id: 'l-phone', name: 'phone', order: 2 }),
  ])

  const projects = buildSuggestions('project', state, { query: 'Work' })
  assert.equal(projects.existing[0]?.insert, 'Work')
  assert.equal(projects.existing[0]?.id, 'p-work')
  assert.ok(projects.existing.some((x) => x.insert === 'Homework'))

  const sections = buildSuggestions('section', state, { query: 'Plan', projectId: 'p-work', projectName: 'Work' })
  assert.equal(sections.existing[0]?.insert, 'Plan')
  assert.equal(sections.existing[0]?.id, 's-plan')
  assert.ok(sections.existing.some((x) => x.insert === 'Planning'))

  const labels = buildSuggestions('label', state, { query: 'phone' })
  assert.equal(labels.existing[0]?.insert, 'phone')
  assert.equal(labels.existing[0]?.id, 'l-phone')
  assert.ok(labels.existing.some((x) => x.insert === 'smartphone'))
})

test('known names with spaces round-trip and unparsable new names are not offered', () => {
  const state = apply(emptyState(), [
    add('projects', { id: 'p-home-bills', name: 'Home Bills', order: 1 }),
    add('sections', { id: 's-phase-one', name: 'Phase One', projectId: 'p-home-bills', order: 1 }),
    add('labels', { id: 'l-home-office', name: 'home office', order: 1 }),
  ])
  const opts = parseOptions(state)
  assert.deepEqual(opts.labels, ['home office'])
  const parsed = parseQuickAdd('Pay bills #Home Bills /Phase One @home office', { ...opts, now: '2026-12-28' })
  assert.equal(parsed.title, 'Pay bills')
  assert.equal(parsed.project, 'Home Bills')
  assert.equal(parsed.section, 'Phase One')
  assert.deepEqual(parsed.labels, ['home office'])

  const ignoredLabel = parseQuickAdd('Note @home office', { ...opts, now: '2026-12-28', ignore: ['@home office'] })
  assert.equal(ignoredLabel.title, 'Note @home office')
  assert.deepEqual(ignoredLabel.labels, [])

  const labelSuggest = buildSuggestions('label', state, { query: 'home' })
  assert.deepEqual(labelSuggest.existing.map((x) => [x.insert, x.id]), [['home office', 'l-home-office']])
  assert.equal(labelSuggest.create?.label, 'Create label "home"')

  // Explicit creation is withheld when the query has whitespace because the parser cannot round-trip it.
  assert.equal(buildSuggestions('project', state, { query: 'Home Reno' }).create, null)
  assert.equal(buildSuggestions('section', state, { query: 'Phase Two', projectId: 'p-home-bills' }).create, null)
  assert.equal(buildSuggestions('label', state, { query: 'home office' }).create, null)
  assert.equal(buildSuggestions('label', state, { query: 'home office' }).existing[0]?.insert, 'home office')

  const made = quickAddCommands(state, 'Pay bills #Home Bills /Phase One @home office')
  const after = apply(state, made.commands)
  const task = after.tasks[made.taskId]!
  assert.equal(task.title, 'Pay bills')
  assert.equal(task.projectId, 'p-home-bills')
  assert.equal(task.sectionId, 's-phase-one')
  assert.deepEqual(task.labels, ['home office'])
})

test('structured fields preserve picked project ids, ignored values and space labels', () => {
  const state = apply(emptyState(), [
    add('projects', { id: 'work', name: 'Work', order: 1 }),
    add('projects', { id: 'home', name: 'Home', order: 2 }),
    add('projects', { id: 'p-work-admin', name: 'Admin', parentId: 'work', order: 3 }),
    add('projects', { id: 'p-home-admin', name: 'Admin', parentId: 'home', order: 4 }),
    add('labels', { id: 'l-home-office', name: 'home office', order: 1 }),
  ])
  const rows = buildSuggestions('project', state, { query: 'Admin' }).existing
  assert.deepEqual(rows.map((row) => [row.label, row.id]), [
    ['Work / Admin', 'p-work-admin'],
    ['Home / Admin', 'p-home-admin'],
  ])

  // An ignored #Admin literal stays in the title while the structured project id still saves.
  const text = 'Email #Admin'
  const ignore = ['#Admin']
  const parsed = parseQuickAdd(text, { ...parseOptions(state), ignore })
  assert.equal(parsed.title, 'Email #Admin')
  assert.equal(parsed.project, null)
  const fields = initialFields(state, parseQuickAdd('', parseOptions(state)), {})
  fields.project = { id: 'p-home-admin', name: 'Admin', isNew: false }
  fields.labels = ['home office']
  const made = quickAddCommands(state, text, { ignore, draft: draftForCommands(fields) })
  const after = apply(state, made.commands)
  const task = after.tasks[made.taskId]!
  assert.equal(task.title, 'Email #Admin')
  assert.equal(task.projectId, 'p-home-admin')
  assert.deepEqual(task.labels, ['home office'])

  // Typed token changes update only their fields; structured selections without tokens remain.
  const base = initialFields(state, parseQuickAdd('', parseOptions(state)), {})
  base.project = { id: 'p-home-admin', name: 'Admin', isNew: false }
  base.priority = 2
  base.noReminder = true
  const prev = parseQuickAdd('Title', parseOptions(state))
  const next = parseQuickAdd('Title p1', parseOptions(state))
  const synced = syncFieldsFromParsed(state, base, prev, next, {})
  assert.equal(synced.project.id, 'p-home-admin')
  assert.equal(synced.priority, 1)
  assert.equal(synced.noReminder, true)
})

test('structured due controls work with smart dates disabled and honor explicit no-reminder', () => {
  const state = seeded()
  state.settings.settings = { ...state.settings.settings!, smartDates: false }
  let fields = initialFields(state, parseQuickAdd('Call vendor', parseOptions(state)), {})
  fields.due = dateDue(null, '2027-01-05', '2026-12-28')
  fields.due = timeDue(fields.due, '14:30', '2026-12-28')
  fields.due = repeatDue(fields.due, 'every day', '2026-12-28')
  assert.deepEqual(fields.due, { date: '2027-01-05', time: '14:30', repeat: 'every day' })

  fields.noReminder = true
  const skip = quickAddCommands(state, 'Call vendor', { draft: draftForCommands(fields) })
  const afterSkip = apply(state, skip.commands)
  const skipped = afterSkip.tasks[skip.taskId]!
  assert.equal(skipped.title, 'Call vendor')
  assert.deepEqual(skipped.due, { date: '2027-01-05', time: '14:30', repeat: 'every day' })
  assert.equal(Object.values(afterSkip.reminders).filter((r) => r.taskId === skip.taskId).length, 0)

  fields.noReminder = false
  const auto = quickAddCommands(state, 'Call vendor', { draft: draftForCommands(fields) })
  const afterAuto = apply(state, auto.commands)
  assert.equal(Object.values(afterAuto.reminders).find((r) => r.taskId === auto.taskId)?.minutesBefore, 0)

  fields.reminderMinutes = 10
  const explicit = quickAddCommands(state, 'Call vendor', { draft: draftForCommands(fields) })
  const afterExplicit = apply(state, explicit.commands)
  assert.equal(Object.values(afterExplicit.reminders).find((r) => r.taskId === explicit.taskId)?.minutesBefore, 10)

  const weekly = repeatDue({ date: '2026-12-29', time: null, repeat: null }, 'every friday', '2026-12-28')
  assert.equal(weekly?.date, '2027-01-01')
  assert.equal(weekly?.repeat, 'every friday')
})

test('typed time and repeat merge into a held date when no date token is present', () => {
  const state = seeded()
  const opts = { ...parseOptions(state), now: '2026-12-28' }
  const text = 'Email tomorrow'
  const ignore = ['tomorrow']
  const fields = initialFields(state, parseQuickAdd(text, { ...opts, ignore }), {})
  fields.due = { date: '2026-12-29', time: null, repeat: null }
  const prev = parseQuickAdd(text, { ...opts, ignore })

  const withTime = syncFieldsFromParsed(state, fields, prev, parseQuickAdd('Email tomorrow 5pm', { ...opts, ignore }), {}, '2026-12-28')
  assert.equal(withTime.due?.date, '2026-12-29')
  assert.equal(withTime.due?.time, '17:00')

  const withRepeat = syncFieldsFromParsed(state, fields, prev, parseQuickAdd('Email tomorrow every day', { ...opts, ignore }), {}, '2026-12-28')
  assert.equal(withRepeat.due?.date, '2026-12-29')
  assert.equal(withRepeat.due?.repeat, 'every day')

  const cleared = syncFieldsFromParsed(state, withTime, parseQuickAdd('Email tomorrow 5pm', { ...opts, ignore }), prev, {}, '2026-12-28')
  assert.equal(cleared.due?.date, '2026-12-29')
  assert.equal(cleared.due?.time, null)

  const typed = initialFields(state, parseQuickAdd('', opts), {})
  const timed = syncFieldsFromParsed(state, typed, parseQuickAdd('Call', { ...opts }), parseQuickAdd('Call 5pm', { ...opts }), {}, '2026-12-28')
  assert.equal(timed.due?.date, '2026-12-28')
  assert.equal(timed.due?.time, '17:00')
  const clearedTyped = syncFieldsFromParsed(state, timed, parseQuickAdd('Call 5pm', { ...opts }), parseQuickAdd('Call', { ...opts }), {}, '2026-12-28')
  assert.equal(clearedTyped.due, null)

  // A typed date keeps a held time/repeat when neither side has a token for that part.
  const heldTimeFields = initialFields(state, parseQuickAdd('x 17:00', { ...opts, ignore: ['17:00'] }), {})
  heldTimeFields.due = { date: '2026-12-28', time: '17:00', repeat: null }
  const heldTime = syncFieldsFromParsed(state, heldTimeFields, parseQuickAdd('x 17:00', { ...opts, ignore: ['17:00'] }), parseQuickAdd('x 17:00 tomorrow', { ...opts, ignore: ['17:00'] }), {}, '2026-12-28')
  assert.deepEqual(heldTime.due, { date: '2026-12-29', time: '17:00', repeat: null })

  const heldRepeatFields = initialFields(state, parseQuickAdd('x every day', { ...opts, ignore: ['every day'] }), {})
  heldRepeatFields.due = { date: '2026-12-28', time: null, repeat: 'every day' }
  const heldRepeat = syncFieldsFromParsed(state, heldRepeatFields, parseQuickAdd('x every day', { ...opts, ignore: ['every day'] }), parseQuickAdd('x every day tomorrow', { ...opts, ignore: ['every day'] }), {}, '2026-12-28')
  assert.deepEqual(heldRepeat.due, { date: '2026-12-29', time: null, repeat: 'every day' })

  // Deleting the typed date resets its date to now while keeping the held time/repeat.
  const removedDate = syncFieldsFromParsed(state, heldTime, parseQuickAdd('x 17:00 tomorrow', { ...opts, ignore: ['17:00'] }), parseQuickAdd('x 17:00', { ...opts, ignore: ['17:00'] }), {}, '2026-12-28')
  assert.deepEqual(removedDate.due, { date: '2026-12-28', time: '17:00', repeat: null })
  const removedRepeatDate = syncFieldsFromParsed(state, heldRepeat, parseQuickAdd('x every day tomorrow', { ...opts, ignore: ['every day'] }), parseQuickAdd('x every day', { ...opts, ignore: ['every day'] }), {}, '2026-12-28')
  assert.deepEqual(removedRepeatDate.due, { date: '2026-12-28', time: null, repeat: 'every day' })
})

test('archived branches never leak into picker, inline suggestions or parsed quick add', () => {
  const state = apply(emptyState(), [
    add('projects', { id: 'active', name: 'Active', order: 1 }),
    add('projects', { id: 'shelved', name: 'Shelved', order: 2, archived: true }),
    add('projects', { id: 'shelved-child', name: 'Shelved Child', parentId: 'shelved', order: 3 }),
    add('projects', { id: 'shelved-kid', name: 'Kid', parentId: 'shelved', order: 4 }),
    add('sections', { id: 'shelved-section', name: 'Hidden work', projectId: 'shelved-child', order: 1 }),
  ])

  // Project and section pickers/inline suggestions hide the whole archived branch.
  const allProjects = buildSuggestions('project', state, { query: '' }).existing.map((x) => x.id)
  assert.ok(allProjects.includes('active'))
  assert.ok(allProjects.includes(INBOX))
  assert.ok(!allProjects.includes('shelved'))
  assert.ok(!allProjects.includes('shelved-child'))
  assert.deepEqual(buildSuggestions('project', state, { query: 'Shelved' }).existing, [])
  assert.equal(buildSuggestions('project', state, { query: 'Kid' }).create?.label, 'Create project "Kid"')
  assert.deepEqual(buildSuggestions('section', state, { query: '', projectId: 'shelved-child' }).existing, [])

  // Parser options only advertise active destinations; typed names create an active project instead.
  const opts = parseOptions(state)
  assert.ok(!opts.projects!.includes('Shelved'))
  assert.ok(!opts.projects!.includes('Shelved Child'))
  const parsed = parseQuickAdd('Review #Kid', opts)
  assert.deepEqual(deriveDraft(state, parsed, {}).project, { id: null, name: 'Kid', isNew: true })

  // Archived starting context and stale structured selections fall back to visible destinations.
  const fallback = deriveDraft(state, parseQuickAdd('Review', opts), { projectId: 'shelved-child', sectionId: 'shelved-section' })
  assert.equal(fallback.project.id, INBOX)
  assert.equal(fallback.section, null)
  const contextMade = quickAddCommands(state, 'Review', { context: { projectId: 'shelved-child', sectionId: 'shelved-section' } })
  const afterContext = apply(state, contextMade.commands)
  assert.equal(afterContext.tasks[contextMade.taskId]!.projectId, INBOX)
  assert.equal(afterContext.tasks[contextMade.taskId]!.sectionId, null)

  const fields = initialFields(state, parseQuickAdd('', opts), {})
  fields.project = { id: 'shelved-child', name: 'Shelved Child', isNew: false }
  const drafted = quickAddCommands(state, 'Review', { draft: draftForCommands(fields) })
  const afterDraft = apply(state, drafted.commands)
  assert.equal(isProjectArchived(afterDraft, afterDraft.tasks[drafted.taskId]!.projectId), false)

  const made = quickAddCommands(state, 'Review #Kid')
  assert.ok(made.commands.some((c) => c.type === 'add' && c.kind === 'projects' && 'name' in c.value && c.value.name === 'Kid'))
  const after = apply(state, made.commands)
  const task = after.tasks[made.taskId]!
  assert.notEqual(task.projectId, 'shelved-kid')
  assert.equal(isProjectArchived(after, task.projectId), false)
})

test('reminders from quick add work without a due time and keep the timed default', () => {
  const state = seeded()
  const untimed = quickAddCommands(state, 'Call plumber !10m')
  const afterUntimed = apply(state, untimed.commands)
  const untimedTask = afterUntimed.tasks[untimed.taskId]!
  assert.equal(untimedTask.due, null)
  const untimedReminder = Object.values(afterUntimed.reminders).find((r) => r.taskId === untimed.taskId)
  assert.equal(untimedReminder?.minutesBefore, 10)

  const timed = quickAddCommands(state, 'Call plumber tomorrow 9am')
  const afterTimed = apply(state, timed.commands)
  const timedReminder = Object.values(afterTimed.reminders).find((r) => r.taskId === timed.taskId)
  assert.equal(timedReminder?.minutesBefore, 0)

  const explicit = quickAddCommands(state, 'Call plumber tomorrow 9am !30m')
  const afterExplicit = apply(state, explicit.commands)
  const explicitReminder = Object.values(afterExplicit.reminders).find((r) => r.taskId === explicit.taskId)
  assert.equal(explicitReminder?.minutesBefore, 30)
})
