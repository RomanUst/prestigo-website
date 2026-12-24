/**
 * Plan 101-08 (STAT-08, D-30, A-09): what dispatch can know about the position feed.
 *
 * The database is a double of the service client over four tables. No real database, no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { fromMock } = vi.hoisted(() => ({ fromMock: vi.fn() }))

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: vi.fn(() => ({ from: fromMock })),
}))

// The real module behind a spy, so one case can make the summary itself throw.
vi.mock('@/lib/gnet-position-info', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/gnet-position-info')>()
  return { ...actual, loadPositionSummaries: vi.fn(actual.loadPositionSummaries) }
})

import { readdirSync, readFileSync } from 'fs'
import { join, relative } from 'path'
import { positionNeedsMarker } from '@/components/admin/gnet/GnetPositionLine'
import { BOOKING_STATUSES } from '@/lib/booking-status'
import { attachGnetInfo } from '@/lib/gnet-booking-info'
import {
  loadPositionSummaries,
  POSITION_EARLY_CODES,
  POSITION_SILENT_AFTER_MS,
  positionWindow,
  summarizeGnetPosition,
  type PositionFacts,
  type PositionLedgerRow,
  type PositionWindow,
} from '@/lib/gnet-position-info'
import { isPositionWindowStatus } from '@/lib/gnet-position-rules'
import { latestFunctionBody, loadMigration } from './helpers/latest-migration'

const NOW = Date.parse('2026-12-23T10:00:00.000Z')
/** ISO text of a moment `seconds` before the test clock. */
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString()

type DbError = { code?: string; message: string }
type Answer = { data: unknown; error: DbError | null }
type Table = 'gnet_bookings' | 'gnet_status_pushes' | 'gnet_partner_events' | 'driver_assignments'

/** Every select and every filter the code asked for, per table. */
let selects: Array<{ table: string; columns: string }> = []
let filters: Array<{ table: string; column: string; values: unknown }> = []

function wire(answers: Partial<Record<Table, Answer | (() => Promise<Answer>)>>) {
  fromMock.mockImplementation((table: Table) => {
    const answer = answers[table] ?? { data: [], error: null }
    const result = () => (typeof answer === 'function' ? answer() : Promise.resolve(answer))
    const builder = {
      select(columns: string) {
        selects.push({ table, columns })
        return builder
      },
      in(column: string, values: unknown) {
        filters.push({ table, column, values })
        return builder
      },
      or: () => builder,
      order: () => builder,
      then: (ok: (value: Answer) => unknown, fail?: (reason: unknown) => unknown) => result().then(ok, fail),
    }
    return builder
  })
}

const tablesAsked = () => fromMock.mock.calls.map((call) => call[0] as string)
const assignmentReads = () => tablesAsked().filter((table) => table === 'driver_assignments').length

function gnetRecord(bookingId: string, extra: Record<string, unknown> = {}) {
  return {
    booking_id: bookingId,
    requested_vehicle_type: 'SEDAN',
    mapped_vehicle_class: 'business',
    mapping_exact: true,
    price_calc_state: 'done',
    exchange_closed_at: null,
    partner: null,
    ...extra,
  }
}

function ledgerRow(bookingId: string, code: string, extra: Record<string, unknown> = {}) {
  return {
    booking_id: bookingId,
    seq: 1,
    code,
    kind: 'status',
    state: 'delivered',
    failed_attempts: 0,
    last_error: null,
    last_attempt_at: null,
    next_attempt_at: null,
    delivered_at: ago(3600),
    ...extra,
  }
}

function assignment(bookingId: string, extra: Record<string, unknown> = {}) {
  return {
    booking_id: bookingId,
    driver_id: 'd1',
    status: 'accepted',
    released_at: null,
    created_at: ago(7200),
    gps_last_delivered_at: null,
    gps_delivered_count: 0,
    gps_last_error: null,
    gps_last_error_at: null,
    gps_phone_state: null,
    ...extra,
  }
}

const ok = (data: unknown): Answer => ({ data, error: null })

const trip = (id: string, status = 'en_route') => ({
  id,
  booking_source: 'gnet',
  status,
  driver_id: 'd1' as string | null,
  amount_eur: 100,
})

