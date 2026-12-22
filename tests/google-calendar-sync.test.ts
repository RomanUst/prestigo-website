import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { generateKeyPairSync } from 'crypto'

// ── vi.hoisted stubs ─────────────────────────────────────────────────────────

const { mockMaybeSingle, mockSelect, mockLoadStopsSafe, mockLoadReservationContentSafe } = vi.hoisted(() => ({
  mockMaybeSingle: vi.fn(),
  mockSelect: vi.fn(),
  mockLoadStopsSafe: vi.fn(),
  mockLoadReservationContentSafe: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: vi.fn(() => ({
    from: () => ({
      select: (cols: string) => {
        mockSelect(cols)
        return { eq: () => ({ maybeSingle: mockMaybeSingle }) }
      },
    }),
  })),
}))

// Phase 91-14: the stops of a booking come through one loader.
vi.mock('@/lib/booking-stops', () => ({ loadStopsSafe: mockLoadStopsSafe }))

// Phase 96-13: the office reservation content of a GNet booking comes through one safe loader.
vi.mock('@/lib/reservation-content', () => ({ loadReservationContentSafe: mockLoadReservationContentSafe }))

import {
  buildCalendarEvent,
  calendarEventId,
  estimateDurationMinutes,
  syncBookingToCalendar,
  type CalendarBooking,
} from '@/lib/google-calendar'
import type { OfficeReservationContent } from '@/lib/reservation-content'
import { POST } from '@/app/api/webhooks/booking-calendar/route'

// ── Fixtures ─────────────────────────────────────────────────────────────────

const BOOKING_ID = '0b7c6a52-1f7e-4d0e-9a51-3c2d1e0f9a88'

const BOOKING: CalendarBooking & { driver_assignments: unknown[] } = {
  id: BOOKING_ID,
  booking_reference: 'PRG-123',
  status: 'confirmed',
  trip_type: 'transfer',
  leg: null,
  pickup_utc: '2026-10-05T08:00:00.000Z',
  hours: null,
  distance_km: 20,
  origin_address: 'Václav Havel Airport Prague',
  destination_address: 'Hotel Paris Prague',
  vehicle_class: 'business',
  passengers: 2,
  luggage: 2,
  client_first_name: 'Anna',
  client_last_name: 'Novak',
  client_phone: '+420123456789',
  client_email: 'anna@example.com',
  flight_number: 'OK123',
  terminal: '1',
  special_requests: null,
  operator_notes: null,
  extra_child_seat: false,
  extra_meet_greet: true,
  driver_assignments: [],
}

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()

type FetchCall = { url: string; method: string; body?: string }
let calls: FetchCall[]
let responder: (call: FetchCall) => Response

beforeEach(() => {
  calls = []
  vi.stubEnv('GOOGLE_CALENDAR_ID', 'ops@group.calendar.google.com')
  vi.stubEnv('GOOGLE_CALENDAR_SA_EMAIL', 'sync@proj.iam.gserviceaccount.com')
  vi.stubEnv('GOOGLE_CALENDAR_SA_KEY', PEM.replace(/\n/g, '\\n'))
  // Phase 100-08: the optional test calendar is off unless a case sets it.
  vi.stubEnv('GOOGLE_CALENDAR_TEST_ID', '')
  vi.stubEnv('GCAL_SYNC_SECRET', 'test-secret')
  mockMaybeSingle.mockReset()
  mockSelect.mockReset()
  mockLoadStopsSafe.mockReset()
  mockLoadStopsSafe.mockResolvedValue([])
  mockLoadReservationContentSafe.mockReset()
  mockLoadReservationContentSafe.mockResolvedValue(null)
  responder = () => new Response('{}', { status: 200 })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const call = { url, method: init?.method ?? 'GET', body: init?.body?.toString() }
    calls.push(call)
    if (url.includes('oauth2.googleapis.com')) {
      return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }), { status: 200 })
    }
    return responder(call)
  }))
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const apiCalls = () => calls.filter((c) => !c.url.includes('oauth2'))

// ── Pure helpers ─────────────────────────────────────────────────────────────

describe('calendar event helpers', () => {
  it('derives a valid base32hex event id from the booking uuid', () => {
    const id = calendarEventId(BOOKING_ID)
    expect(id).toMatch(/^[0-9a-v]{5,1024}$/)
    expect(id).toBe(calendarEventId(BOOKING_ID))
  })

  it('estimates duration: hourly uses hours, transfers min 1h', () => {
    expect(estimateDurationMinutes({ hours: 3, distance_km: null })).toBe(180)
    expect(estimateDurationMinutes({ hours: null, distance_km: 20 })).toBe(60)
    expect(estimateDurationMinutes({ hours: null, distance_km: 350 })).toBe(315)
    expect(estimateDurationMinutes({ hours: null, distance_km: null })).toBe(60)
  })

  it('builds an event with route, client and flight details', () => {
    const ev = buildCalendarEvent({ ...BOOKING, driver_name: 'Petr (accepted)' })
    expect(ev.summary).toBe('Prestigo: PRG-123 · Anna Novak · Business')
    expect(ev.start.dateTime).toBe('2026-10-05T08:00:00.000Z')
    expect(ev.end.dateTime).toBe('2026-10-05T09:00:00.000Z')
    expect(ev.location).toBe('Václav Havel Airport Prague')
    expect(ev.description).toContain('Route: Václav Havel Airport Prague → Hotel Paris Prague')
    expect(ev.description).toContain('Flight: OK123 (T1)')
    expect(ev.description).toContain('Extras: Meet & greet')
    expect(ev.description).toContain('Driver: Petr (accepted)')
    expect(ev.description).not.toContain('null')
    expect(ev.colorId).toBeUndefined()
  })

  it('adds the landing and every stop with its wait to the description (STOP-04, STOP-05)', () => {
    const ev = buildCalendarEvent({
      ...BOOKING,
      landing: { date: '2026-10-05', time: '14:00', offsetMin: 30 },
      stops: [
        { position: 1, address: 'Karlovy Vary', waitMinutes: 45 },
        { position: 2, address: 'Plzen', waitMinutes: 0 },
      ],
    })
    expect(ev.description).toContain('Landing 14:00 (pickup +30 min)')
    expect(ev.description).toContain('Stop 1: Karlovy Vary (wait 45 min)')
    expect(ev.description).toContain('Stop 2: Plzen')
    expect(ev.description).not.toContain('Stop 2: Plzen (wait')
  })

  it('leaves the description unchanged without a landing and stops', () => {
    const plain = buildCalendarEvent({ ...BOOKING })
    expect(buildCalendarEvent({ ...BOOKING, landing: null, stops: [] }).description).toBe(plain.description)
    expect(plain.description).not.toContain('Landing')
    expect(plain.description).not.toContain('Stop 1')
  })

  it('prefixes GNet bookings with GNet', () => {
    expect(buildCalendarEvent({ ...BOOKING, booking_source: 'gnet' }).summary).toMatch(/^GNet: PRG-123/)
  })

  it('greys out completed trips', () => {
    expect(buildCalendarEvent({ ...BOOKING, status: 'completed' }).colorId).toBe('8')
  })

  it('greys out no_show trips too (A5)', () => {
    expect(buildCalendarEvent({ ...BOOKING, status: 'no_show' }).colorId).toBe('8')
    expect(buildCalendarEvent({ ...BOOKING, status: 'on_board' }).colorId).toBeUndefined()
  })
})

