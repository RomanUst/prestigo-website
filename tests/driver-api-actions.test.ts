// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createFakeDriverCabinetDb, type FakeDriverCabinetDb, type Row } from './helpers/fake-driver-cabinet-db'
import { expectApiHeaders, failingReads, forbiddenKeys } from './helpers/driver-api-answers'

// Phase 104 plan 104-07 (API-04, API-05, API-06): every write of the app through its two routes, over the real step
// rules, no-show rule, stop marks and offer code. Only the outside is doubled: the database, the status service (the
// one writer of a booking status), the mail and alert senders, the cash settlement and the GNet push.

const h = vi.hoisted(() => ({
  client: null as unknown,
  after: [] as Array<() => unknown>,
  checkRateLimit: vi.fn(),
  getStartGate: vi.fn(),
  advance: vi.fn(),
  push: vi.fn(),
  settle: vi.fn(),
  logEmail: vi.fn(),
  noShowMail: vi.fn(),
  declineMail: vi.fn(),
  acceptedMail: vi.fn(),
  clientNotice: vi.fn(),
  enqueue: vi.fn(),
  dispatch: vi.fn(),
}))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: (fn: () => unknown) => void h.after.push(fn) }
})
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.client }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: h.checkRateLimit, getClientIp: () => '203.0.113.7' }))
vi.mock('@/lib/start-gate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/start-gate')>()),
  getStartGate: h.getStartGate,
}))
vi.mock('@/lib/booking-status-service', () => ({ advanceBookingStatus: h.advance }))
vi.mock('@/lib/gnet-push', () => ({ pushGnetForTransition: h.push }))
vi.mock('@/lib/payments/cash', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/payments/cash')>()),
  settleCash: h.settle,
}))
vi.mock('@/lib/email-log', () => ({ logEmail: h.logEmail }))
vi.mock('@/lib/email', () => ({
  sendNoShowRequestAlert: h.noShowMail,
  sendDriverDeclineNotification: h.declineMail,
}))
vi.mock('@/lib/driver-accept-email', () => ({ sendDriverAcceptedTripEmail: h.acceptedMail }))
vi.mock('@/lib/client-chauffeur-email', () => ({ sendClientChauffeurAssignedNotice: h.clientNotice }))
vi.mock('@/lib/outbox', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/outbox')>()),
  enqueueOutboxEvent: h.enqueue,
  dispatchAfterResponse: h.dispatch,
}))
// The six functions of a trip stay the real ones; the doubles only record what they are called with.
vi.mock('@/lib/driver-trip-step', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/driver-trip-step')>()
  return {
    ...actual,
    driverTripStep: vi.fn(actual.driverTripStep),
    driverTripNote: vi.fn(actual.driverTripNote),
    driverConfirmCash: vi.fn(actual.driverConfirmCash),
  }
})
vi.mock('@/lib/no-show', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/no-show')>()
  return { ...actual, requestNoShowForDriver: vi.fn(actual.requestNoShowForDriver) }
})
vi.mock('@/lib/stop-marks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/stop-marks')>()
  return { ...actual, markStop: vi.fn(actual.markStop) }
})
vi.mock('@/lib/gnet-partner-driver', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/gnet-partner-driver')>()
  return { ...actual, ackPartnerChange: vi.fn(actual.ackPartnerChange) }
})

import { maxDuration as actionsMaxDuration, POST as postAction } from '@/app/api/driver/v1/trips/[assignmentId]/actions/route'
import { maxDuration as respondMaxDuration, POST as postRespond } from '@/app/api/driver/v1/offers/[assignmentId]/respond/route'
import { payloadHash, takeoverAfterMs } from '@/lib/driver-api/replay'
import { POST as postWeb } from '@/app/api/driver/trip/[token]/progress/route'
import { driverConfirmCash, driverTripNote, driverTripStep } from '@/lib/driver-trip-step'
import { requestNoShowForDriver } from '@/lib/no-show'
import { markStop } from '@/lib/stop-marks'
import { ackPartnerChange } from '@/lib/gnet-partner-driver'
import { sha256Hex } from '@/lib/driver-cabinet/auth'
import { actionResponseSchema } from '@/shared/driver-api'

// Wednesday 25 November 2026, 10:00 in Prague.
const NOW = Date.parse('2026-11-25T09:00:00.000Z')
const EPOCH = '1970-01-01T00:00:00.000Z'
const MIN = 60_000
const iso = (ms: number) => new Date(ms).toISOString()

const DRIVER = 'd0000000-0000-4000-8000-000000000001'
const OTHER = 'd0000000-0000-4000-8000-000000000002'
const BOOKING = 'b0000000-0000-4000-8000-000000000001'
const ASSIGNMENT = 'a0000000-0000-4000-8000-000000000001'
const OLD_ASSIGNMENT = 'a0000000-0000-4000-8000-000000000002'
const UNKNOWN = 'a0000000-0000-4000-8000-00000000ffff'
const TRIP_TOKEN = 'c0000000-0000-4000-8000-000000000001'
const OLD_TRIP_TOKEN = 'c0000000-0000-4000-8000-000000000002'
const NOTE_EVENT = 'e0000000-0000-4000-8000-000000000001'

const TOKENS: Record<string, string> = { [DRIVER]: 'A'.repeat(43), [OTHER]: 'B'.repeat(43) }

let db: FakeDriverCabinetDb
let printed: string[]
let rpcCalls: Array<{ name: string; args: Record<string, unknown> }>
let stopAnswer: Record<string, unknown>

interface World {
  booking?: Row
  assignment?: Row
  extraAssignments?: Row[]
}

/** The database functions of the no-show request and the stop mark, over the fake tables. */
function withRpc(fake: FakeDriverCabinetDb) {
  return {
    from: fake.client.from,
    rpc: (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args })
      if (name === 'set_no_show_request') {
        const booking = fake.tables.bookings.find((b) => b.id === args.p_booking_id)!
        booking.no_show_requested_at = iso(Date.now())
        return Promise.resolve({
          data: { applied: true, no_show_requested_at: booking.no_show_requested_at, status: booking.status },
          error: null,
        })
      }
      // advance_booking_status of migration 084, for the cases that run the real status service.
      if (name === 'advance_booking_status') {
        const booking = fake.tables.bookings.find((b) => b.id === args.p_booking_id)
        if (booking?.status !== args.p_from) {
          return Promise.resolve({ data: { applied: false, current_status: booking?.status ?? null }, error: null })
        }
        booking!.status = args.p_to
        return Promise.resolve({ data: { applied: true, booking: { ...booking } }, error: null })
      }
      if (name === 'driver_mark_stop') return Promise.resolve({ data: stopAnswer, error: null })
      return fake.client.rpc(name, args)
    },
  }
}

function sessionRow(driverId: string): Row {
  return {
    driver_id: driverId,
    token_hash: sha256Hex(TOKENS[driverId]),
    client: 'app',
    expires_at: '2027-02-01T00:00:00.000Z',
    last_seen_at: iso(NOW),
  }
}

