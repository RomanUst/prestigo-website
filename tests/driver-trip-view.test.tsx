import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { ReactElement } from 'react'
import { createFakeReservationDb } from './helpers/fake-reservation-db'

// Phase 104, plan 104-04 (API-03, API-09): what the driver's trip screen is handed today, for every state of a trip.
// The record was written while the assembly still lived inside TripScreenForToken.tsx; moving it must not change it.
//
// The component is called as a function and its element is read, nothing is rendered. Each record holds the view that
// was chosen, its props, and the ordered list of reads, so a dropped gate or a changed order shows up. The clock is
// faked: the record does not depend on the day the test runs.

const h = vi.hoisted(() => ({
  db: null as unknown as { client: unknown },
  reads: [] as string[],
  getStartGate: vi.fn(),
  getNoShowView: vi.fn(),
  loadStopsSafe: vi.fn(),
  getNoShowThresholds: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.db.client }))
vi.mock('@/components/booking/RouteMap', () => ({ default: () => null }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
}))
vi.mock('@/lib/start-gate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/start-gate')>()),
  getStartGate: h.getStartGate,
}))
vi.mock('@/lib/no-show', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/no-show')>()),
  getNoShowView: h.getNoShowView,
}))
vi.mock('@/lib/booking-stops', () => ({ loadStopsSafe: h.loadStopsSafe }))
vi.mock('@/lib/no-show-wait', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/no-show-wait')>()),
  getNoShowThresholds: h.getNoShowThresholds,
}))

import TripScreenForToken from '@/app/(internal)/driver/trip/[token]/TripScreenForToken'
import InvalidTripLinkView from '@/app/(internal)/driver/trip/[token]/InvalidTripLinkView'
import TripCompleted from '@/app/(internal)/driver/trip/[token]/TripCompleted'
import TripScreen from '@/app/(internal)/driver/trip/[token]/TripScreen'
import { loadDriverTripView } from '@/lib/driver-trip-view'

const TOKEN = 'a0000004-0000-4000-8000-000000000004'
const UNKNOWN_TOKEN = 'a0000004-0000-4000-8000-00000000ffff'
const DRIVER = 'd0000000-0000-4000-8000-000000000001'
const OTHER_DRIVER = 'd0000000-0000-4000-8000-000000000009'
const BOOKING = 'b0000001-0000-4000-8000-000000000001'
const ASSIGNMENT = 'a0000008-0000-4000-8000-000000000008'

// Pickup 2026-09-01 10:00 in Prague (summer time) is 08:00 UTC.
const PICKUP_MS = Date.parse('2026-09-01T08:00:00Z')
const DEFAULT_NOW = PICKUP_MS - 3 * 60 * 60 * 1000
const minutesBeforePickup = (minutes: number) => PICKUP_MS - minutes * 60 * 1000

type Row = Record<string, unknown>

interface Scenario {
  token?: string
  nowMs?: number
  booking?: Row
  assignment?: Row
  stops?: Row[]
  gate?: { unlocksAtMs: number | null; open: boolean }
  noShow?: { noShowAvailableAt: string | null; noShowRequestedAt: string | null }
  passengers?: Row[]
  notes?: Row[]
  parts?: Row[]
  marks?: Row[]
  partnerEvents?: Row[]
  positionSwitch?: 'on' | ''
  contentFails?: boolean
}

const EXPECTED_VIEW = {
  trip: TripScreen,
  completed: TripCompleted,
  invalid: InvalidTripLinkView,
} as const

interface Case {
  name: string
  view: keyof typeof EXPECTED_VIEW
  scenario: Scenario
}