// ── Sync ─────────────────────────────────────────────────────────────────────

describe('syncBookingToCalendar', () => {
  it('skips when not configured', async () => {
    vi.stubEnv('GOOGLE_CALENDAR_SA_KEY', '')
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'skipped', reason: 'not_configured' })
    expect(calls).toHaveLength(0)
  })

  it.each(['on_board', 'no_show'])('keeps the calendar event for a %s booking (A5)', async (status) => {
    mockMaybeSingle.mockResolvedValue({ data: { ...BOOKING, status }, error: null })
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'upserted' })
  })

  it('updates the event in place for an accepted booking', async () => {
    mockMaybeSingle.mockResolvedValue({ data: BOOKING, error: null })
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'upserted' })
    const [put] = apiCalls()
    expect(put.method).toBe('PUT')
    expect(put.url).toContain(`/events/${calendarEventId(BOOKING_ID)}`)
  })

  it('inserts with the deterministic id when the event does not exist yet', async () => {
    mockMaybeSingle.mockResolvedValue({ data: BOOKING, error: null })
    responder = (c) => new Response('{}', { status: c.method === 'PUT' ? 404 : 200 })
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'upserted' })
    const insert = apiCalls()[1]
    expect(insert.method).toBe('POST')
    expect(JSON.parse(insert.body!).id).toBe(calendarEventId(BOOKING_ID))
  })

  it('shows a pending driver as awaiting acceptance', async () => {
    mockMaybeSingle.mockResolvedValue({
      data: { ...BOOKING, status: 'assigned', driver_assignments: [{ status: 'pending', drivers: { name: 'Petr' } }] },
      error: null,
    })
    await syncBookingToCalendar(BOOKING_ID)
    expect(JSON.parse(apiCalls()[0].body!).description).toContain('Driver: Petr (awaiting acceptance)')
  })

  // ── Phase 98 plan 98-14: the Car line (D-02, D-07, UI-SPEC S14) ──────────────────────────────────────────────
  const FLEET_CAR = { make: 'Mercedes-Benz', model: 'E-Class', color: 'Black', plate: '1AB 2345' }
  const withAssignments = (assignments: unknown[], driverId: string | null = 'drv-1') => ({
    ...BOOKING,
    status: 'assigned',
    driver_id: driverId,
    driver_assignments: assignments,
  })
  const asg = (over: Record<string, unknown> = {}) => ({
    id: 'asg-1',
    status: 'accepted',
    driver_id: 'drv-1',
    created_at: '2026-10-04T08:00:00Z',
    released_at: null,
    drivers: { name: 'Petr', email: 'petr@example.com' },
    fleet_vehicles: FLEET_CAR,
    ...over,
  })

  it('reads the embedded fleet assignment and no free-text vehicle column', async () => {
    mockMaybeSingle.mockResolvedValue({ data: BOOKING, error: null })
    await syncBookingToCalendar(BOOKING_ID)
    const cols = mockSelect.mock.calls[0][0] as string
    expect(cols).toContain('fleet_vehicles(make, model, color, plate)')
    expect(cols).toContain('driver_id')
    expect(cols).not.toContain('vehicle_info')
  })

  it('writes "Car: ..." right after the Vehicle line when the current assignment has a vehicle', async () => {
    mockMaybeSingle.mockResolvedValue({ data: withAssignments([asg()]), error: null })
    await syncBookingToCalendar(BOOKING_ID)
    const description = JSON.parse(apiCalls()[0].body!).description as string
    const lines = description.split('\n')
    const at = lines.findIndex((l) => l.startsWith('Vehicle:'))
    expect(lines[at + 1]).toBe('Car: Mercedes-Benz E-Class, Black, 1AB 2345')
    expect(description).toContain('Driver: Petr (accepted)')
  })

  it('shows the car of a pending current assignment too, and reads a one-element array embed', async () => {
    mockMaybeSingle.mockResolvedValue({ data: withAssignments([asg({ status: 'pending', fleet_vehicles: [FLEET_CAR] })]), error: null })
    await syncBookingToCalendar(BOOKING_ID)
    const description = JSON.parse(apiCalls()[0].body!).description as string
    expect(description).toContain('Car: Mercedes-Benz E-Class, Black, 1AB 2345')
    expect(description).toContain('Driver: Petr (awaiting acceptance)')
  })

  it('writes no Car line without a vehicle, without a driver, or when the vehicle belongs to a replaced driver', async () => {
    for (const data of [
      withAssignments([asg({ fleet_vehicles: null })]),
      withAssignments([], null),
      withAssignments([asg({ driver_id: 'drv-old', released_at: '2026-10-04T09:00:00Z' })], 'drv-2'),
    ]) {
      mockMaybeSingle.mockResolvedValue({ data, error: null })
      calls.length = 0
      await syncBookingToCalendar(BOOKING_ID)
      const description = JSON.parse(apiCalls()[0].body!).description as string
      expect(description).not.toContain('Car:')
    }
  })

  // ── Phase 98 plan 98-21 (WR-04): the driver line and the Car line come from the one current assignment ──────────
  const CAR_S = { make: 'Mercedes-Benz', model: 'S-Class', color: 'Black', plate: '3EF 4567' }
  const rowA = (over: Record<string, unknown> = {}) =>
    asg({ id: 'asg-a', driver_id: 'drv-1', status: 'accepted', created_at: '2026-10-04T08:00:00Z', drivers: { name: 'Petr', email: 'p@example.com' }, fleet_vehicles: FLEET_CAR, ...over })
  const rowB = (over: Record<string, unknown> = {}) =>
    asg({ id: 'asg-b', driver_id: 'drv-2', status: 'pending', created_at: '2026-10-04T09:00:00Z', drivers: { name: 'Boris', email: 'b@example.com' }, fleet_vehicles: CAR_S, ...over })

  it('after a driver change names the new driver with the new driver car, never the old driver', async () => {
    mockMaybeSingle.mockResolvedValue({ data: withAssignments([rowA(), rowB()], 'drv-2'), error: null })
    await syncBookingToCalendar(BOOKING_ID)
    const description = JSON.parse(apiCalls()[0].body!).description as string
    expect(description).toContain('Driver: Boris (awaiting acceptance)')
    expect(description).toContain('Car: Mercedes-Benz S-Class, Black, 3EF 4567')
    expect(description).not.toContain('Petr')
    expect(description).not.toContain('E-Class')
  })

  it('after a driver change with the new driver accepted reads "Boris (accepted)" with his car', async () => {
    mockMaybeSingle.mockResolvedValue({ data: withAssignments([rowA(), rowB({ status: 'accepted' })], 'drv-2'), error: null })
    await syncBookingToCalendar(BOOKING_ID)
    const description = JSON.parse(apiCalls()[0].body!).description as string
    expect(description).toContain('Driver: Boris (accepted)')
    expect(description).toContain('Car: Mercedes-Benz S-Class, Black, 3EF 4567')
    expect(description).not.toContain('Petr')
  })

  it('after a switch-off (newest row declined and released, no booking driver) reads "Driver: not assigned" and has no Car line', async () => {
    mockMaybeSingle.mockResolvedValue({
      data: {
        ...withAssignments(
          [rowA(), rowB({ status: 'declined', released_at: '2026-10-04T10:00:00Z' })],
          null,
        ),
        status: 'confirmed',
      },
      error: null,
    })
    await syncBookingToCalendar(BOOKING_ID)
    const description = JSON.parse(apiCalls()[0].body!).description as string
    expect(description).toContain('Driver: not assigned')
    expect(description).not.toContain('Car:')
    expect(description).not.toContain('Petr')
  })

  it('a declined current driver reads "Driver: not assigned" and has no Car line', async () => {
    mockMaybeSingle.mockResolvedValue({ data: withAssignments([rowB({ status: 'declined' })], 'drv-2'), error: null })
    await syncBookingToCalendar(BOOKING_ID)
    const description = JSON.parse(apiCalls()[0].body!).description as string
    expect(description).toContain('Driver: not assigned')
    expect(description).not.toContain('Boris')
    expect(description).not.toContain('Car:')
  })

  it('a booking without bookings.driver_id whose only row is live still shows that driver and car (assigned while pending)', async () => {
    mockMaybeSingle.mockResolvedValue({ data: withAssignments([rowB()], null), error: null })
    await syncBookingToCalendar(BOOKING_ID)
    const description = JSON.parse(apiCalls()[0].body!).description as string
    expect(description).toContain('Driver: Boris (awaiting acceptance)')
    expect(description).toContain('Car: Mercedes-Benz S-Class, Black, 3EF 4567')
  })

  it('buildCalendarEvent escapes markup in the car label and omits the line without one', () => {
    const withCar = buildCalendarEvent({ ...BOOKING, car_label: 'Audi <b>A8</b>, Grey, 2AB 3456' })
    expect(withCar.description).toContain('Car: Audi &lt;b&gt;A8&lt;/b&gt;, Grey, 2AB 3456')
    expect(buildCalendarEvent(BOOKING).description).not.toContain('Car:')
  })

  it('selects the landing columns and puts the landing and the stops into the event (STOP-04, STOP-05)', async () => {
    mockMaybeSingle.mockResolvedValue({
      data: { ...BOOKING, landing_date: '2026-10-05', landing_time: '09:30', pickup_offset_min: 30 },
      error: null,
    })
    mockLoadStopsSafe.mockResolvedValue([
      { position: 1, address: 'Karlovy Vary', lat: 50.2, lng: 12.8, waitMinutes: 45, freeMinutes: 15, blocks: 2, feePerBlockEur: 12, feeEur: 24 },
    ])
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'upserted' })
    const cols = mockSelect.mock.calls[0][0] as string
    expect(cols).toContain('landing_date')
    expect(cols).toContain('landing_time')
    expect(cols).toContain('pickup_offset_min')
    expect(mockLoadStopsSafe).toHaveBeenCalledWith(BOOKING_ID)
    const description = JSON.parse(apiCalls()[0].body!).description as string
    expect(description).toContain('Landing 09:30 (pickup +30 min)')
    expect(description).toContain('Stop 1: Karlovy Vary (wait 45 min)')
  })

  it('a booking without a landing and stops syncs a description without those lines', async () => {
    mockMaybeSingle.mockResolvedValue({ data: BOOKING, error: null })
    await syncBookingToCalendar(BOOKING_ID)
    const description = JSON.parse(apiCalls()[0].body!).description as string
    expect(description).not.toContain('Landing')
    expect(description).not.toContain('Stop 1')
  })

  it('a stops read that fails still syncs the event', async () => {
    mockMaybeSingle.mockResolvedValue({ data: BOOKING, error: null })
    mockLoadStopsSafe.mockRejectedValue(new Error('boom'))
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'upserted' })
    expect(apiCalls()[0].method).toBe('PUT')
  })

  it('does not read the stops for an event that is deleted', async () => {
    mockMaybeSingle.mockResolvedValue({ data: { ...BOOKING, status: 'cancelled' }, error: null })
    await syncBookingToCalendar(BOOKING_ID)
    expect(mockLoadStopsSafe).not.toHaveBeenCalled()
  })

  it.each(['cancelled', 'pending', 'unpaid'])('deletes the event when status is %s', async (status) => {
    mockMaybeSingle.mockResolvedValue({ data: { ...BOOKING, status }, error: null })
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'deleted' })
    expect(apiCalls()[0].method).toBe('DELETE')
  })

  it('treats an already-missing event as a no-op on delete', async () => {
    mockMaybeSingle.mockResolvedValue({ data: { ...BOOKING, status: 'cancelled' }, error: null })
    responder = () => new Response('', { status: 410 })
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'skipped', reason: 'no_event' })
  })

  it('throws on Google API errors', async () => {
    mockMaybeSingle.mockResolvedValue({ data: BOOKING, error: null })
    responder = () => new Response('', { status: 403 })
    await expect(syncBookingToCalendar(BOOKING_ID)).rejects.toThrow('403')
  })
})

