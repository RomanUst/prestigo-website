// @vitest-environment node
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDriverCabinetDb, type FakeDriverCabinetDb, type Row } from './helpers/fake-driver-cabinet-db'
import { expectApiHeaders, failingReads, forbiddenKeys } from './helpers/driver-api-answers'

/**
 * Phase 104 plan 104-09 (API-10; O-6): the position of the car, sent by the driver app.
 *
 * The web route of the trip link and the app's route are both real and are given the same answers of the database gate,
 * so that a change of one of them that the other does not follow turns red. The doubles are the service client (the
 * in-memory cabinet tables plus the gate's rpc), the limiter, `after` (its callbacks are kept and run by the case), the
 * relay to GNet and `fetch`, which no case may reach.
 */

const h = vi.hoisted(() => ({
  client: null as unknown,
  rpc: vi.fn(),
  checkRateLimit: vi.fn(),
  after: vi.fn(),
  relay: vi.fn(),
  fetch: vi.fn(),
}))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: h.after }
})
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.client }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: h.checkRateLimit, getClientIp: () => '203.0.113.7' }))
vi.mock('@/lib/gnet-position', () => ({ relayPosition: h.relay }))

import { POST as webPost } from '@/app/api/driver/trip/[token]/position/route'
import { POST as appPost } from '@/app/api/driver/v1/trips/[assignmentId]/position/route'
import { sha256Hex } from '@/lib/driver-cabinet/auth'
import { requireAppDriver } from '@/lib/driver-api/guard'
import {
  POSITION_ANSWERS,
  POSITION_MAX_FIX_AGE_MS as WEB_MAX_FIX_AGE_MS,
  POSITION_SEND_INTERVAL_MS,
  positionBodySchema,
} from '@/lib/gnet-position-rules'
import {
  POSITION_ANSWER_WORDS,
  POSITION_INTERVAL_MS,
  POSITION_MAX_FIX_AGE_MS,
  positionRequestSchema,
  positionResponseSchema,
} from '@/shared/driver-api'

const NOW = Date.parse('2026-12-30T10:00:00.900Z')

const DRIVER = 'd0000000-0000-4000-8000-000000000001'
const OTHER = 'd0000000-0000-4000-8000-000000000002'
const DEMO = 'd0000000-0000-4000-8000-000000000004'
const SESSION_TOKENS: Record<string, string> = { [DRIVER]: 'A'.repeat(43), [DEMO]: 'D'.repeat(43) }
const SESSION_IDS: Record<string, string> = {
  [DRIVER]: 'e0000000-0000-4000-8000-000000000001',
  [DEMO]: 'e0000000-0000-4000-8000-000000000004',
}

const bid = (n: number) => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const aid = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const tripToken = (n: number) => `11111111-0000-4000-8000-${String(n).padStart(12, '0')}`

const PARTNER = aid(1)
const TRIP_TOKEN = tripToken(1)
const DEMO_TRIP = aid(10)
const TRANSACTION_ID = 'TX-9001'
const LAT = 50.087451
const LNG = 14.420671

const position = () => ({ lat: LAT, lng: LNG, accuracy: 12, ageMs: 800 })

type RpcAnswer = { data: unknown; error: { code?: string; message?: string } | null }

/** What the gate (public.driver_position_report) answers in a case. */
let gate: (signal: AbortSignal) => Promise<RpcAnswer>
let scheduled: (() => unknown)[]
let logLines: string[]
let db: FakeDriverCabinetDb

const IDS = { assignment_id: PARTNER, booking_id: bid(1), transaction_id: TRANSACTION_ID }
const accepted = (over: Record<string, unknown> = {}): RpcAnswer => ({
  data: { status: 'accepted', reason: null, ...IDS, renew_allowed: true, ...over },
  error: null,
})
const gives = (data: unknown) => async (): Promise<RpcAnswer> => ({ data, error: null })
const fails = (code: string, message = 'boom at 50.087451') => async (): Promise<RpcAnswer> => ({
  data: null,
  error: { code, message },
})

