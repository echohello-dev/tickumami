// Notification permission, background push registration and foreground reminder checks.
// Nothing here asks the browser for permission until the person explicitly turns reminders on.
import type { State } from '../core/types.ts'
import { reminderFor, reminderTime } from '../core/views.ts'

export const NOTIFY_PREFERENCE_KEY = 'tk.notifications.enabled'
export const REMINDED_PREFIX = 'tk.reminded.'

export type NotificationPermissionState = NotificationPermission | 'unsupported'
export type NotificationDelivery = 'push' | 'local' | 'off'
export type NotificationReason = 'unsupported' | 'denied' | 'off' | 'local' | 'push'

export interface NotificationStatus {
  /** Notification API is available and the page is a secure context. */
  supported: boolean
  permission: NotificationPermissionState
  /** Reminders are on: permission is granted and the person has not switched them off. */
  enabled: boolean
  /** Effective delivery, distinguished honestly between background push and foreground local. */
  delivery: NotificationDelivery
  /** A service worker registration exposes a push manager. */
  pushSupported: boolean
  /** A background push subscription currently exists for this browser. */
  push: boolean
  reason: NotificationReason
}

export interface NotificationAction {
  ok: boolean
  message: string
  status: NotificationStatus
}

export interface NotificationCopy {
  label: string
  detail: string
  hint?: string
}

export interface NotificationStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface NotificationHandle {
  permission: NotificationPermission
  requestPermission(): Promise<NotificationPermission>
  new (title: string, options?: NotificationOptions): unknown
}

export interface PushSubscriptionHandle {
  endpoint: string
  unsubscribe?(): Promise<boolean>
}

export interface PushManagerHandle {
  subscribe(options: PushSubscriptionOptionsInit): Promise<PushSubscriptionHandle>
  getSubscription?(): Promise<PushSubscriptionHandle | null>
}

export interface ServiceWorkerRegistrationHandle {
  pushManager?: PushManagerHandle
  showNotification?(title: string, options?: NotificationOptions): Promise<void>
}

export interface ServiceWorkerHandle {
  getRegistration(scope?: string): Promise<ServiceWorkerRegistrationHandle | undefined>
}

export interface NotificationDeps {
  notification?: NotificationHandle | null
  serviceWorker?: ServiceWorkerHandle | null
  storage?: NotificationStorage | null
  fetch?: typeof fetch
  secure?: boolean
  now?: () => number
}

interface ResolvedDeps {
  notification: NotificationHandle | null
  serviceWorker: ServiceWorkerHandle | null
  storage: NotificationStorage | null
  request: typeof fetch
  secure: boolean
}

const RETRY_MESSAGE = 'On while the app is open. Background registration failed. Try again.'
const INSTALL_MESSAGE = 'On while the app is open. Install tickumami over HTTPS to get reminders when it is closed.'
const PUSH_MESSAGE = 'On, including when the app is closed.'
const TEST_TITLE = 'tickumami test reminder'
const TEST_OPTIONS: NotificationOptions = {
  body: 'If you can see this, reminders are working.',
  icon: '/icon-180.png',
  tag: 'tk-test',
}

function resolveDeps(deps: NotificationDeps = {}): ResolvedDeps {
  const notification =
    'notification' in deps
      ? deps.notification ?? null
      : typeof Notification === 'undefined'
        ? null
        : (Notification as unknown as NotificationHandle)
  const serviceWorker =
    'serviceWorker' in deps
      ? deps.serviceWorker ?? null
      : typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker
        ? (navigator.serviceWorker as unknown as ServiceWorkerHandle)
        : null
  const storage =
    'storage' in deps
      ? deps.storage ?? null
      : typeof localStorage === 'undefined'
        ? null
        : (localStorage as NotificationStorage)
  const secure = deps.secure ?? (typeof isSecureContext === 'undefined' || isSecureContext)
  return { notification, serviceWorker, storage, request: deps.fetch ?? fetch, secure }
}