// ── Phase 100-08: test reservations (D-07) ──────────────────────────────────

const eventsUrlOf = (calendarId: string) =>
  `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`
const OFFICE_EVENT_URL = `${eventsUrlOf('ops@group.calendar.google.com')}/${calendarEventId(BOOKING_ID)}`
const requests = () => apiCalls().map((c) => [c.method, c.url])

describe('a test reservation and the office calendar (100-08)', () => {
  it('selects is_test in the booking read', async () => {
    mockMaybeSingle.mockResolvedValue({ data: BOOKING, error: null })
    await syncBookingToCalendar(BOOKING_ID)
    expect(mockSelect.mock.calls[0][0]).toMatch(/\bis_test\b/)
  })

  it('only deletes the office event of an active test booking, and never writes one', async () => {
    mockMaybeSingle.mockResolvedValue({ data: { ...BOOKING, is_test: true }, error: null })
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'deleted', reason: 'test_booking' })
    expect(requests()).toEqual([['DELETE', OFFICE_EVENT_URL]])
    expect(mockLoadStopsSafe).not.toHaveBeenCalled()
  })

  it.each([404, 410])('counts a %s answer to that delete as done', async (status) => {
    mockMaybeSingle.mockResolvedValue({ data: { ...BOOKING, is_test: true }, error: null })
    responder = () => new Response('', { status })
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'skipped', reason: 'test_booking' })
    expect(requests()).toEqual([['DELETE', OFFICE_EVENT_URL]])
  })

  it('reports a failed delete of a test booking event', async () => {
    mockMaybeSingle.mockResolvedValue({ data: { ...BOOKING, is_test: true }, error: null })
    responder = () => new Response('', { status: 403 })
    await expect(syncBookingToCalendar(BOOKING_ID)).rejects.toThrow('Calendar delete failed: 403')
    expect(requests()).toEqual([['DELETE', OFFICE_EVENT_URL]])
  })

  it.each([
    ['is_test false', { ...BOOKING, is_test: false }],
    ['no is_test field', { ...BOOKING }],
    ['is_test null', { ...BOOKING, is_test: null }],
  ])('writes a booking with %s to the office calendar as before', async (_label, data) => {
    mockMaybeSingle.mockResolvedValue({ data, error: null })
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'upserted' })
    expect(requests()).toEqual([['PUT', OFFICE_EVENT_URL]])
    expect(JSON.parse(apiCalls()[0].body!)).toEqual(
      JSON.parse(JSON.stringify(buildCalendarEvent({ ...BOOKING, stops: [], landing: null }))),
    )
  })
})