const ORIGINAL_SWITCH = process.env.GNET_POSITION_SHARING

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  selects = []
  filters = []
  process.env.GNET_POSITION_SHARING = 'on'
})

afterEach(() => {
  vi.useRealTimers()
  if (ORIGINAL_SWITCH === undefined) delete process.env.GNET_POSITION_SHARING
  else process.env.GNET_POSITION_SHARING = ORIGINAL_SWITCH
})

describe('attachGnetInfo: the position of a partner trip on its way', () => {
  const answers = () => ({
    gnet_bookings: ok([gnetRecord('g1')]),
    gnet_status_pushes: ok([ledgerRow('g1', 'EN_ROUTE')]),
    driver_assignments: ok([assignment('g1', { gps_last_delivered_at: ago(30), gps_delivered_count: 4 })]),
  })

  it('says arriving, with the time of the last position and how many reached GNet', async () => {
    wire(answers())

    const [row] = await attachGnetInfo([trip('g1')])

    expect(row.gnet?.position).toMatchObject({ state: 'arriving', lastDeliveredAt: ago(30), deliveredCount: 4 })
  })

  it('reads the assignments once, by its own select, for the bookings inside the window', async () => {
    wire({
      ...answers(),
      gnet_bookings: ok([gnetRecord('g1'), gnetRecord('g2')]),
    })

    await attachGnetInfo([trip('g1'), trip('g2', 'assigned')])

    expect(assignmentReads()).toBe(1)
    const columns = selects
      .find((s) => s.table === 'driver_assignments')!
      .columns.split(',')
      .map((c) => c.trim())
    for (const column of columns) {
      if (!column.startsWith('gps_')) {
        expect(['booking_id', 'driver_id', 'status', 'released_at', 'created_at']).toContain(column)
      }
    }
    expect(columns).toEqual(
      expect.arrayContaining(['booking_id', 'driver_id', 'status', 'released_at', 'created_at', 'gps_last_delivered_at']),
    )
    expect(filters.filter((f) => f.table === 'driver_assignments')).toEqual([
      { table: 'driver_assignments', column: 'booking_id', values: ['g1'] },
    ])
  })

  it('adds no key and reads nothing while the switch is off', async () => {
    delete process.env.GNET_POSITION_SHARING
    wire(answers())

    const [row] = await attachGnetInfo([trip('g1')])

    expect(row.gnet).toBeDefined()
    expect('position' in row.gnet!).toBe(false)
    expect(tablesAsked().sort()).toEqual(['gnet_bookings', 'gnet_partner_events', 'gnet_status_pushes'])
  })

  it('reads no assignment when no row of the page is inside the window, and still states every GNet row', async () => {
    wire({ gnet_bookings: ok([gnetRecord('g1'), gnetRecord('g2')]) })

    const rows = await attachGnetInfo([trip('g1', 'assigned'), trip('g2', 'completed')])

    expect(assignmentReads()).toBe(0)
    expect(rows.map((r) => r.gnet?.position?.state)).toEqual(['not_started', 'ended'])
  })

  // Plan 101-20 (review C-WR-05): the report arrived while the position before it was still on its way to GNet, so the
  // delivery stamp is the younger of the two.
  it('says not shared when the phone refused Location, also just after a position reached GNet', async () => {
    wire({
      ...answers(),
      driver_assignments: ok([
        assignment('g1', { gps_phone_state: 'denied', gps_last_delivered_at: ago(30), gps_delivered_count: 4 }),
      ]),
    })

    const [row] = await attachGnetInfo([trip('g1')])

    expect(row.gnet?.position).toMatchObject({ state: 'not_shared', phoneState: 'denied', deliveredCount: 4 })
  })

  // Plan 101-20 (review C-WR-04): EN_ROUTE and the delivery belong to the trip and to the earlier driver, not to him.
  it('gives a driver put on the trip inside the window his own two minutes', async () => {
    wire({
      ...answers(),
      gnet_status_pushes: ok([ledgerRow('g1', 'EN_ROUTE', { delivered_at: ago(1200) })]),
      driver_assignments: ok([
        assignment('g1', { driver_id: 'd0', released_at: ago(35), gps_last_delivered_at: ago(30), gps_delivered_count: 40 }),
        assignment('g1', { created_at: ago(35) }),
      ]),
    })

    const [row] = await attachGnetInfo([trip('g1')])

    expect(row.gnet?.position).toEqual({ ...EMPTY, state: 'waiting', waitingFor: 'first_position' })
    expect(positionNeedsMarker(row.gnet?.position)).toBe(false)
  })

  it('does not take the start of an assignment that is not of the booking driver', async () => {
    wire({
      ...answers(),
      gnet_status_pushes: ok([ledgerRow('g1', 'EN_ROUTE', { delivered_at: ago(1200) })]),
      driver_assignments: ok([assignment('g1', { driver_id: 'other', created_at: ago(5) })]),
    })

    const [row] = await attachGnetInfo([trip('g1')])

    expect(row.gnet?.position).toMatchObject({ state: 'none', silentMinutes: 20, deliveredCount: 0 })
  })

  it('returns site and manual rows untouched', async () => {
    wire(answers())
    const site = { id: 's1', booking_source: 'online', status: 'en_route', driver_id: 'd1', amount_eur: 50 }
    const manual = { id: 'm1', booking_source: 'manual', status: 'en_route', driver_id: 'd1', amount_eur: 50 }

    const out = await attachGnetInfo([site, trip('g1'), manual])

    expect(out[0]).toBe(site)
    expect(out[2]).toBe(manual)
    expect(out[1].gnet?.position?.state).toBe('arriving')
  })

  it('takes the facts of the current assignment only: declined, released and foreign rows are ignored', async () => {
    wire({
      ...answers(),
      driver_assignments: ok([
        assignment('g1', { created_at: ago(100), status: 'declined', gps_last_delivered_at: ago(1), gps_delivered_count: 91 }),
        assignment('g1', { created_at: ago(200), released_at: ago(150), gps_last_delivered_at: ago(2), gps_delivered_count: 92 }),
        assignment('g1', { created_at: ago(300), driver_id: 'other', gps_last_delivered_at: ago(3), gps_delivered_count: 93 }),
        assignment('g1', { created_at: ago(400), gps_last_delivered_at: ago(40), gps_delivered_count: 4 }),
      ]),
    })

    const [row] = await attachGnetInfo([trip('g1')])

    expect(row.gnet?.position).toMatchObject({ lastDeliveredAt: ago(40), deliveredCount: 4 })
  })
})