function permissionOf(notification: NotificationHandle | null, secure: boolean): NotificationPermissionState {
  if (!secure || !notification) return 'unsupported'
  try {
    const value = notification.permission
    return value === 'granted' || value === 'denied' || value === 'default' ? value : 'default'
  } catch {
    return 'unsupported'
  }
}

function readPreference(storage: NotificationStorage | null): boolean | null {
  try {
    const value = storage?.getItem(NOTIFY_PREFERENCE_KEY)
    return value === 'on' ? true : value === 'off' ? false : null
  } catch {
    return null
  }
}

function savePreference(storage: NotificationStorage | null, enabled: boolean) {
  try {
    storage?.setItem(NOTIFY_PREFERENCE_KEY, enabled ? 'on' : 'off')
  } catch {
    // Private browsing or a full storage area must not break the settings screen.
  }
}

async function readBackground(serviceWorker: ServiceWorkerHandle | null): Promise<{ pushSupported: boolean; push: boolean }> {
  if (!serviceWorker?.getRegistration) return { pushSupported: false, push: false }
  try {
    const registration = await serviceWorker.getRegistration()
    if (!registration?.pushManager) return { pushSupported: false, push: false }
    try {
      const subscription = registration.pushManager.getSubscription ? await registration.pushManager.getSubscription() : null
      return { pushSupported: true, push: !!subscription }
    } catch {
      return { pushSupported: true, push: false }
    }
  } catch {
    return { pushSupported: false, push: false }
  }
}

/** Reads the honest reminder state for this browser without ever prompting for permission. */
export async function readNotificationStatus(deps: NotificationDeps = {}): Promise<NotificationStatus> {
  const { notification, serviceWorker, storage, secure } = resolveDeps(deps)
  const permission = permissionOf(notification, secure)
  const supported = permission !== 'unsupported'
  const preference = readPreference(storage)
  const enabled = supported && permission === 'granted' && preference !== false
  const { pushSupported, push } = supported ? await readBackground(serviceWorker) : { pushSupported: false, push: false }
  const delivery: NotificationDelivery = !enabled ? 'off' : push ? 'push' : 'local'
  const reason: NotificationReason = !supported ? 'unsupported' : permission === 'denied' ? 'denied' : !enabled ? 'off' : push ? 'push' : 'local'
  return { supported, permission, enabled, delivery, pushSupported, push, reason }
}

/** Wording that never overstates delivery: closed-app alerts only with confirmed background push. */
export function notificationStatusCopy(status: NotificationStatus): NotificationCopy {
  if (!status.supported) {
    return {
      label: 'Unavailable',
      detail: 'Notifications are not available in this browser here, so reminders stay off.',
      hint: 'Open tickumami over HTTPS in a browser that supports notifications to turn reminders on.',
    }
  }
  if (status.permission === 'denied') {
    return {
      label: 'Blocked in browser',
      detail: 'Notifications are blocked for this site, so reminders cannot appear.',
      hint: 'Allow notifications for this site in your browser settings, then choose Check again.',
    }
  }
  if (!status.enabled) {
    if (status.push) {
      return {
        label: 'Off',
        detail: 'Reminders are off here, but a background subscription could not be cancelled. Reconnect this browser, then choose Clear background delivery.',
      }
    }
    return status.permission === 'granted'
      ? { label: 'Off', detail: 'Reminders are off on this browser. Notifications are still allowed, so turning them on will not ask again.' }
      : { label: 'Off', detail: 'Reminders are off on this browser.', hint: 'Turning reminders on will ask your browser for permission first.' }
  }
  if (status.delivery === 'push') {
    return {
      label: 'On · works when closed',
      detail: 'Reminders are registered for background delivery and can appear while tickumami is closed.',
    }
  }
  return {
    label: 'On · while app is open',
    detail: 'Reminders show while tickumami is open. Alerts will not arrive once the app is closed.',
    hint: 'Background delivery needs the installed app over HTTPS. Retry after installing or checking the connection.',
  }
}

export interface PushRegistrationResult {
  ok: boolean
  delivery: 'push' | 'local'
  message: string
}