const TEST_CALENDAR_ID = 'robot@group.calendar.google.com'
const TEST_EVENTS_URL = eventsUrlOf(TEST_CALENDAR_ID)
const TEST_EVENT_URL = `${TEST_EVENTS_URL}/${calendarEventId(BOOKING_ID)}`
const testRow = (over: Record<string, unknown> = {}) => ({ data: { ...BOOKING, is_test: true, ...over }, error: null })

describe('the optional test calendar (100-08)', () => {
  beforeEach(() => {
    vi.stubEnv('GOOGLE_CALENDAR_TEST_ID', TEST_CALENDAR_ID)
  })

  it('removes an active test booking from the office calendar, then writes the same event to the test calendar', async () => {
    mockMaybeSingle.mockResolvedValue(testRow())
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'upserted', reason: 'test_calendar' })
    expect(requests()).toEqual([
      ['DELETE', OFFICE_EVENT_URL],
      ['PUT', TEST_EVENT_URL],
    ])
    expect(JSON.parse(apiCalls()[1].body!)).toEqual(
      JSON.parse(JSON.stringify(buildCalendarEvent({ ...BOOKING, stops: [], landing: null }))),
    )
  })

  it('inserts into the test calendar with the same event id when the event is not there yet', async () => {
    mockMaybeSingle.mockResolvedValue(testRow())
    responder = (c) => new Response('{}', { status: c.method === 'PUT' ? 404 : 200 })
    await syncBookingToCalendar(BOOKING_ID)
    expect(requests()[2]).toEqual(['POST', TEST_EVENTS_URL])
    expect(JSON.parse(apiCalls()[2].body!).id).toBe(calendarEventId(BOOKING_ID))
  })

  it('removes a test booking that is not active from both calendars', async () => {
    mockMaybeSingle.mockResolvedValue(testRow({ status: 'cancelled' }))
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'deleted', reason: 'test_booking' })
    expect(requests()).toEqual([
      ['DELETE', OFFICE_EVENT_URL],
      ['DELETE', TEST_EVENT_URL],
    ])
  })

  it('removes a missing booking row from both calendars', async () => {
    mockMaybeSingle.mockResolvedValue({ data: null, error: null })
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'deleted' })
    expect(requests()).toEqual([
      ['DELETE', OFFICE_EVENT_URL],
      ['DELETE', TEST_EVENT_URL],
    ])
  })

  it('reports a missing row with no event anywhere as nothing to delete', async () => {
    mockMaybeSingle.mockResolvedValue({ data: null, error: null })
    responder = () => new Response('', { status: 404 })
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'skipped', reason: 'no_event' })
  })

  it('removes a missing row from the office calendar only without the setting', async () => {
    vi.stubEnv('GOOGLE_CALENDAR_TEST_ID', '')
    mockMaybeSingle.mockResolvedValue({ data: null, error: null })
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'deleted' })
    expect(requests()).toEqual([['DELETE', OFFICE_EVENT_URL]])
  })

  it.each([
    ['confirmed', 'PUT'],
    ['cancelled', 'DELETE'],
  ])('sends nothing to the test calendar for a %s booking that is not test', async (status, method) => {
    mockMaybeSingle.mockResolvedValue({ data: { ...BOOKING, status, is_test: false }, error: null })
    await syncBookingToCalendar(BOOKING_ID)
    expect(requests()).toEqual([[method, OFFICE_EVENT_URL]])
  })

  it.each([
    ['empty', ''],
    ['blank', '  \n '],
    // The office calendar named as the test calendar would put robot bookings into it.
    ['the office calendar itself', ' OPS@group.calendar.google.com\n'],
  ])('treats a setting that is %s as absent', async (_label, value) => {
    vi.stubEnv('GOOGLE_CALENDAR_TEST_ID', value)
    mockMaybeSingle.mockResolvedValue(testRow())
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'deleted', reason: 'test_booking' })
    expect(requests()).toEqual([['DELETE', OFFICE_EVENT_URL]])
  })

  it.each([
    ['update', 'confirmed', 'PUT'],
    ['insert', 'confirmed', 'POST'],
    ['delete', 'cancelled', 'DELETE'],
  ])('throws on a failed test calendar %s and writes nothing to the office calendar', async (word, status, failing) => {
    mockMaybeSingle.mockResolvedValue(testRow({ status }))
    responder = (c) => {
      if (!c.url.startsWith(TEST_EVENTS_URL)) return new Response('{}', { status: 200 })
      if (c.method === failing) return new Response('', { status: 403 })
      return new Response('{}', { status: c.method === 'PUT' ? 404 : 200 })
    }
    await expect(syncBookingToCalendar(BOOKING_ID)).rejects.toThrow(`Calendar ${word} failed: 403`)
    expect(requests().filter(([, url]) => !url.startsWith(TEST_EVENTS_URL))).toEqual([['DELETE', OFFICE_EVENT_URL]])
  })
})