// == Task 2: every state, from facts and a fixed clock ================================================================

const step = (code: string, extra: Partial<PositionLedgerRow> = {}): PositionLedgerRow => ({
  code,
  kind: 'status',
  state: 'delivered',
  delivered_at: ago(3600),
  ...extra,
})

const EMPTY = {
  waitingFor: null,
  lastDeliveredAt: null,
  deliveredCount: 0,
  silentMinutes: null,
  phoneState: null,
  errorCode: null,
}

describe('positionWindow: the database gate, read from what the list holds', () => {
  const onTheWay = [step('CONFIRMED'), step('ASSIGNED'), step('EN_ROUTE', { delivered_at: ago(300) })]
  const read = (status: string | null, extra: Partial<Parameters<typeof positionWindow>[0]> = {}) =>
    positionWindow({ status, exchangeClosed: false, ledger: onTheWay, ...extra })

  it.each(['unpaid', 'pending', 'confirmed', 'assigned'])('%s has not started', (status) => {
    expect(read(status)).toEqual({ state: 'not_started' })
  })

  it.each(['on_board', 'completed', 'cancelled', 'no_show'])('%s has ended', (status) => {
    expect(read(status)).toEqual({ state: 'ended' })
  })

  it.each([null, '', 'arrived', 'something_new'])('a status it does not know (%s) is unknown', (status) => {
    expect(read(status)).toEqual({ state: 'unknown' })
  })

  describe.each(['en_route', 'on_location'])('%s', (status) => {
    it('is open from the moment EN_ROUTE reached GNet', () => {
      expect(read(status)).toEqual({ state: 'open', enRouteAt: ago(300) })
    })

    it('has ended when the exchange is closed, also with the ledger unread', () => {
      expect(read(status, { exchangeClosed: true })).toEqual({ state: 'ended' })
      expect(read(status, { exchangeClosed: true, ledger: null })).toEqual({ state: 'ended' })
    })

    it.each(['PASSENGER_ON_BOARD', 'COMPLETE', 'CLOSE', 'CANCEL', 'REJECT', 'NO_SHOW'])(
      'has ended once %s was planned, in whatever state the row is',
      (code) => {
        for (const state of ['pending', 'sending', 'failed', 'exhausted', 'refused', 'delivered', 'superseded']) {
          expect(read(status, { ledger: [...onTheWay, step(code, { state, delivered_at: null })] })).toEqual({
            state: 'ended',
          })
        }
      },
    )

    it('is not ended by a later code of another kind than status', () => {
      const ledger = [...onTheWay, step('CLOSE', { kind: 'update' })]
      expect(read(status, { ledger })).toEqual({ state: 'open', enRouteAt: ago(300) })
    })

    it('is unknown when the ledger could not be read', () => {
      expect(read(status, { ledger: null })).toEqual({ state: 'unknown' })
    })

    it.each([
      ['no row at all', []],
      ['only earlier codes', [step('CONFIRMED'), step('ASSIGNED')]],
      ['EN_ROUTE not delivered yet', [step('EN_ROUTE', { state: 'failed', delivered_at: null })]],
      ['an EN_ROUTE update only', [step('EN_ROUTE', { kind: 'update' })]],
    ])('waits for EN_ROUTE with %s', (_name, ledger) => {
      expect(read(status, { ledger })).toEqual({ state: 'waiting' })
    })
  })
})

