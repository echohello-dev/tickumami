// Reminders are scheduled on the phone, so they arrive even when the server is unreachable.
import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'
import { reminderTime } from '../../../src/core/views.ts'
import { getSnapshot, subscribe } from './store.ts'

Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }) })

// iOS keeps at most 64 pending notifications per app.
const LIMIT = 60
let planned = ''
let timer: ReturnType<typeof setTimeout> | undefined

function upcoming() {
  const { state } = getSnapshot()
  const now = Date.now()
  return Object.values(state.reminders)
    .flatMap((r) => {
      const task = state.tasks[r.taskId]
      const at = reminderTime(state, r)
      return task && !task.completedAt && at && at.getTime() > now ? [{ id: r.id, taskId: task.id, title: task.title, at }] : []
    })
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(0, LIMIT)
}

async function schedule() {
  const list = upcoming()
  const signature = JSON.stringify(list)
  if (signature === planned) return
  // Only ask once there is something to remind about.
  if (list.length && !(await Notifications.getPermissionsAsync()).granted && !(await Notifications.requestPermissionsAsync()).granted) return
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('reminders', { name: 'Reminders', importance: Notifications.AndroidImportance.HIGH })
  await Notifications.cancelAllScheduledNotificationsAsync()
  for (const r of list)
    await Notifications.scheduleNotificationAsync({
      identifier: r.id,
      content: { title: r.title, data: { taskId: r.taskId } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: r.at, channelId: 'reminders' },
    })
  planned = signature
}

export function watchReminders() {
  return subscribe(() => {
    clearTimeout(timer)
    timer = setTimeout(() => void schedule().catch((e) => console.warn('reminders', e)), 500)
  })
}
