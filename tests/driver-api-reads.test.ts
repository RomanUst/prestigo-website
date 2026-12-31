// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDriverCabinetDb, type FakeDriverCabinetDb, type Row } from './helpers/fake-driver-cabinet-db'
import { expectApiHeaders, failingReads, forbiddenKeys } from './helpers/driver-api-answers'
import fs from 'node:fs'
import path from 'node:path'

// Phase 104 plan 104-06 (API-03, API-07; O-5, O-6): everything the driver reads over the API.
// Each answer is parsed with the shared schema and compared with what the cabinet's own function says for the same data.
// Every answer is also walked for the keys and token values no answer may hold.

const h = vi.hoisted(() => ({
  client: null as unknown,
  checkRateLimit: vi.fn(),
  getStartGate: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.client }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: h.checkRateLimit, getClientIp: () => '203.0.113.7' }))
// The start gate asks a map service for the drive time of a pickup outside the centre.
vi.mock('@/lib/start-gate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/start-gate')>()),
  getStartGate: h.getStartGate,
}))

import { GET as getOffers } from '@/app/api/driver/v1/offers/route'
import { GET as getRides } from '@/app/api/driver/v1/rides/route'
import { GET as getMe } from '@/app/api/driver/v1/me/route'
import { GET as getTrip } from '@/app/api/driver/v1/trips/[assignmentId]/route'
import { findOwnedAssignment } from '@/lib/driver-api/ownership'
import { loadDriverTripView, type DriverTripProps } from '@/lib/driver-trip-view'
import { loadNameSignByToken } from '@/lib/name-sign'
import { sha256Hex } from '@/lib/driver-cabinet/auth'
import { loadDriverRides, pastMonthView, upcomingGroups, type DayGroup } from '@/lib/driver-cabinet/rides'
import { getDriverProfile, getDriverStats } from '@/lib/driver-cabinet/profile'
import { driverFeeLabel } from '@/lib/driver-cabinet/format'
import {
  meResponseSchema,
  offersResponseSchema,
  ridesPastResponseSchema,
  ridesUpcomingResponseSchema,
  tripResponseSchema,
  type ActiveTrip,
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

/**
 * Every trip and sign token of the fake database: no answer may hold one, under any key. One exception (owner,
 * 2026-12-31): signPath of an open trip carries the token of that trip's own sign.
 */
const storedTokens = () =>
  db.tables.driver_assignments.flatMap((row) => [row.trip_token, row.sign_token].filter((t) => typeof t === 'string'))

async function answer(res: Response, status = 200): Promise<Json> {
  expect(res.status).toBe(status)
  expectApiHeaders(res)
  const body = (await res.json()) as Json
  expect(forbiddenKeys(body)).toEqual([])
  const own = (body.trip as { assignmentId?: string; signPath?: string } | undefined) ?? {}
  const sign = db.tables.driver_assignments.find((row) => row.id === own.assignmentId)?.sign_token
  const text = JSON.stringify(body, (key, value) => (key === 'signPath' && value === `/driver/sign/${sign}` ? null : value))
  for (const token of storedTokens()) expect(text).not.toContain(token)
  return body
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
  h.getStartGate.mockReset()
  h.getStartGate.mockResolvedValue({ unlocksAtMs: Date.parse('2026-11-25T08:00:00Z'), open: true })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubEnv('GNET_POSITION_SHARING', '')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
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

  const NEWEST = 'id, booking_id, created_at'

  it('offers, when only the newest-assignment read fails', async () => {
    h.client = failingReads(db.client, (table, columns) => table === 'driver_assignments' && columns === NEWEST)
    expect(await offers(DRIVER, 503)).toEqual({ error: 'unavailable' })
  })

  it('offers, when that read fails once and works again at once', async () => {
    let failures = 0
    h.client = failingReads(db.client, (_table, columns) => columns === NEWEST && (failures += 1) === 1)
    expect(await offers(DRIVER, 503)).toEqual({ error: 'unavailable' })
    expect((await offers()).offers).toHaveLength(1)
  })

  it.each([
    ['the rides', (columns: string) => columns.includes('bookings!inner(')],
    ['the newest assignments', (columns: string) => columns === NEWEST],
    ['the answered offers', (columns: string) => columns === 'status'],
  ])('the profile, when only the read of %s fails: no wrong count', async (_name, broken) => {
    h.client = failingReads(db.client, (table, columns) => table === 'driver_assignments' && broken(columns))
    expect(await me(DRIVER, 503)).toEqual({ error: 'unavailable' })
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

// == The full trip ====================================================================================================

const TRIP = aid(20)
const TRIP_BOOKING = bid(20)
const TRIP_TOKEN = '11111111-0000-4000-8000-000000000020'
const SIGN_TOKEN = '22222222-0000-4000-8000-000000000020'

// The pickup of the trip is 12:00 in Prague on 25 November 2026 (winter time), so 11:00 UTC.
const PICKUP_MS = Date.parse('2026-11-25T11:00:00Z')

const tripBooking = (over: Row = {}): Row =>
  booking(20, {
    booking_reference: 'PRG-20261125-ABC123',
    status: 'assigned',
    driver_id: DRIVER,
    pickup_date: TODAY,
    pickup_time: '12:00:00',
    origin_address: 'Prague Airport',
    destination_address: 'Wenceslas Square',
    origin_lat: 50.100812345678,
    origin_lng: 14.263212345678,
    destination_lat: 50.081012345678,
    destination_lng: 14.428012345678,
    client_first_name: 'Alice',
    client_last_name: 'Smith',
    passengers: 2,
    booked_minutes: null,
    special_requests: 'Child seat please',
    flight_number: 'OK 123',
    flight_iata: null,
    vehicle_class: 'business',
    distance_km: 17.512345,
    completed_at: null,
    no_show_requested_at: null,
    payment_mode: 'pay_now',
    payment_state: 'none',
    payment_amount_minor: null,
    payment_currency: null,
    is_test: false,
    landing_date: null,
    landing_time: null,
    pickup_offset_min: null,
    trip_type: 'transfer',
    hours: null,
    tour_title: null,
    tour_extra_hours: null,
    tour_description: null,
    driver_price_czk: 1850,
    name_sign_text: null,
    anonymised_at: null,
    ...over,
  })

const tripAssignment = (over: Row = {}): Row =>
  assignment(20, 20, { trip_token: TRIP_TOKEN, sign_token: SIGN_TOKEN, trip_note: 'Gate B', ...over })

const STOPS: Row[] = [
  {
    booking_id: TRIP_BOOKING,
    position: 1,
    address: 'Old Town Square',
    lat: 50.087012345,
    lng: 14.421012345,
    wait_minutes: 15,
    free_minutes: 5,
    blocks: 1,
    fee_per_block_eur: 20,
    fee_eur: 20,
  },
  {
    booking_id: TRIP_BOOKING,
    position: 2,
    address: 'Vienna Airport',
    lat: null,
    lng: null,
    wait_minutes: 0,
    free_minutes: 0,
    blocks: 0,
    fee_per_block_eur: null,
    fee_eur: 0,
    airport_iata: 'VIE',
    airline_code: 'OS',
    flight_number: '707',
  },
]

const MARKS: Row[] = [
  {
    booking_id: TRIP_BOOKING,
    stop_position: 1,
    arrived_at: '2026-11-25T11:20:00Z',
    left_at: null,
    arrived_lat: 50.087,
    left_lat: null,
  },
]

interface TripSeed {
  booking?: Row
  assignment?: Row
  tables?: Partial<Record<string, Row[]>>
}

function seedTrip({ booking: over = {}, assignment: assigned = {}, tables = {} }: TripSeed = {}) {
  seed({
    bookings: [...BOOKINGS, tripBooking(over)],
    driver_assignments: [...ASSIGNMENTS, tripAssignment(assigned)],
    ...tables,
  })
}

const SITE_ON_BOARD: TripSeed = {
  booking: {
    status: 'on_board',
    landing_date: TODAY,
    landing_time: '11:30',
    pickup_offset_min: 30,
    payment_mode: 'cash_guarantee',
    payment_state: 'card_saved',
    payment_amount_minor: 8900,
    payment_currency: 'eur',
  },
  tables: { booking_stops: STOPS, booking_stop_marks: MARKS },
}

const PARTNER: TripSeed = {
  booking: { booking_source: 'gnet', status: 'en_route', client_first_name: 'Partner', client_last_name: 'Lead' },
  tables: {
    booking_stops: STOPS,
    booking_passengers: [
      { booking_id: TRIP_BOOKING, position: 1, first_name: 'Maria', middle_name: null, last_name: 'Lopez', phone: null, phones: ['+420111222333'] },
      { booking_id: TRIP_BOOKING, position: 2, first_name: 'Juan', middle_name: null, last_name: 'Lopez', phone: null, phones: null },
    ],
    booking_notes: [
      { booking_id: TRIP_BOOKING, scope: 'trip', stop_position: null, body: 'Two large cases', visible_to_driver: true },
      { booking_id: TRIP_BOOKING, scope: 'name_sign', stop_position: null, body: 'LOPEZ', visible_to_driver: true },
      { booking_id: TRIP_BOOKING, scope: 'affiliate', stop_position: null, body: 'OFFICE ONLY', visible_to_driver: true },
    ],
    gnet_bookings: [{ booking_id: TRIP_BOOKING, pickup_tz: null }],
    gnet_partner_events: [
      {
        assignment_id: TRIP,
        kind: 'update',
        outcome: 'applied',
        driver_notice: true,
        driver_seen_at: null,
        fields: ['pickup_time', 'stops'],
        created_at: '2026-11-24T12:00:00Z',
      },
    ],
  },
}

const TOUR: TripSeed = {
  booking: {
    trip_type: 'tour',
    hours: 4,
    tour_title: 'Karlstejn Castle',
    tour_extra_hours: 1,
    tour_description: 'Castle visit\nLunch in the village',
    destination_address: null,
    destination_lat: null,
    destination_lng: null,
  },
}

const HOURLY: TripSeed = {
  booking: { trip_type: 'hourly', hours: 3, booked_minutes: 210, origin_lat: null, origin_lng: null, distance_km: null },
  assignment: { sign_token: null, trip_note: null, vehicle_id: null },
}

const trip = async (assignmentId: string = TRIP, driverId = DRIVER, status = 200) =>
  answer(
    await getTrip(request(`/api/driver/v1/trips/${assignmentId}`, driverId), {
      params: Promise.resolve({ assignmentId }),
    }),
    status,
  )

async function activeTrip(assignmentId: string = TRIP, driverId = DRIVER): Promise<ActiveTrip> {
  const raw = await trip(assignmentId, driverId)
  const parsed = tripResponseSchema.parse(raw)
  expect(parsed).toEqual(raw)
  expect(parsed.kind).toBe('active')
  return parsed.trip as ActiveTrip
}

/** What the web screen is handed for the same data. */
async function webProps(token = TRIP_TOKEN): Promise<DriverTripProps> {
  const view = await loadDriverTripView(token, { showDriverFee: true })
  if (view.kind !== 'active') throw new Error(`not an active trip: ${view.kind}`)
  return view.props
}

/** The content of a trip whose passengers loaded. */
function content(props: DriverTripProps) {
  if (!props.trip.reservation.ok) throw new Error('content failed')
  return props.trip.reservation
}

interface Sources {
  props: DriverTripProps
  nameSign: string | null
}

// Each pair of the answer: its name in the API and where the web screen takes it from.
const FIELDS: Record<keyof ActiveTrip, (web: Sources) => unknown> = {
  assignmentId: () => TRIP,
  reference: ({ props }) => props.trip.bookingReference,
  isTest: ({ props }) => props.trip.isTest,
  status: ({ props }) => props.view.status,
  nextStep: ({ props }) => props.view.nextStep,
  lockReason: ({ props }) => props.view.lockReason,
  unlocksAt: ({ props }) => props.view.unlocksAt,
  pickupDate: ({ props }) => props.trip.pickupDate,
  pickupTime: ({ props }) => props.trip.pickupTime.slice(0, 5),
  pickup: ({ props }) => ({
    address: props.trip.originAddress,
    lat: props.trip.origin?.lat ?? null,
    lng: props.trip.origin?.lng ?? null,
  }),
  dropoff: ({ props }) => ({
    address: props.trip.destinationAddress,
    lat: props.trip.destination?.lat ?? null,
    lng: props.trip.destination?.lng ?? null,
  }),
  passengerLabel: ({ props }) => props.trip.passengerName,
  passengerCount: ({ props }) => content(props).passengerCount,
  passengers: ({ props }) => content(props).passengers,
  hasPhones: ({ props }) => content(props).hasPhones,
  phonesUnlockAt: ({ props }) => content(props).phonesUnlockAt,
  contentFailed: ({ props }) => !props.trip.reservation.ok,
  nameSign: ({ nameSign }) => nameSign,
  signPath: ({ props, nameSign }) => (nameSign ? `/driver/sign/${props.trip.signToken}` : null),
  notes: ({ props }) => content(props).notes,
  airport: ({ props }) => content(props).airport,
  bookedMinutes: ({ props }) => content(props).bookedMinutes,
  vehicleLabel: ({ props }) => props.trip.vehicleLabel,
  vehicle: ({ props }) => props.trip.vehicle,
  driverName: ({ props }) => props.trip.driverName,
  flight: ({ props }) => props.trip.flight,
  distanceKm: ({ props }) => props.trip.distanceKm,
  landing: ({ props }) => props.trip.landing,
  freeWaitUntil: ({ props }) => props.trip.freeWaitUntil,
  stops: ({ props }) =>
    props.trip.stops.map((stop) => ({
      position: stop.position,
      address: stop.address,
      waitMinutes: props.trip.isPartner ? null : stop.waitMinutes,
      lat: stop.lat,
      lng: stop.lng,
      airport: stop.airport ?? null,
    })),
  hourly: ({ props }) => props.trip.hourly ?? null,
  tour: ({ props }) =>
    props.trip.tour
      ? {
          title: props.trip.tour.title,
          hoursText: props.trip.tour.hoursText,
          description: props.trip.tour.description ?? null,
        }
      : null,
  note: ({ props }) => props.initialNote,
  stopMarks: ({ props }) => props.initialStopMarks ?? [],
  tripChange: ({ props }) => props.partnerChange ?? null,
  positionSharing: ({ props }) => props.positionSharing === true,
  noShow: ({ props }) => props.noShow,
  cash: ({ props }) => props.cash ?? null,
  driverFee: ({ props }) => props.driverFee ?? null,
}

describe('an active trip (API-03)', () => {
  it.each([
    ['a site trip on board with stops, a mark, a landing and cash', SITE_ON_BOARD],
    ['a partner trip with a change', PARTNER],
    ['a day trip', TOUR],
    ['an hourly trip without coordinates, note or vehicle', HOURLY],
    ['a test trip waiting at the pickup', { booking: { status: 'on_location', is_test: true } } as TripSeed],
  ])('every field equals the web props for the same data: %s', async (_name, scenario) => {
    seedTrip(scenario)
    const sent = await activeTrip()
    const props = await webProps()
    const nameSign = props.trip.signToken ? ((await loadNameSignByToken(props.trip.signToken))?.text ?? null) : null
    const expected = Object.fromEntries(Object.entries(FIELDS).map(([name, read]) => [name, read({ props, nameSign })]))
    expect(sent).toEqual(expected)
  })

  it('passes distance and coordinates on as stored and money only as a label', async () => {
    seedTrip(SITE_ON_BOARD)
    const sent = await activeTrip()
    expect(sent.distanceKm).toBe(17.512345)
    expect(sent.pickup).toEqual({ address: 'Prague Airport', lat: 50.100812345678, lng: 14.263212345678 })
    expect(sent.stops[0]).toMatchObject({ lat: 50.087012345, lng: 14.421012345, waitMinutes: 15 })
    expect(sent.stops[1]).toMatchObject({ lat: null, lng: null, waitMinutes: 0, airport: 'VIE · OS 707' })
    expect(sent.cash).toEqual({ amountLabel: expect.any(String), state: 'due' })
    expect(typeof sent.driverFee).toBe('string')
    expect(sent.nameSign).toBe('Alice Smith')
    expect(sent.signPath).toMatch(/^\/driver\/sign\/[0-9a-f-]{36}$/)
    expect(sent.note).toBe('Gate B')
    expect(sent.stopMarks).toHaveLength(1)
    // none of the client's money or contact, and not the stop fees
    expect(JSON.stringify(sent)).not.toMatch(/9999|399|jan@example|"fee/)
  })

  it('60 minutes and one second before pickup the trip has no phones key', async () => {
    seedTrip()
    vi.setSystemTime(PICKUP_MS - 60 * 60 * 1000 - 1000)
    const sent = await activeTrip()
    expect(sent.passengers).toHaveLength(1)
    expect(sent.passengers[0]).not.toHaveProperty('phones')
    expect(sent.hasPhones).toBe(true)
    expect(sent.phonesUnlockAt).toBe('11:00')
    expect(JSON.stringify(sent)).not.toContain('+420123456789')
  })

  it('at exactly 60 minutes before pickup the numbers are there', async () => {
    seedTrip()
    vi.setSystemTime(PICKUP_MS - 60 * 60 * 1000)
    const sent = await activeTrip()
    expect(sent.passengers[0].phones).toEqual(['+420123456789'])
    expect(sent.phonesUnlockAt).toBeNull()
  })

  it.each([
    ['on', true],
    ['', false],
  ])('a partner trip follows the position switch "%s", carries the change and no order source', async (value, shared) => {
    vi.stubEnv('GNET_POSITION_SHARING', value)
    seedTrip(PARTNER)
    const sent = await activeTrip()
    expect(sent.positionSharing).toBe(shared)
    expect(sent.tripChange).toEqual({ labels: expect.any(Array), at: '2026-11-24T12:00:00Z' })
    expect(sent.tripChange?.labels.length).toBeGreaterThan(0)
    expect(sent.stops.map((stop) => stop.waitMinutes)).toEqual([null, null])
    expect(sent.passengers.map((p) => p.name)).toEqual(['Maria Lopez', 'Juan Lopez'])
    expect(sent.nameSign).toBe('LOPEZ')
    expect(JSON.stringify(await trip())).not.toMatch(/gnet|partner|office only/i)
  })

  it('says contentFailed when the passengers cannot be loaded, and keeps the rest of the trip', async () => {
    seedTrip()
    h.client = failingReads(db.client, (table, columns) => table === 'bookings' && columns.includes('client_phone'))
    const sent = await activeTrip()
    expect(sent).toMatchObject({
      contentFailed: true,
      passengers: [],
      notes: [],
      hasPhones: false,
      passengerLabel: 'Alice Smith',
      reference: 'PRG-20261125-ABC123',
      pickupTime: '12:00',
    })
    expect(JSON.stringify(sent)).not.toContain('+420123456789')
  })

  it('gives a demo driver no fee and no TEST mark, and position sharing with the switch off (O-5, O-6)', async () => {
    seedTrip({
      booking: { driver_id: DEMO, is_test: true, is_demo: true },
      assignment: { driver_id: DEMO },
    })
    const sent = await activeTrip(TRIP, DEMO)
    expect(sent).toMatchObject({ driverFee: null, isTest: false, positionSharing: true })
  })
})

describe('a trip that is not being driven (API-03)', () => {
  const closedOf = async () => {
    const raw = await trip()
    const parsed = tripResponseSchema.parse(raw)
    expect(parsed).toEqual(raw)
    expect(parsed.kind).toBe('closed')
    expect(parsed.trip).toBeUndefined()
    return parsed.closed
  }

  const CASH: Row = {
    payment_mode: 'cash_guarantee',
    payment_state: 'card_saved',
    payment_amount_minor: 8900,
    payment_currency: 'eur',
  }

  it('closed: completed with cash due carries the cash, so the app can still confirm it', async () => {
    seedTrip({ booking: { ...CASH, status: 'completed' } })
    const closed = await closedOf()
    expect(closed).toEqual({
      state: 'completed',
      reference: 'PRG-20261125-ABC123',
      dateLabel: expect.any(String),
      pickupTime: '12:00',
      pickup: 'Prague Airport',
      dropoff: 'Wenceslas Square',
      vehicleLabel: expect.any(String),
      feeLabel: driverFeeLabel(1850),
      isTest: false,
      cash: { amountLabel: expect.any(String), state: 'due' },
    })
  })

  it.each(['cancelled', 'no_show'])('closed: %s carries no fee and no cash', async (status) => {
    seedTrip({ booking: { ...CASH, status } })
    expect(await closedOf()).toMatchObject({ state: status, feeLabel: null, cash: null })
  })

  it('closed: a demo ride shows no fee and no TEST mark', async () => {
    seedTrip({
      booking: { driver_id: DEMO, status: 'completed', is_test: true, is_demo: true },
      assignment: { driver_id: DEMO },
    })
    const raw = await trip(TRIP, DEMO)
    expect(raw).toMatchObject({ closed: { state: 'completed', feeLabel: null, isTest: false, cash: null } })
  })

  it('offer: kind offer and nothing else', async () => {
    seedTrip({ assignment: { status: 'pending' } })
    expect(await trip()).toEqual({ kind: 'offer' })
  })

  it('unknown, malformed, foreign, superseded and declined ids get the identical 404', async () => {
    const newer = assignment(21, 20, { driver_id: OTHER, created_at: '2026-11-20T00:00:00.000Z' })
    const answers: string[] = []
    const ask = async (id: string, driverId = DRIVER) => {
      const res = await getTrip(request(`/api/driver/v1/trips/${id}`, driverId), {
        params: Promise.resolve({ assignmentId: id }),
      })
      expect(res.status).toBe(404)
      expectApiHeaders(res)
      answers.push(await res.text())
    }

    seedTrip()
    await ask('a0000000-0000-4000-8000-00000000ffff') // unknown
    await ask('not-an-id') // malformed
    await ask(TRIP, OTHER) // another driver's
    seedTrip({ tables: { driver_assignments: [...ASSIGNMENTS, tripAssignment(), newer] } })
    await ask(TRIP) // superseded
    seedTrip({ assignment: { status: 'declined' } })
    await ask(TRIP) // declined
    seedTrip({ booking: { driver_id: null } })
    await ask(TRIP) // taken off the driver: both reads disagree twice

    expect(new Set(answers)).toEqual(new Set([JSON.stringify({ error: 'not_available' })]))
  })

  it('a malformed id asks no table but the session', async () => {
    seedTrip()
    db.calls.length = 0
    await trip("x' or 1=1", DRIVER, 404)
    expect(db.calls.map((call) => call.table)).toEqual(['driver_sessions'])
  })

  it('a trip completed between the two reads gives the closed answer, not an error', async () => {
    seedTrip({ booking: { status: 'on_board' } })
    h.client = failingReads(db.client, (table, columns) => {
      // the trip view's own read: the driver's last step lands just before it
      if (table === 'driver_assignments' && columns.includes('trip_note')) {
        db.tables.bookings.find((row) => row.id === TRIP_BOOKING)!.status = 'completed'
      }
      return false
    })
    expect(await trip()).toMatchObject({ kind: 'closed', closed: { state: 'completed' } })
  })

  it('503 when the ownership read fails', async () => {
    seedTrip()
    h.client = failingReads(db.client, (table) => table === 'driver_assignments')
    expect(await trip(TRIP, DRIVER, 503)).toEqual({ error: 'unavailable' })
  })

  it('503 when the database stops answering after the ownership read', async () => {
    seedTrip()
    const ownership = ['id, driver_id, status, booking_id, trip_token', 'id, booking_id, created_at']
    h.client = failingReads(db.client, (table, columns) => table === 'driver_assignments' && !ownership.includes(columns))
    expect(await trip(TRIP, DRIVER, 503)).toEqual({ error: 'unavailable' })
  })
})

// == One failing read while the others work ============================================================================

describe('one failed read never makes a wrong answer about his own trip', () => {
  const COMPLETED_CASH: TripSeed = { booking: { ...SITE_ON_BOARD.booking, status: 'completed' } }
  const failing = (broken: (table: string, columns: string) => boolean, times = Infinity) => {
    let failures = 0
    h.client = failingReads(db.client, (table, columns) => broken(table, columns) && (failures += 1) <= times)
    return () => failures
  }
  const is = (table: string, part = '') => (t: string, columns: string) => t === table && columns.includes(part)

  const RESOLVER = is('driver_assignments', 'tour_title, is_test)')
  const TRIP_VIEW = is('driver_assignments', 'trip_note')

  it.each<[string, TripSeed, (table: string, columns: string) => boolean]>([
    ['the read inside the resolver', {}, RESOLVER],
    ['the trip itself', {}, TRIP_VIEW],
    ['the trip of a completed ride, whose cash would vanish', COMPLETED_CASH, TRIP_VIEW],
    ['the stops', SITE_ON_BOARD, is('booking_stops')],
    ['the stop marks', SITE_ON_BOARD, is('booking_stop_marks')],
    ['the change of a partner trip', PARTNER, is('gnet_partner_events')],
    ['the arrival, which unlocks the no-show request', { booking: { status: 'on_location' } }, is('booking_status_log')],
    ['the waiting times', {}, is('pricing_globals')],
    ['the name sign', {}, is('driver_assignments', 'name_sign_text')],
  ])('%s: 503, and the trip is back with the database', async (_name, scenario, broken) => {
    seedTrip(scenario)
    const good = await trip()
    const failures = failing(broken)
    expect(await trip(TRIP, DRIVER, 503)).toEqual({ error: 'unavailable' })
    // teeth: the case names a read that is really made
    expect(failures()).toBeGreaterThan(0)
    h.client = db.client
    expect(await trip()).toEqual(good)
  })

  it('the newest-assignment read of the resolver, after that of the ownership worked', async () => {
    seedTrip()
    let asked = 0
    h.client = failingReads(db.client, (_table, columns) => columns === 'id, booking_id, created_at' && (asked += 1) === 2)
    expect(await trip(TRIP, DRIVER, 503)).toEqual({ error: 'unavailable' })
    expect(asked).toBe(2)
  })

  it('a completed ride whose booking names no driver keeps its place in the history, without cash to confirm', async () => {
    seedTrip({ booking: { ...COMPLETED_CASH.booking, driver_id: null } })
    expect(await trip()).toMatchObject({ kind: 'closed', closed: { state: 'completed', cash: null } })
  })

  it('the web sheet still opens without the stops and marks it could not read', async () => {
    seedTrip(SITE_ON_BOARD)
    failing((table) => table === 'booking_stops' || table === 'booking_stop_marks')
    const props = await webProps()
    expect(props.trip.stops).toEqual([])
    expect(props).not.toHaveProperty('initialStopMarks')
  })
})

describe('findOwnedAssignment', () => {
  const find = (driverId: string, id: string, client: unknown = db.client) =>
    findOwnedAssignment(client as never, driverId, id)

  it("gives the driver his own newest assignment, whatever the booking's status", async () => {
    seedTrip({ booking: { status: 'completed' } })
    expect(await find(DRIVER, TRIP)).toEqual({
      kind: 'ok',
      owned: { assignmentId: TRIP, bookingId: TRIP_BOOKING, status: 'accepted', tripToken: TRIP_TOKEN },
    })
  })

  it('answers none for a malformed id (without a query), an unknown, a foreign and a superseded one', async () => {
    seedTrip()
    db.calls.length = 0
    expect(await find(DRIVER, 'nonsense')).toEqual({ kind: 'none' })
    expect(db.calls).toEqual([])
    expect(await find(DRIVER, 'a0000000-0000-4000-8000-00000000ffff')).toEqual({ kind: 'none' })
    expect(await find(OTHER, TRIP)).toEqual({ kind: 'none' })
    seedTrip({
      tables: {
        driver_assignments: [...ASSIGNMENTS, tripAssignment(), assignment(21, 20, { created_at: '2026-11-20T00:00:00.000Z' })],
      },
    })
    expect(await find(DRIVER, TRIP)).toEqual({ kind: 'none' })
  })

  it.each([
    ['the assignment read', 'id, driver_id, status, booking_id, trip_token'],
    ['the newest-assignment read', 'id, booking_id, created_at'],
  ])('answers error when %s fails', async (_name, failing) => {
    seedTrip()
    const client = failingReads(db.client, (_table, columns) => columns === failing)
    expect(await find(DRIVER, TRIP, client)).toEqual({ kind: 'error' })
  })
})

describe('nothing forbidden (API-03)', () => {
  it('the walker reports a planted key at depth three', () => {
    expect(forbiddenKeys({ trip: { stops: [{ position: 1, amountEur: 2 }] } })).toEqual(['trip.stops[0].amountEur'])
    expect(forbiddenKeys({ a: { b: { token: 'x' } } })).toEqual(['a.b.token'])
    expect(forbiddenKeys({ phone: '1', cash: { amountLabel: '1', state: 'due' }, feeLabel: null })).toEqual([])
  })

  it('dto.ts copies no view, props, trip or reservation whole', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../lib/driver-api/dto.ts'), 'utf8')
    expect(src).toContain('function toActiveTripDto')
    expect(src).not.toMatch(/\.\.\.\s*\(?\s*(props|trip|reservation|content|view|summary|offer|row|profile|stats)\b/)
  })
})