describe('summarizeGnetPosition: the clock', () => {
  const open = (enRouteSecondsAgo: number): PositionWindow => ({ state: 'open', enRouteAt: ago(enRouteSecondsAgo) })
  const facts = (extra: Partial<PositionFacts> = {}): PositionFacts => ({
    gps_last_delivered_at: null,
    gps_delivered_count: 0,
    gps_last_error: null,
    gps_last_error_at: null,
    gps_phone_state: null,
    created_at: null,
    ...extra,
  })
  const delivered = (secondsAgo: number) => facts({ gps_last_delivered_at: ago(secondsAgo), gps_delivered_count: 7 })
  const summarize = (window: PositionWindow, f: PositionFacts | null | 'unreadable') =>
    summarizeGnetPosition({ window, facts: f, nowMs: NOW })

  it('keeps the limit of silence at 120 seconds', () => {
    expect(POSITION_SILENT_AFTER_MS).toBe(120_000)
  })

  it.each([0, 119, 120])('a delivery %i seconds ago is arriving', (seconds) => {
    expect(summarize(open(3600), delivered(seconds))).toEqual({
      ...EMPTY,
      state: 'arriving',
      lastDeliveredAt: ago(seconds),
      deliveredCount: 7,
    })
  })

  it.each([
    [121, 2],
    [299, 4],
    [600, 10],
  ])('a delivery %i seconds ago is none for %i whole minutes', (seconds, minutes) => {
    expect(summarize(open(2400), delivered(seconds))).toEqual({
      ...EMPTY,
      state: 'none',
      lastDeliveredAt: ago(seconds),
      deliveredCount: 7,
      silentMinutes: minutes,
    })
  })

  it('gives the phone its first two minutes after EN_ROUTE before it says none', () => {
    for (const seconds of [60, 120]) {
      expect(summarize(open(seconds), facts())).toEqual({ ...EMPTY, state: 'waiting', waitingFor: 'first_position' })
    }
    expect(summarize(open(300), facts())).toEqual({ ...EMPTY, state: 'none', silentMinutes: 5 })
  })

  it('counts the silence from the later of the last delivery and EN_ROUTE', () => {
    expect(summarize(open(180), delivered(600))).toMatchObject({ state: 'none', silentMinutes: 3 })
    expect(summarize(open(60), delivered(600))).toMatchObject({ state: 'waiting', waitingFor: 'first_position' })
  })

  describe('a driver put on the trip that is already on its way', () => {
    const started = (secondsAgo: number) => facts({ created_at: ago(secondsAgo) })

    it('is waited for, however long ago EN_ROUTE reached GNet', () => {
      for (const seconds of [5, 120]) {
        expect(summarize(open(1200), started(seconds))).toEqual({
          ...EMPTY,
          state: 'waiting',
          waitingFor: 'first_position',
        })
      }
    })

    it('reads none only two minutes after he got the trip, counted from that moment', () => {
      expect(summarize(open(1200), started(121))).toEqual({ ...EMPTY, state: 'none', silentMinutes: 2 })
    })

    it('changes nothing for an assignment that started before EN_ROUTE', () => {
      expect(summarize(open(300), started(7200))).toMatchObject({ state: 'none', silentMinutes: 5 })
      expect(summarize(open(180), { ...delivered(600), created_at: ago(7200) })).toMatchObject({ silentMinutes: 3 })
      expect(summarize(open(3600), { ...delivered(600), created_at: ago(7200) })).toMatchObject({ silentMinutes: 10 })
    })

    it.each([null, 'soon'])('ignores a start of %s', (createdAt) => {
      expect(summarize(open(300), facts({ created_at: createdAt }))).toMatchObject({ state: 'none', silentMinutes: 5 })
    })
  })

  it('claims nothing when there is no time to count from', () => {
    expect(summarize({ state: 'open', enRouteAt: null }, facts())).toEqual({ ...EMPTY, state: 'unknown' })
  })

  it('uses the server clock when none is passed', () => {
    expect(summarizeGnetPosition({ window: open(3600), facts: delivered(121) }).state).toBe('none')
  })

  describe('a refused permission or no position on the phone', () => {
    const phone = (state: string | null, extra: Partial<PositionFacts> = {}) =>
      facts({ gps_phone_state: state, ...extra })

    it.each(['denied', 'unavailable'])('%s later than the last delivery is not_shared, however short the silence', (state) => {
      const f = phone(state, { gps_last_delivered_at: ago(30), gps_delivered_count: 3 })
      expect(summarize(open(3600), f)).toEqual({
        ...EMPTY,
        state: 'not_shared',
        phoneState: state,
        lastDeliveredAt: ago(30),
        deliveredCount: 3,
      })
    })

    it.each(['denied', 'unavailable'])('%s with no delivery at all is not_shared, in the first two minutes too', (state) => {
      expect(summarize(open(10), phone(state))).toMatchObject({ state: 'not_shared', phoneState: state })
      expect(summarize(open(900), phone(state))).toMatchObject({ state: 'not_shared', silentMinutes: null })
    })

    // Plan 101-20 (review C-WR-05). A position passes the gate, one second later the phone reports the refusal, two
    // seconds after that the relay stamps the delivery. The gate writes 'sharing' with every position it accepts, so a
    // refusal still standing in the column is the phone's last word, whatever the delivery stamp says.
    describe.each(['denied', 'unavailable'])('%s reported just before the delivery was stamped', (state) => {
      it.each([10, 180, 3600])('is still not_shared %i seconds after that delivery', (seconds) => {
        const f = phone(state, { gps_last_delivered_at: ago(seconds), gps_delivered_count: 3 })
        expect(summarize(open(7200), f)).toEqual({
          ...EMPTY,
          state: 'not_shared',
          phoneState: state,
          lastDeliveredAt: ago(seconds),
          deliveredCount: 3,
        })
      })
    })

    it('says nothing of its own while the phone is sharing', () => {
      expect(summarize(open(900), phone('sharing'))).toMatchObject({ state: 'none', phoneState: null })
    })

    it.each(['sharing', null, 'something_new'])('a phone state of %s is never not_shared', (state) => {
      expect(summarize(open(900), phone(state, { gps_last_delivered_at: ago(30) }))).toMatchObject({
        state: 'arriving',
        phoneState: null,
      })
      expect(summarize(open(900), phone(state))).toMatchObject({ state: 'none', phoneState: null })
    })
  })

  describe('the last error', () => {
    const failed = (errorSecondsAgo: number, extra: Partial<PositionFacts> = {}) =>
      facts({ gps_last_error: 'http_403', gps_last_error_at: ago(errorSecondsAgo), ...extra })

    it('is told while it is later than the last delivery', () => {
      expect(summarize(open(900), failed(10, { gps_last_delivered_at: ago(600) })).errorCode).toBe('http_403')
      expect(summarize(open(900), failed(10)).errorCode).toBe('http_403')
      expect(summarize(open(60), failed(10))).toMatchObject({ state: 'waiting', errorCode: 'http_403' })
    })

    it('is not told once a position reached GNet after it, or in the same write', () => {
      expect(summarize(open(900), failed(60, { gps_last_delivered_at: ago(30) })).errorCode).toBeNull()
      expect(summarize(open(900), failed(30, { gps_last_delivered_at: ago(30) })).errorCode).toBeNull()
    })
  })

  it.each([
    ['not_started', null],
    ['ended', null],
    ['unknown', null],
    ['waiting', 'en_route'],
  ] as const)('a window that is %s gives that state with the facts empty', (state, waitingFor) => {
    const full = facts({
      gps_last_delivered_at: ago(10),
      gps_delivered_count: 5,
      gps_last_error: 'timeout',
      gps_last_error_at: ago(1),
      gps_phone_state: 'denied',
    })
    expect(summarize({ state }, full)).toEqual({ ...EMPTY, state, waitingFor })
  })

  it('facts that could not be read give unknown for an open window', () => {
    expect(summarize(open(900), 'unreadable')).toEqual({ ...EMPTY, state: 'unknown' })
  })

  it('no current assignment row means nothing delivered yet, not unknown', () => {
    expect(summarize(open(60), null)).toMatchObject({ state: 'waiting', waitingFor: 'first_position' })
    expect(summarize(open(300), null)).toMatchObject({ state: 'none', silentMinutes: 5 })
  })

  it.each([undefined, null, -3, Number.NaN, Infinity, 'many', {}])('a delivered count of %s reads 0', (value) => {
    const f = { ...delivered(10), gps_delivered_count: value } as unknown as PositionFacts
    expect(summarize(open(900), f).deliveredCount).toBe(0)
  })

  it('a delivered count is a whole number', () => {
    const f = { ...delivered(10), gps_delivered_count: 2.9 }
    expect(summarize(open(900), f).deliveredCount).toBe(2)
  })

  it('a time that cannot be parsed reads as absent', () => {
    const f = facts({ gps_last_delivered_at: 'soon', gps_delivered_count: 2 })
    expect(summarize(open(300), f)).toMatchObject({ state: 'none', lastDeliveredAt: null, silentMinutes: 5 })
    expect(summarize({ state: 'open', enRouteAt: 'soon' }, delivered(600))).toMatchObject({ silentMinutes: 10 })
  })

  it('carries states, times, counts and codes only', () => {
    const summary = summarize(open(900), delivered(10))
    expect(Object.keys(summary).sort()).toEqual(
      ['deliveredCount', 'errorCode', 'lastDeliveredAt', 'phoneState', 'silentMinutes', 'state', 'waitingFor'],
    )
  })
})

