// What a screen shows of one answer of the server: the saved copy first, then
// the fresh one, and the old one with its time when there is no connection.
import { createBox, type Watched } from './ports'
import { isGone, isSessionEnd, type ApiResult } from './result'

export interface FeedState<T> {
  data: T | null
  /** When the shown data came from the server. */
  loadedAt: number | null
  /** The last try brought no answer. */
  failed: boolean
  /** The server says that this is no longer the driver's. */
  gone: boolean
}

export interface Feed<T> extends Watched<FeedState<T>> {
  /** Asks the server. A second call joins the first, unless something changed meanwhile: then it asks once more. */
  refresh(changed?: boolean): Promise<void>
  /** Changes what is shown, after the server took an action. An answer asked for before does not undo it. */
  update(change: (data: T) => T): void
  /** The session is over: nothing stays, and a late answer changes nothing. */
  reset(): void
}

export function createFeed<T>(ports: {
  load(): Promise<ApiResult<T>>
  saved?(): Promise<{ savedAt: number; data: T } | null>
  now(): number
}): Feed<T> {
  const empty: FeedState<T> = { data: null, loadedAt: null, failed: false, gone: false }
  const box = createBox(empty)
  let turn = 0
  let running: Promise<void> | null = null
  let outdated = false

  async function showSaved(mine: number): Promise<void> {
    const saved = await ports.saved?.().catch(() => null)
    const now = box.get()
    if (!saved || mine !== turn || now.data !== null || now.gone) return
    box.set({ ...now, data: saved.data, loadedAt: saved.savedAt })
  }

  async function ask(): Promise<void> {
    const mine = turn
    if (box.get().data === null && !box.get().gone) await showSaved(mine)
    do {
      if (mine !== turn) return
      outdated = false
      const result = await ports.load().catch((): ApiResult<T> => ({ kind: 'offline' }))
      if (mine !== turn || isSessionEnd(result)) return
      if (outdated) continue
      if (result.kind === 'ok') box.set({ data: result.data, loadedAt: ports.now(), failed: false, gone: false })
      else if (isGone(result)) box.set({ ...empty, gone: true })
      else box.set({ ...box.get(), failed: true })
    } while (outdated)
  }

  return {
    get: box.get,
    subscribe: box.subscribe,
    refresh(changed = false) {
      if (running !== null) {
        if (changed) outdated = true
        return running
      }
      const work: Promise<void> = ask().finally(() => {
        if (running === work) running = null
      })
      running = work
      return work
    },
    update(change) {
      const now = box.get()
      if (running !== null) outdated = true
      if (now.data !== null) box.set({ ...now, data: change(now.data) })
    },
    reset() {
      turn += 1
      running = null
      outdated = false
      box.set(empty)
    },
  }
}