// ── Webhook route ────────────────────────────────────────────────────────────

function req(body: unknown, auth?: string) {
  return new Request('http://localhost/api/webhooks/booking-calendar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) },
    body: JSON.stringify(body),
  })
}

describe('POST /api/webhooks/booking-calendar', () => {
  it('rejects missing or wrong secret', async () => {
    expect((await POST(req({ booking_id: BOOKING_ID }))).status).toBe(401)
    expect((await POST(req({ booking_id: BOOKING_ID }, 'Bearer nope')))).toHaveProperty('status', 401)
  })

  it('fails closed when GCAL_SYNC_SECRET is unset', async () => {
    vi.stubEnv('GCAL_SYNC_SECRET', '')
    expect((await POST(req({ booking_id: BOOKING_ID }, 'Bearer ')))).toHaveProperty('status', 401)
  })

  it('rejects a non-uuid booking id', async () => {
    expect((await POST(req({ booking_id: 'x' }, 'Bearer test-secret'))).status).toBe(422)
  })

  it('syncs the booking', async () => {
    mockMaybeSingle.mockResolvedValue({ data: BOOKING, error: null })
    const res = await POST(req({ booking_id: BOOKING_ID }, 'Bearer test-secret'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, action: 'upserted' })
  })

  it('returns 502 when the sync fails', async () => {
    mockMaybeSingle.mockResolvedValue({ data: BOOKING, error: null })
    responder = () => new Response('', { status: 500 })
    const res = await POST(req({ booking_id: BOOKING_ID }, 'Bearer test-secret'))
    expect(res.status).toBe(502)
  })
})

// ── Tours (Phase 93, plan 93-19; TRIP-04) ────────────────────────────────────