const booking = (n: number, over: Row = {}): Row => ({
  id: bid(n),
  booking_reference: `PRG-${n}`,
  booking_source: 'gnet',
  status: 'en_route',
  driver_id: DRIVER,
  pickup_date: '2026-12-30',
  pickup_time: '12:00:00',
  ...over,
})

const assignment = (n: number, bookingN: number, over: Row = {}): Row => ({
  id: aid(n),
  booking_id: bid(bookingN),
  driver_id: DRIVER,
  status: 'accepted',
  trip_token: tripToken(n),
  created_at: new Date(Date.UTC(2026, 11, 1, 8, 0, n)).toISOString(),
  ...over,
})

const sessionRow = (driverId: string): Row => ({
  id: SESSION_IDS[driverId],
  driver_id: driverId,
  token_hash: sha256Hex(SESSION_TOKENS[driverId]),
  client: 'app',
  expires_at: '2027-02-01T00:00:00.000Z',
  last_seen_at: new Date(NOW).toISOString(),
})

/** `demo` changes the demo ride: its booking row and its assignment row. */
function seed(demo: { booking?: Row; assignment?: Row } = {}) {
  db = createFakeDriverCabinetDb({
    drivers: [
      { id: DRIVER, name: 'Ana', email: 'ana@example.com', cabinet_enabled: true },
      { id: OTHER, name: 'Boris', email: 'boris@example.com', cabinet_enabled: true },
      { id: DEMO, name: 'Demo', email: 'demo@example.com', cabinet_enabled: true, is_demo: true, is_test: true },
    ],
    driver_sessions: [sessionRow(DRIVER), sessionRow(DEMO)],
    bookings: [
      booking(1),
      booking(2, { driver_id: OTHER }),
      booking(3, { driver_id: OTHER }),
      booking(5, { is_test: true }),
      booking(6),
      booking(10, { booking_source: 'manual', driver_id: DEMO, is_test: true, is_demo: true, ...demo.booking }),
    ],
    driver_assignments: [
      assignment(1, 1),
      assignment(2, 2, { driver_id: OTHER }),
      assignment(3, 3), // taken over by assignment 4
      assignment(4, 3, { driver_id: OTHER }),
      assignment(5, 5), // a GNet certification trip of a real driver
      assignment(6, 6, { trip_token: null }),
      assignment(10, 10, { driver_id: DEMO, ...demo.assignment }),
    ],
  })
  h.client = { from: db.client.from, rpc: h.rpc }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  seed()
  gate = async () => accepted()
  scheduled = []
  logLines = []
  h.rpc.mockReset().mockImplementation(() => ({
    // As the real builder: only awaitable through abortSignal.
    abortSignal: (signal: AbortSignal) => gate(signal),
  }))
  h.checkRateLimit.mockReset().mockResolvedValue({ allowed: true, remaining: 29, limit: 30 })
  h.after.mockReset().mockImplementation((callback: () => unknown) => {
    scheduled.push(callback)
  })
  h.relay.mockReset().mockResolvedValue(undefined)
  h.fetch.mockReset().mockRejectedValue(new Error('no request may leave the machine'))
  vi.stubGlobal('fetch', h.fetch)
  vi.stubEnv('GNET_POSITION_SHARING', 'on')
  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...parts: unknown[]) => {
      logLines.push(parts.map(String).join(' '))
    })
  }
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

// == The two routes ===================================================================================================

type Answer = { status: number; body: unknown }
type Options = { assignmentId?: string; driver?: string; headers?: Record<string, string>; token?: string | null }

const rawBody = (body: unknown) =>
  typeof body === 'string' || body instanceof ReadableStream ? body : JSON.stringify(body)

function post(url: string, body: unknown, headers: Record<string, string>) {
  // A body that is a stream needs `duplex`; it changes nothing for a text body.
  const init = { method: 'POST', headers, body: rawBody(body), duplex: 'half' }
  return new Request(url, init as RequestInit)
}