function seed(world: World = {}) {
  db = createFakeDriverCabinetDb({
    drivers: [
      { id: DRIVER, name: 'Ana Driver', email: 'ana@example.com', cabinet_enabled: true },
      { id: OTHER, name: 'Boris', email: 'boris@example.com', cabinet_enabled: true },
    ],
    driver_sessions: [sessionRow(DRIVER), sessionRow(OTHER)],
    bookings: [
      {
        id: BOOKING,
        booking_reference: 'PRG-1',
        booking_source: null,
        status: 'assigned',
        driver_id: DRIVER,
        amount_eur: 120,
        pickup_utc: '2026-11-25T10:00:00.000Z',
        pickup_date: '2026-11-25',
        pickup_time: '11:00',
        origin_lat: 50.087,
        origin_lng: 14.421,
        origin_address: 'Old Town Square, Prague',
        destination_address: 'Hotel Alcron',
        completed_at: null,
        no_show_requested_at: null,
        payment_mode: null,
        payment_state: null,
        ...world.booking,
      },
    ],
    driver_assignments: [
      {
        id: ASSIGNMENT,
        booking_id: BOOKING,
        driver_id: DRIVER,
        status: 'accepted',
        trip_token: TRIP_TOKEN,
        created_at: '2026-11-20T10:00:00.000Z',
        ...world.assignment,
      },
      ...(world.extraAssignments ?? []),
    ],
    pricing_globals: [{ id: 1, noshow_wait_city_min: 30, noshow_wait_airport_min: 60 }],
    booking_status_log: [
      { booking_id: BOOKING, event: 'status_change', to_status: 'on_location', created_at: iso(NOW - 10 * MIN) },
    ],
    gnet_partner_events: [
      {
        id: NOTE_EVENT,
        assignment_id: ASSIGNMENT,
        kind: 'update',
        outcome: 'applied',
        driver_notice: true,
        driver_seen_at: null,
        created_at: iso(NOW - 60 * MIN),
      },
    ],
  })
  h.client = withRpc(db)
}

const booking = () => db.tables.bookings[0]
const assignmentRow = () => db.tables.driver_assignments.find((a) => a.id === ASSIGNMENT)!
const actionRows = () => db.tables.driver_app_actions
const theRow = () => {
  expect(actionRows()).toHaveLength(1)
  return actionRows()[0]
}

/** The status service: compare-and-set on the fake booking. */
function applyStatus(input: { to: string; expectedFrom: string }) {
  const row = booking()
  if (row.status !== input.expectedFrom) return { ok: false, code: 'conflict', currentStatus: row.status }
  const previous = row.status
  row.status = input.to
  if (input.to === 'completed') row.completed_at = iso(Date.now())
  return { ok: true, applied: true, previous, current: input.to, booking: { ...row } }
}

/** Both callers have read the trip before either of them writes. */
function together(count: number) {
  let waiting = 0
  let open: () => void = () => {}
  const gate = new Promise<void>((resolve) => (open = resolve))
  h.advance.mockImplementation(async (input) => {
    waiting += 1
    if (waiting === count) open()
    await gate
    return applyStatus(input)
  })
}

let counter = 0
const newActionId = () => `${String((counter += 1)).padStart(8, '0')}-1111-4111-8111-111111111111`

type Body = Record<string, unknown>

