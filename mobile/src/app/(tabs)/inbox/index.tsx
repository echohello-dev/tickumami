import { INBOX } from '../../../../../src/core/types.ts'
import { openTasks, sorters } from '../../../../../src/core/views.ts'
import { useStore } from '../../../lib/store.ts'
import { Screen } from '../../../ui/Screen.tsx'
import { TaskList } from '../../../ui/TaskList.tsx'

export default function Inbox() {
  const { state } = useStore()
  const tasks = openTasks(state).filter((t) => t.projectId === INBOX).sort(sorters.manual)
  return (
    <Screen>
      <TaskList showProject={false} empty="Your inbox is clear." groups={[{ key: 'all', label: '', tasks }]} />
    </Screen>
  )
}