async function dropSubscription(subscription: PushSubscriptionHandle | null) {
  try {
    await subscription?.unsubscribe?.()
  } catch {
    // The browser may already have discarded the subscription.
  }
}

/** Registers a push subscription and only claims background delivery after the server confirms it. */
export async function registerPushDetailed(
  manager: Pick<PushManagerHandle, 'subscribe'>,
  request: typeof fetch = fetch,
): Promise<PushRegistrationResult> {
  let subscription: PushSubscriptionHandle | null = null
  try {
    const response = await request('/api/push/key')
    if (!response.ok) return { ok: false, delivery: 'local', message: RETRY_MESSAGE }
    const { key } = (await response.json()) as { key: string | null }
    if (!key) return { ok: false, delivery: 'local', message: RETRY_MESSAGE }
    subscription = await manager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
    const saved = await request('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    })
    if (!saved.ok) {
      // A browser subscription the server did not store would deliver nothing; clean it up.
      await dropSubscription(subscription)
      return { ok: false, delivery: 'local', message: RETRY_MESSAGE }
    }
    return { ok: true, delivery: 'push', message: PUSH_MESSAGE }
  } catch {
    await dropSubscription(subscription)
    return { ok: false, delivery: 'local', message: RETRY_MESSAGE }
  }
}

export async function registerPush(manager: Pick<PushManagerHandle, 'subscribe'>, request: typeof fetch = fetch): Promise<string> {
  return (await registerPushDetailed(manager, request)).message
}

/** Explicitly turns reminders on: only this path may ask the browser for permission. */
export async function enableNotificationsStructured(deps: NotificationDeps = {}): Promise<NotificationAction> {
  const { notification, serviceWorker, storage, request, secure } = resolveDeps(deps)
  let permission = permissionOf(notification, secure)
  if (!notification || !secure || permission === 'unsupported') {
    const status = await readNotificationStatus(deps)
    return { ok: false, message: notificationStatusCopy(status).detail, status }
  }
  if (permission === 'denied') {
    const status = await readNotificationStatus(deps)
    return { ok: false, message: 'Notifications are blocked for this site. Allow them in your browser settings, then check again.', status }
  }
  if (permission === 'default') {
    try {
      permission = await notification.requestPermission()
    } catch {
      permission = 'default'
    }
  }
  if (permission !== 'granted') {
    const status = await readNotificationStatus(deps)
    return {
      ok: false,
      message:
        permission === 'denied'
          ? 'Notifications are blocked for this site. Allow them in your browser settings, then check again.'
          : 'Permission was not given, so reminders stay off. Turn them on whenever you are ready.',
      status,
    }
  }

  savePreference(storage, true)
  let attempt: PushRegistrationResult
  try {
    const registration = serviceWorker ? await serviceWorker.getRegistration() : undefined
    attempt = registration?.pushManager
      ? await registerPushDetailed(registration.pushManager, request)
      : { ok: false, delivery: 'local', message: INSTALL_MESSAGE }
  } catch {
    attempt = { ok: false, delivery: 'local', message: RETRY_MESSAGE }
  }

  const status = await readNotificationStatus(deps)
  let message: string
  if (status.delivery === 'push') message = PUSH_MESSAGE
  else if (!status.enabled) message = notificationStatusCopy(status).detail
  else if (!attempt.ok) message = attempt.message
  else message = 'On while the app is open. Background delivery could not be confirmed.'
  return { ok: status.enabled, message, status }
}

/** Backwards-compatible wrapper used before the settings panel replaced the single button. */
export async function enableNotifications(deps: NotificationDeps = {}): Promise<string> {
  return (await enableNotificationsStructured(deps)).message
}

/** Switches reminders off, unsubscribes background push and never touches browser permission. */
export async function disableNotifications(deps: NotificationDeps = {}): Promise<NotificationAction> {
  const { serviceWorker, storage } = resolveDeps(deps)
  savePreference(storage, false)
  let backgroundCleared = true
  try {
    const registration = serviceWorker ? await serviceWorker.getRegistration() : undefined
    const subscription = registration?.pushManager?.getSubscription ? await registration.pushManager.getSubscription() : null
    if (subscription) {
      if (subscription.unsubscribe) backgroundCleared = (await subscription.unsubscribe()) !== false
      else backgroundCleared = false
    }
  } catch {
    // A stale subscription or an offline browser must not block turning reminders off.
    backgroundCleared = false
  }
  const status = await readNotificationStatus(deps)
  const allowed = status.permission === 'granted' ? ' Notifications are still allowed, so you can turn them on again without being asked.' : ''
  const message = backgroundCleared
    ? `Reminders are off on this browser.${allowed}`
    : 'Reminders are off on this browser, but background delivery could not be cancelled. Reconnect this browser, then choose Clear background delivery.'
  return { ok: true, message, status }
}

/** Shows a local test reminder through the service worker when possible, otherwise the page. */
export async function sendTestNotification(deps: NotificationDeps = {}): Promise<NotificationAction> {
  const { notification, serviceWorker } = resolveDeps(deps)
  const status = await readNotificationStatus(deps)
  if (!status.supported) {
    return { ok: false, message: 'Notifications are not available in this browser here.', status }
  }
  if (status.permission !== 'granted') {
    return {
      ok: false,
      message:
        status.permission === 'denied'
          ? 'Notifications are blocked for this site. Allow them in your browser settings first.'
          : 'Allow notifications before sending a test.',
      status,
    }
  }
  if (!status.enabled) return { ok: false, message: 'Turn reminders on before sending a test.', status }

  let shown = false
  if (serviceWorker) {
    try {
      const registration = await serviceWorker.getRegistration()
      if (registration?.showNotification) {
        await registration.showNotification(TEST_TITLE, TEST_OPTIONS)
        shown = true
      }
    } catch {
      shown = false
    }
  }
  if (!shown) {
    try {
      if (!notification) throw new Error('Notification API missing')
      new notification(TEST_TITLE, TEST_OPTIONS)
      shown = true
    } catch {
      shown = false
    }
  }
  return shown
    ? { ok: true, message: 'Test notification sent.', status }
    : { ok: false, message: 'Could not send a test notification. Check your browser notification settings and try again.', status }
}

/** Whether foreground checks should show reminders right now. */
export function localRemindersEnabled(deps: NotificationDeps = {}): boolean {
  const { notification, storage, secure } = resolveDeps(deps)
  return permissionOf(notification, secure) === 'granted' && readPreference(storage) !== false
}

/**
 * Shows foreground reminders that became due since the last check.
 * Used by the app shell on an interval; returns how many notifications were shown.
 */
export function runLocalReminders(state: State, me: string, deps: NotificationDeps = {}): number {
  const { notification, storage, secure } = resolveDeps(deps)
  const now = deps.now?.() ?? Date.now()
  const key = `${REMINDED_PREFIX}${me}`
  let stored = Number.NaN
  try {
    stored = Number(storage?.getItem(key) ?? Number.NaN)
  } catch {
    stored = Number.NaN
  }
  const since = Number.isFinite(stored) ? stored : now - 60_000
  try {
    // Advance the cursor even while reminders are off so enabling later does not flood.
    storage?.setItem(key, String(now))
  } catch {
    // Storage being unavailable must not stop reminder delivery.
  }
  if (!notification || permissionOf(notification, secure) !== 'granted' || readPreference(storage) === false) return 0

  let shown = 0
  for (const reminder of Object.values(state.reminders)) {
    const at = reminderTime(state, reminder)?.getTime()
    const task = state.tasks[reminder.taskId]
    if (!at || !task || task.completedAt || !reminderFor(task.assignee, me)) continue
    // Skip anything older than an hour so a long-closed app does not flood.
    if (at <= Math.max(since, now - 3_600_000) || at > now) continue
    try {
      new notification(task.title, {
        body: task.due?.time ? `Due ${task.due.time}` : 'Reminder',
        tag: reminder.id,
        requireInteraction: reminder.urgent,
        icon: '/icon-180.png',
      })
      shown++
    } catch {
      // One failed notification must not stop the remaining reminders.
    }
  }
  return shown
}