function apiRequest(body: unknown, options: { id?: string; driver?: string | null; headers?: Record<string, string> }) {
  const { id = ASSIGNMENT, driver = DRIVER, headers = {} } = options
  return new Request(`http://localhost/api/driver/v1/trips/${id}/actions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(driver ? { Authorization: `Bearer ${TOKENS[driver]}` } : {}),
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

interface Sent {
  status: number
  body: Body
  text: string
  retryAfter: string | null
}

/** Sends one action and checks what every answer of the API has to satisfy. */
async function send(
  body: unknown,
  options: { id?: string; driver?: string | null; headers?: Record<string, string> } = {},
): Promise<Sent> {
  const res = await postAction(apiRequest(body, options), {
    params: Promise.resolve({ assignmentId: options.id ?? ASSIGNMENT }),
  })
  expectApiHeaders(res)
  const text = await res.text()
  const parsed = JSON.parse(text) as Body
  expect(forbiddenKeys(parsed)).toEqual([])
  expect(text).not.toContain(TRIP_TOKEN)
  expect(actionResponseSchema.safeParse(parsed).success).toBe(true)
  return { status: res.status, body: parsed, text, retryAfter: res.headers.get('retry-after') }
}

/** A complete action body with a new action id. */
const action = (content: Body, over: Body = {}): Body => ({ actionId: newActionId(), tapAgeMs: 4_000, ...content, ...over })

const stepEnRoute = { type: 'step', step: 'en_route' }

async function runAfter() {
  for (const fn of h.after.splice(0)) await fn()
}

const at = (ms: number) => vi.setSystemTime(ms)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  h.after.length = 0
  rpcCalls = []
  stopAnswer = { status: 'saved', stop: 1, arrived_at: iso(NOW), left_at: null, arrived_has_position: true }
  seed()
  vi.clearAllMocks()
  h.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 5, limit: 5 })
  h.getStartGate.mockResolvedValue({ unlocksAtMs: NOW - MIN, open: true })
  h.advance.mockImplementation(async (input) => applyStatus(input))
  h.settle.mockResolvedValue('settled')
  h.logEmail.mockResolvedValue(true)
  h.noShowMail.mockResolvedValue(undefined)
  h.declineMail.mockResolvedValue(undefined)
  h.acceptedMail.mockResolvedValue(undefined)
  h.clientNotice.mockResolvedValue('skipped')
  h.enqueue.mockResolvedValue(true)
  vi.stubEnv('MANAGER_EMAIL', 'office@example.com')
  printed = []
  for (const method of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void printed.push(JSON.stringify(args)))
  }
})

afterEach(() => {
  // The trip token stays on the server: no log line holds it.
  for (const line of printed) expect(line).not.toContain(TRIP_TOKEN)
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

// == Each action ends in the function the web cabinet uses (API-04) ===================================================

const trip = expect.objectContaining({ assignmentId: ASSIGNMENT, assignmentDriverId: DRIVER })

describe('every action of a trip', () => {
  it('step: driverTripStep with the server clock, the status and the mirror written', async () => {
    const res = await send(action(stepEnRoute))
    expect(res).toMatchObject({ status: 200, body: { ok: true, status: 'en_route', nextStep: 'on_site' } })
    expect(driverTripStep).toHaveBeenCalledWith(expect.objectContaining({ trip, step: 'en_route', nowMs: NOW }))
    expect(assignmentRow().trip_progress).toBe('en_route')
    expect(theRow()).toMatchObject({ kind: 'step', detail: 'en_route', assignment_id: ASSIGNMENT, booking_id: BOOKING })
  })

  it('note: driverTripNote; an empty text clears the note, as on the web', async () => {
    expect((await send(action({ type: 'note', note: 'Passenger waits at gate B' }))).body).toEqual({ ok: true })
    expect(driverTripNote).toHaveBeenCalledWith(expect.objectContaining({ trip, note: 'Passenger waits at gate B' }))
    expect(assignmentRow().trip_note).toBe('Passenger waits at gate B')
    expect((await send(action({ type: 'note', note: '' }))).status).toBe(200)
    expect(assignmentRow().trip_note).toBe('')
    expect(actionRows().map((r) => [r.kind, r.detail])).toEqual([['note', null], ['note', null]])
    expect(JSON.stringify(actionRows())).not.toContain('gate B')
  })

  it('request_no_show: requestNoShowForDriver, one request and one alert', async () => {
    seed({ booking: { status: 'on_location', pickup_utc: iso(NOW - 40 * MIN) } })
    at(NOW + 25 * MIN)
    const res = await send(action({ type: 'request_no_show' }))
    expect(res).toMatchObject({ status: 200, body: { ok: true, noShowRequestedAt: iso(NOW + 25 * MIN) } })
    expect(requestNoShowForDriver).toHaveBeenCalledWith(expect.objectContaining({ trip, nowMs: NOW + 25 * MIN }))
    await runAfter()
    expect(h.noShowMail).toHaveBeenCalledTimes(1)
    expect(h.enqueue).toHaveBeenCalledTimes(1)
    expect(theRow()).toMatchObject({ kind: 'request_no_show', detail: null })
  })

  it('ack_trip_change: ackPartnerChange with the time of the block shown', async () => {
    const shown = iso(NOW - 30 * MIN)
    expect((await send(action({ type: 'ack_trip_change', at: shown }))).body).toEqual({ ok: true, seen: 1 })
    expect(ackPartnerChange).toHaveBeenCalledWith(expect.objectContaining({ trip, at: shown }))
    expect(db.tables.gnet_partner_events[0].driver_seen_at).toBe(iso(NOW))
    expect(theRow()).toMatchObject({ kind: 'ack_trip_change', detail: null })
  })

  it('confirm_cash: driverConfirmCash, also on a completed trip', async () => {
    seed({ booking: { status: 'completed', payment_mode: 'cash_guarantee', payment_state: 'card_saved' } })
    const res = await send(action({ type: 'confirm_cash' }))
    expect(res.body).toEqual({ ok: true, status: 'completed', nextStep: null, cash: 'settled' })
    expect(driverConfirmCash).toHaveBeenCalledWith({ trip })
    expect(h.settle).toHaveBeenCalledTimes(1)
    expect(theRow()).toMatchObject({ kind: 'confirm_cash', detail: null })
  })

  it('stop_mark: markStop with the stop, the event and the position', async () => {
    seed({ booking: { status: 'on_board' } })
    const geo = { lat: 50.0871234, lng: 14.4211234, accuracy: 7 }
    const res = await send(action({ type: 'stop_mark', stop: 1, event: 'arrive', geo }))
    expect(res).toMatchObject({ status: 200, body: { ok: true, stop: 1, arrivedAt: iso(NOW) } })
    expect(markStop).toHaveBeenCalledWith(expect.objectContaining({ trip, stop: 1, event: 'arrive', geo }))
    expect(rpcCalls).toEqual([
      {
        name: 'driver_mark_stop',
        args: expect.objectContaining({ p_assignment_id: ASSIGNMENT, p_lat: geo.lat, p_lng: geo.lng }),
      },
    ])
    expect(theRow()).toMatchObject({ kind: 'stop_mark', detail: '1:arrive' })
    expect(JSON.stringify(actionRows())).not.toMatch(/50\.087|14\.421|accuracy/)
  })

  it('a bad position in a stop mark is dropped and the mark is saved', async () => {
    seed({ booking: { status: 'on_board' } })
    for (const geo of [{ lat: 999, lng: 14, accuracy: 1 }, 'here', null, { lat: 50 }]) {
      expect((await send(action({ type: 'stop_mark', stop: 1, event: 'leave', geo }))).status).toBe(200)
    }
    expect(rpcCalls.map((c) => [c.args.p_lat, c.args.p_lng, c.args.p_accuracy])).toEqual(
      Array.from({ length: 4 }, () => [null, null, null]),
    )
  })

  it('the stored row holds status words, times and flags only', async () => {
    seed({ booking: { status: 'on_board' } })
    await send(action({ type: 'note', note: 'private note text' }))
    await send(action({ type: 'stop_mark', stop: 1, event: 'arrive', geo: { lat: 50.5, lng: 14.5, accuracy: 3 } }))
    await send(action({ type: 'step', step: 'completed' }))
    expect(actionRows()).toHaveLength(3)
    for (const row of actionRows()) {
      expect(forbiddenKeys(row.response)).toEqual([])
      const columns = JSON.stringify(row)
      expect(columns).not.toContain('private note text')
      expect(columns).not.toContain(TRIP_TOKEN)
      expect(columns).not.toMatch(/"(lat|lng|accuracy|geo)"|50\.5|14\.5/)
    }
  })
})

// == The function's answer, on the wire ===============================================================================

describe('the answer', () => {
  it('turns an identity problem of the function into 409 not_available', async () => {
    seed({ booking: { status: 'cancelled' } })
    expect(await send(action(stepEnRoute))).toMatchObject({ status: 409, body: { error: 'not_available' } })
    expect(theRow()).toMatchObject({ http_status: 409, response: { error: 'not_available' } })
  })

  it('turns a refused stop event of the database into 400 invalid_payload', async () => {
    seed({ booking: { status: 'on_board' } })
    stopAnswer = { status: 'refused', reason: 'bad_event' }
    const res = await send(action({ type: 'stop_mark', stop: 1, event: 'arrive' }))
    expect(res).toMatchObject({ status: 400, body: { error: 'invalid_payload' } })
  })

  const SITUATIONS: Array<[string, World, Body, (() => void)?]> = [
    ['the first step', {}, stepEnRoute],
    ['a repeated step', { booking: { status: 'en_route' } }, stepEnRoute],
    ['a skipped step', {}, { type: 'step', step: 'on_board' }],
    [
      'a step before its time',
      {},
      stepEnRoute,
      () => h.getStartGate.mockResolvedValue({ unlocksAtMs: NOW + 60 * MIN, open: false }),
    ],
    ['the last step', { booking: { status: 'on_board' } }, { type: 'step', step: 'completed' }],
    ['a note', {}, { type: 'note', note: 'gate B' }],
    ['a note on a finished trip', { booking: { status: 'completed' } }, { type: 'note', note: 'late' }],
    ['a no-show asked too early', { booking: { status: 'on_location' } }, { type: 'request_no_show' }],
    ['a no-show away from the pickup', {}, { type: 'request_no_show' }],
    ['cash on a trip without cash', { booking: { status: 'completed' } }, { type: 'confirm_cash' }],
    [
      'a stop mark before the passenger is aboard',
      {},
      { type: 'stop_mark', stop: 1, event: 'arrive' },
      () => (stopAnswer = { status: 'refused', reason: 'not_on_board' }),
    ],
    ['a seen changed trip', {}, { type: 'ack_trip_change', at: iso(NOW) }],
    ['a step on a cancelled trip', { booking: { status: 'cancelled' } }, stepEnRoute],
  ]

  it.each(SITUATIONS)('is the web answer for %s', async (_name, world, content, arrange) => {
    seed(world)
    arrange?.()
    const { type, ...rest } = content
    const webBody =
      type === 'step' || type === 'note'
        ? rest
        : { action: type === 'ack_trip_change' ? 'ack_partner_change' : type, ...rest }
    const web = await postWeb(
      new Request(`http://localhost/api/driver/trip/${TRIP_TOKEN}/progress`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(webBody),
      }),
      { params: Promise.resolve({ token: TRIP_TOKEN }) },
    )
    const webAnswer = (await web.json()) as Body

    seed(world)
    arrange?.()
    const api = await send(action(content))

    if (webAnswer.error === 'invalid_token') {
      expect(web.status).toBe(400)
      expect(api).toMatchObject({ status: 409, body: { error: 'not_available' } })
      expect(api.body).toEqual({ error: 'not_available' })
    } else {
      expect(api.status).toBe(web.status)
      expect(api.body).toEqual(webAnswer)
    }
  })
})

