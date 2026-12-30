// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDriverCabinetDb, type FakeDriverCabinetDb, type Row } from './helpers/fake-driver-cabinet-db'
import { expectApiHeaders, failingReads } from './helpers/driver-api-answers'

// Phase 104 plan 104-06 (API-03, API-07; O-5, O-6): everything the driver reads over the API.
// Each answer is parsed with the shared schema and compared with what the cabinet's own function says for the same data.

const h = vi.hoisted(() => ({
  client: null as unknown,
  checkRateLimit: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.client }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: h.checkRateLimit, getClientIp: () => '203.0.113.7' }))

import { GET as getOffers } from '@/app/api/driver/v1/offers/route'
import { GET as getRides } from '@/app/api/driver/v1/rides/route'
import { GET as getMe } from '@/app/api/driver/v1/me/route'
import { sha256Hex } from '@/lib/driver-cabinet/auth'
import { loadDriverRides, pastMonthView, upcomingGroups, type DayGroup } from '@/lib/driver-cabinet/rides'
import { getDriverProfile, getDriverStats } from '@/lib/driver-cabinet/profile'
import { driverFeeLabel } from '@/lib/driver-cabinet/format'
import {
  meResponseSchema,
  offersResponseSchema,
  ridesPastResponseSchema,
  ridesUpcomingResponseSchema,
} from '@/shared/driver-api'

// Wednesday 25 November 2026, 10:00 in Prague.
const NOW = Date.parse('2026-11-25T09:00:00Z')
const TODAY = '2026-11-25'

const DRIVER = 'd0000000-0000-4000-8000-000000000001'
const OTHER = 'd0000000-0000-4000-8000-000000000002'
const EMPTY = 'd0000000-0000-4000-8000-000000000003'
const DEMO = 'd0000000-0000-4000-8000-000000000004'
const VEHICLE = 'f0000000-0000-4000-8000-00000000000a'

const TOKENS: Record<string, string> = {
  [DRIVER]: 'A'.repeat(43),
  [OTHER]: 'B'.repeat(43),
  [EMPTY]: 'C'.repeat(43),
  [DEMO]: 'D'.repeat(43),
}

const bid = (n: number) => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const aid = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function booking(n: number, over: Row = {}): Row {
  return {
    id: bid(n),
    booking_reference: `PRG-${n}`,
    booking_source: null,
    status: 'assigned',
    pickup_date: '2026-11-27',
    pickup_time: '10:30:00',
    pickup_utc: null,
    origin_address: 'Václav Havel Airport Prague, Aviatická, Praha 6',
    destination_address: 'Hotel Alcron, Štěpánská 40',
    client_first_name: 'Jan',
    client_last_name: 'Novak',
    client_phone: '+420123456789',
    client_email: 'jan@example.com',
    amount_czk: 9999,
    amount_eur: 399,
    vehicle_class: 'business_van',
    driver_price_czk: 2500,
    ...over,
  }
}

function assignment(n: number, bookingN: number, over: Row = {}): Row {
  return {
    id: aid(n),
    booking_id: bid(bookingN),
    driver_id: DRIVER,
    status: 'accepted',
    vehicle_id: VEHICLE,
    created_at: new Date(Date.UTC(2026, 10, 1, 8, 0, n)).toISOString(),
    ...over,
  }
}

const BOOKINGS: Row[] = [
  booking(1, { pickup_date: TODAY, pickup_time: '18:00:00', status: 'assigned' }),
  booking(2, { pickup_date: '2026-11-27', status: 'confirmed', is_test: true }),
  booking(3, { pickup_date: TODAY, pickup_time: '09:00:00', status: 'on_location' }),
  booking(4, { pickup_date: '2026-11-03', status: 'completed', driver_price_czk: 1800 }),
  booking(5, { pickup_date: '2026-11-10', status: 'cancelled' }),
  booking(6, { pickup_date: '2026-10-14', status: 'completed', driver_price_czk: 1200 }),
  booking(7, { pickup_date: '2026-11-28', status: 'assigned' }), // a live offer
  booking(8, { pickup_date: '2026-11-29', origin_address: 'Other driver pickup', client_first_name: 'Zed' }),
  booking(9, { pickup_date: '2026-11-12', status: 'completed', origin_address: 'Other driver past' }),
  booking(10, { pickup_date: '2026-11-26', origin_address: 'Demo pickup', is_test: true, is_demo: true }),
  booking(11, { pickup_date: '2026-11-04', status: 'completed', is_test: true, is_demo: true }),
  booking(12, { pickup_date: '2026-11-30', is_test: true, is_demo: true }), // the demo offer
]

const ASSIGNMENTS: Row[] = [
  assignment(1, 1),
  assignment(2, 2),
  assignment(3, 3),
  assignment(4, 4),
  assignment(5, 5),
  assignment(6, 6),
  assignment(7, 7, { status: 'pending' }),
  assignment(8, 8, { driver_id: OTHER }),
  assignment(9, 9, { driver_id: OTHER }),
  assignment(10, 10, { driver_id: DEMO }),
  assignment(11, 11, { driver_id: DEMO }),
  assignment(12, 12, { driver_id: DEMO, status: 'pending' }),
]