async function web(body: unknown): Promise<Answer> {
  const request = post(`http://localhost/api/driver/trip/${TRIP_TOKEN}/position`, body, {
    'Content-Type': 'application/json',
  })
  const response = await webPost(request, { params: Promise.resolve({ token: TRIP_TOKEN }) })
  return { status: response.status, body: await response.json() }
}

/** The app's answer. Every one is uncached and holds no coordinate, id of the partner or token. */
async function app(body: unknown = position(), options: Options = {}): Promise<Answer> {
  const assignmentId = options.assignmentId ?? PARTNER
  const driver = options.driver ?? DRIVER
  const token = options.token === undefined ? SESSION_TOKENS[driver] : options.token
  const request = post(`http://localhost/api/driver/v1/trips/${assignmentId}/position`, body, {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...options.headers,
  })
  const response = await appPost(request, { params: Promise.resolve({ assignmentId }) })
  expectApiHeaders(response)
  const json = (await response.json()) as unknown
  expect(forbiddenKeys(json)).toEqual([])
  expectNothingPrivate(JSON.stringify(json))
  return { status: response.status, body: json }
}

const PRIVATE = ['50.087', '14.420', TRANSACTION_ID, 'TX-', '11111111-0000', 'A'.repeat(43), 'D'.repeat(43)]

function expectNothingPrivate(text: string) {
  for (const value of PRIVATE) expect(text).not.toContain(value)
}

const demoPost = (body: unknown = position()) => app(body, { driver: DEMO, assignmentId: DEMO_TRIP })

const runScheduled = async () => {
  for (const callback of scheduled) await callback()
}

/** The codes of the log lines of one of the two routes. */
const codes = (tag: string) =>
  logLines.filter((line) => line.startsWith(`[${tag}] `)).map((line) => line.split('code=')[1])

const assignmentReads = () => db.calls.filter((call) => call.table === 'driver_assignments')
const writes = () => db.calls.filter((call) => call.op !== 'select')

const source = (file: string) => readFileSync(path.resolve(__dirname, '..', file), 'utf8')

const say = (status: string): Answer => ({ status: 200, body: { status } })
const refused = (error: string, status: number): Answer => ({ status, body: { error } })

// == Task 1: word for word as on the web ==============================================================================

/** The web answer in the words of this API: three words differ, everything else is the same. */
function inApiWords(answer: Answer): Answer {
  const error = (answer.body as { error?: string }).error
  if (error === 'invalid_token') return refused('not_available', 409)
  if (error === 'Invalid payload') return refused('invalid_payload', 400)
  if (error === 'update_failed') return refused('unavailable', 503)
  return answer
}

type Case = [name: string, answer: () => Promise<RpcAnswer>, expected: Answer, logged: string | null]

const closed = (reason: string): Case => [`closed, ${reason}`, gives({ status: 'closed', reason }), say('closed'), null]

const TABLE: Case[] = [
  ['accepted', async () => accepted(), say('accepted'), null],
  ['noted', gives({ status: 'noted' }), say('accepted'), null],
  ['wait, EN_ROUTE pending', gives({ status: 'wait', reason: 'en_route_pending' }), say('wait'), null],
  ['wait, paced', gives({ status: 'wait', reason: 'paced' }), say('wait'), null],
  closed('not_gnet'),
  closed('exchange_closed'),
  closed('outside_window'),
  closed('later_planned'),
  ['refused, not the driver', gives({ status: 'refused', reason: 'not_driver' }), refused('not_available', 409), null],
  ['refused, bad kind', gives({ status: 'refused', reason: 'bad_kind' }), refused('invalid_payload', 400), null],
  ['refused, unknown reason', gives({ status: 'refused', reason: 'other', ...IDS }), refused('unavailable', 503), 'bad_answer'],
  ['an unknown status', gives({ status: 'something', ...IDS }), refused('unavailable', 503), 'bad_answer'],
  ['no answer at all', gives(null), refused('unavailable', 503), 'bad_answer'],
  ['the function is not there (PGRST202)', fails('PGRST202'), say('unavailable'), null],
  ['the function is not there (42883)', fails('42883'), say('unavailable'), null],
  ['a lock wait over a second', fails('55P03'), say('wait'), null],
  ['another database error', fails('23505'), refused('unavailable', 503), '23505'],
  ['a database error without a code', fails(''), refused('unavailable', 503), 'unknown'],
  [
    'a call that throws',
    async () => {
      throw new Error(`no database for ${TRIP_TOKEN} at ${LAT}`)
    },
    refused('unavailable', 503),
    'exception',
  ],
]

