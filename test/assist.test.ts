import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { add } from '../src/core/actions.ts'
import {
  AssistValidationError,
  assistPreviewToCommands,
  normalizeAssistInput,
  normalizeAssistItem,
  normalizeAssistItems,
  parseAssistContent,
  type AssistItem,
} from '../src/core/assist.ts'
import { emptyState, run } from '../src/core/reducer.ts'
import { INBOX, type State } from '../src/core/types.ts'
import { AiError, aiFromEnv, createAi } from '../src/server/ai.ts'
import { createApp } from '../src/server/app.ts'
import { openStore } from '../src/server/store.ts'

const dir = mkdtempSync(join(tmpdir(), 'tickumami-assist-'))
writeFileSync(join(dir, 'index.html'), '<title>ok</title>')

const stores = [] as ReturnType<typeof openStore>[]
const apps = [] as ReturnType<typeof createApp>[]

function makeApp(options: Partial<Parameters<typeof createApp>[0]> = {}) {
  const store = openStore(':memory:')
  stores.push(store)
  const app = createApp({ store, dataDir: dir, distDir: dir, ...options })
  apps.push(app)
  return { app, store }
}

const listen = (server: ReturnType<typeof createApp>['server']) =>
  new Promise<string>((done) =>
    server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${(server.address() as { port: number }).port}`)),
  )

const postJson = (base: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })

const completion = (content: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }] }), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })

const applyCommands = (state: State, commands: Parameters<typeof run>[1][]) => {
  let next = state
  for (const command of commands) next = run(next, command).state
  return next
}

const assistItem = (title: string, fields: Partial<AssistItem> = {}): AssistItem => ({
  title,
  description: '',
  dueDate: null,
  dueTime: null,
  priority: 4,
  labels: [],
  ...fields,
})
const addsProject = (commands: Parameters<typeof run>[1][]) =>
  commands.some((command) => command.type === 'add' && command.kind === 'projects')

let unconfiguredUrl = ''
let unconfiguredStore: ReturnType<typeof openStore>
let mockUrl = ''
let mockStore: ReturnType<typeof openStore>
let securedUrl = ''
let providerUrl = ''
let providerStore: ReturnType<typeof openStore>

let providerHandler: typeof fetch = async () => {
  throw new Error('unset provider handler')
}
const providerCalls: { url: string; init: RequestInit; body: Record<string, unknown> }[] = []
const providerFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
  providerCalls.push({ url: String(input), init: init ?? {}, body })
  return providerHandler(input, init)
}) as typeof fetch

before(async () => {
  const disabled = makeApp({ ai: createAi({}) })
  unconfiguredStore = disabled.store
  unconfiguredUrl = await listen(disabled.app.server)

  const mock = makeApp({ ai: createAi({ mock: true }) })
  mockStore = mock.store
  mockUrl = await listen(mock.app.server)

  const secured = makeApp({ token: 'owner-token', people: { sam: 'sam-token' }, ai: createAi({ mock: true }) })
  securedUrl = await listen(secured.app.server)

  const provider = makeApp({
    ai: createAi({
      endpoint: 'https://ai.example/v1/chat/completions',
      model: 'test-model',
      key: 'super-secret-key',
      fetch: providerFetch,
      timeoutMs: 80,
    }),
  })
  providerStore = provider.store
  providerUrl = await listen(provider.app.server)
})

after(() => {
  for (const app of apps) (app.close(), app.server.closeAllConnections(), app.server.close())
  for (const store of stores) store.close()
  rmSync(dir, { recursive: true, force: true })
})

test('input validation accepts only action, text and an optional real date', () => {
  assert.deepEqual(normalizeAssistInput({ action: 'capture', text: '  Buy milk  ', today: '2026-12-30' }), {
    action: 'capture',
    text: 'Buy milk',
    today: '2026-12-30',
  })
})

test('input validation is strict and minimal', () => {
  assert.throws(() => normalizeAssistInput(null), /JSON object/)
  assert.throws(() => normalizeAssistInput([]), /JSON object/)
  assert.throws(() => normalizeAssistInput({ action: 'other', text: 'x' }), /capture or subtasks/)
  assert.throws(() => normalizeAssistInput({ action: 'capture', text: '   ' }), /Tell Assist/)
  assert.throws(() => normalizeAssistInput({ action: 'capture', text: 'x'.repeat(4001) }), /4000/)
  assert.throws(() => normalizeAssistInput({ action: 'capture', text: 'x', today: '2026-02-31' }), /valid YYYY-MM-DD/)
  assert.throws(() => normalizeAssistInput({ action: 'capture', text: 'x', endpoint: 'https://evil.example' }), /Unexpected field/)
  assert.throws(() => normalizeAssistInput({ action: 'capture', text: 'x', model: 'other' }), /Unexpected field/)
})

test('item validation bounds fields and rejects malformed output', () => {
  assert.deepEqual(normalizeAssistItem({ title: '  Plan launch  ', labels: ['Home', '@home', 'phone'] }), {
    title: 'Plan launch',
    description: '',
    dueDate: null,
    dueTime: null,
    priority: 4,
    labels: ['Home', 'phone'],
  })
  assert.throws(() => normalizeAssistItem({ title: '', priority: 1 }), /needs a title/)
  assert.throws(() => normalizeAssistItem({ title: 'x'.repeat(201) }), /200/)
  assert.throws(() => normalizeAssistItem({ title: 'x', description: 'y'.repeat(501) }), /500/)
  assert.throws(() => normalizeAssistItem({ title: 'x', dueDate: '2026-02-31' }), /YYYY-MM-DD/)
  assert.throws(() => normalizeAssistItem({ title: 'x', dueDate: '2026-12-31', dueTime: '25:00' }), /HH:MM/)
  assert.throws(() => normalizeAssistItem({ title: 'x', dueTime: '09:00' }), /needs a due date/)
  assert.throws(() => normalizeAssistItem({ title: 'x', priority: 5 }), /1 to 4/)
  assert.throws(() => normalizeAssistItem({ title: 'x', priority: 1.5 }), /1 to 4/)
  assert.throws(() => normalizeAssistItem({ title: 'x', labels: ['a,b'] }), /without commas/)
  assert.throws(() => normalizeAssistItem({ title: 'x', labels: Array.from({ length: 9 }, (_, i) => `l${i}`) }), /up to 8/)
  assert.throws(() => normalizeAssistItem({ title: 'x', extra: true }), /Unexpected item field/)
  assert.throws(() => normalizeAssistItems([]), /did not suggest/)
  assert.throws(() => normalizeAssistItems(Array.from({ length: 21 }, () => ({ title: 'x' }))), /20 items or fewer/)
})

test('model content parsing is strict about shape', () => {
  const parsed = parseAssistContent('```json\n{"items":[{"title":"One","priority":2,"dueDate":"2026-12-31","dueTime":"09:30"}]}\n```', 'capture')
  assert.deepEqual(parsed, {
    action: 'capture',
    items: [{ title: 'One', description: '', dueDate: '2026-12-31', dueTime: '09:30', priority: 2, labels: [] }],
  })
  assert.throws(() => parseAssistContent('not json', 'capture'), /valid JSON/)
  assert.throws(() => parseAssistContent('{"items":[],"extra":1}', 'capture'), /Unexpected model field/)
  assert.throws(() => parseAssistContent('[]', 'capture'), /object/)
  assert.throws(() => parseAssistContent('{"items":[{"title":"x","unknown":1}]}', 'capture'), /Unexpected item field/)
})

test('preview commands store edited fields verbatim and create subtasks under a parent', () => {
  const state = emptyState()
  const capture = assistPreviewToCommands(
    state,
    'capture',
    [
      {
        title: 'Call tomorrow #Home p1',
        description: 'Synthetic note',
        dueDate: '2026-12-31',
        dueTime: '09:30',
        priority: 2,
        labels: ['phone', 'phone'],
      },
      { title: 'Buy milk', description: '', dueDate: null, dueTime: null, priority: 4, labels: ['home'] },
    ],
    {},
  )
  const captured = applyCommands(state, capture.commands)
  const tasks = Object.values(captured.tasks)
  assert.equal(tasks.length, 2)
  const first = tasks.find((task) => task.title === 'Call tomorrow #Home p1')!
  assert.equal(first.projectId, 'inbox')
  assert.deepEqual(first.due, { date: '2026-12-31', time: '09:30' })
  assert.equal(first.priority, 2)
  assert.equal(first.description, 'Synthetic note')
  assert.deepEqual(first.labels, ['phone'])
  assert.equal(Object.values(captured.labels).length, 2)
  const second = tasks.find((task) => task.title === 'Buy milk')!
  assert.equal(second.due, null)
  assert.deepEqual(second.labels, ['home'])

  const breakdown = assistPreviewToCommands(
    state,
    'subtasks',
    [
      { title: 'Draft outline', description: '', dueDate: null, dueTime: null, priority: 3, labels: [] },
      { title: 'Review notes', description: '', dueDate: '2027-01-02', dueTime: null, priority: 4, labels: [] },
    ],
    { parentTitle: 'Plan the launch' },
  )
  const nested = applyCommands(state, breakdown.commands)
  const parent = Object.values(nested.tasks).find((task) => task.title === 'Plan the launch')!
  assert.ok(parent)
  const children = Object.values(nested.tasks).filter((task) => task.parentId === parent.id)
  assert.deepEqual(children.map((task) => task.title).sort(), ['Draft outline', 'Review notes'])
  assert.ok(children.every((task) => task.projectId === 'inbox'))
  assert.equal(children.find((task) => task.title === 'Review notes')!.due?.date, '2027-01-02')

  assert.throws(() => assistPreviewToCommands(state, 'subtasks', [], { parentTitle: 'x' }), /did not suggest/)
})

test('subtasks can attach to an existing task and reject invalid parents', () => {
  const state = emptyState()
  const base = assistPreviewToCommands(
    state,
    'capture',
    [{ title: 'Existing task', description: '', dueDate: null, dueTime: null, priority: 4, labels: [] }],
    {},
  )
  const withTask = applyCommands(state, base.commands)
  const parent = Object.values(withTask.tasks)[0]!
  const attached = assistPreviewToCommands(
    withTask,
    'subtasks',
    [{ title: 'First step', description: '', dueDate: null, dueTime: null, priority: 4, labels: [] }],
    { parentTaskId: parent.id },
  )
  const attachedState = applyCommands(withTask, attached.commands)
  const child = Object.values(attachedState.tasks).find((task) => task.title === 'First step')!
  assert.equal(child.parentId, parent.id)
  assert.throws(() => assistPreviewToCommands(withTask, 'subtasks', [{ title: 'x', description: '', dueDate: null, dueTime: null, priority: 4, labels: [] }], { parentTaskId: 'missing' }), /no longer exists/)
  assert.throws(() => assistPreviewToCommands(withTask, 'subtasks', [{ title: 'x', description: '', dueDate: null, dueTime: null, priority: 4, labels: [] }], { parentTitle: '   ' }), /Parent task needs a title/)
})

test('archived project contexts fall back to Inbox without duplicate projects for direct and nested projects', () => {
  const state = applyCommands(emptyState(), [
    add('projects', { id: 'p-archived', name: 'Archived Direct', archived: true, order: 1 }),
    add('projects', { id: 'p-child', name: 'Child Of Archived', parentId: 'p-archived', order: 2 }),
    add('sections', { id: 's-archived', name: 'Archived Section', projectId: 'p-archived', order: 1 }),
  ])
  const projectIds = Object.keys(state.projects).sort()
  for (const [caseName, projectId, sectionId] of [
    ['direct', 'p-archived', 's-archived'],
    ['nested', 'p-child', undefined],
  ] as const) {
    const captured = assistPreviewToCommands(state, 'capture', [assistItem(`Captured in ${caseName}`)], {
      context: { projectId, sectionId },
    })
    assert.equal(addsProject(captured.commands), false, `${caseName} capture must not create a project`)
    const capturedState = applyCommands(state, captured.commands)
    const task = Object.values(capturedState.tasks).find((candidate) => candidate.title === `Captured in ${caseName}`)!
    assert.equal(task.projectId, INBOX, `${caseName} capture falls back to Inbox`)
    assert.equal(task.sectionId, null, `${caseName} capture drops the archived section`)
    assert.deepEqual(Object.keys(capturedState.projects).sort(), projectIds, `${caseName} capture does not duplicate projects`)

    const brokenDown = assistPreviewToCommands(state, 'subtasks', [assistItem(`Subtask in ${caseName}`)], {
      parentTitle: `Parent in ${caseName}`,
      context: { projectId, sectionId },
    })
    assert.equal(addsProject(brokenDown.commands), false, `${caseName} subtasks must not create a project`)
    const nestedState = applyCommands(state, brokenDown.commands)
    const parent = Object.values(nestedState.tasks).find((candidate) => candidate.title === `Parent in ${caseName}`)!
    const child = Object.values(nestedState.tasks).find((candidate) => candidate.title === `Subtask in ${caseName}`)!
    assert.equal(parent.projectId, INBOX, `${caseName} generated parent falls back to Inbox`)
    assert.equal(child.projectId, INBOX, `${caseName} generated subtask falls back to Inbox`)
    assert.equal(child.parentId, parent.id, `${caseName} subtask stays attached to its generated parent`)
    assert.deepEqual(Object.keys(nestedState.projects).sort(), projectIds, `${caseName} subtasks do not duplicate projects`)
  }
})

test('subtasks refuse an existing parent in an archived project or branch and create nothing', () => {
  const state = applyCommands(emptyState(), [
    add('projects', { id: 'p-archived', name: 'Archived Parent Project', archived: true, order: 1 }),
    add('projects', { id: 'p-child', name: 'Child Of Archived Parent', parentId: 'p-archived', order: 2 }),
    add('tasks', { id: 't-direct', title: 'Direct archived parent', projectId: 'p-archived', order: 1 }),
    add('tasks', { id: 't-nested', title: 'Nested archived parent', projectId: 'p-child', order: 2 }),
  ])
  for (const [caseName, parentTaskId, projectId] of [
    ['direct', 't-direct', 'p-archived'],
    ['nested', 't-nested', 'p-child'],
  ] as const) {
    assert.throws(
      () =>
        assistPreviewToCommands(state, 'subtasks', [assistItem('Refused subtask')], {
          parentTaskId,
          context: { projectId },
        }),
      (error: unknown) => {
        assert.ok(error instanceof AssistValidationError, `${caseName} must raise a validation error`)
        assert.match(error.message, /in an archived project/i)
        assert.match(error.message, /Restore the project before adding subtasks/i)
        return true
      },
    )
  }
  assert.equal(Object.keys(state.tasks).length, 2)
  assert.equal(Object.keys(state.projects).length, 3)
})

test('timed Assist items persist default at-time reminders for capture and direct or generated subtasks', () => {
  const state = applyCommands(emptyState(), [
    add('projects', { id: 'p-active', name: 'Active Project', order: 1 }),
    add('tasks', { id: 't-existing', title: 'Existing active parent', projectId: 'p-active', order: 1 }),
  ])
  const timed = assistItem('Timed item', { dueDate: '2027-01-05', dueTime: '09:30' })
  const untimed = assistItem('Untimed item', { dueDate: '2027-01-06' })
  const remindersFor = (next: State, title: string) => {
    const task = Object.values(next.tasks).find((candidate) => candidate.title === title)!
    return { task, reminders: Object.values(next.reminders).filter((reminder) => reminder.taskId === task.id) }
  }

  const captured = applyCommands(
    state,
    assistPreviewToCommands(state, 'capture', [timed, untimed], { context: { projectId: 'p-active' } }).commands,
  )
  const capturedTimed = remindersFor(captured, 'Timed item')
  assert.equal(capturedTimed.task.projectId, 'p-active')
  assert.equal(capturedTimed.reminders.length, 1)
  assert.equal(capturedTimed.reminders[0]!.minutesBefore, 0)
  assert.equal(capturedTimed.reminders[0]!.at, null)
  assert.equal(remindersFor(captured, 'Untimed item').reminders.length, 0)

  const withNewParent = applyCommands(
    state,
    assistPreviewToCommands(state, 'subtasks', [timed, untimed], {
      parentTitle: 'Generated timed parent',
      context: { projectId: 'p-active' },
    }).commands,
  )
  const generatedParent = Object.values(withNewParent.tasks).find((task) => task.title === 'Generated timed parent')!
  assert.equal(
    Object.values(withNewParent.reminders).filter((reminder) => reminder.taskId === generatedParent.id).length,
    0,
    'the generated parent keeps no reminder',
  )
  const generatedTimed = remindersFor(withNewParent, 'Timed item')
  assert.equal(generatedTimed.task.parentId, generatedParent.id)
  assert.equal(generatedTimed.reminders.length, 1)
  assert.equal(generatedTimed.reminders[0]!.minutesBefore, 0)
  assert.equal(remindersFor(withNewParent, 'Untimed item').reminders.length, 0)

  const withExistingParent = applyCommands(
    state,
    assistPreviewToCommands(state, 'subtasks', [timed, untimed], { parentTaskId: 't-existing' }).commands,
  )
  const existingTimed = remindersFor(withExistingParent, 'Timed item')
  assert.equal(existingTimed.task.parentId, 't-existing')
  assert.equal(existingTimed.task.projectId, 'p-active')
  assert.equal(existingTimed.reminders.length, 1)
  assert.equal(existingTimed.reminders[0]!.minutesBefore, 0)
  assert.equal(remindersFor(withExistingParent, 'Untimed item').reminders.length, 0)
})

test('unconfigured server reports disabled and refuses assist without calling a model', async () => {
  const status = (await (await fetch(`${unconfiguredUrl}/api/assist/status`)).json()) as Record<string, unknown>
  assert.deepEqual(status, { enabled: false })
  const res = await postJson(unconfiguredUrl, '/api/assist', { action: 'capture', text: 'Buy milk' })
  assert.equal(res.status, 503)
  assert.match((await res.json()).error, /not configured/)
  const rev = unconfiguredStore.rev
  assert.equal(unconfiguredStore.rev, rev)
})

test('assist routes require authorisation and never expose server config', async () => {
  assert.equal((await fetch(`${securedUrl}/api/assist/status`)).status, 401)
  assert.equal((await postJson(securedUrl, '/api/assist', { action: 'capture', text: 'Buy milk' })).status, 401)
  const auth = { Authorization: 'Bearer sam-token' }
  const statusRes = await fetch(`${securedUrl}/api/assist/status`, { headers: auth })
  assert.equal(statusRes.status, 200)
  const text = await statusRes.text()
  assert.deepEqual(JSON.parse(text), { enabled: true })
  assert.doesNotMatch(text, /owner-token|sam-token|endpoint|model|key/i)
  const res = await postJson(securedUrl, '/api/assist', { action: 'capture', text: 'Buy milk' }, auth)
  assert.equal(res.status, 200)
  const body = (await res.json()) as { action: string; items: unknown[] }
  assert.equal(body.action, 'capture')
  assert.equal(body.items.length, 1)
})

test('mock provider returns strict suggestions without creating tasks or accepting extra input', async () => {
  const rev = mockStore.rev
  const res = await postJson(mockUrl, '/api/assist', {
    action: 'capture',
    text: 'Call the bank tomorrow @phone p1\nBuy milk @home',
    today: '2026-12-30',
  })
  assert.equal(res.status, 200)
  const body = (await res.json()) as { action: string; items: { title: string; dueDate: string | null; priority: number; labels: string[] }[] }
  assert.equal(body.action, 'capture')
  assert.deepEqual(body.items.map((item) => item.title), ['Call the bank', 'Buy milk'])
  assert.equal(body.items[0]!.dueDate, '2026-12-31')
  assert.equal(body.items[0]!.priority, 1)
  assert.deepEqual(body.items[0]!.labels, ['phone'])
  assert.equal(body.items[1]!.dueDate, null)
  assert.deepEqual(body.items[1]!.labels, ['home'])
  assert.equal(mockStore.rev, rev)
  assert.equal(Object.keys(mockStore.state.tasks).length, 0)

  const subtasks = await postJson(mockUrl, '/api/assist', { action: 'subtasks', text: 'Plan the launch' })
  assert.equal(subtasks.status, 200)
  const nested = (await subtasks.json()) as { action: string; items: { title: string }[] }
  assert.equal(nested.action, 'subtasks')
  assert.equal(nested.items.length, 3)
  assert.match(nested.items[0]!.title, /^Plan: Plan the launch/)

  assert.equal((await postJson(mockUrl, '/api/assist', { action: 'capture', text: '' })).status, 400)
  assert.equal((await postJson(mockUrl, '/api/assist', { action: 'capture', text: 'x', endpoint: 'https://evil.example' })).status, 400)
  assert.equal((await postJson(mockUrl, '/api/assist', { action: 'capture', text: 'x', model: 'other' })).status, 400)
  assert.equal((await postJson(mockUrl, '/api/assist', { action: 'nope', text: 'x' })).status, 400)
  assert.equal((await postJson(mockUrl, '/api/assist', { action: 'capture', text: 'x'.repeat(4001) })).status, 400)
  const wrongType = await fetch(`${mockUrl}/api/assist`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })
  assert.equal(wrongType.status, 415)
  const tooBig = await postJson(mockUrl, '/api/assist', { action: 'capture', text: 'x'.repeat(17_000) })
  assert.equal(tooBig.status, 413)
  assert.equal(mockStore.rev, rev)
})

test('configured provider receives only fixed endpoint, key and minimal user input', async () => {
  providerCalls.length = 0
  providerHandler = async () =>
    completion({
      items: [
        { title: 'Ship the build', description: 'Synthetic', dueDate: '2026-12-31', dueTime: '10:00', priority: 2, labels: ['work'] },
      ],
    })
  const res = await postJson(providerUrl, '/api/assist', {
    action: 'capture',
    text: 'Ship the build tomorrow 10am',
    today: '2026-12-30',
  })
  assert.equal(res.status, 200)
  const result = (await res.json()) as { action: string; items: { title: string; dueDate: string; dueTime: string; priority: number; labels: string[] }[] }
  assert.deepEqual(result, {
    action: 'capture',
    items: [
      { title: 'Ship the build', description: 'Synthetic', dueDate: '2026-12-31', dueTime: '10:00', priority: 2, labels: ['work'] },
    ],
  })
  assert.equal(providerCalls.length, 1)
  const call = providerCalls[0]!
  assert.equal(call.url, 'https://ai.example/v1/chat/completions')
  assert.equal((call.init.headers as Record<string, string>).Authorization, 'Bearer super-secret-key')
  assert.equal(call.body.model, 'test-model')
  assert.equal(call.body.stream, false)
  const messages = call.body.messages as { role: string; content: string }[]
  assert.equal(messages[0]!.role, 'system')
  assert.equal(messages[1]!.role, 'user')
  const userPayload = JSON.parse(messages[1]!.content) as Record<string, unknown>
  assert.deepEqual(userPayload, { action: 'capture', today: '2026-12-30', text: 'Ship the build tomorrow 10am' })
  assert.doesNotMatch(messages[0]!.content + messages[1]!.content, /super-secret-key/)
  assert.equal(Object.keys(providerStore.state.tasks).length, 0)

  // A client cannot choose another endpoint or model: the extra field is refused before any provider call.
  const before = providerCalls.length
  const fixed = await postJson(providerUrl, '/api/assist', {
    action: 'capture',
    text: 'x',
    endpoint: 'https://evil.example/v1',
    model: 'evil-model',
  })
  assert.equal(fixed.status, 400)
  assert.equal(providerCalls.length, before)

  // A remembered token is not forwarded to the provider.
  providerCalls.length = 0
  providerHandler = async () => completion({ items: [{ title: 'Scoped task' }] })
  const scoped = makeApp({
    token: 'owner-token',
    ai: createAi({
      endpoint: 'https://ai.example/v1/chat/completions',
      model: 'test-model',
      key: 'super-secret-key',
      fetch: providerFetch,
    }),
  })
  const scopedUrl = await listen(scoped.app.server)
  const ok = await postJson(scopedUrl, '/api/assist', { action: 'capture', text: 'Private note' }, { Authorization: 'Bearer owner-token' })
  assert.equal(ok.status, 200)
  assert.equal(providerCalls.length, 1)
  assert.doesNotMatch(JSON.stringify(providerCalls[0]!.body), /owner-token|super-secret-key/)
})

test('invalid or failing provider answers become safe errors without leaking details', async () => {
  const badCases: unknown[] = [
    'not json at all',
    { items: [] },
    { items: [{ title: 'x', priority: 9 }] },
    { items: [{ title: 'x', dueDate: '2026-02-31' }] },
    { items: [{ title: 'x' }], extra: true },
    { items: Array.from({ length: 21 }, () => ({ title: 'x' })) },
    { wrong: [] },
  ]
  for (const content of badCases) {
    providerHandler = async () => completion(content)
    const res = await postJson(providerUrl, '/api/assist', { action: 'capture', text: 'x' })
    assert.equal(res.status, 502)
    const text = await res.text()
    assert.match(text, /invalid response/)
    assert.doesNotMatch(text, /super-secret-key|x{5,}/i)
  }

  providerHandler = async () => new Response('provider-secret-detail', { status: 500 })
  const failed = await postJson(providerUrl, '/api/assist', { action: 'capture', text: 'x' })
  assert.equal(failed.status, 502)
  const failedText = await failed.text()
  assert.match(failedText, /provider request failed/)
  assert.doesNotMatch(failedText, /provider-secret-detail|super-secret-key/)

  providerHandler = async () => new Response(JSON.stringify({ choices: [] }), { status: 200 })
  assert.equal((await postJson(providerUrl, '/api/assist', { action: 'capture', text: 'x' })).status, 502)

  providerHandler = async () => completion({ items: [{ title: 'x' }] }, 200, { 'Content-Length': '999999' })
  assert.equal((await postJson(providerUrl, '/api/assist', { action: 'capture', text: 'x' })).status, 502)

  providerHandler = async () => {
    throw new Error('socket failed with super-secret-key')
  }
  const thrown = await postJson(providerUrl, '/api/assist', { action: 'capture', text: 'x' })
  assert.equal(thrown.status, 502)
  assert.doesNotMatch(await thrown.text(), /socket failed|super-secret-key/)
})

test('provider timeouts stop waiting and return a timeout error', async () => {
  providerHandler = (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal
      const abort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
      if (signal?.aborted) abort()
      else signal?.addEventListener('abort', abort, { once: true })
    })
  const started = Date.now()
  const res = await postJson(providerUrl, '/api/assist', { action: 'capture', text: 'x' })
  const elapsed = Date.now() - started
  assert.equal(res.status, 504)
  assert.match((await res.json()).error, /timed out/)
  assert.ok(elapsed < 2_000, `timeout took ${elapsed}ms`)
})

test('aiFromEnv stays off unless complete and supports the deterministic mock', async () => {
  const warn = console.warn
  const warnings: string[] = []
  console.warn = (...args: unknown[]) => warnings.push(args.join(' '))
  try {
    assert.equal(aiFromEnv({}).enabled, false)
    assert.equal(aiFromEnv({ TICKUMAMI_AI_ENDPOINT: 'https://ai.example/v1/chat/completions' }).enabled, false)
    assert.equal(aiFromEnv({ TICKUMAMI_AI_ENDPOINT: 'https://ai.example/v1/chat/completions', TICKUMAMI_AI_MODEL: 'm', TICKUMAMI_AI_KEY: 'k' }).enabled, true)
    assert.equal(aiFromEnv({ TICKUMAMI_AI_ENDPOINT: 'ftp://ai.example', TICKUMAMI_AI_MODEL: 'm' }).enabled, false)
    assert.equal(aiFromEnv({ TICKUMAMI_AI_ENDPOINT: 'https://user:pw@ai.example/v1', TICKUMAMI_AI_MODEL: 'm' }).enabled, false)
    assert.ok(warnings.every((line) => !line.includes('user:pw') && !line.includes('super-secret-key')))
  } finally {
    console.warn = warn
  }

  const mock = aiFromEnv({ TICKUMAMI_AI_MOCK: '1' })
  assert.equal(mock.enabled, true)
  const result = await mock.assist({ action: 'capture', text: 'One today\nTwo', today: '2026-12-30' })
  assert.equal(result.items.length, 2)
  assert.equal(result.items[0]!.dueDate, '2026-12-30')
  assert.equal(result.items[1]!.dueDate, null)

  const calls: { url: string; auth: string }[] = []
  const envAi = aiFromEnv(
    {
      TICKUMAMI_AI_ENDPOINT: 'https://admin.example/v1/chat/completions',
      TICKUMAMI_AI_MODEL: 'env-model',
      TICKUMAMI_AI_KEY: 'env-secret',
      TICKUMAMI_AI_TIMEOUT_MS: '500',
    },
    {
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), auth: (init?.headers as Record<string, string>).Authorization! })
        return completion({ items: [{ title: 'Env task' }] })
      }) as typeof fetch,
    },
  )
  assert.equal(envAi.enabled, true)
  const envResult = await envAi.assist({ action: 'capture', text: 'Env task' })
  assert.equal(envResult.items[0]!.title, 'Env task')
  assert.deepEqual(calls, [{ url: 'https://admin.example/v1/chat/completions', auth: 'Bearer env-secret' }])
})

test('disabled provider rejects directly with a disabled error', async () => {
  const ai = createAi({})
  assert.equal(ai.enabled, false)
  await assert.rejects(() => ai.assist({ action: 'capture', text: 'x' }), (error: unknown) => error instanceof AiError && error.code === 'disabled')
})