// == Who may act, and what is refused before anything is written ======================================================

describe('an assignment that is not the driver\'s to act on', () => {
  const older: Row = {
    id: OLD_ASSIGNMENT,
    booking_id: BOOKING,
    driver_id: DRIVER,
    status: 'accepted',
    trip_token: OLD_TRIP_TOKEN,
    created_at: '2026-11-01T10:00:00.000Z',
  }

  it.each<[string, World, { id?: string; driver?: string }]>([
    ['unknown', {}, { id: UNKNOWN }],
    ['not a uuid', {}, { id: 'nonsense' }],
    ["another driver's", {}, { driver: OTHER }],
    ['superseded', { extraAssignments: [older] }, { id: OLD_ASSIGNMENT }],
    ['declined', { assignment: { status: 'declined' } }, {}],
    ['taken off the driver', { booking: { driver_id: null } }, {}],
    ['without a trip token', { assignment: { trip_token: null } }, {}],
    ['an offer he has not accepted', { assignment: { status: 'pending' } }, {}],
    ['an offer on a confirmed booking', { assignment: { status: 'pending' }, booking: { status: 'confirmed' } }, {}],
    ['an offer on a cancelled booking', { assignment: { status: 'pending' }, booking: { status: 'cancelled' } }, {}],
  ])('is the same 409 not_available with no record: %s', async (_name, world, options) => {
    seed(world)
    const res = await send(action(stepEnRoute), options)
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ error: 'not_available' })
    expect(actionRows()).toHaveLength(0)
    expect(h.advance).not.toHaveBeenCalled()
  })
})

describe('an offer that was never accepted (security F-1)', () => {
  const pending = { assignment: { status: 'pending' } }

  it.each<[string, Body]>([
    ['a note', { type: 'note', note: 'x' }],
    ['a changed trip', { type: 'ack_trip_change', at: iso(NOW) }],
    ['a no-show request', { type: 'request_no_show' }],
  ])('takes no other action before the start either: %s', async (_name, content) => {
    seed(pending)
    expect(await send(action(content))).toMatchObject({ status: 409, body: { error: 'not_available' } })
    expect(actionRows()).toHaveLength(0)
    expect(assignmentRow().trip_note ?? null).toBeNull()
  })

  it.each([
    ['en_route', 'on_site', 'on_location'],
    ['on_location', 'on_board', 'on_board'],
    ['on_board', 'completed', 'completed'],
  ])('a trip already %s, started through the mailed link, goes on: %s', async (status, step, next) => {
    seed({ ...pending, booking: { status } })
    expect(await send(action({ type: 'step', step }))).toMatchObject({ status: 200, body: { status: next } })
  })

  it('a completed trip started through the mailed link still takes the cash confirmation', async () => {
    seed({ ...pending, booking: { status: 'completed', payment_mode: 'cash_guarantee', payment_state: 'card_saved' } })
    expect(await send(action({ type: 'confirm_cash' }))).toMatchObject({ status: 200, body: { cash: 'settled' } })
  })
})

describe('refused before anything is written', () => {
  const writes = () => db.calls.filter((c) => c.op !== 'select' && c.table !== 'driver_sessions')

  it.each<[string, unknown, string]>([
    ['an empty body', '', 'invalid_json'],
    ['text that is no JSON', '{', 'invalid_json'],
    ['an empty object', {}, 'invalid_payload'],
    ['no action id', { type: 'confirm_cash', tapAgeMs: 0 }, 'invalid_payload'],
    ['no tap age', { type: 'confirm_cash', actionId: '11111111-1111-4111-8111-111111111111' }, 'invalid_payload'],
  ])('%s is 400', async (_name, body, code) => {
    const res = await send(body)
    expect(res).toMatchObject({ status: 400, body: { error: code } })
    expect(writes()).toEqual([])
  })

  it('401 without the token, 429 over the limit, 413 over 10000 bytes', async () => {
    expect((await send(action(stepEnRoute), { driver: null })).status).toBe(401)
    expect((await send(action(stepEnRoute), { headers: { 'content-length': '10001' } })).status).toBe(413)
    h.checkRateLimit.mockResolvedValue({ allowed: false, remaining: 0, limit: 5 })
    expect((await send(action(stepEnRoute))).status).toBe(429)
    expect(writes()).toEqual([])
  })

  it('takes a note of 2000 two-byte characters', async () => {
    const body = action({ type: 'note', note: 'я'.repeat(2000) })
    const length = String(Buffer.byteLength(JSON.stringify(body)))
    expect((await send(body, { headers: { 'content-length': length } })).status).toBe(200)
  })

  it('is limited by the actions key, by address and by session', async () => {
    await send(action(stepEnRoute))
    expect(h.checkRateLimit.mock.calls.map((c) => c[0])).toEqual([
      '/api/driver/v1/trips/actions',
      '/api/driver/v1/trips/actions#session',
    ])
  })

  it.each([
    ['the assignment', 'driver_assignments', 'id, driver_id, status, booking_id, trip_token'],
    ['the record', 'driver_app_actions', 'assignment_id, kind, payload_hash, claimed_at, http_status, response'],
  ])('503 when %s cannot be read', async (_name, table, columns) => {
    h.client = failingReads(withRpc(db), (t, c) => t === table && c === columns)
    expect(await send(action(stepEnRoute))).toMatchObject({ status: 503, body: { error: 'unavailable' } })
    expect(h.advance).not.toHaveBeenCalled()
    expect(actionRows()).toHaveLength(0)
  })
})

// == Once only (API-05, API-09) =======================================================================================