describe('the parity table: both routes, the same answer of the gate (API-10)', () => {
  it.each(TABLE)('%s: a position and both state reports', async (_name, answer, expected, logged) => {
    gate = answer
    const bodies: [string, unknown][] = [
      ['position', position()],
      ['denied', { state: 'denied' }],
      ['unavailable', { state: 'unavailable' }],
    ]

    for (const [kind, body] of bodies) {
      h.rpc.mockClear()
      h.relay.mockClear()
      scheduled = []
      logLines = []

      const onWeb = await web(body)
      await runScheduled()
      const webRelays = h.relay.mock.calls.splice(0)
      const webGate = h.rpc.mock.calls.splice(0)

      scheduled = []
      const onApp = await app(body)
      await runScheduled()

      expect(onApp, kind).toEqual(inApiWords(onWeb))
      expect(onApp, kind).toEqual(expected)
      expect(h.rpc.mock.calls, kind).toEqual(webGate)
      expect(webGate, kind).toEqual([['driver_position_report', { p_trip_token: TRIP_TOKEN, p_kind: kind }]])
      expect(h.relay.mock.calls, kind).toEqual(webRelays)
      expect(h.relay.mock.calls, kind).toHaveLength(_name === 'accepted' && kind === 'position' ? 1 : 0)
      expect(codes('driver-api/position'), kind).toEqual(codes('driver/position'))
      expect(codes('driver-api/position'), kind).toEqual(logged === null ? [] : [logged])
    }
    for (const line of logLines) expectNothingPrivate(line)
  })

  it('an aborted database call: wait, on both', async () => {
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort())
    gate = fails('', 'AbortError: This operation was aborted')

    const onWeb = await web(position())
    const onApp = await app()

    expect(onApp).toEqual(onWeb)
    expect(onApp).toEqual(say('wait'))
    expect(codes('driver-api/position')).toEqual(['timeout'])
  })

  it('a database that has not answered after 2 seconds: wait, not before, with the signal on the call', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    const signals: AbortSignal[] = []
    gate = (signal) => {
      signals.push(signal)
      return new Promise(() => {})
    }

    let answered = false
    const pending = app().then((answer) => {
      answered = true
      return answer
    })
    await vi.advanceTimersByTimeAsync(1_999)
    expect(answered).toBe(false)
    await vi.advanceTimersByTimeAsync(1)

    expect(await pending).toEqual(say('wait'))
    expect(signals).toEqual([timeout.mock.results[0].value])
    expect(timeout).toHaveBeenCalledWith(2_000)
    expect(h.after).not.toHaveBeenCalled()
  })

  it.each([
    ['assignment_id', ''],
    ['booking_id', null],
    ['transaction_id', 9001],
  ])('an accepted position without a usable %s: unavailable on both, nothing is relayed', async (id, value) => {
    gate = async () => accepted({ [id]: value })

    const onWeb = await web(position())
    const onApp = await app()

    expect(onApp).toEqual(onWeb)
    expect(onApp).toEqual(say('unavailable'))
    expect(h.after).not.toHaveBeenCalled()
    expect(codes('driver-api/position')).toEqual(['bad_answer'])
  })
})

