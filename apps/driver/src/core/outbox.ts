// The actions of a trip that the server has not taken yet (APP-05, D-02, D-13).
//
// A tap is written to the phone before the first attempt to send it, and keeps
// its id until the server gave a final answer, so a step is neither lost nor
// made twice. Every trip has its own queue: actions take effect in the order in
// which they reach the server. The queue belongs to one driver's address.
import type { ActionResponse, TripAction } from '../../../../shared/driver-api'
import { MAX_TAP_AGE_MS, tripActionSchema } from '../../../../shared/driver-api'
import { createBox, type TextStore, type Watched } from './ports'
import { isSessionEnd, type ApiResult } from './result'

type WithoutEnvelope<A> = A extends unknown ? Omit<A, 'actionId' | 'tapAgeMs'> : never
/** What was tapped: the action without its id and age. */
export type Tap = WithoutEnvelope<TripAction>

export interface StopGeo {
  lat: number
  lng: number
  accuracy: number
}

export interface Entry {
  id: string
  assignmentId: string
  tap: Tap
  tappedAt: number
  attempts: number
  /** Held back until this time, while the phone looks for the position of a stop mark. */
  holdUntil: number | null
}

/** What the driver has to be told about an action. It stays until he has seen it. */
export interface Notice {
  id: string
  assignmentId: string
  tap: Tap
  tappedAt: number
  /** refused: the server said no. late: a stop mark was sent long after the tap, and the server keeps its own time. */
  kind: 'refused' | 'late'
  code: string
  body: unknown
}

export interface OutboxState {
  entries: readonly Entry[]
  notices: readonly Notice[]
  /** The phone could not keep or read the actions: they may be lost when the app is closed. */
  unsafe: boolean
}

export interface OutboxPorts {
  /** The protected store. */
  store: TextStore
  send(assignmentId: string, action: TripAction): Promise<ApiResult<ActionResponse>>
  newId(): string
  now(): number
  /** The server took an action. */
  onTaken(entry: Entry, answer: ActionResponse): void
  /** The server refused one: what the phone shows of the trip is out of date. */
  onRefused(entry: Entry): void
}

export interface Outbox extends Watched<OutboxState> {
  /** The driver with this address is signed in: his actions go on, those of another one are deleted. */
  start(email: string): Promise<void>
  /** The session ended: nothing is sent, everything is kept. */
  pause(): void
  add(assignmentId: string, tap: Tap, options?: { waitForPosition?: boolean }): Promise<string>
  /** The position of a held stop mark, or null when the phone has none. */
  givePosition(id: string, geo: StopGeo | null): Promise<void>
  /** Try everything now: the app came back, or the driver tapped "Try again". */
  retry(): void
  dismiss(noticeId: string): Promise<void>
  /** Deletes everything, in the memory too. */
  clear(): Promise<void>
}

const QUEUE_KEY = 'queue'
export const RETRY_MS = [2_000, 5_000, 15_000, 30_000]
export const POSITION_WAIT_MS = 12_000
/** A stop mark that waited longer than this shows a time that is not the driver's. */
export const LATE_MARK_MS = 120_000

interface Kept {
  owner: string
  entries: Entry[]
  notices: Notice[]
}

function sameTap(a: Tap, b: Tap): boolean {
  if (a.type === 'step' && b.type === 'step') return a.step === b.step
  if (a.type === 'stop_mark' && b.type === 'stop_mark') return a.stop === b.stop && a.event === b.event
  if (a.type === 'ack_trip_change' && b.type === 'ack_trip_change') return a.at === b.at
  // Two notes are two notes, even with the same words.
  return a.type === b.type && a.type !== 'note'
}

function readable(value: unknown): value is { id: string; assignmentId: string; tap: Tap; tappedAt: number } {
  const item = value as Partial<Entry> | null
  if (typeof item?.id !== 'string' || typeof item.assignmentId !== 'string' || typeof item.tappedAt !== 'number') {
    return false
  }
  return tripActionSchema.safeParse({ ...item.tap, actionId: item.id, tapAgeMs: 0 }).success
}

