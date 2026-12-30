import fs from 'fs'
import path from 'path'
import { createElement } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { TERMINAL_STATUSES, isTripLinkValid, tripLinkViewState } from '@/lib/trip-token'
import { createFakeReservationDb, type FakeReservationDb } from './helpers/fake-reservation-db'

// vi.hoisted ensures stubs are available inside vi.mock factories (hoisted
// before imports) — mirrors tests/admin-assignment.test.ts conventions.
const { stubSupabaseFrom, getStartGateMock, getNoShowViewMock, loadStopsSafeMock, getThresholdsMock } = vi.hoisted(() => ({
  stubSupabaseFrom: vi.fn(),
  getStartGateMock: vi.fn(),
  getNoShowViewMock: vi.fn(),
  loadStopsSafeMock: vi.fn(),
  getThresholdsMock: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: vi.fn(() => ({ from: stubSupabaseFrom })),
}))

// RouteMap is a 'use client' Google-Maps component — stub it to a no-op for
// page render tests; the map itself is not what this test suite verifies.
vi.mock('@/components/booking/RouteMap', () => ({
  default: () => null,
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
}))

// buildTripView consults the Maps-backed start gate; the page test decides the answer.
vi.mock('@/lib/start-gate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/start-gate')>()),
  getStartGate: getStartGateMock,
}))

// The page asks lib/no-show for the unlock time; the page test decides the answer.
vi.mock('@/lib/no-show', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/no-show')>()),
  getNoShowView: getNoShowViewMock,
}))

// Phase 91: the stops come through lib/booking-stops (service client, own table) and the free wait from the live
// no-show setting; the page test decides both answers.
vi.mock('@/lib/booking-stops', () => ({ loadStopsSafe: loadStopsSafeMock }))
vi.mock('@/lib/no-show-wait', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/no-show-wait')>()),
  getNoShowThresholds: getThresholdsMock,
}))

import TripSheetPage, { metadata } from '@/app/(internal)/driver/trip/[token]/page'
import DriverTripLayout from '@/app/(internal)/driver/trip/layout'

const validToken = 'a0000004-0000-4000-8000-000000000004'
const driverId = 'a0000002-0000-4000-8000-000000000002'
const otherDriverId = 'a0000009-0000-4000-8000-000000000009'

function makeAssignmentRow(overrides: {
  booking?: Record<string, unknown>
  assignmentDriverId?: string
  bookingDriverId?: string | null
  bookingStatus?: string
  assignmentStatus?: string | null
} = {}) {
  return {
    id: 'assign-1',
    driver_id: overrides.assignmentDriverId ?? driverId,
    status: overrides.assignmentStatus === undefined ? 'accepted' : overrides.assignmentStatus,
    trip_progress: null,
    trip_note: null,
    bookings: {
      id: 'booking-1',
      booking_reference: 'PRG-100',
      booking_source: null,
      pickup_utc: null,
      pickup_date: '2026-09-01',
      pickup_time: '10:00',
      origin_address: 'Prague Airport',
      destination_address: 'Wenceslas Square',
      origin_lat: 50.1,
      origin_lng: 14.26,
      destination_lat: 50.08,
      destination_lng: 14.42,
      client_first_name: 'Alice',
      client_last_name: 'Smith',
      client_phone: '+420123456789',
      flight_number: null,
      flight_iata: null,
      special_requests: null,
      vehicle_class: 'business',
      distance_km: 12.4,
      completed_at: null,
      no_show_requested_at: null,
      status: overrides.bookingStatus ?? 'assigned',
      driver_id: overrides.bookingDriverId === undefined ? driverId : overrides.bookingDriverId,
      landing_date: null,
      landing_time: null,
      pickup_offset_min: null,
      ...overrides.booking,
    },
    drivers: { name: 'John Driver', phone: '+420999888777' },
    vehicle_id: 'veh-1',
    fleet_vehicles: { make: 'Mercedes-Benz', model: 'E-Class', color: 'Black', plate: '1AB 2345' },
  }
}

// The assignment join is a stub; every other table is the reservation content the real loader reads (a recording fake).
// `reservation` adds passengers / notes / parts rows keyed to the joined booking (default: none, so the loader falls
// back to the lead client columns, exactly like a site booking).
function mockSupabaseSingle(
  data: unknown,
  error: unknown = null,
  reservation: {
    passengers?: Array<Record<string, unknown>>
    notes?: Array<Record<string, unknown>>
    parts?: Array<Record<string, unknown>>
  } = {},
) {
  const singleFn = vi.fn().mockResolvedValue({ data, error })
  const eqFn = vi.fn().mockReturnValue({ single: singleFn })
  const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
  const booking = (data as { bookings?: Record<string, unknown> | null } | null)?.bookings ?? null
  const reservationDb: FakeReservationDb = createFakeReservationDb({
    bookings: { rows: booking ? [{ passengers: 1, booked_minutes: null, ...booking }] : [] },
    booking_passengers: { rows: reservation.passengers ?? [] },
    booking_notes: { rows: reservation.notes ?? [] },
    booking_location_parts: { rows: reservation.parts ?? [] },
  })
  stubSupabaseFrom.mockImplementation((table: string) =>
    table === 'driver_assignments' ? { select: selectFn } : reservationDb.client.from(table),
  )
  return { selectFn, eqFn, singleFn, reservationDb }
}