// == Plan 101-20: the office side of plan 101-15, which stores the newest failure code ==================================

describe('the newest failure code, as the database stores it since plan 101-15', () => {
  const window: PositionWindow = { state: 'open', enRouteAt: ago(3600) }
  const summarize = (deliveredSecondsAgo: number, code: string, codeSecondsAgo: number) =>
    summarizeGnetPosition({
      window,
      nowMs: NOW,
      facts: {
        gps_last_delivered_at: ago(deliveredSecondsAgo),
        gps_delivered_count: 7,
        gps_last_error: code,
        gps_last_error_at: ago(codeSecondsAgo),
        gps_phone_state: 'sharing',
        created_at: ago(7200),
      },
    })

  it('shows no code for a delivery stored together with its http_401', () => {
    expect(summarize(600, 'http_401', 600)).toMatchObject({ state: 'none', errorCode: null })
  })

  it('shows a later http_403 as http_403 once the silence is longer than two minutes', () => {
    expect(summarize(180, 'http_403', 150)).toMatchObject({ state: 'none', silentMinutes: 3, errorCode: 'http_403' })
  })
})

describe('a booking with two GNet records (A-10)', () => {
  it.each(['en_route', 'on_location'])('is unknown while %s, and its assignment is not read', async (status) => {
    wire({
      gnet_bookings: ok([gnetRecord('g1'), gnetRecord('g1')]),
      gnet_status_pushes: ok([ledgerRow('g1', 'EN_ROUTE')]),
      driver_assignments: ok([assignment('g1', { gps_last_delivered_at: ago(30) })]),
    })

    const [row] = await attachGnetInfo([trip('g1', status)])

    expect(row.gnet?.position).toEqual({ ...EMPTY, state: 'unknown' })
    expect(assignmentReads()).toBe(0)
  })
})