export function createOutbox(ports: OutboxPorts): Outbox {
  const { now } = ports
  const state = createBox<OutboxState>({ entries: [], notices: [], unsafe: false })
  let owner: string | null = null
  let running = false
  // While the kept actions are being read, nothing is written over them.
  let loading = false
  // Raised by pause, start and clear: an answer that belongs to an earlier turn changes nothing.
  let turn = 0
  let writing: Promise<unknown> = Promise.resolve()
  const sending = new Set<string>()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  // Not before this time, because the server asked for a pause.
  const notBefore = new Map<string, number>()

  function change(patch: Partial<OutboxState>): void {
    state.set({ ...state.get(), ...patch })
  }

  async function persist(): Promise<void> {
    if (owner === null || loading) return
    const kept: Kept = { owner, entries: [...state.get().entries], notices: [...state.get().notices] }
    const empty = kept.entries.length === 0 && kept.notices.length === 0
    return write(() => (empty ? ports.store.remove(QUEUE_KEY) : ports.store.set(QUEUE_KEY, JSON.stringify(kept))))
  }

  function write(work: () => Promise<void>): Promise<void> {
    const next = writing.then(work, work).then(
      () => change({ unsafe: false }),
      () => change({ unsafe: true }),
    )
    writing = next
    return next
  }

  function stopTimers(): void {
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
  }

  function later(assignmentId: string, ms: number): void {
    clearTimeout(timers.get(assignmentId))
    timers.set(
      assignmentId,
      setTimeout(() => {
        timers.delete(assignmentId)
        void pump(assignmentId)
      }, ms),
    )
  }

  /** How long an entry still waits for its position. A clock that was set back does not hold it longer. */
  function holdLeft(entry: Entry): number {
    if (entry.holdUntil === null) return 0
    const left = entry.holdUntil - now()
    return left > POSITION_WAIT_MS ? 0 : Math.max(0, left)
  }

  function finish(entry: Entry, notice: Notice | null): void {
    const { entries, notices } = state.get()
    change({
      entries: entries.filter(item => item.id !== entry.id),
      notices: notice === null ? notices : [...notices, notice],
    })
    void persist()
  }

  async function pump(assignmentId: string): Promise<void> {
    if (!running || sending.has(assignmentId)) return
    const entry = state.get().entries.find(item => item.assignmentId === assignmentId)
    if (entry === undefined) return
    const pause = Math.max(holdLeft(entry), (notBefore.get(assignmentId) ?? 0) - now())
    if (pause > 0) return later(assignmentId, pause)

    clearTimeout(timers.get(assignmentId))
    timers.delete(assignmentId)
    sending.add(assignmentId)
    const mine = turn
    const age = Math.min(MAX_TAP_AGE_MS, Math.max(0, now() - entry.tappedAt))
    let result: ApiResult<ActionResponse>
    try {
      result = await ports.send(assignmentId, { ...entry.tap, actionId: entry.id, tapAgeMs: age } as TripAction)
    } catch {
      result = { kind: 'offline' }
    }
    if (mine !== turn) return
    sending.delete(assignmentId)

    if (result.kind === 'ok') {
      notBefore.delete(assignmentId)
      const late = entry.tap.type === 'stop_mark' && age > LATE_MARK_MS
      finish(entry, late ? { ...noticeOf(entry), kind: 'late', code: 'late', body: null } : null)
      ports.onTaken(entry, result.data)
    } else if (isSessionEnd(result)) {
      // The session closes itself with the same answer; the entry waits for the same driver.
      halt()
      return
    } else if (result.kind === 'refused') {
      notBefore.delete(assignmentId)
      finish(entry, { ...noticeOf(entry), kind: 'refused', code: result.code, body: result.body })
      ports.onRefused(entry)
    } else {
      const attempts = entry.attempts + 1
      change({ entries: state.get().entries.map(item => (item.id === entry.id ? { ...item, attempts } : item)) })
      const asked = result.kind === 'busy' ? result.retryAfterMs : null
      if (asked === null) notBefore.delete(assignmentId)
      else notBefore.set(assignmentId, now() + asked)
      return later(assignmentId, asked ?? RETRY_MS[Math.min(attempts, RETRY_MS.length) - 1])
    }
    void pump(assignmentId)
  }

  function noticeOf(entry: Entry): Pick<Notice, 'id' | 'assignmentId' | 'tap' | 'tappedAt'> {
    return { id: entry.id, assignmentId: entry.assignmentId, tap: entry.tap, tappedAt: entry.tappedAt }
  }

  function pumpAll(): void {
    for (const assignmentId of new Set(state.get().entries.map(entry => entry.assignmentId))) void pump(assignmentId)
  }

  function halt(): void {
    turn += 1
    running = false
    loading = false
    sending.clear()
    stopTimers()
  }

  return {
    get: state.get,
    subscribe: state.subscribe,
    async start(email) {
      if (running && owner === email) return
      halt()
      const mine = turn
      if (owner !== null && owner !== email) state.set({ entries: [], notices: [], unsafe: false })
      owner = email
      loading = true
      let kept: Partial<Kept> | null = null
      let unsafe = false
      try {
        await writing
        const text = await ports.store.get(QUEUE_KEY)
        kept = text === null ? null : (JSON.parse(text) as Partial<Kept> | null)
      } catch {
        unsafe = true
      }
      if (mine !== turn) return
      // From an earlier session of this driver, or tapped while the store was read.
      const before = state.get()
      const known = new Set([...before.entries, ...before.notices].map(item => item.id))
      const young = (item: { id: string; tappedAt: number }) =>
        !known.has(item.id) && now() - item.tappedAt < MAX_TAP_AGE_MS
      const mineToo = kept?.owner === email
      const entries = (mineToo && Array.isArray(kept?.entries) ? kept.entries : []).filter(readable).filter(young)
      const notices = (mineToo && Array.isArray(kept?.notices) ? kept.notices : []).filter(readable).filter(young)
      loading = false
      running = true
      notBefore.clear()
      state.set({
        entries: [
          ...entries.map(item => ({ ...item, attempts: 0, holdUntil: item.holdUntil ?? null })),
          ...before.entries,
        ],
        notices: [...notices, ...before.notices],
        unsafe,
      })
      if (!unsafe) await persist()
      if (mine === turn) pumpAll()
    },
    pause: halt,
    async add(assignmentId, tap, options = {}) {
      const same = state.get().entries.find(item => item.assignmentId === assignmentId && sameTap(item.tap, tap))
      if (same !== undefined) return same.id
      const entry: Entry = {
        id: ports.newId(),
        assignmentId,
        tap,
        tappedAt: now(),
        attempts: 0,
        holdUntil: options.waitForPosition ? now() + POSITION_WAIT_MS : null,
      }
      change({ entries: [...state.get().entries, entry] })
      await persist()
      // Behind an action that waits for its next attempt, this one waits too.
      if (!timers.has(assignmentId)) void pump(assignmentId)
      return entry.id
    },
    async givePosition(id, geo) {
      const entry = state.get().entries.find(item => item.id === id)
      if (entry === undefined || entry.holdUntil === null || entry.tap.type !== 'stop_mark') return
      const tap: Tap = geo === null ? entry.tap : { ...entry.tap, geo }
      change({ entries: state.get().entries.map(item => (item.id === id ? { ...item, tap, holdUntil: null } : item)) })
      await persist()
      void pump(entry.assignmentId)
    },
    retry: pumpAll,
    async dismiss(noticeId) {
      change({ notices: state.get().notices.filter(notice => notice.id !== noticeId) })
      await persist()
    },
    async clear() {
      halt()
      owner = null
      notBefore.clear()
      state.set({ entries: [], notices: [], unsafe: false })
      await write(() => ports.store.remove(QUEUE_KEY))
      // The store said no: the driver's actions would stay on the phone.
      if (state.get().unsafe) throw new Error('PD-QUEUE-CLEAR')
    },
  }
}