const PARTNER: Scenario = {
  booking: {
    booking_source: 'gnet',
    status: 'en_route',
    flight_number: 'OK 123',
    client_first_name: 'Partner',
    client_last_name: 'Lead',
  },
  passengers: [
    { booking_id: BOOKING, position: 1, first_name: 'Maria', middle_name: null, last_name: 'Lopez', phone: null, phones: ['+420111222333'] },
    { booking_id: BOOKING, position: 2, first_name: 'Juan', middle_name: null, last_name: 'Lopez', phone: '+420444555666', phones: null },
  ],
  notes: [
    { booking_id: BOOKING, scope: 'trip', stop_position: null, body: 'Two large cases', visible_to_driver: true },
    { booking_id: BOOKING, scope: 'name_sign', stop_position: null, body: 'LOPEZ', visible_to_driver: true },
    { booking_id: BOOKING, scope: 'affiliate', stop_position: null, body: 'OFFICE ONLY', visible_to_driver: true },
  ],
  parts: [{ booking_id: BOOKING, role: 'pickup', airport_iata: 'PRG', airline_code: 'OK', flight_number: '123' }],
  partnerEvents: [{ fields: ['pickup_time', 'stops'], created_at: '2026-08-31T12:00:00Z' }],
}

const TWO_STOPS: Row[] = [
  { position: 1, address: 'Old Town Square', waitMinutes: 15, lat: 50.087, lng: 14.421, feeEur: 20, parts: null },
  {
    position: 2,
    address: null,
    waitMinutes: 0,
    lat: null,
    lng: null,
    feeEur: 0,
    parts: { airportIata: 'VIE', airlineCode: 'OS', flightNumber: '707' },
  },
]

const CASH = {
  payment_mode: 'cash_guarantee',
  payment_state: 'card_saved',
  payment_amount_minor: 8900,
  payment_currency: 'eur',
}

const CASES: Case[] = [
  {
    name: 'assigned, start locked',
    view: 'trip',
    scenario: { gate: { unlocksAtMs: minutesBeforePickup(90), open: false } },
  },
  { name: 'assigned, start open', view: 'trip', scenario: {} },
  {
    name: 'on location with an open no-show request',
    view: 'trip',
    scenario: {
      nowMs: PICKUP_MS + 70 * 60 * 1000,
      booking: { status: 'on_location', no_show_requested_at: '2026-09-01T09:05:00Z' },
      noShow: { noShowAvailableAt: '2026-09-01T09:00:00.000Z', noShowRequestedAt: '2026-09-01T09:05:00Z' },
    },
  },
  {
    name: 'on board with two stops, one of them marked',
    view: 'trip',
    scenario: {
      nowMs: PICKUP_MS + 20 * 60 * 1000,
      booking: { status: 'on_board' },
      stops: TWO_STOPS,
      marks: [
        { booking_id: BOOKING, stop_position: 1, arrived_at: '2026-09-01T08:10:00Z', left_at: null, arrived_lat: 50.087, left_lat: null },
      ],
    },
  },
  {
    name: 'partner trip with an unseen change and position sharing on',
    view: 'trip',
    scenario: { ...PARTNER, positionSwitch: 'on' },
  },
  {
    name: 'partner trip with an unseen change and position sharing off',
    view: 'trip',
    scenario: { ...PARTNER, positionSwitch: '' },
  },
  {
    name: 'site trip while position sharing is on',
    view: 'trip',
    scenario: { booking: { status: 'en_route' }, positionSwitch: 'on' },
  },
  { name: 'cash due on an active trip', view: 'trip', scenario: { booking: CASH } },
  {
    name: 'day trip with a title',
    view: 'trip',
    scenario: {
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
    },
  },
  {
    name: 'hourly trip with booked minutes',
    view: 'trip',
    scenario: { booking: { trip_type: 'hourly', hours: 3, booked_minutes: 210 } },
  },
  { name: 'hourly trip with hours only', view: 'trip', scenario: { booking: { trip_type: 'hourly', hours: 3 } } },
  {
    name: 'airport pickup with a landing',
    view: 'trip',
    scenario: {
      booking: {
        flight_iata: 'LH1392',
        landing_date: '2026-09-01',
        landing_time: '09:30',
        pickup_offset_min: 30,
      },
    },
  },
  { name: 'test trip', view: 'trip', scenario: { booking: { is_test: true } } },
  {
    name: 'bare trip: no vehicle, driver name, coordinates, addresses or note',
    view: 'trip',
    scenario: {
      booking: {
        origin_address: null,
        destination_address: null,
        origin_lat: null,
        origin_lng: null,
        destination_lat: null,
        destination_lng: null,
        distance_km: null,
      },
      assignment: { sign_token: null, trip_note: null, vehicle_id: null, fleet_vehicles: null, drivers: { name: '  ' } },
    },
  },
  {
    name: 'vehicle row as a one-element array',
    view: 'trip',
    scenario: {
      assignment: { fleet_vehicles: [{ make: 'Mercedes-Benz', model: 'V-Class', color: ' ', plate: '2AB 3456' }] },
    },
  },
  { name: 'passenger content cannot be read', view: 'trip', scenario: { contentFails: true } },
  {
    name: '61 minutes before pickup',
    view: 'trip',
    scenario: { nowMs: minutesBeforePickup(61) },
  },
  {
    name: 'exactly 60 minutes before pickup',
    view: 'trip',
    scenario: { nowMs: minutesBeforePickup(60) },
  },
  { name: 'completed with cash due', view: 'completed', scenario: { booking: { ...CASH, status: 'completed' } } },
  {
    name: 'completed with cash settled',
    view: 'completed',
    scenario: { booking: { ...CASH, status: 'completed', payment_state: 'cash_settled' } },
  },
  { name: 'completed without cash', view: 'completed', scenario: { booking: { status: 'completed' } } },
  { name: 'cancelled for the current driver', view: 'invalid', scenario: { booking: { status: 'cancelled' } } },
  {
    name: 'cancelled for another driver',
    view: 'invalid',
    scenario: { booking: { status: 'cancelled', driver_id: OTHER_DRIVER } },
  },
  { name: 'no show', view: 'invalid', scenario: { booking: { status: 'no_show' } } },
  { name: 'reassigned', view: 'invalid', scenario: { booking: { driver_id: OTHER_DRIVER } } },
  { name: 'declined', view: 'invalid', scenario: { assignment: { status: 'declined' } } },
  { name: 'unknown token', view: 'invalid', scenario: { token: UNKNOWN_TOKEN } },
  { name: 'malformed token', view: 'invalid', scenario: { token: 'not-a-token' } },
]

