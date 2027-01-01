/** Asks for permission and, where the browser supports it, registers for reminders while closed. */
export async function enableNotifications() {
  if (typeof Notification === 'undefined' || (await Notification.requestPermission()) !== 'granted') return 'Notifications are blocked or unsupported.'
  try {
    const registration = await navigator.serviceWorker?.getRegistration()
    if (!registration?.pushManager) return 'On while the app is open. Install it over HTTPS to be reminded when it is closed.'
    return await registerPush(registration.pushManager)
  } catch {
    return retry
  }
}

const retry = 'On while the app is open. Background registration failed. Try again.'

export async function registerPush(manager: Pick<PushManager, 'subscribe'>, request = fetch) {
  const response = await request('/api/push/key')
  if (!response.ok) return retry
  const { key } = await response.json() as { key: string | null }
  if (!key) return retry
  const subscription = await manager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  const saved = await request('/api/push/subscribe', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: subscription.endpoint }),
  })
  return saved.ok ? 'On, including when the app is closed.' : retry
}
