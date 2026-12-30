import type { OutboxState } from '@/core/outbox'
import { driver } from '@/platform/driver'
import { useWatched } from '@/platform/hooks'

/** The queue, narrowed to one trip when its id is given. */
export function useOutboxOf(assignmentId?: string): OutboxState {
  const state = useWatched(driver.outbox)
  if (assignmentId === undefined) return state
  return {
    entries: state.entries.filter(entry => entry.assignmentId === assignmentId),
    notices: state.notices.filter(notice => notice.assignmentId === assignmentId),
    unsafe: state.unsafe,
  }
}