describe('one accepted position: answered first, relayed after (API-10)', () => {
  it('schedules one relay with the time the request arrived and the answer of the gate', async () => {
    gate = async () => {
      vi.setSystemTime(NOW + 1_500)
      return accepted({ renew_allowed: false })
    }

    expect(await app()).toEqual(say('accepted'))
    expect(h.relay).not.toHaveBeenCalled()
    expect(scheduled).toHaveLength(1)
    await runScheduled()

    expect(h.relay.mock.calls).toEqual([
      [
        {
          assignmentId: PARTNER,
          bookingId: bid(1),
          transactionId: TRANSACTION_ID,
          lat: LAT,
          lng: LNG,
          receivedAt: new Date(NOW),
          renewAllowed: false,
        },
      ],
    ])
  })

  it('the same position again within the floor: wait, and nothing is relayed a second time', async () => {
    let calls = 0
    gate = async () => (calls++ === 0 ? accepted() : { data: { status: 'wait', reason: 'paced' }, error: null })

    expect(await app()).toEqual(say('accepted'))
    expect(await app()).toEqual(say('wait'))
    await runScheduled()

    expect(h.relay).toHaveBeenCalledTimes(1)
  })

  it('still answers accepted when the relay cannot be scheduled, and logs one line', async () => {
    h.after.mockImplementation(() => {
      throw new Error(`after() outside a request, ${TRANSACTION_ID}`)
    })

    expect(await app()).toEqual(say('accepted'))
    expect(logLines).toEqual(['[driver-api/position] schedule failed'])
  })

  it('stores nothing: no write, no action record, no line about the position', async () => {
    const before = JSON.stringify(db.tables)

    await app()
    await app({ state: 'denied' })
    await runScheduled()

    expect(writes()).toEqual([])
    expect(db.tables.driver_app_actions).toEqual([])
    expect(db.calls.some((call) => call.table === 'driver_app_actions')).toBe(false)
    expect(JSON.stringify(db.tables)).toBe(before)
    expect(logLines).toEqual([])
  })
})

describe('the switch of the web (GNET_POSITION_SHARING)', () => {
  it.each(['off', '', 'true', 'ON'])('"%s": unavailable, without the gate and without the assignment', async (value) => {
    vi.stubEnv('GNET_POSITION_SHARING', value)
    let pulled = 0
    const stream = new ReadableStream(
      {
        pull(controller) {
          pulled += 1
          controller.enqueue(new TextEncoder().encode(JSON.stringify(position())))
          controller.close()
        },
      },
      { highWaterMark: 0 },
    )

    expect(await app(stream)).toEqual(say('unavailable'))
    expect(h.rpc).not.toHaveBeenCalled()
    expect(assignmentReads()).toEqual([])
    expect(pulled).toBe(0)
    expect(h.after).not.toHaveBeenCalled()
  })
})