describe('the same action id again', () => {
  it('gets the stored status and body byte for byte and runs nothing', async () => {
    seed({ booking: { status: 'on_board', booking_source: 'gnet' } })
    const body = action({ type: 'step', step: 'completed' })
    const first = await send(body)
    at(NOW + 5 * MIN)
    const second = await send({ ...body, tapAgeMs: 5 * MIN })
    expect(second.status).toBe(first.status)
    expect(second.text).toBe(first.text)
    expect(h.advance).toHaveBeenCalledTimes(1)
    expect(driverTripStep).toHaveBeenCalledTimes(1)
    await runAfter()
    // The push of the change itself belongs to the status service. A step that ran again would offer it a second time.
    expect(h.push).not.toHaveBeenCalled()
    expect(theRow()).toMatchObject({ received_at: iso(NOW), tapped_at: iso(NOW - 4_000) })
  })

  it('sends no second alert and settles no second time', async () => {
    seed({ booking: { status: 'on_location', pickup_utc: iso(NOW - 90 * MIN) } })
    at(NOW + 60 * MIN)
    const ask = action({ type: 'request_no_show' })
    expect((await send(ask)).text).toBe((await send(ask)).text)
    await runAfter()
    expect(h.noShowMail).toHaveBeenCalledTimes(1)
    expect(h.enqueue).toHaveBeenCalledTimes(1)

    seed({ booking: { status: 'completed', payment_mode: 'cash_guarantee', payment_state: 'card_saved' } })
    const cash = action({ type: 'confirm_cash' })
    expect((await send(cash)).text).toBe((await send(cash)).text)
    expect(h.settle).toHaveBeenCalledTimes(1)
  })

  it('is answered also when the trip was given to someone else in the meantime', async () => {
    const body = action(stepEnRoute)
    const first = await send(body)
    db.tables.driver_assignments.push({
      id: OLD_ASSIGNMENT,
      booking_id: BOOKING,
      driver_id: OTHER,
      status: 'pending',
      created_at: '2026-11-24T10:00:00.000Z',
    })
    booking().driver_id = OTHER
    expect((await send(body)).text).toBe(first.text)
  })

  it('is the same action also when the id in the address is written in capitals', async () => {
    const body = action(stepEnRoute)
    const first = await send(body)
    expect((await send(body, { id: ASSIGNMENT.toUpperCase() })).text).toBe(first.text)
  })

  it('with another content is 422 action_id_reused', async () => {
    const body = action(stepEnRoute)
    await send(body)
    const res = await send({ ...body, step: 'on_site' })
    expect(res).toMatchObject({ status: 422, body: { error: 'action_id_reused' } })
    expect(booking().status).toBe('en_route')
  })

  it('while the first is still running is 409 in_progress with Retry-After 2', async () => {
    h.advance.mockImplementation(() => new Promise(() => {}))
    const body = action(stepEnRoute)
    void send(body)
    await vi.waitFor(() => expect(h.advance).toHaveBeenCalled())
    at(NOW + 10_000)
    expect(await send(body)).toMatchObject({ status: 409, body: { error: 'in_progress' }, retryAfter: '2' })
    expect(h.advance).toHaveBeenCalledTimes(1)
  })
})

describe('a second run beside one that is still running', () => {
  it('both write routes leave the work after the answer the 300 seconds of the web route', () => {
    expect([actionsMaxDuration, respondMaxDuration]).toEqual([300, 300])
    for (const kind of ['request_no_show', 'confirm_cash'] as const) {
      expect(takeoverAfterMs(kind)).toBeGreaterThan(actionsMaxDuration * 1000)
    }
  })

  /** The first run stops just before its write, the second starts after 30 seconds, then both go on. */
  it('step: one status change, whichever of the two makes it', async () => {
    together(2)
    const body = action(stepEnRoute)
    const first = send(body)
    await vi.waitFor(() => expect(h.advance).toHaveBeenCalledTimes(1))
    at(NOW + 31_000)
    const [, second] = await Promise.all([first, send(body)])
    // Whichever run made the change, the repeat of the phone hears that the step is done, and that answer is kept.
    expect(second.status).toBe(200)
    expect(booking().status).toBe('en_route')
    expect(actionRows()).toHaveLength(1)
    expect(actionRows()[0]).toMatchObject({ http_status: 200 })
    expect((await send(body)).status).toBe(200)
  })

  it('offer: one change and one set of mails', async () => {
    seed(OFFER)
    const body = accept()
    let open: () => void = () => {}
    const gate = new Promise<void>((resolve) => (open = resolve))
    const client = withRpc(db)
    let held = false
    h.client = {
      rpc: client.rpc,
      from: (table: string) => {
        const builder = client.from(table) as { update: (patch: Row) => unknown }
        return new Proxy(builder, {
          get(target, key) {
            // The first accept waits before its compare-and-set.
            if (key === 'update' && table === 'driver_assignments' && !held) {
              held = true
              return (patch: Row) => ({
                eq: () => ({
                  eq: () => ({
                    eq: () => ({
                      select: () => ({
                        single: async () => {
                          await gate
                          type Chain = { eq: (c: string, v: unknown) => Chain; select: (c: string) => { single: () => unknown } }
                          return (target.update(patch) as Chain).eq('id', ASSIGNMENT).eq('status', 'pending').select('id').single()
                        },
                      }),
                    }),
                  }),
                }),
              })
            }
            const value = Reflect.get(target, key) as unknown
            return typeof value === 'function' ? value.bind(target) : value
          },
        })
      },
    }
    const first = respond(body)
    await vi.waitFor(() => expect(held).toBe(true))
    at(NOW + 31_000)
    expect(await respond(body)).toMatchObject({ status: 200, body: { ok: true } })
    open()
    expect(await first).toMatchObject({ status: 200, body: { replay: true } })
    await runAfter()
    expect(h.acceptedMail).toHaveBeenCalledTimes(1)
    expect(h.clientNotice).toHaveBeenCalledTimes(1)
  })
})

describe('the same step twice', () => {
  it('with two action ids: the second is a replay', async () => {
    await send(action(stepEnRoute))
    const again = await send(action(stepEnRoute))
    expect(again).toMatchObject({ status: 200, body: { ok: true, replay: true, status: 'en_route' } })
    expect(h.advance).toHaveBeenCalledTimes(1)
  })

  it('a skipped step is 409 step_conflict with the next allowed step and changes nothing', async () => {
    const res = await send(action({ type: 'step', step: 'on_board' }))
    expect(res).toMatchObject({ status: 409, body: { error: 'step_conflict', nextStep: 'en_route' } })
    expect(booking().status).toBe('assigned')
  })

  it('made in the web cabinet first: 200 replay true and one status change', async () => {
    booking().status = 'en_route'
    const res = await send(action(stepEnRoute))
    expect(res).toMatchObject({ status: 200, body: { replay: true } })
    expect(h.advance).not.toHaveBeenCalled()
  })

  it('from two phones at the same moment changes the status once', async () => {
    together(2)
    const answers = await Promise.all([send(action(stepEnRoute)), send(action(stepEnRoute))])
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409])
    expect(answers.find((a) => a.status === 409)?.body).toMatchObject({ error: 'step_conflict', nextStep: 'on_site' })
    expect(h.advance).toHaveBeenCalledTimes(2)
    expect(booking().status).toBe('en_route')
  })

  it('from the app and the web cabinet at the same moment changes the status once', async () => {
    together(2)
    const web = postWeb(
      new Request(`http://localhost/api/driver/trip/${TRIP_TOKEN}/progress`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ step: 'en_route' }),
      }),
      { params: Promise.resolve({ token: TRIP_TOKEN }) },
    )
    const [fromWeb, fromApp] = await Promise.all([web, send(action(stepEnRoute))])
    expect([fromWeb.status, fromApp.status].sort()).toEqual([200, 409])
    expect(booking().status).toBe('en_route')
  })
})