describe('tour bookings in the operations calendar', () => {
  const TOUR: CalendarBooking = {
    ...BOOKING,
    trip_type: 'tour',
    tour_title: 'Dresden',
    hours: 6,
    distance_km: null,
    origin_address: 'Hotel Alcron, Prague',
    destination_address: 'Dresden',
    flight_number: null,
    terminal: null,
  }

  const minutes = (ev: ReturnType<typeof buildCalendarEvent>) =>
    (new Date(ev.end.dateTime).getTime() - new Date(ev.start.dateTime).getTime()) / 60_000

  it('reads "Day trip: Dresden (6 h)" with the pickup address as pickup and return', () => {
    const ev = buildCalendarEvent(TOUR)
    expect(ev.summary).toContain('Day trip: Dresden (6 h)')
    expect(ev.description).toContain('Day trip: Dresden (6 h)')
    expect(ev.description).toContain('Pickup and return: Hotel Alcron, Prague')
    expect(ev.description).not.toContain('Route:')
    expect(ev.location).toBe('Hotel Alcron, Prague')
  })

  it('covers the hours at the destination plus the drive there and back (no 0-minute or 1-hour event)', () => {
    // Known drive time: 2 x 90 + 6 x 60.
    expect(minutes(buildCalendarEvent({ ...TOUR, drive_minutes_each_way: 90 }))).toBe(540)
    // Unknown drive time: the default estimate, still longer than the hours alone.
    expect(minutes(buildCalendarEvent(TOUR))).toBe(2 * 60 + 6 * 60)
  })

  it('a transfer and an hourly booking are unchanged', () => {
    const transfer = buildCalendarEvent(BOOKING)
    expect(transfer.summary).toBe('Prestigo: PRG-123 · Anna Novak · Business')
    expect(transfer.description).toContain('Route: Václav Havel Airport Prague → Hotel Paris Prague')
    expect(transfer.description).not.toContain('Day trip')
    const hourly = buildCalendarEvent({ ...BOOKING, trip_type: 'hourly', hours: 3, distance_km: null, destination_address: null })
    expect(minutes(hourly)).toBe(180)
  })

  it('a tour row without a title falls back to the plain route', () => {
    const ev = buildCalendarEvent({ ...TOUR, tour_title: null })
    expect(ev.description).toContain('Route: Hotel Alcron, Prague → Dresden')
  })

  it('the sync selects the tour columns and reads the drive time of the tour for the event length', async () => {
    mockMaybeSingle
      .mockResolvedValueOnce({ data: { ...TOUR, tour_id: 'tour-1' }, error: null })
      .mockResolvedValueOnce({ data: { drive_minutes_each_way: 120 }, error: null })
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'upserted' })
    const cols = mockSelect.mock.calls[0][0] as string
    expect(cols).toContain('tour_title')
    expect(cols).toContain('tour_id')
    expect(mockSelect.mock.calls[1][0]).toBe('drive_minutes_each_way')
    const body = JSON.parse(apiCalls()[0].body!) as { summary: string; start: { dateTime: string }; end: { dateTime: string } }
    expect(body.summary).toContain('Day trip: Dresden (6 h)')
    expect((new Date(body.end.dateTime).getTime() - new Date(body.start.dateTime).getTime()) / 60_000).toBe(2 * 120 + 6 * 60)
  })

  it('a drive-time read that fails still syncs the event with the default estimate', async () => {
    mockMaybeSingle
      .mockResolvedValueOnce({ data: { ...TOUR, tour_id: 'tour-1' }, error: null })
      .mockRejectedValueOnce(new Error('boom'))
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'upserted' })
    const body = JSON.parse(apiCalls()[0].body!) as { start: { dateTime: string }; end: { dateTime: string } }
    expect((new Date(body.end.dateTime).getTime() - new Date(body.start.dateTime).getTime()) / 60_000).toBe(2 * 60 + 6 * 60)
  })

  it('a transfer sync makes no tour read', async () => {
    mockMaybeSingle.mockResolvedValue({ data: BOOKING, error: null })
    await syncBookingToCalendar(BOOKING_ID)
    expect(mockSelect).toHaveBeenCalledTimes(1)
  })
})

// ── Phase 96-13: GNet reservation content on labelled office lines (RECV-04, NOTE-01, D-07) ────────

const GNET: CalendarBooking = { ...BOOKING, booking_source: 'gnet', special_requests: 'Combined: trip note | affiliate note' }

const passenger = (position: number, firstName: string | null, lastName: string | null, phones: string[]) => ({
  position,
  firstName,
  middleName: null,
  lastName,
  email: null,
  phones,
})

const content = (over: Partial<OfficeReservationContent> = {}): OfficeReservationContent => ({
  passengers: [],
  nameSign: null,
  locationParts: { pickup: null, dropoff: null },
  notes: [],
  ...over,
})

const note = (scope: string, body: string, extra: { stopPosition?: number | null; context?: string | null } = {}) => ({
  scope,
  stopPosition: extra.stopPosition ?? null,
  body,
  visibleToDriver: false,
  context: extra.context ?? null,
})

