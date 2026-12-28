import { NativeTabs } from 'expo-router/native-tabs'
import { today } from '../../../../src/core/dates.ts'
import { openTasks } from '../../../../src/core/views.ts'
import { useStore } from '../../lib/store.ts'
import { useColors } from '../../lib/theme.ts'

export default function Tabs() {
  const c = useColors()
  const { state } = useStore()
  const due = openTasks(state).filter((t) => t.due && t.due.date <= today()).length
  return (
    <NativeTabs tintColor={c.accent} indicatorColor={c.panel} backgroundColor={undefined} minimizeBehavior="onScrollDown">
      <NativeTabs.Trigger name="today">
        <NativeTabs.Trigger.Icon sf={{ default: 'checkmark.circle', selected: 'checkmark.circle.fill' }} md="check_circle" />
        <NativeTabs.Trigger.Label>Today</NativeTabs.Trigger.Label>
        {due > 0 && <NativeTabs.Trigger.Badge>{String(due)}</NativeTabs.Trigger.Badge>}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="inbox">
        <NativeTabs.Trigger.Icon sf={{ default: 'tray', selected: 'tray.fill' }} md="inbox" />
        <NativeTabs.Trigger.Label>Inbox</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="upcoming">
        <NativeTabs.Trigger.Icon sf="calendar" md="calendar_month" />
        <NativeTabs.Trigger.Label>Upcoming</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="browse">
        <NativeTabs.Trigger.Icon sf={{ default: 'square.grid.2x2', selected: 'square.grid.2x2.fill' }} md="grid_view" />
        <NativeTabs.Trigger.Label>Browse</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  )
}
