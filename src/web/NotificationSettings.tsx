import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  disableNotifications,
  enableNotificationsStructured,
  notificationStatusCopy,
  readNotificationStatus,
  sendTestNotification,
  type NotificationAction,
  type NotificationStatus,
} from './notifications.ts'
import './notifications.css'

type Tone = 'checking' | 'muted' | 'blocked' | 'off' | 'on'

/**
 * Notification settings panel: explicit opt-in, honest delivery state and recovery paths.
 * Reading the current state never prompts the browser for permission.
 */
export function NotificationSettings() {
  const [status, setStatus] = useState<NotificationStatus | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async (announce: boolean) => {
    const next = await readNotificationStatus()
    setStatus(next)
    if (announce) setMessage('Permissions checked.')
    return next
  }, [])

  useEffect(() => {
    let active = true
    const load = async () => {
      const next = await readNotificationStatus()
      if (active) setStatus(next)
    }
    void load()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const run = useCallback(async (action: () => Promise<NotificationAction>) => {
    setBusy(true)
    try {
      const result = await action()
      setStatus(result.status)
      setMessage(result.message)
    } catch {
      setMessage('Could not update reminder settings. Check your browser settings and try again.')
      try {
        setStatus(await readNotificationStatus())
      } catch {
        // Keep the last known state if the browser refuses to answer.
      }
    } finally {
      setBusy(false)
    }
  }, [])

  const copy = useMemo(
    () => (status ? notificationStatusCopy(status) : { label: 'Checking…', detail: 'Checking notification support on this browser.' }),
    [status],
  )
  const tone: Tone = !status ? 'checking' : !status.supported ? 'muted' : status.permission === 'denied' ? 'blocked' : status.enabled ? 'on' : 'off'
  const canToggle = !!status && status.supported && status.permission !== 'denied'
  const canTest = !!status && status.supported && status.permission === 'granted' && status.enabled
  const canRetryBackground = !!status && status.enabled && status.delivery === 'local'
  const canCheckAgain = !!status && (status.permission === 'denied' || !status.supported || (!status.enabled && status.push))
  const clearBackground = !!status && !status.enabled && status.push

  const toggle = () => {
    if (!status || busy) return
    void run(() => (status.enabled ? disableNotifications() : enableNotificationsStructured()))
  }
  const test = () => {
    if (!busy) void run(() => sendTestNotification())
  }
  const retryBackground = () => {
    if (!busy) void run(() => enableNotificationsStructured())
  }
  const checkAgain = () => {
    if (busy) return
    if (clearBackground) {
      void run(() => disableNotifications())
      return
    }
    setBusy(true)
    void refresh(true)
      .catch(() => setMessage('Could not check browser permissions. Try again from your browser settings.'))
      .finally(() => setBusy(false))
  }

  return (
    <section
      className="notify-settings"
      aria-labelledby="notify-heading"
      aria-busy={busy || !status}
      data-ready={status ? 'true' : 'false'}
      data-delivery={status?.delivery ?? 'checking'}
      data-permission={status?.permission ?? 'checking'}
      data-push-supported={status ? String(status.pushSupported) : 'false'}
    >
      <div className="notify-head">
        <div className="notify-head-text">
          <h2 id="notify-heading">Notifications</h2>
          <p className="notify-lede">Reminders for due tasks on this browser.</p>
        </div>
        <span className={`notify-badge notify-badge-${tone}`} data-tone={tone}>
          {copy.label}
        </span>
      </div>

      <div className="notify-row">
        <div className="notify-row-text">
          <span id="notify-switch-label" className="notify-switch-label">
            Reminders
          </span>
          <p id="notify-switch-help" className="notify-help">
            {copy.detail}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          className="notify-switch"
          aria-checked={status?.enabled ?? false}
          aria-labelledby="notify-switch-label"
          aria-describedby="notify-switch-help"
          disabled={!canToggle || busy}
          onClick={toggle}
        >
          <span className="notify-switch-track" aria-hidden="true">
            <span className="notify-switch-thumb" />
          </span>
          <span className="notify-switch-state">{status?.enabled ? 'On' : 'Off'}</span>
        </button>
      </div>

      {copy.hint && <p className="notify-hint">{copy.hint}</p>}

      <div className="notify-actions">
        <button type="button" onClick={test} disabled={!canTest || busy}>
          Send test notification
        </button>
        {canRetryBackground && (
          <button type="button" onClick={retryBackground} disabled={busy}>
            Retry background delivery
          </button>
        )}
        {canCheckAgain && (
          <button type="button" onClick={checkAgain} disabled={busy}>
            {clearBackground ? 'Clear background delivery' : 'Check again'}
          </button>
        )}
      </div>

      <p className="notify-message" role="status" aria-live="polite">
        {message}
      </p>
    </section>
  )
}