const selects: string[] = []

function setUp(scenario: Scenario) {
  const booking: Row = {
    id: BOOKING,
    booking_reference: 'PRG-100',
    booking_source: null,
    pickup_utc: null,
    pickup_date: '2026-09-01',
    pickup_time: '10:00:00',
    origin_address: 'Prague Airport',
    destination_address: 'Wenceslas Square',
    origin_lat: 50.1008,
    origin_lng: 14.2632,
    destination_lat: 50.081,
    destination_lng: 14.428,
    client_first_name: 'Alice',
    client_last_name: 'Smith',
    flight_number: null,
    flight_iata: null,
    vehicle_class: 'business',
    distance_km: 17.5,
    completed_at: null,
    no_show_requested_at: null,
    status: 'assigned',
    driver_id: DRIVER,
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
    ...scenario.booking,
  }
  const assignment: Row = {
    id: ASSIGNMENT,
    driver_id: DRIVER,
    status: 'accepted',
    trip_note: 'Gate B',
    sign_token: 'e0000001-0000-4000-8000-000000000001',
    bookings: booking,
    drivers: { name: ' John Driver ' },
    vehicle_id: 'veh-1',
    fleet_vehicles: { make: 'Mercedes-Benz', model: 'E-Class', color: 'Black', plate: '1AB 2345' },
    ...scenario.assignment,
  }
  const reservationDb = createFakeReservationDb({
    bookings: scenario.contentFails
      ? { error: { message: 'down' } }
      : {
          rows: [{ passengers: 2, booked_minutes: null, client_phone: '+420123456789', special_requests: 'Child seat', ...booking }],
        },
    booking_passengers: { rows: scenario.passengers ?? [] },
    booking_notes: { rows: scenario.notes ?? [] },
    booking_location_parts: { rows: scenario.parts ?? [] },
    gnet_bookings: { rows: [{ booking_id: BOOKING, pickup_tz: null }] },
    booking_stop_marks: { rows: scenario.marks ?? [] },
  })
  // The partner change loader filters with `.is()`, which the shared fake does not have.
  const partnerEvents = {
    select: () => partnerEvents,
    eq: () => partnerEvents,
    is: async () => ({ data: scenario.partnerEvents ?? [], error: null }),
  }

  h.db = {
    client: {
      from: (table: string) => {
        h.reads.push(table)
        if (table === 'driver_assignments') {
          return {
            select: (cols: string) => {
              selects.push(cols)
              return {
                eq: (column: string, value: unknown) => ({
                  single: async () =>
                    column === 'trip_token' && value === TOKEN
                      ? { data: assignment, error: null }
                      : { data: null, error: { code: 'PGRST116' } },
                }),
              }
            },
          }
        }
        if (table === 'gnet_partner_events') return partnerEvents
        return reservationDb.client.from(table)
      },
    },
  }

  h.getStartGate.mockImplementation(async () => {
    h.reads.push('(start gate)')
    return scenario.gate ?? { unlocksAtMs: null, open: true }
  })
  h.getNoShowView.mockImplementation(async () => {
    h.reads.push('(no-show view)')
    return scenario.noShow ?? { noShowAvailableAt: null, noShowRequestedAt: null }
  })
  h.loadStopsSafe.mockImplementation(async () => {
    h.reads.push('(stops)')
    return scenario.stops ?? []
  })
  h.getNoShowThresholds.mockImplementation(async () => {
    h.reads.push('(waiting times)')
    return { airportMin: 60, cityMin: 15 }
  })

  vi.setSystemTime(scenario.nowMs ?? DEFAULT_NOW)
  vi.stubEnv('GNET_POSITION_SHARING', scenario.positionSwitch ?? '')
}

