// Alerts on the phone (PUSH-01, PUSH-03, PUSH-04): which phone the server may
// ring, what a tap opens, and what the driver has seen. An alert is only a
// hint: what it opens is read from the server.
import {
  alertDataSchema,
  type AlertData,
  type AlertSeen,
  type RegisterDevice,
  type TripResponse,
} from '../../../../shared/driver-api'
import type { FeedState } from './feed'
import { createBox, type Watched } from './ports'
import type { ApiResult } from './result'

// --- The phone and its push token ----------------------------------------------

/** 'ask': the phone would still show its question. 'off': only its settings help. 'some': on, but one kind is silenced. */
export type Permission = 'ask' | 'off' | 'some' | 'on'

export interface AlertsPhone {
  /** Also makes sure that the channels of an Android phone are there. */
  permission(): Promise<Permission>
  /** Shows the question of the phone, or its settings when it no longer asks. */
  request(): Promise<void>
  /** The push token. Fails without a connection, and in a build without push keys. */
  token(): Promise<string>
}

/** 'waiting': allowed, but the server does not know this phone yet. */
export type AlertsState = 'unknown' | 'waiting' | Permission

export const REGISTER_RETRY_MS = 60_000
/** The server may have dropped the token after a failed alert, and does not say so: it is told again. */
export const REGISTER_AGAIN_MS = 60 * 60_000
/** Without a connection a phone may never answer the question for its token. */
export const TOKEN_WAIT_MS = 20_000

export interface Registration extends Watched<AlertsState> {
  /** Compares phone and server. `fresh`: the token may have changed, so it is read and sent again. */
  sync(fresh?: boolean): Promise<void>
  /** Tries again after a failure, not more often than once a minute. */
  retry(): void
  /** The driver taps "Turn on alerts". */
  turnOn(): Promise<void>
  /** Another session, or none. */
  reset(): void
}

export function createRegistration(ports: {
  phone: AlertsPhone
  send(pushToken: string | null): Promise<ApiResult<unknown>>
  signedIn(): boolean
  now(): number
}): Registration {
  const { phone } = ports
  const state = createBox<AlertsState>('unknown')
  let turn = 0
  /** What the server knows of this phone in this session. undefined: nothing yet. */
  let sent: string | null | undefined
  let sentAt = 0
  let failedAt: number | null = null
  let running: Promise<void> | null = null
  let again: { fresh: boolean } | null = null

  async function readToken(): Promise<string> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('PD-PUSH-TOKEN')), TOKEN_WAIT_MS)
    })
    try {
      return await Promise.race([phone.token(), late])
    } finally {
      clearTimeout(timer)
    }
  }

  async function once(fresh: boolean): Promise<void> {
    const mine = turn
    const over = () => mine !== turn || !ports.signedIn()
    if (over()) return
    let done = false
    try {
      const permission = await phone.permission()
      if (over()) return
      const allowed = permission === 'on' || permission === 'some'
      const known = typeof sent === 'string'
      state.set(allowed && !known ? 'waiting' : permission)
      done = allowed ? known && !fresh && ports.now() - sentAt < REGISTER_AGAIN_MS : sent === null
      if (!done) {
        const token = allowed ? await readToken() : null
        if (over()) return
        done = (await ports.send(token)).kind === 'ok'
        if (over()) return
        if (done) {
          sent = token
          sentAt = ports.now()
          state.set(permission)
        }
      }
    } catch {
      // The phone has no token now. Tried again below.
      if (over()) return
    }
    failedAt = done ? null : ports.now()
  }

  function sync(fresh = false): Promise<void> {
    if (running !== null) {
      again = { fresh: fresh || (again?.fresh ?? false) }
      return running
    }
    running = (async () => {
      await once(fresh)
      while (again !== null) {
        const next: { fresh: boolean } = again
        again = null
        await once(next.fresh)
      }
    })().finally(() => {
      running = null
    })
    return running
  }

  return {
    get: state.get,
    subscribe: state.subscribe,
    sync,
    retry() {
      if (failedAt !== null && ports.now() - failedAt >= REGISTER_RETRY_MS) void sync(true)
    },
    async turnOn() {
      await phone.request().catch(() => undefined)
      await sync()
    },
    reset() {
      turn += 1
      sent = undefined
      failedAt = null
      state.set('unknown')
    },
  }
}

