// The rides kept on the phone, so that a trip opens without a connection
// (APP-04, D-03, D-11). Only what the server sent is kept, for at most 24 hours
// after pickup, until the ride is closed, or until the driver signs out.
import {
  ridesUpcomingResponseSchema,
  tripResponseSchema,
  type ActiveTrip,
  type RidesUpcomingResponse,
  type TripResponse,
} from '../../../../shared/driver-api'
import type { ListedTextStore } from './ports'
import { pragueInstant } from './prague'
import { isGone, type ApiResult } from './result'

const HOUR = 3_600_000
export const KEEP_AFTER_PICKUP_MS = 24 * HOUR
const AHEAD_MS = 36 * HOUR
const BEHIND_MS = 12 * HOUR
const FRESH_MS = 5 * 60_000
const MAX_AHEAD = 6

const LIST_KEY = 'upcoming'
const TRIP_PREFIX = 'trip:'

export interface Saved<T> {
  savedAt: number
  data: T
}

export interface RidesStore {
  /** Marks the session a request starts in. A write with an older mark is dropped. */
  mark(): number
  saveUpcoming(mark: number, data: RidesUpcomingResponse): Promise<void>
  readUpcoming(): Promise<Saved<RidesUpcomingResponse> | null>
  /** Keeps, replaces or deletes the copy of one trip, as the answer of the server says. */
  takeTripAnswer(mark: number, assignmentId: string, answer: ApiResult<TripResponse>): Promise<void>
  readTrip(assignmentId: string): Promise<Saved<ActiveTrip> | null>
  /** Which trips to load before the driver opens them. */
  tripsToLoad(data: RidesUpcomingResponse): Promise<string[]>
  /** Deletes what is too old. */
  purge(): Promise<void>
  /** Deletes everything. */
  clear(): Promise<void>
}

export function createRidesStore(ports: { store: ListedTextStore; now(): number }): RidesStore {
  const { store, now } = ports
  let epoch = 0
  let queue: Promise<unknown> = Promise.resolve()

  // One change at a time, so that a late write cannot come after a deletion.
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = queue.then(work, work)
    queue = next.catch(() => undefined)
    return next
  }

  /** A pickup time that cannot be read counts as too old: nothing stays on the phone without an end. */
  function expired(row: { pickupDate: string }, time: string): boolean {
    const pickup = pragueInstant(row.pickupDate, time)
    return pickup === null || now() >= pickup + KEEP_AFTER_PICKUP_MS
  }

  async function read<T>(key: string, parse: (value: unknown) => T | null): Promise<Saved<T> | null> {
    const text = await store.get(key).catch(() => null)
    if (text === null) return null
    try {
      const value = JSON.parse(text) as { savedAt?: unknown; data?: unknown } | null
      if (typeof value?.savedAt !== 'number') return null
      const data = parse(value.data)
      return data === null ? null : { savedAt: value.savedAt, data }
    } catch {
      return null
    }
  }

  const write = (key: string, data: unknown) => store.set(key, JSON.stringify({ savedAt: now(), data }))

  function liveRows(data: RidesUpcomingResponse): RidesUpcomingResponse {
    const groups = data.groups
      .map(group => ({ ...group, rows: group.rows.filter(row => !expired(row, row.time)) }))
      .filter(group => group.rows.length > 0)
    return { groups }
  }

  const readList = () =>
    read(LIST_KEY, value => {
      const parsed = ridesUpcomingResponseSchema.safeParse(value)
      return parsed.success ? liveRows(parsed.data) : null
    })

  const readTrip = (key: string) =>
    read(key, value => {
      const parsed = tripResponseSchema.safeParse({ kind: 'active', trip: value })
      const trip = parsed.success ? parsed.data.trip : undefined
      return trip === undefined || expired(trip, trip.pickupTime) ? null : trip
    })

  return {
    mark: () => epoch,
    saveUpcoming: (mark, data) =>
      inTurn(async () => {
        if (mark === epoch) await write(LIST_KEY, liveRows(data))
      }),
    readUpcoming: readList,
    takeTripAnswer: (mark, assignmentId, answer) =>
      inTurn(async () => {
        if (mark !== epoch) return
        const key = TRIP_PREFIX + assignmentId
        if (answer.kind === 'ok') {
          const { trip } = answer.data
          if (answer.data.kind === 'active' && trip && !expired(trip, trip.pickupTime)) await write(key, trip)
          else await store.remove(key)
        } else if (isGone(answer)) {
          await store.remove(key)
        }
      }),
    readTrip: assignmentId => readTrip(TRIP_PREFIX + assignmentId),
    async tripsToLoad(data) {
      const wanted: { id: string; pickup: number }[] = []
      for (const row of data.groups.flatMap(group => group.rows)) {
        const pickup = pragueInstant(row.pickupDate, row.time)
        if (pickup === null || pickup < now() - BEHIND_MS || pickup > now() + AHEAD_MS) continue
        const saved = await readTrip(TRIP_PREFIX + row.assignmentId)
        const age = saved === null ? Infinity : now() - saved.savedAt
        // A saved time in the future means that the phone's clock was changed.
        if (age >= FRESH_MS || age < 0) wanted.push({ id: row.assignmentId, pickup })
      }
      return wanted
        .sort((a, b) => a.pickup - b.pickup)
        .slice(0, MAX_AHEAD)
        .map(item => item.id)
    },
    purge: () =>
      inTurn(async () => {
        for (const key of await store.keys()) {
          if (key === LIST_KEY) {
            const list = await readList()
            if (list === null || list.data.groups.length === 0) await store.remove(key)
            else await store.set(key, JSON.stringify(list))
          } else if (!key.startsWith(TRIP_PREFIX) || (await readTrip(key)) === null) {
            await store.remove(key)
          }
        }
      }),
    clear() {
      epoch += 1
      return inTurn(async () => {
        for (const key of await store.keys()) await store.remove(key)
      })
    },
  }
}