let db: FakeDriverCabinetDb

function sessionRow(driverId: string): Row {
  return {
    driver_id: driverId,
    token_hash: sha256Hex(TOKENS[driverId]),
    client: 'app',
    expires_at: '2027-02-01T00:00:00.000Z',
    last_seen_at: new Date(NOW).toISOString(),
  }
}

function seed(extra: Partial<Record<string, Row[]>> = {}) {
  db = createFakeDriverCabinetDb({
    drivers: [
      {
        id: DRIVER,
        name: ' Ana Driver ',
        email: 'ana@example.com',
        phone: '+420777000111',
        cabinet_enabled: true,
        default_vehicle_id: VEHICLE,
      },
      { id: OTHER, name: 'Boris', email: 'boris@example.com', cabinet_enabled: true },
      { id: EMPTY, name: 'New', email: 'new@example.com', phone: '', cabinet_enabled: true },
      { id: DEMO, name: 'Demo', email: 'demo@example.com', cabinet_enabled: true, is_demo: true, is_test: true },
    ],
    driver_sessions: [sessionRow(DRIVER), sessionRow(OTHER), sessionRow(EMPTY), sessionRow(DEMO)],
    fleet_vehicles: [{ id: VEHICLE, make: 'Mercedes-Benz', model: 'V-Class', color: 'Black', plate: ' 1ab 2345 ' }],
    bookings: BOOKINGS,
    driver_assignments: ASSIGNMENTS,
    ...extra,
  })
  h.client = db.client
}

function request(path: string, driverId: string): Request {
  return new Request(`http://localhost${path}`, { headers: { Authorization: `Bearer ${TOKENS[driverId]}` } })
}

type Json = Record<string, unknown>

async function answer(res: Response, status = 200): Promise<Json> {
  expect(res.status).toBe(status)
  expectApiHeaders(res)
  return (await res.json()) as Json
}

const offers = async (driverId = DRIVER, status = 200) =>
  answer(await getOffers(request('/api/driver/v1/offers', driverId)), status)
const rides = async (query = '', driverId = DRIVER, status = 200) =>
  answer(await getRides(request(`/api/driver/v1/rides${query}`, driverId)), status)
const me = async (driverId = DRIVER, status = 200) => answer(await getMe(request('/api/driver/v1/me', driverId)), status)

/** The cabinet's day groups without the one field the API does not send. */
const withoutFee = (groups: DayGroup[]) =>
  groups.map((group) => ({ ...group, rows: group.rows.map(({ feeCzk: _feeCzk, ...row }) => row) }))

const source = (driverId = DRIVER) => loadDriverRides(db.client as never, driverId)

const references = (groups: Array<{ rows: Array<{ assignmentId: string }> }>) =>
  groups.flatMap((group) => group.rows.map((row) => row.assignmentId))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  seed()
  h.checkRateLimit.mockReset()
  h.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 5, limit: 5 })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('upcoming rides (API-03)', () => {
  it.each(['', '?view=upcoming', '?view=nonsense', '?view=past&view=past'])(
    'gives the cabinet upcoming groups, rows without the fee number, for "%s"',
    async (query) => {
      const raw = await rides(query)
      const expected = withoutFee(upcomingGroups(await source(), TODAY))
      expect(raw).toEqual({ groups: expected })
      expect(ridesUpcomingResponseSchema.parse(raw)).toEqual(raw)
      // the cabinet's order: today by pickup time, then the later day
      expect(references(ridesUpcomingResponseSchema.parse(raw).groups)).toEqual([aid(3), aid(1), aid(2)])
      expect(JSON.stringify(raw)).not.toContain('feeCzk')
    },
  )

  it('keeps the TEST mark of a real driver test trip', async () => {
    const rows = ridesUpcomingResponseSchema.parse(await rides()).groups.flatMap((g) => g.rows)
    expect(rows.find((r) => r.assignmentId === aid(2))?.isTest).toBe(true)
    expect(rows.find((r) => r.assignmentId === aid(1))?.isTest).toBe(false)
  })
})