const CABINET = { backHref: '/driver/rides', showDriverFee: true }

async function open(scenario: Scenario, options: { backHref?: string; showDriverFee?: boolean } = {}) {
  setUp(scenario)
  h.reads.length = 0
  const element = (await TripScreenForToken({ token: scenario.token ?? TOKEN, ...options })) as ReactElement<Row>
  const component = [InvalidTripLinkView, TripCompleted, TripScreen].find((c) => c === element.type)
  return { type: element.type, record: { component: component?.name, props: element.props, reads: [...h.reads] } }
}

beforeEach(() => {
  selects.length = 0
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('the token page: what the screen receives', () => {
  it.each(CASES)('$name', async ({ view, scenario }) => {
    const { type, record } = await open(scenario)
    expect(type).toBe(EXPECTED_VIEW[view])
    expect(record).toMatchSnapshot()
  })
})

describe('the cabinet: what the screen receives', () => {
  it.each(CASES.filter((c) => c.view === 'trip'))('$name', async ({ scenario }) => {
    const page = await open(scenario)
    const cabinet = await open(scenario, CABINET)
    expect(cabinet.type).toBe(TripScreen)
    // The cabinet differs from the token page by two props only: the same reads, the same data.
    const { backHref, driverFee, ...shared } = cabinet.record.props
    expect(shared).toStrictEqual(page.record.props)
    expect(cabinet.record.reads).toStrictEqual(page.record.reads)
    expect({ backHref, driverFee }).toMatchSnapshot()
  })

  it.each(CASES.filter((c) => c.view !== 'trip'))('$name', async ({ view, scenario }) => {
    const { type, record } = await open(scenario, CABINET)
    expect(type).toBe(EXPECTED_VIEW[view])
    expect(record).toMatchSnapshot()
  })
})

describe('gates', () => {
  it('a partner trip carries its unseen change, a site trip never reads one', async () => {
    const partner = await open(CASES.find((c) => c.name.endsWith('position sharing on'))!.scenario)
    expect(partner.record.props.partnerChange).toEqual({ labels: ['Pickup time', 'Stops'], at: '2026-08-31T12:00:00Z' })
    const site = await open({ partnerEvents: PARTNER.partnerEvents })
    expect(site.record.props).not.toHaveProperty('partnerChange')
    expect(site.record.reads).not.toContain('gnet_partner_events')
  })

  const DEAD = CASES.filter((c) => c.view === 'invalid' && c.name !== 'malformed token')
  const scenarioOf = (name: string) => CASES.find((c) => c.name === name)!.scenario

  it.each(DEAD)('a dead link reads the assignment only: $name', async ({ scenario }) => {
    for (const options of [{}, CABINET]) {
      const { record } = await open(scenario, options)
      expect(record.reads).toEqual(['driver_assignments'])
    }
  })

  it('a malformed token asks no table', async () => {
    for (const options of [{}, CABINET]) {
      const { record } = await open(scenarioOf('malformed token'), options)
      expect(record.reads).toEqual([])
    }
  })

  it('a completed trip reads the assignment only', async () => {
    for (const c of CASES.filter((entry) => entry.view === 'completed')) {
      const { record } = await open(c.scenario)
      expect(record.reads).toEqual(['driver_assignments'])
    }
  })

  it('the phones key does not exist 61 minutes before pickup and does at 60', async () => {
    const passengers = async (name: string) => {
      const { record } = await open(scenarioOf(name))
      const trip = record.props.trip as { reservation: { ok: true; passengers: Row[] } }
      return trip.reservation.passengers
    }
    const early = await passengers('61 minutes before pickup')
    expect(early).toHaveLength(1)
    expect(Object.keys(early[0])).not.toContain('phones')
    expect((await passengers('exactly 60 minutes before pickup'))[0].phones).toEqual(['+420123456789'])
  })

  it('the columns asked: the token page never asks for the fee, the cabinet adds that one column', async () => {
    await open({})
    await open({}, CABINET)
    expect(selects).toHaveLength(2)
    expect(selects[0]).not.toContain('driver_price_czk')
    expect(selects[1].replace(', driver_price_czk', '')).toBe(selects[0])
    expect(selects).toMatchSnapshot()
  })

  it('what the helpers are asked for an active trip', async () => {
    await open({ booking: { status: 'on_location' }, stops: TWO_STOPS })
    expect({
      startGate: h.getStartGate.mock.calls,
      noShow: h.getNoShowView.mock.calls.map(([input]) => ({ booking: input.booking, nowMs: input.nowMs })),
      stops: h.loadStopsSafe.mock.calls,
    }).toMatchSnapshot()

    vi.clearAllMocks()
    await open({})
    expect(h.getStartGate.mock.calls).toMatchSnapshot()
  })
})

// The same loader as the driver API will call it: data only, no element.
describe('loadDriverTripView, called directly', () => {
  async function load(scenario: Scenario, options?: { showDriverFee?: boolean }) {
    setUp(scenario)
    h.reads.length = 0
    return loadDriverTripView(scenario.token ?? TOKEN, options)
  }

  it('a malformed token is invalid and asks no table', async () => {
    expect(await load({ token: 'not-a-token' })).toStrictEqual({ kind: 'invalid' })
    expect(h.reads).toEqual([])
  })

  it('an unknown token and another driver\'s trip are invalid', async () => {
    expect(await load({ token: UNKNOWN_TOKEN })).toStrictEqual({ kind: 'invalid' })
    expect(await load({ booking: { driver_id: OTHER_DRIVER } })).toStrictEqual({ kind: 'invalid' })
    expect(h.reads).toEqual(['driver_assignments'])
  })

  it('a cancelled trip of the current driver gives the reference only', async () => {
    expect(await load({ booking: { status: 'cancelled' } })).toStrictEqual({ kind: 'cancelled', bookingReference: 'PRG-100' })
    expect(h.reads).toEqual(['driver_assignments'])
  })

  it('a completed trip gives the cash label or null', async () => {
    expect(await load({ booking: { ...CASH, status: 'completed' } })).toStrictEqual({
      kind: 'completed',
      token: TOKEN,
      cash: { amountLabel: '\u20ac89', state: 'due' },
    })
    expect(await load({ booking: { status: 'completed' } })).toStrictEqual({ kind: 'completed', token: TOKEN, cash: null })
  })

  it('an active trip gives the props of the screen without the token and the Back target', async () => {
    const view = await load({})
    const { record } = await open({})
    const { token, ...props } = record.props
    expect(view).toStrictEqual({ kind: 'active', token, props })
  })

  it('the fee is there only when asked for', async () => {
    const without = await load({})
    const withFee = await load({}, { showDriverFee: true })
    expect(without.kind === 'active' && 'driverFee' in without.props).toBe(false)
    expect(withFee.kind === 'active' && withFee.props.driverFee).toMatch(/^1\s850\sK\u010d$/)
  })
})