// == A step that took effect before the server failed (API-05, API-06) ================================================

describe('a lost answer', () => {
  const first = { tapAgeMs: 4_000 }
  const firstTimes = { received_at: iso(NOW), tapped_at: iso(NOW - 4_000) }

  it('after a crash behind the status change: the repeat after 30 seconds is the first answer, with the first times', async () => {
    h.advance.mockImplementationOnce((input) => {
      applyStatus(input)
      return new Promise(() => {})
    })
    const body = action(stepEnRoute, first)
    void send(body)
    await vi.waitFor(() => expect(booking().status).toBe('en_route'))

    at(NOW + 31_000)
    const repeat = await send({ ...body, tapAgeMs: 35_000 })
    expect(repeat.status).toBe(200)
    expect(repeat.body).toEqual({ ok: true, status: 'en_route', nextStep: 'on_site' })
    expect(h.advance).toHaveBeenCalledTimes(1)
    expect(theRow()).toMatchObject({ ...firstTimes, http_status: 200, response: repeat.body })
  })

  it.each([
    ['500', () => ({ ok: false, code: 'db_error' }), 500],
    ['an exception', () => { throw new Error('boom') }, 503],
  ])('after %s behind the status change: the immediate repeat does the same', async (_name, failure, status) => {
    h.advance.mockImplementationOnce(async (input) => {
      applyStatus(input)
      return failure()
    })
    const body = action(stepEnRoute, first)
    expect((await send(body)).status).toBe(status)
    expect(theRow()).toMatchObject({ ...firstTimes, http_status: null, response: null, claimed_at: EPOCH })

    at(NOW + 1_000)
    const repeat = await send({ ...body, tapAgeMs: 5_000 })
    expect(repeat.status).toBe(200)
    expect(repeat.body).toEqual({ ok: true, status: 'en_route', nextStep: 'on_site' })
    expect(h.advance).toHaveBeenCalledTimes(1)
    expect(theRow()).toMatchObject({ ...firstTimes, http_status: 200, claimed_at: iso(NOW + 1_000) })
  })

  it.each([
    ['500', async () => ({ ok: false, code: 'db_error' })],
    ['an exception', async () => { throw new Error('boom') }],
  ])('after %s before the status change: the repeat makes the change and the row holds its times', async (_name, failure) => {
    h.advance.mockImplementationOnce(failure)
    const body = action(stepEnRoute, first)
    await send(body)
    expect(booking().status).toBe('assigned')

    at(NOW + 2_000)
    const repeat = await send({ ...body, tapAgeMs: 6_000 })
    expect(repeat).toMatchObject({ status: 200, body: { ok: true, status: 'en_route' } })
    expect(booking().status).toBe('en_route')
    expect(theRow()).toMatchObject({ received_at: iso(NOW + 2_000), tapped_at: iso(NOW + 2_000 - 6_000) })
  })

  it('a no-show request found already made on the take-over is answered as the first time', async () => {
    seed({ booking: { status: 'on_location', pickup_utc: iso(NOW - 90 * MIN) } })
    at(NOW + 60 * MIN)
    h.enqueue.mockImplementationOnce(() => new Promise(() => {}))
    const body = action({ type: 'request_no_show' })
    void send(body)
    await vi.waitFor(() => expect(h.enqueue).toHaveBeenCalled())

    // The first run may still be alive: a second one could alert the office twice.
    at(NOW + 61 * MIN)
    expect(await send(body)).toMatchObject({ status: 409, body: { error: 'in_progress' } })

    at(NOW + 66 * MIN)
    const repeat = await send(body)
    expect(repeat.body).toEqual({
      ok: true,
      status: 'on_location',
      nextStep: 'on_board',
      noShowRequestedAt: booking().no_show_requested_at,
    })
    expect(rpcCalls).toHaveLength(1)
    expect(theRow()).toMatchObject({ received_at: iso(NOW + 60 * MIN) })
  })

  it('a trip that could not be read is not recorded; a step made on the web meanwhile stays a replay', async () => {
    const body = action(stepEnRoute)
    // The read behind the trip token fails; the ownership read before it does not.
    h.client = failingReads(withRpc(db), (table, columns) => table === 'driver_assignments' && columns.includes('origin_lat'))
    expect(await send(body)).toMatchObject({ status: 503, body: { error: 'unavailable' } })
    expect(actionRows()).toHaveLength(0)
    expect(h.advance).not.toHaveBeenCalled()

    h.client = withRpc(db)
    booking().status = 'en_route'
    at(NOW + 5_000)
    expect(await send(body)).toMatchObject({ status: 200, body: { replay: true } })
    expect(theRow()).toMatchObject({ received_at: iso(NOW + 5_000), response: expect.objectContaining({ replay: true }) })
  })

  // Finding 1 of the branch review: one failed read inside the status service used to become a stored 409.
  describe('with the real status service', () => {
    beforeEach(async () => {
      const real = await vi.importActual<typeof import('@/lib/booking-status-service')>('@/lib/booking-status-service')
      h.advance.mockImplementation(real.advanceBookingStatus)
    })

    it('a failed read of the booking is a 500, nothing is stored, and the repeat makes the step', async () => {
      const body = action(stepEnRoute)
      h.client = failingReads(withRpc(db), (table, columns) => table === 'bookings' && columns === '*')
      expect(await send(body)).toMatchObject({ status: 500, body: { error: 'update_failed' } })
      expect(theRow()).toMatchObject({ http_status: null, response: null, claimed_at: EPOCH })
      expect(booking().status).toBe('assigned')

      h.client = withRpc(db)
      at(NOW + 1_000)
      expect(await send(body)).toMatchObject({ status: 200, body: { ok: true, status: 'en_route' } })
      expect(booking().status).toBe('en_route')
    })
  })

  describe('"not yours" from the step right after ownership was proven', () => {
    const notFound = async () => ({ ok: false, code: 'not_found' })

    it('is 503 and not kept while a fresh look still finds the open trip as his', async () => {
      h.advance.mockImplementationOnce(notFound)
      const body = action(stepEnRoute)
      expect(await send(body)).toMatchObject({ status: 503, body: { error: 'unavailable' } })
      expect(actionRows().filter((row) => row.http_status !== null)).toEqual([])
      expect(await send(body)).toMatchObject({ status: 200, body: { status: 'en_route' } })
    })

    it('is 503 and not kept when the fresh look fails', async () => {
      let down = false
      h.client = failingReads(withRpc(db), (table) => down && table === 'driver_assignments')
      h.advance.mockImplementationOnce(async () => {
        down = true
        booking().status = 'cancelled'
        return notFound()
      })
      expect(await send(action(stepEnRoute))).toMatchObject({ status: 503, body: { error: 'unavailable' } })
      expect(actionRows().filter((row) => row.http_status !== null)).toEqual([])
    })

    it.each<[string, () => void]>([
      ['was cancelled', () => (booking().status = 'cancelled')],
      ['was taken off him', () => (booking().driver_id = OTHER)],
      ['was given to another driver by a newer assignment', () =>
        db.tables.driver_assignments.push({
          id: OLD_ASSIGNMENT,
          booking_id: BOOKING,
          driver_id: OTHER,
          status: 'pending',
          created_at: '2026-11-24T10:00:00.000Z',
        })],
    ])('is the final 409 when the trip %s in the meantime', async (_name, change) => {
      h.advance.mockImplementationOnce(async () => {
        change()
        return notFound()
      })
      expect(await send(action(stepEnRoute))).toMatchObject({ status: 409, body: { error: 'not_available' } })
      expect(theRow()).toMatchObject({ http_status: 409, response: { error: 'not_available' } })
    })
  })

  it('a repeated completed step on a finished trip answers replay true', async () => {
    seed({ booking: { status: 'completed', completed_at: iso(NOW - 5 * MIN) } })
    const res = await send(action({ type: 'step', step: 'completed' }))
    expect(res).toMatchObject({ status: 200, body: { replay: true, completedAt: iso(NOW - 5 * MIN) } })
  })
})