describe('parity with the database gate and the rules of a position', () => {
  const gate = latestFunctionBody('driver_position_report')
  const quoted = (list: string) => [...list.matchAll(/'([A-Za-z_]+)'/g)].map((m) => m[1])

  it('knows the same four early codes as the later-code check', () => {
    const codes = /s\.code NOT IN \(([^)]*)\)/.exec(gate)
    expect(codes).not.toBeNull()
    expect([...POSITION_EARLY_CODES]).toEqual(quoted(codes![1]))
    expect(POSITION_EARLY_CODES).toHaveLength(4)
  })

  it('opens the window in the two statuses of the rules module and of the gate', () => {
    const open = BOOKING_STATUSES.filter(
      (status) => positionWindow({ status, exchangeClosed: false, ledger: [step('EN_ROUTE')] }).state === 'open',
    )
    expect(open).toEqual(BOOKING_STATUSES.filter((status) => isPositionWindowStatus(status)))
    const statuses = /v_status NOT IN \(([^)]*)\)/.exec(gate)
    expect([...open].sort()).toEqual(quoted(statuses![1]).sort())
  })

  it('reads only gps_ columns that migration 123 adds', async () => {
    wire({})
    await loadPositionSummaries(
      [
        {
          bookingId: 'g1',
          status: 'en_route',
          driverId: 'd1',
          exchangeClosed: false,
          gnetRows: 1,
          ledger: [step('EN_ROUTE')],
        },
      ],
      { from: fromMock },
    )
    const added = [...loadMigration('123_driver_position.sql').matchAll(/ADD COLUMN IF NOT EXISTS (gps_\w+)/g)].map(
      (m) => m[1],
    )
    const read = selects[0].columns.match(/gps_\w+/g) ?? []
    expect([...read].sort()).toEqual([
      'gps_delivered_count',
      'gps_last_delivered_at',
      'gps_last_error',
      'gps_last_error_at',
      'gps_phone_state',
    ])
    for (const column of read) expect(added).toContain(column)
  })
})