describe('past rides by month (API-03)', () => {
  async function pastExpected(month: string, driverId = DRIVER) {
    const view = pastMonthView(await source(driverId), month, TODAY)
    return {
      month: view.month,
      monthLabel: view.monthLabel,
      groups: withoutFee(view.groups),
      feeTotalLabel: driverFeeLabel(view.feeTotal),
      hasEarlier: view.hasEarlier,
      hasLater: view.hasLater,
    }
  }

  it.each(['2026-11', '2026-10', '2026-09'])('equals the cabinet month view for %s', async (month) => {
    const raw = await rides(`?view=past&month=${month}`)
    expect(raw).toEqual(await pastExpected(month))
    expect(ridesPastResponseSchema.parse(raw)).toEqual(raw)
  })

  it('sends the month fee total as the text the cabinet prints, null without a completed fee', async () => {
    const november = ridesPastResponseSchema.parse(await rides('?view=past&month=2026-11'))
    expect(november.feeTotalLabel).toBe(driverFeeLabel(1800))
    expect(typeof november.feeTotalLabel).toBe('string')
    expect(references(november.groups)).toEqual([aid(5), aid(4)])
    const september = ridesPastResponseSchema.parse(await rides('?view=past&month=2026-09'))
    expect(september.feeTotalLabel).toBeNull()
    expect(september.groups).toEqual([])
  })

  it.each([
    ['no month', '?view=past'],
    ['a malformed month', '?view=past&month=2026-13'],
    ['a repeated month', '?view=past&month=2026-10&month=2026-10'],
    ['a future month', '?view=past&month=2026-12'],
  ])('gives the current Prague month for %s', async (_name, query) => {
    const raw = await rides(query)
    expect(raw).toEqual(await pastExpected('2026-11'))
  })
})

describe('the profile (API-03)', () => {
  it('equals the cabinet profile and stats', async () => {
    const raw = await me()
    const profile = await getDriverProfile(db.client as never, DRIVER)
    const stats = await getDriverStats(db.client as never, DRIVER)
    expect(raw).toEqual({
      name: profile?.name,
      phone: profile?.phone,
      email: profile?.email,
      vehicle: profile?.vehicleInfo,
      plate: profile?.plate,
      ridesCompleted: stats.ridesCompleted,
      offersAcceptedPercent: stats.offersAcceptedPercent,
    })
    expect(meResponseSchema.parse(raw)).toEqual(raw)
    expect(raw).toMatchObject({ name: 'Ana Driver', vehicle: 'Mercedes-Benz V-Class, Black', plate: '1AB 2345' })
  })
})

describe('an empty account', () => {
  it('has empty lists, no percent and status 200', async () => {
    expect(await offers(EMPTY)).toEqual({ offers: [] })
    expect(await rides('', EMPTY)).toEqual({ groups: [] })
    expect(await rides('?view=past', EMPTY)).toMatchObject({ groups: [], feeTotalLabel: null, hasEarlier: false })
    expect(await me(EMPTY)).toMatchObject({ phone: null, ridesCompleted: 0, offersAcceptedPercent: null })
  })
})

describe('a database that cannot be read is 503, never an empty list (API-03)', () => {
  const assignmentsDown = () => {
    h.client = failingReads(db.client, (table) => table === 'driver_assignments')
  }

  it('offers', async () => {
    assignmentsDown()
    expect(await offers(DRIVER, 503)).toEqual({ error: 'unavailable' })
  })

  it.each(['', '?view=past&month=2026-11'])('rides "%s"', async (query) => {
    assignmentsDown()
    expect(await rides(query, DRIVER, 503)).toEqual({ error: 'unavailable' })
  })

  it('rides, when only the newest-assignment read fails: an emptied list would replace the saved rides', async () => {
    h.client = failingReads(db.client, (table, columns) => table === 'driver_assignments' && columns === 'id, booking_id, created_at')
    expect(await rides('', DRIVER, 503)).toEqual({ error: 'unavailable' })
  })

  it('the profile row', async () => {
    h.client = failingReads(db.client, (table) => table === 'drivers')
    expect(await me(DRIVER, 503)).toEqual({ error: 'unavailable' })
  })

  it('the profile with stats that cannot be read, instead of zero rides', async () => {
    assignmentsDown()
    expect(await me(DRIVER, 503)).toEqual({ error: 'unavailable' })
  })
})

describe('one driver only (API-03)', () => {
  it("never shows another driver's ride, offer or month", async () => {
    const text = JSON.stringify([
      await offers(),
      await rides(),
      await rides('?view=past&month=2026-11'),
      await me(),
    ])
    expect(text).not.toMatch(/Other driver|Zed|Demo pickup|boris@/)
    expect(text).not.toContain(aid(8))
    expect(text).not.toContain(aid(9))
  })

  it('takes the driver from the session: the other driver sees only his own', async () => {
    const groups = ridesUpcomingResponseSchema.parse(await rides(`?driverId=${DRIVER}`, OTHER)).groups
    expect(references(groups)).toEqual([aid(8)])
  })
})

describe('the demo driver (O-5)', () => {
  it('sees no fee and no TEST mark on offers, rides and month total', async () => {
    const offerList = offersResponseSchema.parse(await offers(DEMO)).offers
    expect(offerList).toHaveLength(1)
    expect(offerList[0]).toMatchObject({ feeLabel: null, isTest: false })

    const upcoming = ridesUpcomingResponseSchema.parse(await rides('', DEMO)).groups.flatMap((g) => g.rows)
    expect(upcoming).toHaveLength(1)
    expect(upcoming[0].isTest).toBe(false)

    const past = ridesPastResponseSchema.parse(await rides('?view=past&month=2026-11', DEMO))
    expect(past.groups.flatMap((g) => g.rows).map((r) => r.isTest)).toEqual([false])
    expect(past.feeTotalLabel).toBeNull()
  })
})
