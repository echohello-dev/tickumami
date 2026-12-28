import { today } from '../../../../../src/core/dates.ts'
import { groupTasks, openTasks, sorters } from '../../../../../src/core/views.ts'
import { useStore } from '../../../lib/store.ts'
import { Screen } from '../../../ui/Screen.tsx'
import { TaskList } from '../../../ui/TaskList.tsx'

export default function Upcoming() {
  const { state } = useStore()
  const tasks = openTasks(state).filter((t) => t.due && t.due.date > today()).sort(sorters.date)
  return (
    <Screen>
      <TaskList empty="Nothing scheduled ahead." groups={groupTasks(state, tasks, 'date')} />
    </Screen>
  )
}