// == Task 3: tolerance before the apply, and the one place that may name a gps_ column ================================

describe('when the delivery facts cannot be read', () => {
  const rows = () => [trip('g-secret-1'), trip('g2', 'on_location'), trip('g3', 'assigned'), trip('g4', 'completed')]
  const answers = (assignments: Answer | (() => Promise<Answer>)) => ({
    gnet_bookings: ok([gnetRecord('g-secret-1'), gnetRecord('g2'), gnetRecord('g3'), gnetRecord('g4')]),
    gnet_status_pushes: ok([ledgerRow('g-secret-1', 'EN_ROUTE'), ledgerRow('g2', 'EN_ROUTE')]),
    driver_assignments: assignments,
  })
  const MISSING_COLUMN: Answer = {
    data: null,
    error: { code: '42703', message: 'column driver_assignments.gps_last_delivered_at does not exist (secret detail)' },
  }

  /** The rows as the list shows them with the switch off: the earlier fields, which a failed read must not touch. */
  async function switchedOff() {
    delete process.env.GNET_POSITION_SHARING
    wire(answers(MISSING_COLUMN))
    const out = await attachGnetInfo(rows())
    process.env.GNET_POSITION_SHARING = 'on'
    return out
  }

  const withoutPosition = (out: Awaited<ReturnType<typeof attachGnetInfo>>) =>
    out.map((row) => {
      if (!row.gnet) return row
      const { position: _position, ...gnet } = row.gnet
      return { ...row, gnet }
    })

  const logged = () => vi.mocked(console.error).mock.calls
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.mocked(console.error).mockRestore()
  })

  it.each([
    ['the column does not exist yet', () => MISSING_COLUMN, '42703'],
    ['an error without a code', () => ({ data: null, error: { message: 'secret detail' } }), 'unknown'],
    ['a rejected read', () => () => Promise.reject(new Error('secret detail g-secret-1')), 'exception'],
  ] as const)('%s: every earlier field stays, inside the window the state is unknown', async (_name, answer, code) => {
    const before = await switchedOff()
    wire(answers(answer()))

    const out = await attachGnetInfo(rows())

    expect(withoutPosition(out)).toEqual(before)
    expect(out.map((r) => r.gnet?.position?.state)).toEqual(['unknown', 'unknown', 'not_started', 'ended'])
    expect(logged()).toEqual([[`[gnet-position-info] read failed code=${code}`]])
  })

  it('a summary that throws leaves the rows with gnet intact and without position, and logs one code', async () => {
    const before = await switchedOff()
    wire(answers(ok([])))
    vi.mocked(loadPositionSummaries).mockRejectedValueOnce(new Error('secret detail g-secret-1 d1'))

    const out = await attachGnetInfo(rows())

    expect(out).toEqual(before)
    expect(out.every((r) => r.gnet && !('position' in r.gnet))).toBe(true)
    expect(logged()).toEqual([['[gnet-booking-info] position summary failed code=exception']])
  })

  it('a failed ledger read gives unknown to the rows on their way, and their assignments are not asked', async () => {
    wire({
      ...answers(ok([])),
      gnet_status_pushes: { data: null, error: { code: '57014', message: 'secret detail' } },
    })

    const out = await attachGnetInfo(rows())

    expect(out.map((r) => r.gnet?.position?.state)).toEqual(['unknown', 'unknown', 'not_started', 'ended'])
    expect(assignmentReads()).toBe(0)
    expect(logged()).toEqual([['[gnet-booking-info] push ledger read failed code=57014']])
  })

  it('asks once, for the three bookings inside the window out of fifty', async () => {
    const all = Array.from({ length: 50 }, (_, i) => `g${i}`)
    const inside = ['g7', 'g23', 'g41']
    // The rest: not started, ended, on the way with EN_ROUTE pending, or on the way with the exchange closed.
    const statusOf = (id: string, i: number) =>
      inside.includes(id) ? 'en_route' : (['assigned', 'completed', 'en_route', 'on_location'] as const)[i % 4]
    wire({
      gnet_bookings: ok(all.map((id, i) => gnetRecord(id, i % 4 === 3 && !inside.includes(id) ? { exchange_closed_at: ago(5) } : {}))),
      gnet_status_pushes: ok(inside.map((id) => ledgerRow(id, 'EN_ROUTE'))),
    })

    const out = await attachGnetInfo(all.map((id, i) => trip(id, statusOf(id, i))))

    expect(assignmentReads()).toBe(1)
    expect(filters.filter((f) => f.table === 'driver_assignments')).toEqual([
      { table: 'driver_assignments', column: 'booking_id', values: inside },
    ])
    expect(out.every((r) => r.gnet?.position !== undefined)).toBe(true)
  })
})