describe('only the driver of the trip (T-104-35)', () => {
  it.each([
    ["another driver's", aid(2)],
    ['superseded', aid(3)],
    ['an unknown', aid(99)],
    ['a malformed', 'not-an-id'],
    ['a trip without a token,', aid(6)],
  ])('%s assignment: 409 not_available, no gate call', async (_name, assignmentId) => {
    expect(await app(position(), { assignmentId })).toEqual(refused('not_available', 409))
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.after).not.toHaveBeenCalled()
  })

  it('a database that cannot say whose trip it is: 503, no gate call', async () => {
    h.client = { ...failingReads(db.client, (table) => table === 'driver_assignments'), rpc: h.rpc }

    expect(await app()).toEqual(refused('unavailable', 503))
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it.each([
    ['no token', { token: null }],
    ['a token of no session', { token: 'Z'.repeat(43) }],
  ])('%s: 401', async (_name, options) => {
    expect(await app(position(), options)).toEqual(refused('unauthorized', 401))
    expect(h.rpc).not.toHaveBeenCalled()
  })
})

// == The body =========================================================================================================

/** A stream of the given pieces; `end` false leaves it open for ever. */
const streamOf = (pieces: string[], end = true) =>
  new ReadableStream({
    start(controller) {
      for (const piece of pieces) controller.enqueue(new TextEncoder().encode(piece))
      if (end) controller.close()
    },
  })

/** The position padded with spaces to exactly `size` bytes. */
const padded = (size: number) => JSON.stringify(position()).padEnd(size, ' ')

describe('the body is capped twice', () => {
  it('a declared length above 1000 bytes: 413 before the session is looked up', async () => {
    const answer = await app(position(), { headers: { 'content-length': '1001' } })

    expect(answer).toEqual(refused('Payload too large', 413))
    expect(db.calls).toEqual([])
    expect(h.checkRateLimit).not.toHaveBeenCalled()
  })

  it('an undeclared body above 1000 bytes: 413, no gate call', async () => {
    expect(await app(streamOf([padded(600), ' '.repeat(401)]))).toEqual(refused('Payload too large', 413))
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('exactly 1000 bytes are read', async () => {
    expect(await app(streamOf([padded(1_000)]))).toEqual(say('accepted'))
  })

  it('a body that does not end within 2 seconds: 408, not before', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)

    let answered = false
    const pending = app(streamOf([JSON.stringify(position())], false)).then((answer) => {
      answered = true
      return answer
    })
    await vi.advanceTimersByTimeAsync(1_999)
    expect(answered).toBe(false)
    await vi.advanceTimersByTimeAsync(1)

    expect(await pending).toEqual(refused('request_timeout', 408))
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('a body that breaks, an empty one and one that is not JSON: 400 invalid_json', async () => {
    const broken = new ReadableStream({
      pull() {
        throw new Error('broken pipe')
      },
    })

    for (const body of [broken, '', '{']) {
      expect(await app(body)).toEqual(refused('invalid_json', 400))
    }
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it.each([
    ['a zero latitude', { ...position(), lat: 0 }],
    ['a zero longitude', { ...position(), lng: 0 }],
    ['a fix older than 60 seconds', { ...position(), ageMs: 60_001 }],
    ['an extra key', { ...position(), speed: 40 }],
    ['a state with a coordinate', { state: 'denied', lat: LAT }],
    ['an action id', { ...position(), actionId: aid(1) }],
  ])('%s: 400 invalid_payload, no gate call', async (_name, body) => {
    expect(await app(body)).toEqual(refused('invalid_payload', 400))
    expect(h.rpc).not.toHaveBeenCalled()
  })
})

// == The limiter ======================================================================================================

const KEY = '/api/driver/v1/trips/position'
const allow = { allowed: true, remaining: 1, limit: 2 }
const deny = { allowed: false, remaining: 0, limit: 2 }

describe('the limiter: its own key, and never a reason to lose a position (T-104-37)', () => {
  it('asks by address and by session with the position key', async () => {
    await app()

    expect(h.checkRateLimit.mock.calls.map(([key, id]) => [key, id])).toEqual([
      [KEY, '203.0.113.7'],
      [`${KEY}#session`, SESSION_IDS[DRIVER]],
    ])
  })

  it('denied by address: 429, the session is not looked up', async () => {
    h.checkRateLimit.mockResolvedValue(deny)

    expect(await app()).toEqual(refused('rate_limited', 429))
    expect(db.calls).toEqual([])
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('denied by session: 429, the trip is not read', async () => {
    h.checkRateLimit.mockResolvedValueOnce(allow).mockResolvedValueOnce(deny)

    expect(await app()).toEqual(refused('rate_limited', 429))
    expect(assignmentReads()).toEqual([])
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('a silent limiter counts as allowed after 1.5 seconds, each time', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    h.checkRateLimit.mockReturnValue(new Promise(() => {}))

    let answered = false
    const pending = app().then((answer) => {
      answered = true
      return answer
    })
    await vi.advanceTimersByTimeAsync(2_999)
    expect(answered).toBe(false)
    await vi.advanceTimersByTimeAsync(1)

    expect(await pending).toEqual(say('accepted'))
  })

  it('a limiter that fails lets the request through', async () => {
    h.checkRateLimit.mockRejectedValue(new Error('limiter down'))

    expect(await app()).toEqual(say('accepted'))
  })

  it('a guard without the budget waits for the limiter, as before', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    h.checkRateLimit.mockReturnValue(new Promise(() => {}))

    let settled = false
    void requireAppDriver(new Request('http://localhost/api/driver/v1/me'), '/api/driver/v1/read').then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(60_000)

    expect(settled).toBe(false)
  })
})

// == The contract of the app ==========================================================================================

describe('the app reads the same numbers and bodies as the server', () => {
  it('has the words, the interval and the age of the web', () => {
    expect(POSITION_ANSWER_WORDS).toEqual(POSITION_ANSWERS)
    expect(POSITION_INTERVAL_MS).toBe(POSITION_SEND_INTERVAL_MS)
    expect(POSITION_INTERVAL_MS).toBe(30_000)
    expect(POSITION_MAX_FIX_AGE_MS).toBe(WEB_MAX_FIX_AGE_MS)
    expect(POSITION_MAX_FIX_AGE_MS).toBe(60_000)
  })

  const fix = { lat: LAT, lng: LNG, accuracy: 12, ageMs: 800 }
  const bodies: [string, unknown, boolean][] = [
    ['a fix', fix, true],
    ['the edges of the globe', { lat: -90, lng: 180, accuracy: 0, ageMs: 0 }, true],
    ['the worst accuracy and age', { ...fix, accuracy: 1000, ageMs: 60_000 }, true],
    ['permission denied', { state: 'denied' }, true],
    ['no position', { state: 'unavailable' }, true],
    ['a zero latitude', { ...fix, lat: 0 }, false],
    ['a zero longitude', { ...fix, lng: 0 }, false],
    ['a latitude off the globe', { ...fix, lat: 90.000001 }, false],
    ['a longitude off the globe', { ...fix, lng: -180.000001 }, false],
    ['a negative accuracy', { ...fix, accuracy: -1 }, false],
    ['an accuracy over a kilometre', { ...fix, accuracy: 1000.1 }, false],
    ['a negative age', { ...fix, ageMs: -1 }, false],
    ['an age with a fraction', { ...fix, ageMs: 1.5 }, false],
    ['an old fix', { ...fix, ageMs: 60_001 }, false],
    ['a number sent as text', { ...fix, lat: '50.1' }, false],
    ['no age', { lat: LAT, lng: LNG, accuracy: 12 }, false],
    ['an extra key', { ...fix, heading: 90 }, false],
    ['a fix with a state', { ...fix, state: 'denied' }, false],
    ['an unknown state', { state: 'off' }, false],
    ['nothing', null, false],
  ]

  it.each(bodies)('%s is judged alike', (_name, body, good) => {
    expect(positionRequestSchema.safeParse(body).success).toBe(good)
    expect(positionBodySchema.safeParse(body).success).toBe(good)
  })

  it('reads every word, and a word of a later server', () => {
    for (const status of [...POSITION_ANSWERS, 'paused']) {
      expect(positionResponseSchema.parse({ status, extra: 1 })).toEqual({ status })
    }
  })
})

// == Task 2: the demo ride ============================================================================================

/** The demo ride in this stage. */
const demoIn = (status: string, over: Row = {}) => seed({ booking: { status, ...over } })

const REPORTS: [string, unknown][] = [
  ['a position', position()],
  ['permission denied', { state: 'denied' }],
  ['no position', { state: 'unavailable' }],
]

describe('a demo ride accepts positions and forgets them (O-6, T-104-36)', () => {
  afterEach(async () => {
    await runScheduled()
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.after).not.toHaveBeenCalled()
    expect(h.relay).not.toHaveBeenCalled()
    expect(h.fetch).not.toHaveBeenCalled()
    expect(writes()).toEqual([])
    expect(db.tables.driver_app_actions).toEqual([])
    for (const line of logLines) expectNothingPrivate(line)
  })

  describe.each(['on', 'off', ''])('the GNet switch "%s"', (value) => {
    beforeEach(() => {
      vi.stubEnv('GNET_POSITION_SHARING', value)
    })

    it.each(['en_route', 'on_location'])('the trip %s: accepted, whatever the phone reports', async (status) => {
      demoIn(status)

      for (const [kind, body] of REPORTS) expect(await demoPost(body), kind).toEqual(say('accepted'))
    })

    it.each(['pending', 'assigned', 'confirmed', 'on_board', 'completed', 'cancelled'])(
      'the trip %s: closed',
      async (status) => {
        demoIn(status)

        for (const [kind, body] of REPORTS) expect(await demoPost(body), kind).toEqual(say('closed'))
      },
    )
  })

  it('the session decides: thrown away also on a booking that is a partner one', async () => {
    demoIn('en_route', { booking_source: 'gnet' })

    expect(await demoPost()).toEqual(say('accepted'))
  })

  it.each<[string, unknown, Answer]>([
    ['a zero coordinate', { ...position(), lat: 0 }, refused('invalid_payload', 400)],
    ['an old fix', { ...position(), ageMs: 60_001 }, refused('invalid_payload', 400)],
    ['an extra key', { ...position(), heading: 1 }, refused('invalid_payload', 400)],
    ['text that is not JSON', '{', refused('invalid_json', 400)],
    ['a body above the cap', padded(1_001), refused('Payload too large', 413)],
  ])('%s is refused as on any other trip', async (_name, body, expected) => {
    expect(await demoPost(body)).toEqual(expected)
  })

  it.each<[string, { booking?: Row; assignment?: Row }]>([
    ['declined by the demo driver', { assignment: { status: 'declined' } }],
    ['given to another driver on the booking', { booking: { driver_id: OTHER } }],
    ['without a trip token', { assignment: { trip_token: null } }],
  ])('a demo ride %s: 409 not_available', async (_name, demo) => {
    seed(demo)

    expect(await demoPost()).toEqual(refused('not_available', 409))
  })

  it("a demo driver has no way to another driver's trip", async () => {
    expect(await app(position(), { driver: DEMO, assignmentId: PARTNER })).toEqual(refused('not_available', 409))
  })

  it.each([
    ['the sign-in', 'driver_sessions', 'drivers!inner('],
    ['the ownership', 'driver_assignments', 'trip_token'],
    ['the stage of the trip', 'driver_assignments', 'bookings!inner('],
  ])('when %s cannot be read: 503', async (_name, table, part) => {
    h.client = { ...failingReads(db.client, (t, columns) => t === table && columns.includes(part)), rpc: h.rpc }

    expect(await demoPost()).toEqual(refused('unavailable', 503))
  })

  it('the limiter counts a demo driver too', async () => {
    h.checkRateLimit.mockResolvedValueOnce(allow).mockResolvedValueOnce(deny)

    expect(await demoPost()).toEqual(refused('rate_limited', 429))
  })
})

describe('a driver who is not demo never takes that branch', () => {
  it('on a GNet test trip the gate is asked, as for any partner trip', async () => {
    expect(await app(position(), { assignmentId: aid(5) })).toEqual(say('accepted'))
    expect(h.rpc.mock.calls).toEqual([['driver_position_report', { p_trip_token: tripToken(5), p_kind: 'position' }]])
    expect(h.after).toHaveBeenCalledTimes(1)
  })

  it('with the switch off it is unavailable, on that trip too', async () => {
    vi.stubEnv('GNET_POSITION_SHARING', 'off')

    expect(await app(position(), { assignmentId: aid(5) })).toEqual(say('unavailable'))
    expect(h.rpc).not.toHaveBeenCalled()
  })
})

// == Source ===========================================================================================================

describe('the app route keeps to the web rules in its source', () => {
  const route = 'app/api/driver/v1/trips/[assignmentId]/position/route.ts'

  it('asks the same database gate and relays through the same module', () => {
    expect(source('lib/driver-api/position.ts')).toContain("'driver_position_report'")
    expect(source(route)).toContain("from '@/lib/gnet-position'")
    expect(source(route)).toMatch(/after\(\s*\(\)\s*=>\s*relayPosition\(/)
  })

  it('reads no test flag and has no unbounded read of the request', () => {
    expect(source(route)).not.toMatch(/is_?test/i)
    expect(source(route)).not.toMatch(/request\s*\.\s*(json|text|formData|arrayBuffer|blob)\s*\(/)
  })
})
