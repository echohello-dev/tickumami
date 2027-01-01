import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emptyState } from '../src/core/reducer.ts'
import type { State, Task } from '../src/core/types.ts'
import {
  disableNotifications,
  enableNotifications,
  enableNotificationsStructured,
  localRemindersEnabled,
  NOTIFY_PREFERENCE_KEY,
  notificationStatusCopy,
  readNotificationStatus,
  registerPush,
  runLocalReminders,
  sendTestNotification,
  type NotificationDeps,
  type NotificationHandle,
  type NotificationStorage,
  type ServiceWorkerHandle,
} from '../src/web/notifications.ts'

interface ShownNotification {
  title: string
  options?: NotificationOptions
}

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  const storage: NotificationStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  }
  return { storage, values }
}

function fakeNotification(initial: NotificationPermission = 'default', grant: NotificationPermission = initial) {
  const shown: ShownNotification[] = []
  let permission = initial
  let requests = 0
  const Ctor = function (this: unknown, title: string, options?: NotificationOptions) {
    shown.push({ title, options })
  } as unknown as NotificationHandle
  Object.defineProperty(Ctor, 'permission', { get: () => permission, configurable: true })
  Ctor.requestPermission = async () => {
    requests++
    permission = grant
    return permission
  }
  return {
    notification: Ctor,
    shown,
    get requests() {
      return requests
    },
    get permission() {
      return permission
    },
    setPermission(next: NotificationPermission) {
      permission = next
    },
  }
}

function fakePush(options: { subscribeError?: boolean; showNotification?: boolean } = {}) {
  const shown: ShownNotification[] = []
  let current: { endpoint: string; unsubscribed: boolean; unsubscribe: () => Promise<boolean> } | null = null
  let subscriptions = 0
  let lastOptions: PushSubscriptionOptionsInit | undefined

  const makeSubscription = (endpoint: string) => {
    const subscription = {
      endpoint,
      unsubscribed: false,
      async unsubscribe() {
        subscription.unsubscribed = true
        current = null
        return true
      },
    }
    return subscription
  }

  const manager = {
    async subscribe(subscribeOptions: PushSubscriptionOptionsInit) {
      subscriptions++
      lastOptions = subscribeOptions
      if (options.subscribeError) throw new Error('push unavailable')
      current = makeSubscription('https://push.example/device')
      return current
    },
    async getSubscription() {
      return current
    },
  }

  const registration = {
    pushManager: manager,
    ...(options.showNotification === false
      ? {}
      : {
          async showNotification(title: string, notificationOptions?: NotificationOptions) {
            shown.push({ title, options: notificationOptions })
          },
        }),
  }

  const serviceWorker: ServiceWorkerHandle = {
    async getRegistration() {
      return registration
    },
  }

  return {
    serviceWorker,
    manager,
    shown,
    get current() {
      return current
    },
    get subscriptions() {
      return subscriptions
    },
    get lastOptions() {
      return lastOptions
    },
    setSubscribed() {
      current = makeSubscription('https://push.example/existing')
      return current
    },
  }
}