describe('source scan: where the delivery-fact columns may be named', () => {
  const ROOT = process.cwd()
  const OWN = 'lib/gnet-position-info.ts'

  function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === '__tests__' ? [] : sources(path)
      return /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name) ? [path] : []
    })
  }
  const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')

  it('names a gps_ column in one application file only', () => {
    const naming = ['app', 'lib', 'components']
      .flatMap((dir) => sources(join(ROOT, dir)))
      .filter((path) => readFileSync(path, 'utf8').includes('gps_'))
      .map((path) => relative(ROOT, path))

    expect(
      naming,
      `only ${OWN} may name a gps_ column: the columns exist only after migration 123, and a select that names a ` +
        `missing column fails as a whole. Files naming one: ${naming.join(', ')}`,
    ).toEqual([OWN])
  })

  it.each([
    ['lib/gnet-booking-info.ts', 'GNET_INFO_SELECT'],
    ['lib/fleet-vehicle.ts', 'ASSIGNMENT_SELECT'],
    ['app/(internal)/driver/trip/[token]/TripScreenForToken.tsx', 'TRIP_SELECT'],
  ])('%s keeps %s free of them', (file, constant) => {
    const source = read(file)
    const start = source.indexOf(`const ${constant} =`)
    expect(start).toBeGreaterThan(-1)
    expect(source.slice(start, source.indexOf('\n\n', start))).not.toContain('gps_')
  })

  it('reads the facts without the relay, the exchange log or a coordinate of the stop marks', () => {
    const source = read(OWN)
    const imports = [...source.matchAll(/from '([^']+)'/g)].map((m) => m[1])

    expect(imports).not.toContain('@/lib/gnet-position')
    expect(imports.filter((name) => /gnet-exchange/.test(name))).toEqual([])
    expect(source).not.toMatch(/(arrived|left)_(lat|lng|accuracy)|booking_stop_marks|latitude|longitude/)
  })
})