describe('isTripLinkValid', () => {
  it('returns true when driver matches and status is non-terminal', () => {
    expect(
      isTripLinkValid({
        assignmentDriverId: 'driver-1',
        bookingDriverId: 'driver-1',
        bookingStatus: 'assigned',
      })
    ).toBe(true)
  })

  it('returns false when bookingStatus is completed', () => {
    expect(
      isTripLinkValid({
        assignmentDriverId: 'driver-1',
        bookingDriverId: 'driver-1',
        bookingStatus: 'completed',
      })
    ).toBe(false)
  })

  it('returns false when bookingStatus is cancelled', () => {
    expect(
      isTripLinkValid({
        assignmentDriverId: 'driver-1',
        bookingDriverId: 'driver-1',
        bookingStatus: 'cancelled',
      })
    ).toBe(false)
  })

  it('returns false when assignmentDriverId !== bookingDriverId (reassignment)', () => {
    expect(
      isTripLinkValid({
        assignmentDriverId: 'driver-1',
        bookingDriverId: 'driver-2',
        bookingStatus: 'assigned',
      })
    ).toBe(false)
  })

  it('returns false when bookingDriverId is null (pending-booking edge)', () => {
    expect(
      isTripLinkValid({
        assignmentDriverId: 'driver-1',
        bookingDriverId: null,
        bookingStatus: 'confirmed',
      })
    ).toBe(false)
  })

  it('returns false when bookingStatus is no_show (D-09)', () => {
    expect(
      isTripLinkValid({
        assignmentDriverId: 'driver-1',
        bookingDriverId: 'driver-1',
        bookingStatus: 'no_show',
      })
    ).toBe(false)
  })

  it('returns false when the assignment was declined (Pitfall 6)', () => {
    expect(
      isTripLinkValid({
        assignmentDriverId: 'driver-1',
        bookingDriverId: 'driver-1',
        bookingStatus: 'assigned',
        assignmentStatus: 'declined',
      })
    ).toBe(false)
  })

  it('stays valid for a pending or accepted assignment', () => {
    for (const assignmentStatus of ['pending', 'accepted', null, undefined]) {
      expect(
        isTripLinkValid({
          assignmentDriverId: 'driver-1',
          bookingDriverId: 'driver-1',
          bookingStatus: 'on_board',
          assignmentStatus,
        })
      ).toBe(true)
    }
  })

  it('TERMINAL_STATUSES contains exactly completed, cancelled and no_show', () => {
    expect(TERMINAL_STATUSES.has('completed')).toBe(true)
    expect(TERMINAL_STATUSES.has('cancelled')).toBe(true)
    expect(TERMINAL_STATUSES.has('no_show')).toBe(true)
    expect(TERMINAL_STATUSES.size).toBe(3)
  })
})

describe('tripLinkViewState (D-17)', () => {
  const base = { assignmentDriverId: 'driver-1', bookingDriverId: 'driver-1' as string | null }

  it('is completed for a matching assignment on a completed booking', () => {
    expect(tripLinkViewState({ ...base, bookingStatus: 'completed' })).toBe('completed')
    expect(tripLinkViewState({ ...base, bookingStatus: 'completed', assignmentStatus: 'accepted' })).toBe('completed')
  })

  it('is ended for cancelled and no_show', () => {
    expect(tripLinkViewState({ ...base, bookingStatus: 'cancelled' })).toBe('ended')
    expect(tripLinkViewState({ ...base, bookingStatus: 'no_show' })).toBe('ended')
  })

  it('is ended after reassignment, decline or when the booking has no driver', () => {
    expect(tripLinkViewState({ ...base, bookingDriverId: 'driver-2', bookingStatus: 'assigned' })).toBe('ended')
    expect(tripLinkViewState({ ...base, bookingDriverId: 'driver-2', bookingStatus: 'completed' })).toBe('ended')
    expect(tripLinkViewState({ ...base, bookingStatus: 'assigned', assignmentStatus: 'declined' })).toBe('ended')
    expect(tripLinkViewState({ ...base, bookingStatus: 'completed', assignmentStatus: 'declined' })).toBe('ended')
    expect(tripLinkViewState({ ...base, bookingDriverId: null, bookingStatus: 'confirmed' })).toBe('ended')
  })

  it('is active for a matching assignment on a live booking', () => {
    expect(tripLinkViewState({ ...base, bookingStatus: 'assigned' })).toBe('active')
    expect(tripLinkViewState({ ...base, bookingStatus: 'on_location' })).toBe('active')
    expect(tripLinkViewState({ ...base, bookingStatus: 'on_board' })).toBe('active')
  })
})

async function renderPage(token = validToken) {
  const element = await TripSheetPage({ params: Promise.resolve({ token }) })
  return render(createElement(DriverTripLayout, null, element))
}