function fakeFetch(options: { key?: string | null; keyStatus?: number; saveStatus?: number } = {}) {
  const calls: { url: string; init?: RequestInit }[] = []
  const request = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    calls.push({ url, init })
    if (url === '/api/push/key') {
      return new Response(JSON.stringify({ key: options.key === undefined ? 'fixture-key' : options.key }), {
        status: options.keyStatus ?? 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (url === '/api/push/subscribe') {
      const status = options.saveStatus ?? 200
      return new Response(JSON.stringify({ ok: status < 300 }), { status })
    }
    return new Response(null, { status: 404 })
  }) as typeof fetch
  return { request, calls }
}

function reminderState(): State {
  const state = emptyState()
  const task = (id: string, title: string, extra: Partial<Task> = {}): Task => ({
    id,
    title,
    description: '',
    projectId: 'inbox',
    sectionId: null,
    parentId: null,
    priority: 4,
    labels: [],
    due: null,
    deadline: null,
    duration: null,
    order: 0,
    createdAt: '2026-12-30T00:00:00.000Z',
    completedAt: null,
    uncompletable: false,
    collapsed: false,
    assignee: null,
    ...extra,
  })
  state.tasks.due = task('due', 'Due soon', { due: { date: '2026-12-30', time: '09:00' } })
  state.tasks.done = task('done', 'Already done', { due: { date: '2026-12-30', time: '09:00' }, completedAt: '2026-12-30T08:55:00.000Z' })
  state.tasks.other = task('other', 'Someone else', { due: { date: '2026-12-30', time: '09:00' }, assignee: 'sam' })
  state.tasks.mine = task('mine', 'Mine too', { due: { date: '2026-12-30', time: '09:10' }, assignee: 'alex' })
  state.reminders.r1 = { id: 'r1', taskId: 'due', minutesBefore: null, at: '2026-12-30T09:00:00.000Z', urgent: false }
  state.reminders.r2 = { id: 'r2', taskId: 'done', minutesBefore: null, at: '2026-12-30T09:00:00.000Z', urgent: false }
  state.reminders.r3 = { id: 'r3', taskId: 'other', minutesBefore: null, at: '2026-12-30T09:00:00.000Z', urgent: false }
  state.reminders.r4 = { id: 'r4', taskId: 'mine', minutesBefore: null, at: '2026-12-30T09:10:00.000Z', urgent: true }
  state.reminders.old = { id: 'old', taskId: 'due', minutesBefore: null, at: '2026-12-30T07:00:00.000Z', urgent: false }
  state.reminders.future = { id: 'future', taskId: 'due', minutesBefore: null, at: '2026-12-30T10:00:00.000Z', urgent: false }
  return state
}

test('status reads without prompting and reports unsupported, off, denied and granted states', async () => {
  const { storage } = memoryStorage()
  const unsupported = await readNotificationStatus({ notification: null, serviceWorker: null, storage })
  assert.deepEqual(unsupported, {
    supported: false,
    permission: 'unsupported',
    enabled: false,
    delivery: 'off',
    pushSupported: false,
    push: false,
    reason: 'unsupported',
  })
  assert.equal(notificationStatusCopy(unsupported).label, 'Unavailable')
  assert.match(notificationStatusCopy(unsupported).hint ?? '', /HTTPS/)

  const insecureNotif = fakeNotification('granted')
  const insecure = await readNotificationStatus({ notification: insecureNotif.notification, serviceWorker: null, storage, secure: false })
  assert.equal(insecure.supported, false)
  assert.equal(insecure.enabled, false)
  assert.equal(insecureNotif.requests, 0)

  const defaultNotif = fakeNotification('default')
  const off = await readNotificationStatus({ notification: defaultNotif.notification, serviceWorker: null, storage })
  assert.equal(off.permission, 'default')
  assert.equal(off.enabled, false)
  assert.equal(off.delivery, 'off')
  assert.equal(defaultNotif.requests, 0)
  assert.match(notificationStatusCopy(off).hint ?? '', /ask your browser for permission/)

  const deniedNotif = fakeNotification('denied')
  const denied = await readNotificationStatus({ notification: deniedNotif.notification, serviceWorker: null, storage })
  assert.equal(denied.permission, 'denied')
  assert.equal(denied.reason, 'denied')
  assert.equal(deniedNotif.requests, 0)
  assert.match(notificationStatusCopy(denied).hint ?? '', /browser settings/)

  const grantedNotif = fakeNotification('granted')
  const on = await readNotificationStatus({ notification: grantedNotif.notification, serviceWorker: null, storage })
  assert.equal(on.enabled, true)
  assert.equal(on.delivery, 'local')
  assert.equal(grantedNotif.requests, 0)

  const { storage: offStorage } = memoryStorage({ [NOTIFY_PREFERENCE_KEY]: 'off' })
  const offPref = await readNotificationStatus({ notification: grantedNotif.notification, serviceWorker: null, storage: offStorage })
  assert.equal(offPref.enabled, false)
  assert.equal(offPref.delivery, 'off')
  assert.match(notificationStatusCopy(offPref).detail, /still allowed/)
})

test('status distinguishes background push from foreground-only delivery', async () => {
  const { storage } = memoryStorage()
  const notif = fakeNotification('granted')
  const push = fakePush()

  const local = await readNotificationStatus({ notification: notif.notification, serviceWorker: push.serviceWorker, storage })
  assert.equal(local.delivery, 'local')
  assert.equal(local.pushSupported, true)
  assert.equal(local.push, false)
  assert.match(notificationStatusCopy(local).label, /while app is open/)

  const fetchMock = fakeFetch()
  const result = await enableNotificationsStructured({ notification: notif.notification, serviceWorker: push.serviceWorker, storage, fetch: fetchMock.request })
  assert.equal(result.ok, true)
  assert.equal(result.status.delivery, 'push')
  assert.equal(result.status.push, true)
  assert.equal(result.message, 'On, including when the app is closed.')
  assert.match(notificationStatusCopy(result.status).label, /works when closed/)

  const { storage: fresh } = memoryStorage()
  const uncertain: ServiceWorkerHandle = {
    async getRegistration() {
      return {
        pushManager: {
          subscribe: async () => ({ endpoint: 'https://push.example/device' }),
          async getSubscription() {
            throw new Error('permission query failed')
          },
        },
      }
    },
  }
  const unconfirmed = await readNotificationStatus({ notification: notif.notification, serviceWorker: uncertain, storage: fresh })
  assert.equal(unconfirmed.pushSupported, true)
  assert.equal(unconfirmed.push, false)
  assert.equal(unconfirmed.delivery, 'local')
})

test('turning reminders on is the only prompt and confirms background push', async () => {
  const { storage, values } = memoryStorage()
  const notif = fakeNotification('default', 'granted')
  const push = fakePush()
  const { request, calls } = fakeFetch()

  const before = await readNotificationStatus({ notification: notif.notification, serviceWorker: push.serviceWorker, storage })
  assert.equal(before.enabled, false)
  assert.equal(notif.requests, 0)

  const result = await enableNotificationsStructured({ notification: notif.notification, serviceWorker: push.serviceWorker, storage, fetch: request })
  assert.equal(notif.requests, 1)
  assert.equal(values.get(NOTIFY_PREFERENCE_KEY), 'on')
  assert.equal(result.ok, true)
  assert.equal(result.status.delivery, 'push')
  assert.equal(result.message, 'On, including when the app is closed.')
  assert.equal(push.subscriptions, 1)
  assert.equal(push.lastOptions?.userVisibleOnly, true)
  assert.equal(push.lastOptions?.applicationServerKey, 'fixture-key')
  assert.deepEqual(
    calls.map((call) => call.url),
    ['/api/push/key', '/api/push/subscribe'],
  )
  assert.deepEqual(JSON.parse(String(calls[1]!.init?.body)), { endpoint: 'https://push.example/device' })
})

test('dismissed or blocked permission stays off without calling push', async () => {
  const { storage, values } = memoryStorage()
  const dismissed = fakeNotification('default', 'default')
  const push = fakePush()
  const { request, calls } = fakeFetch()

  const result = await enableNotificationsStructured({ notification: dismissed.notification, serviceWorker: push.serviceWorker, storage, fetch: request })
  assert.equal(dismissed.requests, 1)
  assert.equal(result.ok, false)
  assert.equal(result.status.enabled, false)
  assert.match(result.message, /Permission was not given/)
  assert.equal(values.has(NOTIFY_PREFERENCE_KEY), false)
  assert.equal(push.subscriptions, 0)
  assert.equal(calls.length, 0)

  const blocked = fakeNotification('denied')
  const blockedResult = await enableNotificationsStructured({ notification: blocked.notification, serviceWorker: push.serviceWorker, storage, fetch: request })
  assert.equal(blocked.requests, 0)
  assert.equal(blockedResult.ok, false)
  assert.match(blockedResult.message, /blocked for this site/)
  assert.equal(calls.length, 0)
})

test('push failures keep reminders on only while the app is open and preserve retry wording', async () => {
  const scenarios = [
    { name: 'missing key', fetchMock: fakeFetch({ key: null }), push: fakePush() },
    { name: 'key route error', fetchMock: fakeFetch({ keyStatus: 503 }), push: fakePush() },
    { name: 'subscribe rejected', fetchMock: fakeFetch({ saveStatus: 400 }), push: fakePush() },
    { name: 'subscribe throws', fetchMock: fakeFetch(), push: fakePush({ subscribeError: true }) },
    { name: 'no push manager', fetchMock: fakeFetch(), push: null },
  ]
  for (const scenario of scenarios) {
    const { storage, values } = memoryStorage()
    const notif = fakeNotification('granted')
    const serviceWorker = scenario.push ? scenario.push.serviceWorker : ({ async getRegistration() { return {} } } satisfies ServiceWorkerHandle)
    const result = await enableNotificationsStructured({
      notification: notif.notification,
      serviceWorker,
      storage,
      fetch: scenario.fetchMock.request,
    })
    assert.equal(result.ok, true, scenario.name)
    assert.equal(result.status.delivery, 'local', scenario.name)
    assert.equal(result.status.enabled, true, scenario.name)
    assert.equal(result.status.push, false, scenario.name)
    assert.equal(values.get(NOTIFY_PREFERENCE_KEY), 'on', scenario.name)
    if (scenario.name === 'no push manager') assert.match(result.message, /Install tickumami over HTTPS/, scenario.name)
    else assert.match(result.message, /Try again/, scenario.name)
  }
})

test('turning reminders off unsubscribes background push without touching permission', async () => {
  const { storage, values } = memoryStorage({ [NOTIFY_PREFERENCE_KEY]: 'on' })
  const notif = fakeNotification('granted')
  const push = fakePush()
  const { request } = fakeFetch()
  await enableNotificationsStructured({ notification: notif.notification, serviceWorker: push.serviceWorker, storage, fetch: request })
  const subscription = push.current
  assert.ok(subscription)

  const requestsBefore = notif.requests
  const result = await disableNotifications({ notification: notif.notification, serviceWorker: push.serviceWorker, storage })
  assert.equal(notif.requests, requestsBefore)
  assert.equal(subscription.unsubscribed, true)
  assert.equal(push.current, null)
  assert.equal(values.get(NOTIFY_PREFERENCE_KEY), 'off')
  assert.equal(result.ok, true)
  assert.equal(result.status.enabled, false)
  assert.equal(result.status.delivery, 'off')
  assert.match(result.message, /still allowed/)

  const broken: ServiceWorkerHandle = {
    async getRegistration() {
      throw new Error('offline')
    },
  }
  const again = await disableNotifications({ notification: notif.notification, serviceWorker: broken, storage })
  assert.equal(again.ok, true)
  assert.equal(again.status.delivery, 'off')
})

test('turning reminders off reports a background subscription it could not cancel', async () => {
  const { storage, values } = memoryStorage({ [NOTIFY_PREFERENCE_KEY]: 'on' })
  const notif = fakeNotification('granted')
  const stuck = {
    endpoint: 'https://push.example/device',
    async unsubscribe() {
      throw new Error('offline')
    },
  }
  const serviceWorker: ServiceWorkerHandle = {
    async getRegistration() {
      return {
        pushManager: {
          subscribe: async () => stuck,
          async getSubscription() {
            return stuck
          },
        },
      }
    },
  }
  const result = await disableNotifications({ notification: notif.notification, serviceWorker, storage })
  assert.equal(values.get(NOTIFY_PREFERENCE_KEY), 'off')
  assert.equal(result.ok, true)
  assert.equal(result.status.enabled, false)
  assert.equal(result.status.delivery, 'off')
  assert.equal(result.status.push, true)
  assert.match(result.message, /could not be cancelled/)
  assert.match(notificationStatusCopy(result.status).detail, /background subscription could not be cancelled/)
})

test('test notification uses the service worker, falls back to the page and refuses when off', async () => {
  const { storage } = memoryStorage()
  const notif = fakeNotification('granted')
  const push = fakePush()

  const viaWorker = await sendTestNotification({ notification: notif.notification, serviceWorker: push.serviceWorker, storage })
  assert.equal(viaWorker.ok, true)
  assert.equal(viaWorker.message, 'Test notification sent.')
  assert.equal(push.shown.length, 1)
  assert.equal(push.shown[0]!.title, 'tickumami test reminder')
  assert.equal(push.shown[0]!.options?.tag, 'tk-test')
  assert.equal(push.shown[0]!.options?.icon, '/icon-180.png')
  assert.equal(notif.shown.length, 0)

  const pagePush = fakePush({ showNotification: false })
  const viaPage = await sendTestNotification({ notification: notif.notification, serviceWorker: pagePush.serviceWorker, storage })
  assert.equal(viaPage.ok, true)
  assert.equal(pagePush.shown.length, 0)
  assert.equal(notif.shown.length, 1)
  assert.equal(notif.shown[0]!.title, 'tickumami test reminder')

  const { storage: offStorage } = memoryStorage({ [NOTIFY_PREFERENCE_KEY]: 'off' })
  const refused = await sendTestNotification({ notification: notif.notification, serviceWorker: push.serviceWorker, storage: offStorage })
  assert.equal(refused.ok, false)
  assert.match(refused.message, /Turn reminders on/)
  assert.equal(push.shown.length, 1)
  assert.equal(notif.shown.length, 1)

  const blocked = await sendTestNotification({ notification: fakeNotification('default').notification, serviceWorker: null, storage })
  assert.equal(blocked.ok, false)
  assert.match(blocked.message, /Allow notifications/)
  assert.equal(blocked.status.permission, 'default')

  const throwingNotif = function (this: unknown) {
    throw new Error('constructor refused')
  } as unknown as NotificationHandle
  Object.defineProperty(throwingNotif, 'permission', { get: () => 'granted' })
  throwingNotif.requestPermission = async () => 'granted'
  const throwingWorker: ServiceWorkerHandle = {
    async getRegistration() {
      return {
        async showNotification() {
          throw new Error('worker refused')
        },
      }
    },
  }
  const failed = await sendTestNotification({ notification: throwingNotif, serviceWorker: throwingWorker, storage })
  assert.equal(failed.ok, false)
  assert.match(failed.message, /Could not send a test notification/)
})

test('enableNotifications and registerPush keep their message contract', async () => {
  const { storage } = memoryStorage()
  const notif = fakeNotification('granted')
  const message = await enableNotifications({ notification: notif.notification, serviceWorker: null, storage })
  assert.equal(typeof message, 'string')
  assert.match(message, /Install tickumami over HTTPS/)

  const manager = { subscribe: async () => ({ endpoint: 'https://push.example/device' }) }
  const { request } = fakeFetch({ key: null })
  assert.match(await registerPush(manager, request), /Try again/)
})

test('local reminders fire once for due uncompleted tasks and honour off and permission', () => {
  const nowMs = Date.parse('2026-12-30T09:15:00.000Z')
  const state = reminderState()
  const first = fakeNotification('granted')
  const { storage, values } = memoryStorage({ 'tk.reminded.alex': String(Date.parse('2026-12-30T08:50:00.000Z')) })

  const shown = runLocalReminders(state, 'alex', { notification: first.notification, storage, now: () => nowMs })
  assert.equal(shown, 2)
  assert.deepEqual(first.shown.map((item) => item.title).sort(), ['Due soon', 'Mine too'])
  const mine = first.shown.find((item) => item.title === 'Mine too')!
  assert.equal(mine.options?.requireInteraction, true)
  assert.equal(mine.options?.tag, 'r4')
  const due = first.shown.find((item) => item.title === 'Due soon')!
  assert.equal(due.options?.body, 'Due 09:00')
  assert.equal(due.options?.tag, 'r1')
  assert.equal(due.options?.icon, '/icon-180.png')
  assert.equal(values.get('tk.reminded.alex'), String(nowMs))

  assert.equal(runLocalReminders(state, 'alex', { notification: first.notification, storage, now: () => nowMs + 1000 }), 0)

  const { storage: later } = memoryStorage({ 'tk.reminded.alex': String(Date.parse('2026-12-30T09:05:00.000Z')) })
  const second = fakeNotification('granted')
  assert.equal(runLocalReminders(state, 'alex', { notification: second.notification, storage: later, now: () => nowMs }), 1)
  assert.equal(second.shown[0]!.title, 'Mine too')

  const { storage: off, values: offValues } = memoryStorage({
    [NOTIFY_PREFERENCE_KEY]: 'off',
    'tk.reminded.alex': String(Date.parse('2026-12-30T08:50:00.000Z')),
  })
  const third = fakeNotification('granted')
  assert.equal(runLocalReminders(state, 'alex', { notification: third.notification, storage: off, now: () => nowMs }), 0)
  assert.equal(third.shown.length, 0)
  assert.equal(offValues.get('tk.reminded.alex'), String(nowMs))

  const fourth = fakeNotification('default')
  const { storage: permitted } = memoryStorage({ 'tk.reminded.alex': String(Date.parse('2026-12-30T08:50:00.000Z')) })
  assert.equal(runLocalReminders(state, 'alex', { notification: fourth.notification, storage: permitted, now: () => nowMs }), 0)
  assert.equal(localRemindersEnabled({ notification: fourth.notification, storage: permitted }), false)
  assert.equal(localRemindersEnabled({ notification: first.notification, storage: permitted, secure: true }), true)
  assert.equal(localRemindersEnabled({ notification: first.notification, storage: off }), false)
  assert.equal(localRemindersEnabled({ notification: first.notification, storage: permitted, secure: false }), false)
})

test('status wording never promises closed-app delivery for local-only reminders', async () => {
  const { storage } = memoryStorage()
  const notif = fakeNotification('granted')
  const local = await readNotificationStatus({ notification: notif.notification, serviceWorker: null, storage })
  const localCopy = notificationStatusCopy(local)
  assert.match(localCopy.label, /while app is open/)
  assert.match(localCopy.detail, /not arrive once the app is closed/)
  assert.ok(localCopy.hint)

  const push = fakePush()
  const { request } = fakeFetch()
  const enabled = await enableNotificationsStructured({ notification: notif.notification, serviceWorker: push.serviceWorker, storage, fetch: request })
  const pushCopy = notificationStatusCopy(enabled.status)
  assert.match(pushCopy.label, /works when closed/)
  assert.match(pushCopy.detail, /can appear while tickumami is closed/)
  assert.equal(pushCopy.hint, undefined)
})

// Keep the exported dependency type exercised for callers and future tests.
export const notificationDepsTypeCheck: NotificationDeps = {}
