// Reminders are scheduled on the phone, so they arrive even when the server is unreachable.
import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'
import { upcoming } from './upcoming.ts'
import { getSnapshot, subscribe } from './store.ts'

Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }) })

let planned = ''
let timer: ReturnType<typeof setTimeout> | undefined

async function schedule() {
  const { state, me, status } = getSnapshot()
  const list = status === 'locked' ? [] : upcoming(state, Date.now(), me)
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
  const refresh = () => {
    clearTimeout(timer)
    timer = setTimeout(() => void schedule().catch((e) => console.warn('reminders', e)), 500)
  }
  if (getSnapshot().ready) refresh()
  return subscribe(refresh)
}
