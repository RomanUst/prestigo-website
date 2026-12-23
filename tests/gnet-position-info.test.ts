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

import { attachGnetInfo } from '@/lib/gnet-booking-info'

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
    gps_phone_state_at: null,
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