// == The tap time is evidence, never an input of a rule (API-06) ======================================================

describe('the tap time', () => {
  it('a tap age of 0 makes the tap the arrival', async () => {
    await send(action(stepEnRoute, { tapAgeMs: 0 }))
    expect(theRow()).toMatchObject({ received_at: iso(NOW), tapped_at: iso(NOW) })
  })

  it('may be negative or have a fraction, and the repeat with another one is still the same action', async () => {
    const body = action(stepEnRoute, { tapAgeMs: -3.7 })
    const first = await send(body)
    expect(first.status).toBe(200)
    expect(theRow()).toMatchObject({ received_at: iso(NOW), tapped_at: iso(NOW) })
    at(NOW + 1_500)
    expect((await send({ ...body, tapAgeMs: 1_496.3 })).text).toBe(first.text)
    expect(h.advance).toHaveBeenCalledTimes(1)
  })

  it('does not open the no-show request one second earlier, whatever its age', async () => {
    // Pickup 10 minutes ago and on location 10 minutes ago: the city waiting time of 30 minutes ends in 20 minutes.
    seed({ booking: { status: 'on_location', pickup_utc: iso(NOW - 10 * MIN) } })
    const availableAt = NOW + 20 * MIN
    for (const tapAgeMs of [120 * MIN, 30 * 86_400_000]) {
      at(availableAt - 1_000)
      const early = await send(action({ type: 'request_no_show' }, { tapAgeMs }))
      expect(early).toMatchObject({ status: 409, body: { error: 'too_early', noShowAvailableAt: iso(availableAt) } })
    }
    expect(rpcCalls).toEqual([])
    at(availableAt)
    expect((await send(action({ type: 'request_no_show' }, { tapAgeMs: 0 }))).status).toBe(200)
  })

  it('actions take effect in the order of arrival, not of the taps', async () => {
    const early = await send(action({ type: 'step', step: 'on_site' }, { tapAgeMs: 0 }))
    expect(early).toMatchObject({ status: 409, body: { error: 'step_conflict' } })
    // tapped before the refused one, arrived after it
    expect((await send(action(stepEnRoute, { tapAgeMs: 60_000 }))).status).toBe(200)
    expect(booking().status).toBe('en_route')
  })

  it('is named in lib/ only by the record of the actions', () => {
    const root = path.resolve(__dirname, '..')
    const walk = (dir: string): string[] =>
      fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
        const next = `${dir}/${entry.name}`
        if (entry.isDirectory()) return walk(next)
        return /\.tsx?$/.test(entry.name) ? [next] : []
      })
    const naming = walk('lib').filter((file) => /tapAgeMs|tapped_at/.test(fs.readFileSync(path.join(root, file), 'utf8')))
    expect(naming).toEqual(['lib/driver-api/replay.ts'])
  })
})

// == Accept or decline an offer, also when the first answer was lost ==================================================

const OFFER: World = { assignment: { status: 'pending', token_used_at: null, released_at: null } }

async function respond(
  body: unknown,
  options: { id?: string; driver?: string | null; headers?: Record<string, string> } = {},
): Promise<Sent> {
  const res = await postRespond(apiRequest(body, options), {
    params: Promise.resolve({ assignmentId: options.id ?? ASSIGNMENT }),
  })
  expectApiHeaders(res)
  const text = await res.text()
  const parsed = JSON.parse(text) as Body
  expect(forbiddenKeys(parsed)).toEqual([])
  expect(text).not.toContain(TRIP_TOKEN)
  expect(actionResponseSchema.safeParse(parsed).success).toBe(true)
  return { status: res.status, body: parsed, text, retryAfter: res.headers.get('retry-after') }
}

const accept = () => action({ action: 'accepted' })
const decline = () => action({ action: 'declined' })

