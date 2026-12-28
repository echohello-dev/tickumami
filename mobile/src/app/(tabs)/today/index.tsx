import { today } from '../../../../../src/core/dates.ts'
import { openTasks, sorters } from '../../../../../src/core/views.ts'
import { useStore } from '../../../lib/store.ts'
import { Screen } from '../../../ui/Screen.tsx'
import { TaskList } from '../../../ui/TaskList.tsx'

export default function Today() {
  const { state } = useStore()
  const now = today()
  const tasks = openTasks(state).filter((t) => t.due && t.due.date <= now).sort(sorters.date)
  return (
    <Screen add={{ due: 'today' }}>
      <TaskList
        empty="Nothing due today. Add a task, or enjoy the quiet."
        groups={[
          { key: 'overdue', label: 'Overdue', tasks: tasks.filter((t) => t.due!.date < now) },
          { key: 'today', label: tasks.some((t) => t.due!.date < now) ? 'Today' : '', tasks: tasks.filter((t) => t.due!.date === now) },
        ]}
      />
    </Screen>
  )
}