describe('TripSheetPage (app/(internal)/driver/trip/[token]/page.tsx)', () => {
  beforeEach(() => {
    stubSupabaseFrom.mockReset()
    getStartGateMock.mockReset()
    getStartGateMock.mockResolvedValue({ unlocksAtMs: null, open: true })
    getNoShowViewMock.mockReset()
    getNoShowViewMock.mockResolvedValue({ noShowAvailableAt: null, noShowRequestedAt: null })
    loadStopsSafeMock.mockReset()
    loadStopsSafeMock.mockResolvedValue([])
    getThresholdsMock.mockReset()
    getThresholdsMock.mockResolvedValue({ cityMin: 30, airportMin: 60 })
  })

  it('metadata.robots has index and follow both false (D-08 noindex, T-87-34)', () => {
    expect(metadata.robots).toMatchObject({ index: false, follow: false })
  })

  it('active assigned booking renders exactly one control labelled "On my way" inside the light driver shell (D-12, D-19)', async () => {
    mockSupabaseSingle(makeAssignmentRow())
    const { container } = await renderPage()

    expect(container.querySelector('div.admin-shell.driver-shell[data-admin-theme="light"]')).not.toBeNull()
    expect(screen.getAllByText('On my way')).toHaveLength(1)
    for (const other of ['I have arrived', 'Passenger on board', 'Complete trip']) {
      expect(screen.queryByText(other)).not.toBeInTheDocument()
    }
    expect(screen.queryByText('This trip link is no longer active.')).not.toBeInTheDocument()
  })

  it('before the unlock instant the control is locked with "Too early to start" and the unlock time (D-14)', async () => {
    mockSupabaseSingle(makeAssignmentRow())
    getStartGateMock.mockResolvedValue({ unlocksAtMs: Date.parse('2099-01-02T05:15:00Z'), open: false })
    await renderPage()

    expect(screen.getByText('Too early to start')).toBeInTheDocument()
    expect(screen.getByText(/^Unlocks on /)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Too early to start/ })).toHaveAttribute('aria-disabled', 'true')
  })

  it('confirmed booking shows "Waiting for the office"', async () => {
    mockSupabaseSingle(makeAssignmentRow({ bookingStatus: 'confirmed' }))
    await renderPage()
    expect(screen.getByText('Waiting for the office')).toBeInTheDocument()
    expect(screen.queryByText('On my way')).not.toBeInTheDocument()
  })

  it('passes the no-show times from getNoShowView to the screen while on site (D-15)', async () => {
    mockSupabaseSingle(makeAssignmentRow({ bookingStatus: 'on_location' }))
    getNoShowViewMock.mockResolvedValue({
      noShowAvailableAt: '2099-01-02T13:35:00Z',
      noShowRequestedAt: null,
    })
    await renderPage()

    expect(getNoShowViewMock).toHaveBeenCalledTimes(1)
    expect(getNoShowViewMock.mock.calls[0][0]).toMatchObject({
      booking: { id: 'booking-1', status: 'on_location' },
    })
    expect(screen.getByText('You can request a no-show after 14:35.')).toBeInTheDocument()
    expect(screen.getByText('Passenger on board')).toBeInTheDocument()
  })

  it('shows the requested line when the booking already has an open request', async () => {
    mockSupabaseSingle(makeAssignmentRow({ bookingStatus: 'on_location' }))
    getNoShowViewMock.mockResolvedValue({
      noShowAvailableAt: '2026-01-02T13:35:00Z',
      noShowRequestedAt: '2026-01-02T13:41:00Z',
    })
    await renderPage()
    expect(screen.getByText('No-show requested at 14:41. The office is trying to reach the passenger.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Request no-show' })).not.toBeInTheDocument()
  })

  it('renders no price, amount or currency text (D-06)', async () => {
    mockSupabaseSingle(makeAssignmentRow())
    const { container } = await renderPage()
    expect(container.textContent ?? '').not.toMatch(/€|EUR|CZK|\bprice\b|amount/i)
  })

  it('performs no write: the page only selects from driver_assignments', async () => {
    const { selectFn } = mockSupabaseSingle(makeAssignmentRow())
    await renderPage()
    // The assignment join is read once; the only other reads are the gated reservation loader's (bookings and the three
    // deny-all content tables), all select-only through the fake builder.
    const tables = stubSupabaseFrom.mock.calls.map((c) => c[0])
    expect(tables.filter((t) => t === 'driver_assignments')).toHaveLength(1)
    expect(new Set(tables)).toEqual(new Set(['driver_assignments', 'bookings']))
    expect(selectFn).toHaveBeenCalledTimes(1)
    // The mocked builder offers select() only: update/insert/rpc would have thrown. Source gate too.
    const src = fs.readFileSync(path.resolve(__dirname, '../app/(internal)/driver/trip/[token]/page.tsx'), 'utf8')
    expect(src).not.toMatch(/\.(update|insert|upsert|delete|rpc)\(/)
  })

  it('the select string has no client phone column; passenger data comes only from the gated loader (T-96-32)', async () => {
    const { selectFn } = mockSupabaseSingle(makeAssignmentRow())
    await renderPage()
    const cols = String(selectFn.mock.calls[0][0])
    expect(cols).not.toMatch(/client_phone|\bphone\b/)
    const src = fs.readFileSync(path.resolve(__dirname, '../lib/driver-trip-view.ts'), 'utf8')
    expect(src).not.toMatch(/client_phone|passengerPhone/)
    expect(src).toContain('loadDriverReservationContent(')
    const component = fs.readFileSync(path.resolve(__dirname, '../app/(internal)/driver/trip/[token]/TripScreenForToken.tsx'), 'utf8')
    expect(component).not.toMatch(/client_phone|passengerPhone/)
  })

  it('the select string has no special_requests column and the page passes no clientNotes (T-96-48)', async () => {
    const { selectFn } = mockSupabaseSingle(makeAssignmentRow({ booking: { special_requests: 'OFFICE-ONLY LINE' } }))
    const { container } = await renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Show trip details' }))
    const cols = String(selectFn.mock.calls[0][0])
    expect(cols).not.toMatch(/special_requests/)
    const src = fs.readFileSync(path.resolve(__dirname, '../lib/driver-trip-view.ts'), 'utf8')
    expect(src).not.toMatch(/special_requests|clientNotes/)
    const component = fs.readFileSync(path.resolve(__dirname, '../app/(internal)/driver/trip/[token]/TripScreenForToken.tsx'), 'utf8')
    expect(component).not.toMatch(/special_requests|clientNotes/)
    expect(container.textContent ?? '').not.toMatch(/Notes from the client/)
  })

  it('selects the trip vehicle from the fleet record and no free-text driver vehicle (Phase 98, D-02, D-11)', async () => {
    const { selectFn } = mockSupabaseSingle(makeAssignmentRow())
    await renderPage()
    const cols = String(selectFn.mock.calls[0][0])
    expect(cols).toContain('vehicle_id, fleet_vehicles(make, model, color, plate)')
    expect(cols).toContain('drivers(name)')
    expect(cols).not.toMatch(/vehicle_info/)
    expect(cols).not.toMatch(/amount_eur/)
  })

  it('the collapsed line and the expanded Vehicle row show the fleet vehicle (D-11)', async () => {
    mockSupabaseSingle(makeAssignmentRow())
    await renderPage()
    expect(screen.getByTestId('driver-vehicle-line')).toHaveTextContent('Mercedes-Benz E-Class \u00b7 1AB 2345')
    fireEvent.click(screen.getByRole('button', { name: 'Show trip details' }))
    expect(screen.getByText('Vehicle')).toBeInTheDocument()
    expect(screen.getByText('Mercedes-Benz E-Class, Black')).toBeInTheDocument()
    expect(screen.getByText('1AB 2345')).toBeInTheDocument()
  })

  it('an embedded vehicle that comes as a one-element array is normalised', async () => {
    const row = makeAssignmentRow()
    ;(row as Record<string, unknown>).fleet_vehicles = [{ make: 'Mercedes-Benz', model: 'V-Class', color: null, plate: '2AB 1111' }]
    mockSupabaseSingle(row)
    await renderPage()
    expect(screen.getByTestId('driver-vehicle-line')).toHaveTextContent('Mercedes-Benz V-Class \u00b7 2AB 1111')
    fireEvent.click(screen.getByRole('button', { name: 'Show trip details' }))
    expect(screen.getByText('Mercedes-Benz V-Class')).toBeInTheDocument()
  })

  it('without a vehicle there is no collapsed line and the row reads "Not chosen yet. Ask the office."', async () => {
    const row = makeAssignmentRow()
    ;(row as Record<string, unknown>).fleet_vehicles = null
    ;(row as Record<string, unknown>).vehicle_id = null
    mockSupabaseSingle(row)
    await renderPage()
    expect(screen.queryByTestId('driver-vehicle-line')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show trip details' }))
    expect(screen.getByText('Vehicle')).toBeInTheDocument()
    expect(screen.getByText('Not chosen yet. Ask the office.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /change|vehicle/i })).not.toBeInTheDocument()
  })

  it('does not select the fare of the booking (Phase 89: only the cash payment columns are added, D-11)', async () => {
    const { selectFn } = mockSupabaseSingle(makeAssignmentRow())
    await renderPage()
    const cols = String(selectFn.mock.calls[0][0])
    expect(cols).not.toMatch(/amount_eur|price/i)
    // the only amount-like column is the cash one, and tests/driver-trip-cash.test.ts proves it never reaches a non-cash trip
    expect(cols.match(/\w*amount\w*/gi)).toEqual(['payment_amount_minor'])
  })

  it('completed booking renders the "Trip completed" re-opened view with no trip data (D-17)', async () => {
    mockSupabaseSingle(makeAssignmentRow({ bookingStatus: 'completed' }))
    const { container } = await renderPage()

    expect(screen.getByText('Trip completed')).toBeInTheDocument()
    expect(screen.getByText('Thank you. This trip is closed.')).toBeInTheDocument()
    const text = container.textContent ?? ''
    for (const secret of ['PRG-100', 'Alice', 'Smith', '+420123456789', 'Prague Airport', 'Wenceslas Square', '2026-09-01']) {
      expect(text).not.toContain(secret)
    }
    expect(screen.queryByText('This trip link is no longer active.')).not.toBeInTheDocument()
  })

  it('malformed (non-UUID) token renders the ended view without querying Supabase', async () => {
    await renderPage('not-a-uuid')
    expect(screen.getByText('This trip link is no longer active.')).toBeInTheDocument()
    expect(stubSupabaseFrom).not.toHaveBeenCalled()
  })

  it('no_show, reassigned (even when cancelled), declined, unknown and malformed tokens render byte-identical ended HTML (D-09, T-87-33)', async () => {
    // Phase 89 (UI-SPEC 6.3): a cancelled trip on the CURRENT driver's own link is the one exception, see the next test.
    const arrangements: Array<{ arrange: () => void; token: string }> = [
      { arrange: () => mockSupabaseSingle(makeAssignmentRow({ bookingStatus: 'no_show' })), token: validToken },
      {
        arrange: () =>
          mockSupabaseSingle(makeAssignmentRow({ bookingStatus: 'cancelled', assignmentDriverId: driverId, bookingDriverId: otherDriverId })),
        token: validToken,
      },
      {
        arrange: () =>
          mockSupabaseSingle(makeAssignmentRow({ assignmentDriverId: driverId, bookingDriverId: otherDriverId })),
        token: validToken,
      },
      { arrange: () => mockSupabaseSingle(makeAssignmentRow({ assignmentStatus: 'declined' })), token: validToken },
      { arrange: () => mockSupabaseSingle(null, { message: 'Not found' }), token: validToken },
      { arrange: () => stubSupabaseFrom.mockReset(), token: 'not-a-uuid' },
    ]

    const htmls: string[] = []
    for (const { arrange, token } of arrangements) {
      arrange()
      const { container, unmount } = await renderPage(token)
      htmls.push(container.innerHTML)
      unmount()
    }

    expect(htmls).toHaveLength(6)
    expect(htmls[0]).toContain('This trip link is no longer active.')
    for (const html of htmls) {
      expect(html).toBe(htmls[0])
      expect(html).not.toContain('PRG-100')
      expect(html).not.toContain('Alice')
    }
  })

  it('a cancelled trip on the current driver link says so and shows the reference only (Phase 89, D-03)', async () => {
    mockSupabaseSingle(makeAssignmentRow({ bookingStatus: 'cancelled' }))
    const { container } = await renderPage()
    expect(screen.getByText('This trip was cancelled. You do not need to go.')).toBeInTheDocument()
    expect(screen.getByText('Booking PRG-100')).toBeInTheDocument()
    expect(screen.queryByText('This trip link is no longer active.')).not.toBeInTheDocument()
    const text = container.textContent ?? ''
    for (const secret of ['Alice', 'Smith', '+420123456789', 'Prague Airport', 'Wenceslas Square', '2026-09-01']) {
      expect(text).not.toContain(secret)
    }
  })

  describe('Phase 91: landing, free waiting and stops for the driver (STOP-04, STOP-05)', () => {
    const airportBooking = {
      pickup_date: '2027-06-10',
      pickup_time: '14:30',
      landing_date: '2027-06-10',
      landing_time: '14:00',
      pickup_offset_min: 30,
    }
    const storedStop = {
      position: 1,
      address: 'Karlovy Vary',
      lat: 50.23,
      lng: 12.87,
      waitMinutes: 45,
      freeMinutes: 30,
      blocks: 1,
      feePerBlockEur: 20,
      feeEur: 20,
    }

    it('renders Landing, Pickup, Free waiting until (pickup + 60, airport) and the stop with its wait', async () => {
      mockSupabaseSingle(makeAssignmentRow({ booking: airportBooking }))
      loadStopsSafeMock.mockResolvedValue([storedStop])
      await renderPage()
      fireEvent.click(screen.getByRole('button', { name: 'Show trip details' }))

      expect(loadStopsSafeMock).toHaveBeenCalledWith('booking-1')
      expect(screen.getByText('Landing 14:00')).toBeInTheDocument()
      expect(screen.getByText('Pickup 14:30')).toBeInTheDocument()
      expect(screen.getByText('Free waiting until 15:30')).toBeInTheDocument()
      expect(screen.getByText('Stop 1')).toBeInTheDocument()
      expect(screen.getByText('Karlovy Vary')).toBeInTheDocument()
      expect(screen.getByText('wait 45 min')).toBeInTheDocument()
    })

    it('counts the free waiting from the pickup with the live airport setting', async () => {
      mockSupabaseSingle(makeAssignmentRow({ booking: airportBooking }))
      getThresholdsMock.mockResolvedValue({ cityMin: 30, airportMin: 45 })
      await renderPage()
      fireEvent.click(screen.getByRole('button', { name: 'Show trip details' }))
      expect(screen.getByText('Free waiting until 15:15')).toBeInTheDocument()
    })

    it('a city pickup gets pickup + the city minutes and no landing row', async () => {
      mockSupabaseSingle(
        makeAssignmentRow({
          booking: { pickup_date: '2027-06-10', pickup_time: '10:00', origin_address: 'Hotel Aria', origin_lat: 50.09, origin_lng: 14.4 },
        }),
      )
      await renderPage()
      fireEvent.click(screen.getByRole('button', { name: 'Show trip details' }))
      expect(screen.getByText('Free waiting until 10:30')).toBeInTheDocument()
      expect(screen.queryByText(/^Landing /)).not.toBeInTheDocument()
    })

    it('reads the landing columns, never a fare or the stop fee, and shows no money', async () => {
      const { selectFn } = mockSupabaseSingle(makeAssignmentRow({ booking: airportBooking }))
      loadStopsSafeMock.mockResolvedValue([storedStop])
      const { container } = await renderPage()
      fireEvent.click(screen.getByRole('button', { name: 'Show trip details' }))
      const cols = String(selectFn.mock.calls[0][0])
      expect(cols).toContain('landing_time')
      expect(cols).not.toMatch(/amount_eur|price|fee/i)
      expect(container.textContent ?? '').not.toMatch(/€|EUR|CZK|\bfee\b|\bprice\b|amount/i)
    })

    it('a stops read that returns nothing leaves the page working', async () => {
      mockSupabaseSingle(makeAssignmentRow({ booking: airportBooking }))
      loadStopsSafeMock.mockResolvedValue([])
      await renderPage()
      expect(screen.getByText('On my way')).toBeInTheDocument()
    })

    it('an invalid, ended or reassigned token never reads the stops', async () => {
      await renderPage('not-a-uuid')
      mockSupabaseSingle(makeAssignmentRow({ assignmentDriverId: driverId, bookingDriverId: otherDriverId }))
      await renderPage()
      mockSupabaseSingle(makeAssignmentRow({ bookingStatus: 'completed' }))
      await renderPage()
      expect(loadStopsSafeMock).not.toHaveBeenCalled()
    })
  })

  describe('Phase 96 (RECV-04, D-05): the gated passenger view on the rendered page', () => {
    // 2027-06-10 14:30 in Prague (CEST, UTC+2) = 12:30Z; the phones unlock at 13:30 Prague = 11:30Z.
    const PICKUP = { pickup_date: '2027-06-10', pickup_time: '14:30' }
    const PICKUP_MS = Date.parse('2027-06-10T12:30:00Z')
    const MIN = 60 * 1000
    const NUMBERS = ['+420 701 111 111', '+420 702 222 222']
    const partnerPassengers = [
      { booking_id: 'booking-1', position: 1, first_name: 'Eva', middle_name: null, last_name: 'Stone', phone: NUMBERS[0], phones: [NUMBERS[0]] },
      { booking_id: 'booking-1', position: 2, first_name: 'Adam', middle_name: null, last_name: 'Stone', phone: NUMBERS[1], phones: [NUMBERS[1]] },
    ]
    const nameSignNote = [{ booking_id: 'booking-1', scope: 'name_sign', stop_position: null, body: 'Mr  SMITH', visible_to_driver: true }]

    afterEach(() => {
      vi.useRealTimers()
    })

    function partnerRow() {
      return makeAssignmentRow({ booking: { ...PICKUP, booking_source: 'gnet', passengers: 2, client_first_name: 'GNet', client_last_name: 'Partner', client_phone: 'unknown' } })
    }

    it('pickup - 61 min: no stored number anywhere in the props or the markup, no tel: or sms: link, the hint stands in', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(PICKUP_MS - 61 * MIN)
      mockSupabaseSingle(partnerRow(), null, { passengers: partnerPassengers, notes: nameSignNote })
      const element = (await TripSheetPage({ params: Promise.resolve({ token: validToken }) })) as { props: Record<string, unknown> }
      const payload = JSON.stringify(element.props)
      expect(payload).not.toMatch(/701|702|420/)
      const { container } = render(createElement(DriverTripLayout, null, element as never))
      fireEvent.click(screen.getByRole('button', { name: 'Show trip details' }))
      expect(container.innerHTML).not.toMatch(/701|702|tel:|sms:/)
      expect(container.querySelector('a[href^="tel:"], a[href^="sms:"]')).toBeNull()
      expect(screen.getByTestId('driver-phone-hint')).toHaveTextContent('Phone appears at 13:30, one hour before pickup.')
      // names, the name sign and the count are visible early
      expect(screen.getByText('Eva Stone')).toBeInTheDocument()
      expect(screen.getByText('Adam Stone')).toBeInTheDocument()
      expect(screen.getByTestId('driver-name-sign').textContent).toBe('Mr  SMITH')
      expect(screen.getByText('2 passengers')).toBeInTheDocument()
      // the card shows the lead and +1, never a number
      expect(screen.getByText('Eva Stone +1')).toBeInTheDocument()
    })

    it('pickup - 59 min: both numbers and a tel: and sms: link per number', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(PICKUP_MS - 59 * MIN)
      mockSupabaseSingle(partnerRow(), null, { passengers: partnerPassengers, notes: nameSignNote })
      const element = (await TripSheetPage({ params: Promise.resolve({ token: validToken }) })) as { props: Record<string, unknown> }
      expect(JSON.stringify(element.props)).toContain('+420 701 111 111')
      const { container } = render(createElement(DriverTripLayout, null, element as never))
      fireEvent.click(screen.getByRole('button', { name: 'Show trip details' }))
      expect(container.querySelector('a[href="tel:+420701111111"]')).not.toBeNull()
      expect(container.querySelector('a[href="sms:+420701111111"]')).not.toBeNull()
      expect(container.querySelector('a[href="tel:+420702222222"]')).not.toBeNull()
      expect(container.querySelector('a[href="sms:+420702222222"]')).not.toBeNull()
      expect(screen.getByRole('link', { name: 'Call Eva Stone, +420 701 111 111' })).toBeInTheDocument()
      expect(screen.queryByTestId('driver-phone-hint')).not.toBeInTheDocument()
    })

    it('a site booking goes through one synthetic passenger with the same gate (D-05 applies to all bookings)', async () => {
      const siteRow = makeAssignmentRow({ booking: { ...PICKUP, client_phone: '+420 703 333 333' } })
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(PICKUP_MS - 61 * MIN)
      mockSupabaseSingle(siteRow)
      const closed = (await TripSheetPage({ params: Promise.resolve({ token: validToken }) })) as { props: { trip: Record<string, unknown> } }
      expect(JSON.stringify(closed.props)).not.toMatch(/703|420/)
      expect(closed.props.trip.passengerName).toBe('Alice Smith')
      vi.setSystemTime(PICKUP_MS - 59 * MIN)
      mockSupabaseSingle(siteRow)
      const open = (await TripSheetPage({ params: Promise.resolve({ token: validToken }) })) as { props: Record<string, unknown> }
      expect(JSON.stringify(open.props)).toContain('+420 703 333 333')
    })

    it('a null pickup shows no number at any time (fail closed)', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(Date.parse('2030-01-01T00:00:00Z'))
      mockSupabaseSingle(makeAssignmentRow({ booking: { pickup_date: '', pickup_time: '', pickup_utc: null, client_phone: '+420 704 444 444' } }))
      const element = (await TripSheetPage({ params: Promise.resolve({ token: validToken }) })) as { props: Record<string, unknown> }
      expect(JSON.stringify(element.props)).not.toMatch(/704|420 /)
    })

    it('a loader failure renders the lead name from the booking and no number (fail closed)', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { selectFn } = mockSupabaseSingle(makeAssignmentRow({ booking: { ...PICKUP } }))
      // every table other than the assignment join now errors
      stubSupabaseFrom.mockImplementation((table: string) =>
        table === 'driver_assignments' ? { select: selectFn } : createFakeReservationDb({ [table]: { error: { message: 'boom' } } }).client.from(table),
      )
      const { container } = await renderPage()
      fireEvent.click(screen.getByRole('button', { name: 'Show trip details' }))
      expect(screen.getByRole('status')).toHaveTextContent('Passenger details could not be loaded. Contact the office.')
      expect(screen.getAllByText('Alice Smith').length).toBeGreaterThanOrEqual(1)
      expect(container.innerHTML).not.toMatch(/420123456789|tel:|sms:/)
      vi.restoreAllMocks()
    })

    it('an ended, completed, reassigned, declined or invalid link never calls the loader (T-96-33)', async () => {
      const cases = [
        makeAssignmentRow({ bookingStatus: 'cancelled' }),
        makeAssignmentRow({ bookingStatus: 'no_show' }),
        makeAssignmentRow({ bookingStatus: 'completed' }),
        makeAssignmentRow({ assignmentDriverId: driverId, bookingDriverId: otherDriverId }),
        makeAssignmentRow({ assignmentStatus: 'declined' }),
      ]
      for (const row of cases) {
        const { reservationDb } = mockSupabaseSingle(row)
        await renderPage()
        expect(reservationDb.queries).toEqual([])
        expect(stubSupabaseFrom.mock.calls.every((c) => c[0] === 'driver_assignments')).toBe(true)
      }
      stubSupabaseFrom.mockReset()
      await renderPage('not-a-uuid')
      expect(stubSupabaseFrom).not.toHaveBeenCalled()
    })
  })

  describe('Phase 96 (NOTE-02, RECV-05, RECV-06, RECV-07, D-09..D-15): notes, stops, hourly line and airport lines for the driver', () => {
    const gnetBooking = {
      booking_source: 'gnet',
      passengers: 1,
      client_first_name: 'GNet',
      client_last_name: 'Partner',
      client_phone: 'unknown',
      // never selected for the driver; present in the stubbed rows so a leak would show in the props
      special_requests: 'OFFICE-ONLY LINE',
      requested_vehicle_type: 'REQ-VEHICLE-XL',
      raw_payload: { account: 'ACCT-99887' },
    }
    const noteRow = (over: Record<string, unknown>) => ({
      booking_id: 'booking-1',
      scope: 'trip',
      stop_position: null,
      body: 'x',
      visible_to_driver: true,
      context: null,
      ...over,
    })
    const stored = (position: number, address: string, over: Record<string, unknown> = {}) => ({
      position,
      address,
      lat: null,
      lng: null,
      waitMinutes: 15,
      freeMinutes: 15,
      blocks: 0,
      feePerBlockEur: null,
      feeEur: 0,
      ...over,
    })
    const open = () => fireEvent.click(screen.getByRole('button', { name: 'Show trip details' }))

    it('renders one captioned row per driver-visible note between the stops and Note for the office, no Notes from the client row', async () => {
      loadStopsSafeMock.mockResolvedValue([stored(1, 'Karlovy Vary'), stored(2, 'Plzen')])
      mockSupabaseSingle(makeAssignmentRow({ booking: gnetBooking }), null, {
        notes: [
          noteRow({ scope: 'driver', body: 'Call on arrival' }),
          noteRow({ scope: 'stop', stop_position: 2, body: 'Bags' }),
          noteRow({ scope: 'trip', body: 'Gate 4' }),
        ],
      })
      const { container } = await renderPage()
      open()
      for (const [caption, body] of [['Trip note', 'Gate 4'], ['Stop 2 note', 'Bags'], ['Driver note', 'Call on arrival']]) {
        expect(screen.getByText(caption)).toBeInTheDocument()
        expect(screen.getByText(body)).toBeInTheDocument()
      }
      const text = container.textContent ?? ''
      const order = ['Plzen', 'Trip note', 'Stop 2 note', 'Driver note', 'Note for the office'].map((t) => text.indexOf(t))
      expect(order.every((i) => i >= 0)).toBe(true)
      expect([...order].sort((a, b) => a - b)).toEqual(order)
      expect(text).not.toMatch(/Notes from the client/)
    })

    it('an other note switched on reads Other note and carries no context text', async () => {
      mockSupabaseSingle(makeAssignmentRow({ booking: gnetBooking }), null, {
        notes: [noteRow({ scope: 'other', body: 'Wait at the side door', context: 'CTX-SECRET-LINE' })],
      })
      const { container } = await renderPage()
      open()
      expect(screen.getByText('Other note')).toBeInTheDocument()
      expect(screen.getByText('Wait at the side door')).toBeInTheDocument()
      expect(container.innerHTML).not.toMatch(/CTX-SECRET-LINE/)
    })

    it('no driver-visible notes render no note rows and no empty text; zero stops render no Stop rows', async () => {
      mockSupabaseSingle(makeAssignmentRow({ booking: gnetBooking }), null, { notes: [] })
      const { container } = await renderPage()
      open()
      expect(container.textContent ?? '').not.toMatch(/Trip note|Pickup note|Drop-off note|Driver note|Other note|Stop \d/)
      expect(screen.getByLabelText('Note for the office')).toBeInTheDocument()
    })

    it('serialized props hold no affiliate note, no switched-off note, no unrecognised context, no account number, no requested vehicle type, no combined office text (T-96-48)', async () => {
      mockSupabaseSingle(makeAssignmentRow({ booking: gnetBooking }), null, {
        notes: [
          noteRow({ scope: 'trip', body: 'Gate 4' }),
          noteRow({ scope: 'affiliate', body: 'AFFILIATE-NOTE-TEXT', visible_to_driver: true }),
          noteRow({ scope: 'other', body: 'SWITCHED-OFF-TEXT', visible_to_driver: false, context: 'CTX-OFF' }),
          noteRow({ scope: 'other', body: 'Side door', visible_to_driver: true, context: 'CTX-ON' }),
        ],
      })
      const element = (await TripSheetPage({ params: Promise.resolve({ token: validToken }) })) as { props: Record<string, unknown> }
      const payload = JSON.stringify(element.props)
      expect(payload).toContain('Gate 4')
      expect(payload).toContain('Side door')
      for (const secret of ['AFFILIATE-NOTE-TEXT', 'SWITCHED-OFF-TEXT', 'CTX-OFF', 'CTX-ON', 'ACCT-99887', 'REQ-VEHICLE-XL', 'OFFICE-ONLY LINE', 'special_requests', 'clientNotes', 'visible_to_driver']) {
        expect(payload).not.toContain(secret)
      }
    })

    it('a loader failure renders no partner note row and no site request text (fail closed with the passenger block)', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { selectFn } = mockSupabaseSingle(makeAssignmentRow({ booking: { special_requests: 'SITE-REQUEST-TEXT' } }))
      stubSupabaseFrom.mockImplementation((table: string) =>
        table === 'driver_assignments' ? { select: selectFn } : createFakeReservationDb({ [table]: { error: { message: 'boom' } } }).client.from(table),
      )
      const { container } = await renderPage()
      open()
      expect(container.textContent ?? '').not.toMatch(/Trip note|SITE-REQUEST-TEXT|Notes from the client/)
      vi.restoreAllMocks()
    })

    it('a site booking shows its request as one Trip note, from the loader', async () => {
      mockSupabaseSingle(makeAssignmentRow({ booking: { special_requests: 'Child seat please' } }))
      await renderPage()
      open()
      expect(screen.getByText('Trip note')).toBeInTheDocument()
      expect(screen.getByText('Child seat please')).toBeInTheDocument()
    })

    it('partner stops show in stored order as Stop n with the address and no waiting text; a site booking keeps its waiting line', async () => {
      loadStopsSafeMock.mockResolvedValue([stored(1, 'Karlovy Vary', { waitMinutes: 45 }), stored(2, 'Plzen', { waitMinutes: 0 })])
      mockSupabaseSingle(makeAssignmentRow({ booking: gnetBooking }))
      const partner = await renderPage()
      open()
      expect(screen.getByText('Stop 1')).toBeInTheDocument()
      expect(screen.getByText('Stop 2')).toBeInTheDocument()
      expect(partner.container.textContent ?? '').not.toMatch(/no waiting|wait \d+ min|waiting included|fee/i)
      expect((partner.container.textContent ?? '').indexOf('Karlovy Vary')).toBeLessThan((partner.container.textContent ?? '').indexOf('Plzen'))
      partner.unmount()

      mockSupabaseSingle(makeAssignmentRow())
      await renderPage()
      open()
      expect(screen.getByText('wait 45 min')).toBeInTheDocument()
      expect(screen.getByText('no waiting')).toBeInTheDocument()
    })

    it('an hourly booking shows Hourly trip with the minutes the partner sent; hours x 60 is the fallback; a transfer shows none', async () => {
      mockSupabaseSingle(makeAssignmentRow({ booking: { ...gnetBooking, trip_type: 'hourly', hours: 3, booked_minutes: 150 } }))
      const first = await renderPage()
      expect(screen.getByTestId('driver-hourly-line')).toHaveTextContent('Hourly trip \u00b7 2 h 30 min')
      first.unmount()

      mockSupabaseSingle(makeAssignmentRow({ booking: { ...gnetBooking, trip_type: 'hourly', hours: 3, booked_minutes: null } }))
      const second = await renderPage()
      expect(screen.getByTestId('driver-hourly-line')).toHaveTextContent('Hourly trip \u00b7 3 h')
      second.unmount()

      mockSupabaseSingle(makeAssignmentRow({ booking: { ...gnetBooking, trip_type: 'transfer', hours: null, booked_minutes: 150 } }))
      await renderPage()
      expect(screen.queryByTestId('driver-hourly-line')).not.toBeInTheDocument()
    })

    it('an airport leg shows its airport line under the address, collapsed too; the Flight row is then dropped; a stop with airport data shows its line', async () => {
      loadStopsSafeMock.mockResolvedValue([stored(1, 'Vienna Airport', { parts: { airportIata: 'VIE', airlineCode: null, flightNumber: null } })])
      mockSupabaseSingle(makeAssignmentRow({ booking: { ...gnetBooking, flight_number: 'LH 1234' } }), null, {
        parts: [{ booking_id: 'booking-1', role: 'pickup', airport_iata: 'PRG', airline_code: 'LH', flight_number: '1234' }],
      })
      const { container } = await renderPage()
      // collapsed: the line is already there
      expect(screen.getByTestId('driver-airport-line-pickup')).toHaveTextContent('Airport')
      expect(screen.getByTestId('driver-airport-line-pickup')).toHaveTextContent('PRG \u00b7 LH 1234')
      open()
      expect(screen.queryByText('Flight')).not.toBeInTheDocument()
      expect(screen.getByTestId('driver-airport-line-stop-1')).toHaveTextContent('VIE')
      expect(container.textContent ?? '').not.toMatch(/Notes from the client/)
    })

    it('a booking without an airport line keeps its Flight row', async () => {
      mockSupabaseSingle(makeAssignmentRow({ booking: { ...gnetBooking, flight_number: 'OK 123' } }))
      await renderPage()
      open()
      expect(screen.getByText('Flight')).toBeInTheDocument()
      expect(screen.getByText('OK 123')).toBeInTheDocument()
    })
  })

  it('orphaned assignment (joined booking missing) renders the same ended view', async () => {
    mockSupabaseSingle({ ...makeAssignmentRow(), bookings: null })
    await renderPage()
    expect(screen.getByText('This trip link is no longer active.')).toBeInTheDocument()
  })
})