/** The client with the offer code's own read throwing. */
function offerReadThrows() {
  const client = withRpc(db)
  return {
    rpc: client.rpc,
    from: (table: string) => {
      const builder = client.from(table) as { select: (columns?: string) => unknown }
      return new Proxy(builder, {
        get(target, key) {
          if (key === 'select') {
            return (columns?: string) => {
              if (table === 'driver_assignments' && columns?.includes('bookings!inner(id, status)')) {
                throw new Error('connection lost')
              }
              return target.select(columns)
            }
          }
          const value = Reflect.get(target, key) as unknown
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
  }
}

describe('an offer answered from the app', () => {
  beforeEach(() => seed(OFFER))

  it('accept: 200 ok with the assignment id, the effects once, the emailed link used up', async () => {
    const res = await respond(accept())
    expect(res).toMatchObject({ status: 200, text: JSON.stringify({ assignmentId: ASSIGNMENT, ok: true }) })
    expect(assignmentRow()).toMatchObject({ status: 'accepted', token_used_at: iso(NOW) })
    expect(h.acceptedMail).not.toHaveBeenCalled()
    await runAfter()
    expect(h.acceptedMail).toHaveBeenCalledTimes(1)
    expect(h.clientNotice).toHaveBeenCalledTimes(1)
    expect(theRow()).toMatchObject({ kind: 'offer_accepted', detail: null, http_status: 200, booking_id: BOOKING })
  })

  it('decline: the office is told once', async () => {
    const res = await respond(decline())
    expect(res).toMatchObject({ status: 200, body: { ok: true, assignmentId: ASSIGNMENT } })
    expect(assignmentRow().status).toBe('declined')
    await runAfter()
    expect(h.declineMail).toHaveBeenCalledTimes(1)
    expect(h.acceptedMail).not.toHaveBeenCalled()
    expect(theRow()).toMatchObject({ kind: 'offer_declined' })
  })

  it('the same request again: the same answer and no second mail over the whole repeat case', async () => {
    const body = accept()
    const first = await respond(body)
    const second = await respond({ ...body, tapAgeMs: 90_000 })
    const third = await respond(accept())
    await runAfter()
    expect(second.text).toBe(first.text)
    expect(third.body).toEqual({ ok: true, assignmentId: ASSIGNMENT, replay: true })
    expect(h.acceptedMail).toHaveBeenCalledTimes(1)
    expect(h.clientNotice).toHaveBeenCalledTimes(1)
    expect(h.declineMail).not.toHaveBeenCalled()
  })

  it('accept again with a new action id: 200 replay true and no effect', async () => {
    await respond(accept())
    h.after.length = 0
    expect(await respond(accept())).toMatchObject({ status: 200, body: { ok: true, replay: true } })
    expect(h.after).toHaveLength(0)
  })

  it('decline after accept: 409 not_available and the assignment stays accepted', async () => {
    await respond(accept())
    expect(await respond(decline())).toMatchObject({ status: 409, body: { error: 'not_available' } })
    expect(assignmentRow().status).toBe('accepted')
    // nothing was run, so nothing is recorded for the refused answer
    expect(actionRows().map((r) => r.kind)).toEqual(['offer_accepted'])
  })

  it.each(['accepted', 'declined'])('given to another driver: %s is 409 not_available', async (answer) => {
    db.tables.driver_assignments.push({
      id: OLD_ASSIGNMENT,
      booking_id: BOOKING,
      driver_id: OTHER,
      status: 'pending',
      created_at: '2026-11-24T10:00:00.000Z',
    })
    expect(await respond(action({ action: answer }))).toMatchObject({ status: 409, body: { error: 'not_available' } })
    expect(actionRows()).toHaveLength(0)
  })

  it.each(['accepted', 'declined'])('taken back by the office: %s is 409 not_available', async (answer) => {
    seed({ booking: { driver_id: null }, assignment: { status: 'declined', released_at: iso(NOW - MIN) } })
    expect(await respond(action({ action: answer }))).toMatchObject({ status: 409, body: { error: 'not_available' } })
    expect(actionRows()).toHaveLength(0)
    expect(h.after).toHaveLength(0)
  })

  it('of a cancelled booking: 409 not_available and it stays unanswered', async () => {
    seed({ ...OFFER, booking: { status: 'cancelled' } })
    expect(await respond(accept())).toMatchObject({ status: 409, body: { error: 'not_available' } })
    expect(assignmentRow().status).toBe('pending')
    expect(actionRows()).toHaveLength(0)
  })

  it.each(['en_route', 'on_board', 'completed', 'no_show'])('of a booking that is %s: 409 not_available', async (status) => {
    seed({ ...OFFER, booking: { status } })
    expect(await respond(accept())).toMatchObject({ status: 409, body: { error: 'not_available' } })
    expect(actionRows()).toHaveLength(0)
  })

  it('a claim left open by a crash, the assignment already answered: 200 replay true, no effect, first times', async () => {
    const body = accept()
    db.tables.driver_app_actions.push({
      driver_id: DRIVER,
      action_id: body.actionId,
      assignment_id: ASSIGNMENT,
      booking_id: BOOKING,
      kind: 'offer_accepted',
      detail: null,
      payload_hash: payloadHash('offer_accepted', ASSIGNMENT, { action: 'accepted' }),
      received_at: iso(NOW - MIN),
      tapped_at: iso(NOW - 2 * MIN),
      claimed_at: iso(NOW - MIN),
      http_status: null,
      response: null,
    })
    assignmentRow().status = 'accepted'
    expect((await respond(body)).body).toEqual({ ok: true, assignmentId: ASSIGNMENT, replay: true })
    expect(h.after).toHaveLength(0)
    expect(theRow()).toMatchObject({ http_status: 200, received_at: iso(NOW - MIN), tapped_at: iso(NOW - 2 * MIN) })
  })

  it('the offer code throws before the change: 503, the same request again accepts, the effects once', async () => {
    const body = accept()
    h.client = offerReadThrows()
    expect(await respond(body)).toMatchObject({ status: 503, body: { error: 'unavailable' } })
    expect(assignmentRow().status).toBe('pending')

    h.client = withRpc(db)
    at(NOW + 2_000)
    expect(await respond(body)).toMatchObject({ status: 200, body: { ok: true, assignmentId: ASSIGNMENT } })
    await respond(body)
    await runAfter()
    expect(h.acceptedMail).toHaveBeenCalledTimes(1)
    expect(theRow()).toMatchObject({ received_at: iso(NOW + 2_000) })
  })

  it.each<[string, (table: string, columns: string) => boolean]>([
    ['the offer', (_table, columns) => columns.includes('bookings!inner(id, status)')],
    ['the offer and then the booking', (table, columns) => columns.includes('bookings!inner(id, status)') || table === 'bookings'],
  ])('a failed read of %s is 503 and not recorded, so the repeat is judged again', async (_name, broken) => {
    const body = accept()
    h.client = failingReads(withRpc(db), broken)
    expect(await respond(body)).toMatchObject({ status: 503, body: { error: 'unavailable' } })
    expect(actionRows()).toHaveLength(0)

    h.client = withRpc(db)
    expect((await respond(body)).status).toBe(200)
    expect(assignmentRow().status).toBe('accepted')
  })

  it.each([
    ['accept and decline', 'declined'],
    ['two accepts', 'accepted'],
  ])('%s at the same moment with two ids: one change, one set of mails', async (_name, other) => {
    const answers = await Promise.all([respond(accept()), respond(action({ action: other }))])
    // both reached the compare-and-set
    expect(db.calls.filter((c) => c.table === 'driver_assignments' && c.op === 'update')).toHaveLength(2)
    await runAfter()
    expect(h.acceptedMail.mock.calls.length + h.declineMail.mock.calls.length).toBe(1)
    const won = answers.filter((a) => a.status === 200 && !a.body.replay)
    expect(won).toHaveLength(1)
    const lost = answers.find((a) => a !== won[0])!
    if (other === 'accepted') expect(lost).toMatchObject({ status: 200, body: { replay: true } })
    else expect(lost).toMatchObject({ status: 409, body: { error: 'not_available' } })
  })

  it('refuses a body without the envelope and more than 1000 bytes, under the offers key', async () => {
    expect(await respond({ action: 'accepted' })).toMatchObject({ status: 400, body: { error: 'invalid_payload' } })
    expect(await respond('{')).toMatchObject({ status: 400, body: { error: 'invalid_json' } })
    expect((await respond(accept(), { headers: { 'content-length': '1001' } })).status).toBe(413)
    expect((await respond(accept(), { driver: null })).status).toBe(401)
    expect(assignmentRow().status).toBe('pending')
    expect(h.checkRateLimit.mock.calls.map((c) => c[0])).toContain('/api/driver/v1/offers/respond#session')
  })

  it.each([UNKNOWN, 'nonsense'])('for %s is 409 not_available with no record', async (id) => {
    expect(await respond(accept(), { id })).toMatchObject({ status: 409, body: { error: 'not_available' } })
    expect(actionRows()).toHaveLength(0)
  })
})