// --- What the driver has seen ----------------------------------------------------

/** The same data, asked for again, is told again after this time: an alert may be newer than the last word. */
export const SEEN_AGAIN_MS = 60_000
const MAX_IDS = 50

interface Moment {
  clock: number
  wall: number
}

/** `took`: how long the request was on its way. */
type Asked = Moment & { took: number }

export function createSeen(ports: {
  send(body: AlertSeen): Promise<ApiResult<unknown>>
  /** Milliseconds that only grow. */
  clock(): number
  now(): number
}) {
  /** When the request for this data was sent. Data that is not in here (a saved copy) is never told. */
  const askedAt = new WeakMap<object, Asked>()
  const told = new Map<string, { content: string; asked: Asked }>()
  const waiting = new Map<string, { ids: string[]; asked: Asked } | { alertId: string }>()
  let sending = false

  const moment = (): Moment => ({ clock: ports.clock(), wall: ports.now() })
  /** The clock may stand still while the phone sleeps, and the time may be set back: the larger number is the safe one. */
  const between = (from: Moment, to: Moment) => Math.round(Math.max(to.clock - from.clock, to.wall - from.wall, 0))

  async function flush(): Promise<void> {
    if (sending) return
    sending = true
    try {
      // What is noted meanwhile comes at the end of the same walk.
      for (const [key, entry] of waiting) {
        // The server counts from the arrival of this word. It takes about as long as the request for the data took.
        const body: AlertSeen =
          'alertId' in entry
            ? { via: 'opened', alertId: entry.alertId }
            : { via: 'seen', assignmentIds: entry.ids, loadedAgeMs: between(entry.asked, moment()) + entry.asked.took }
        const answer = await ports.send(body)
        // Not told to anybody: it goes out with the next refresh.
        if (answer.kind === 'offline' || answer.kind === 'busy') return
        if (waiting.get(key) === entry) waiting.delete(key)
      }
    } finally {
      sending = false
    }
  }

  return {
    /** Wraps a request, so that its data can be told as seen. */
    timed<T extends object>(load: () => Promise<ApiResult<T>>): () => Promise<ApiResult<T>> {
      return async () => {
        const asked = moment()
        const answer = await load()
        if (answer.kind === 'ok') askedAt.set(answer.data, { ...asked, took: between(asked, moment()) })
        return answer
      }
    },
    /** These offers, or this trip, are on the screen, and the app is in front. */
    shown(screen: string, data: object, assignmentIds: string[]): void {
      const asked = askedAt.get(data)
      if (asked === undefined || assignmentIds.length === 0) return
      const content = JSON.stringify(data)
      const last = told.get(screen)
      if (last !== undefined && last.content === content && between(last.asked, asked) < SEEN_AGAIN_MS) return
      told.set(screen, { content, asked })
      waiting.set(screen, { ids: assignmentIds.slice(0, MAX_IDS), asked })
      void flush()
    },
    opened(alertId: string): void {
      waiting.set(`alert:${alertId}`, { alertId })
      void flush()
    },
    flush,
    reset(): void {
      told.clear()
      waiting.clear()
    },
  }
}

// --- A tap on an alert -------------------------------------------------------------

export type AlertTarget = { to: 'rides' } | { to: 'offers' } | { to: 'ride'; assignmentId: string }

/** The tap does not wait longer for the server. The screen it opens goes on asking. */
export const TAP_WAIT_MS = 4_000

/** The data of an alert, or null when this version cannot read it. */
export function readAlert(raw: unknown): AlertData | null {
  const data = alertDataSchema.safeParse(raw)
  return data.success ? data.data : null
}

/**
 * Where a tap leads, by what the server says about the offer or trip now. `late`: the driver signed in after the tap.
 * It may be another driver, and for him there is nothing to say about this trip.
 */
export function alertTarget(alert: AlertData, now: FeedState<TripResponse>, late: boolean): AlertTarget {
  if (alert.assignmentId === null) return { to: 'rides' }
  if (now.gone && late) return { to: 'rides' }
  // Without an answer the kind of the alert has to do.
  const offer = now.data === null ? alert.kind === 'offer' && !now.gone : now.data.kind === 'offer'
  return offer ? { to: 'offers' } : { to: 'ride', assignmentId: alert.assignmentId }
}