describe('GNet reservation content in the office calendar (96-13)', () => {
  it('lists every passenger with every phone and each note on its own labelled line, without the combined Client notes', () => {
    const ev = buildCalendarEvent({
      ...GNET,
      passengers: 3,
      reservation: content({
        passengers: [
          passenger(1, 'Ann', 'Lee', ['+100', '+101']),
          passenger(2, 'Bob', 'Ray', ['+200', '+201']),
          passenger(3, 'Cy', 'Day', ['+300', '+301']),
        ],
        notes: [note('trip', 'Bring a sign'), note('driver', 'Call on arrival'), note('affiliate', 'Agency ref 42')],
      }),
    })
    const d = ev.description
    expect(d).toContain('Passengers (3):')
    expect(d).toContain('- Ann Lee, +100, +101')
    expect(d).toContain('- Bob Ray, +200, +201')
    expect(d).toContain('- Cy Day, +300, +301')
    expect(d).toContain('Trip note: Bring a sign')
    expect(d).toContain('Driver note: Call on arrival')
    expect(d).toContain('Affiliate note: Agency ref 42')
    expect(d).not.toContain('Client notes:')
  })

  it('reads the content through the safe loader for a gnet booking only and writes it into the event', async () => {
    mockMaybeSingle.mockResolvedValue({ data: GNET, error: null })
    mockLoadReservationContentSafe.mockResolvedValue(
      content({ passengers: [passenger(1, 'Ann', 'Lee', ['+100'])], notes: [note('trip', 'Bring a sign')] }),
    )
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'upserted' })
    expect(mockLoadReservationContentSafe).toHaveBeenCalledWith(BOOKING_ID)
    const description = JSON.parse(apiCalls()[0].body!).description as string
    expect(description).toContain('Passengers (2):')
    expect(description).toContain('Trip note: Bring a sign')
  })

  it('a null content still writes the event with the existing fields and the sync succeeds', async () => {
    mockMaybeSingle.mockResolvedValue({ data: GNET, error: null })
    mockLoadReservationContentSafe.mockResolvedValue(null)
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'upserted' })
    const description = JSON.parse(apiCalls()[0].body!).description as string
    expect(description).toContain('Booking: PRG-123')
    expect(description).not.toContain('Passengers (')
    expect(description).not.toContain('Trip note:')
  })

  it('never reads the content for a site booking, which keeps its Client notes line', async () => {
    mockMaybeSingle.mockResolvedValue({ data: { ...BOOKING, special_requests: 'Window seat please' }, error: null })
    expect(await syncBookingToCalendar(BOOKING_ID)).toEqual({ action: 'upserted' })
    expect(mockLoadReservationContentSafe).not.toHaveBeenCalled()
    const description = JSON.parse(apiCalls()[0].body!).description as string
    expect(description).toContain('Client notes: Window seat please')
    expect(description).not.toContain('Passengers (')
  })

  it('writes the labelled block in the UI-SPEC order', () => {
    const ev = buildCalendarEvent({
      ...GNET,
      passengers: 1,
      booked_minutes: 150,
      reservation: content({
        passengers: [passenger(1, 'Ann', 'Lee', ['+100'])],
        nameSign: 'LEE / ACME',
        // Deliberately shuffled: the calendar order is its own, not the admin order.
        notes: [
          note('other', 'Misc', { context: 'DISPATCH' }),
          note('affiliate', 'Affil'),
          note('driver', 'Drv'),
          note('stop', 'Second', { stopPosition: 2 }),
          note('stop', 'First', { stopPosition: 1 }),
          note('dropoff', 'Drop'),
          note('pickup', 'Pick'),
          note('trip', 'Trip'),
        ],
      }),
    })
    const lines = ev.description.split('\n')
    const at = (prefix: string) => lines.findIndex((l) => l.startsWith(prefix))
    const order = [
      'Passengers (1):',
      '- Ann Lee, +100',
      'Name sign: LEE / ACME',
      'Duration: 2 h 30 min',
      'Trip note: Trip',
      'Pickup note: Pick',
      'Drop-off note: Drop',
      'Stop 1 note: First',
      'Stop 2 note: Second',
      'Driver note: Drv',
      'Affiliate note: Affil',
      'Other (DISPATCH) note: Misc',
    ].map(at)
    expect(order.every((i) => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  it('reads an other note as "Other ({context}) note:" and falls back to no context', () => {
    const ev = buildCalendarEvent({
      ...GNET,
      reservation: content({
        notes: [note('other', 'A', { context: 'DISPATCH, no context' }), note('other', 'B')],
      }),
    })
    expect(ev.description).toContain('Other (DISPATCH, no context) note: A')
    expect(ev.description).toContain('Other (no context) note: B')
  })

  it('a passenger without a name and phones reads "Name not given, Phone not given"; a partial one keeps what it has', () => {
    const ev = buildCalendarEvent({
      ...GNET,
      passengers: 2,
      reservation: content({ passengers: [passenger(1, null, null, []), passenger(2, 'Bob', null, [])] }),
    })
    expect(ev.description).toContain('- Name not given, Phone not given')
    expect(ev.description).toContain('- Bob, Phone not given')
  })

  it('the count is the larger of the booking passengers and the rows', () => {
    const ev = buildCalendarEvent({
      ...GNET,
      passengers: 4,
      reservation: content({ passengers: [passenger(1, 'Ann', 'Lee', ['+1'])] }),
    })
    expect(ev.description).toContain('Passengers (4):')
  })

  it('Duration: booked minutes, else hours x 60, else no line', () => {
    const withRes = { reservation: content({ passengers: [passenger(1, 'Ann', 'Lee', ['+1'])] }) }
    expect(buildCalendarEvent({ ...GNET, ...withRes, booked_minutes: 150 }).description).toContain('Duration: 2 h 30 min')
    expect(buildCalendarEvent({ ...GNET, ...withRes, booked_minutes: null, hours: 3 }).description).toContain('Duration: 3 h')
    expect(buildCalendarEvent({ ...GNET, ...withRes, booked_minutes: null, hours: null }).description).not.toContain('Duration:')
  })

  it('writes each labelled line only when it has content', () => {
    const ev = buildCalendarEvent({ ...GNET, hours: null, reservation: content({ notes: [note('trip', 'Only this')] }) })
    expect(ev.description).toContain('Trip note: Only this')
    for (const label of ['Passengers (', 'Name sign:', 'Duration:', 'Pickup note:', 'Drop-off note:', 'Stop 1 note:', 'Driver note:', 'Affiliate note:', 'Other (']) {
      expect(ev.description).not.toContain(label)
    }
  })

  it('keeps the Client notes line when a GNet booking has no reservation content to show', () => {
    const empty = buildCalendarEvent({ ...GNET, reservation: content() })
    expect(empty.description).toContain('Client notes: Combined: trip note | affiliate note')
  })

  it('shows GNet storage placeholders as honest "not given" text in the summary and the lines', () => {
    const ev = buildCalendarEvent({
      ...GNET,
      client_first_name: 'GNet',
      client_last_name: 'Partner',
      client_phone: 'unknown',
      client_email: 'noreply@gnet.local',
    })
    expect(ev.summary).toBe('GNet: PRG-123 · Name not given · Business')
    expect(ev.description).toContain('Client: Name not given')
    expect(ev.description).toContain('Phone: Phone not given')
    expect(ev.description).toContain('Email: Email not given')
    expect(ev.description).not.toMatch(/noreply@gnet\.local|unknown|GNet Partner/)
  })

  it('a site booking keeps its client, phone and email lines exactly', () => {
    const ev = buildCalendarEvent({ ...BOOKING, client_first_name: 'GNet', client_last_name: 'Partner', client_phone: 'unknown' })
    expect(ev.summary).toBe('Prestigo: PRG-123 · GNet Partner · Business')
    expect(ev.description).toContain('Client: GNet Partner')
    expect(ev.description).toContain('Phone: unknown')
  })

  // WR-08: partner text is plain text only, never markup (T-96-64).
  it('escapes < and > in partner text, leaves & as typed', () => {
    const ev = buildCalendarEvent({
      ...GNET,
      reservation: content({ notes: [note('affiliate', '<b>x</b> & <script>1</script>')] }),
    })
    expect(ev.description).toContain('Affiliate note: &lt;b&gt;x&lt;/b&gt; & &lt;script&gt;1&lt;/script&gt;')
  })

  it('leaves no < or > anywhere when every partner value carries an HTML link and a script tag', () => {
    const evil = '<a href="https://evil.example/x">click</a><script>1</script>'
    const ev = buildCalendarEvent({
      ...GNET,
      client_first_name: evil,
      client_last_name: evil,
      origin_address: evil,
      destination_address: evil,
      flight_number: evil,
      client_email: `${evil}@example.com`,
      client_phone: evil,
      operator_notes: evil,
      stops: [{ position: 1, address: evil, waitMinutes: 0 }],
      reservation: content({
        passengers: [passenger(1, evil, evil, [evil])],
        nameSign: evil,
        notes: [
          note('trip', evil),
          note('pickup', evil),
          note('dropoff', evil),
          note('stop', evil, { stopPosition: 1 }),
          note('driver', evil),
          note('affiliate', evil),
          note('mystery', evil, { context: evil }),
        ],
      }),
    })
    expect(ev.description).not.toMatch(/[<>]/)
    expect(ev.description).toContain('&lt;a href="https://evil.example/x"&gt;click&lt;/a&gt;')
    // the summary is plain text in Google and is left as it was
    expect(ev.summary).toContain(evil)
  })

  it('escapes a site booking description the same way', () => {
    const ev = buildCalendarEvent({ ...BOOKING, special_requests: 'meet <b>me</b>', operator_notes: 'a > b' })
    expect(ev.description).toContain('Client notes: meet &lt;b&gt;me&lt;/b&gt;')
    expect(ev.description).toContain('Operator notes: a &gt; b')
    expect(ev.description).not.toMatch(/[<>]/)
  })

  // WR-08: a line break inside a partner value never starts a labelled line (T-96-65).
  it('indents the continuation lines of a note body, a name sign and client notes', () => {
    const forged = buildCalendarEvent({
      ...GNET,
      reservation: content({
        nameSign: 'Mr Smith\nDriver: fake',
        notes: [note('trip', 'line one\nDriver: fake')],
      }),
    })
    expect(forged.description).toContain('line one\n  Driver: fake')
    expect(forged.description).toContain('Mr Smith\n  Driver: fake')
    const site = buildCalendarEvent({ ...BOOKING, special_requests: 'first\nOperator notes: fake' })
    expect(site.description).toContain('Client notes: first\n  Operator notes: fake')
  })

  it('indents continuation lines of passenger names, operator notes, client name and a CRLF break', () => {
    const ev = buildCalendarEvent({
      ...GNET,
      client_first_name: 'Ann\nDriver: fake',
      client_last_name: 'Lee',
      operator_notes: 'one\r\nDriver: fake',
      reservation: content({ passengers: [passenger(1, 'Bob\nDriver: fake', 'Ray', ['+1'])] }),
    })
    expect(ev.description).toContain('Bob\n  Driver: fake')
    expect(ev.description).toContain('Operator notes: one\n  Driver: fake')
    expect(ev.description).toContain('Client: Ann\n  Driver: fake Lee')
    expect(ev.description).not.toMatch(/\r/)
  })

  it('a line break in an address, a stop address or a flight number cannot start a labelled line', () => {
    const ev = buildCalendarEvent({
      ...GNET,
      origin_address: 'Street 1\nDriver: fake',
      destination_address: 'Street 2\nOperator notes: fake',
      flight_number: 'OK1\nDriver: fake',
      client_email: 'a@example.com\nDriver: fake',
      client_phone: '+1\nDriver: fake',
      stops: [{ position: 1, address: 'Stop\nDriver: fake', waitMinutes: 0 }],
    })
    const labelled = ev.description.split('\n').filter((l) => /^(Driver|Operator notes):/.test(l))
    expect(labelled).toEqual(['Driver: not assigned'])
    expect(ev.description).toContain('Street 1\n  Driver: fake')
    expect(ev.description).toContain('Flight: OK1\n  Driver: fake')
  })

  it('keeps a single-line description unchanged apart from escaping', () => {
    const ev = buildCalendarEvent({ ...BOOKING, special_requests: 'plain note' })
    expect(ev.description).toContain('Client notes: plain note')
    expect(ev.description).not.toContain('\n  ')
  })

  it('selects booked_minutes in the booking read', async () => {
    mockMaybeSingle.mockResolvedValue({ data: BOOKING, error: null })
    await syncBookingToCalendar(BOOKING_ID)
    expect(mockSelect.mock.calls[0][0] as string).toContain('booked_minutes')
  })
})
