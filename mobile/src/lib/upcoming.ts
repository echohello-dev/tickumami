import type { State } from '../../../src/core/types.ts'
import { reminderFor, reminderTime } from '../../../src/core/views.ts'

// iOS keeps at most 64 pending notifications per app.
const LIMIT = 60

export function upcoming(state: State, now: number, me: string) {
  return Object.values(state.reminders)
    .flatMap((r) => {
      const task = state.tasks[r.taskId]
      const at = reminderTime(state, r)
      return task && reminderFor(task.assignee, me) && !task.completedAt && at && at.getTime() > now ? [{ id: r.id, taskId: task.id, title: task.title, at }] : []
    })
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(0, LIMIT)
}
