import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createFakeReservationDb } from './helpers/fake-reservation-db'

// Phase 99, plan 99-08 (D-12, D-13, CHG-01): the driver sees that the partner changed his trip and confirms it. One
// loader serves the token trip sheet and the cabinet ride screen; the block carries fixed driver labels and no values.

const h = vi.hoisted(() => ({
  db: null as unknown as { client: unknown },
  loadStopsSafe: vi.fn(),
  getNoShowThresholds: vi.fn(),
  getStartGate: vi.fn(),
  getNoShowView: vi.fn(),
  refresh: vi.fn(),
}))

vi.mock('@/components/booking/RouteMap', () => ({
  default: () => <div data-testid="route-map" role="img" aria-label="Route map" />,
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: h.refresh, push: vi.fn(), replace: vi.fn() }),
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
  usePathname: () => '/',
}))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.db.client }))
vi.mock('@/lib/booking-stops', () => ({ loadStopsSafe: h.loadStopsSafe }))
vi.mock('@/lib/start-gate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/start-gate')>()),
  getStartGate: h.getStartGate,
}))
vi.mock('@/lib/no-show', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/no-show')>()),
  getNoShowView: h.getNoShowView,
}))
vi.mock('@/lib/no-show-wait', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/no-show-wait')>()),
  getNoShowThresholds: h.getNoShowThresholds,
}))

import { loadUnseenPartnerChange } from '@/lib/gnet-partner-driver'
import TripScreen, { type TripScreenProps } from '@/app/(internal)/driver/trip/[token]/TripScreen'

const TOKEN = 'a0000004-0000-4000-8000-000000000004'
const ASSIGNMENT = 'a0000006-0000-4000-8000-000000000006'
const AT = '2026-12-22T08:00:00.000Z'
const LATER = '2026-12-22T09:00:00.000Z'

type ServiceClient = Parameters<typeof loadUnseenPartnerChange>[0]

// ─── A recording double of the one query the loader makes ───────────────────────────────────────

interface EventQuery {
  table: string
  select: string | null
  eq: Array<[string, unknown]>
  is: Array<[string, unknown]>
}

function eventsDb(answer: { data?: unknown; error?: { code?: string; message: string } | null } | 'throws') {
  const queries: EventQuery[] = []
  const client = {
    from(table: string) {
      const rec: EventQuery = { table, select: null, eq: [], is: [] }
      queries.push(rec)
      const builder = {
        select(cols: string) {
          rec.select = cols
          return builder
        },
        eq(col: string, val: unknown) {
          rec.eq.push([col, val])
          return builder
        },
        is(col: string, val: unknown) {
          rec.is.push([col, val])
          return builder
        },
        then(onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
          const result =
            answer === 'throws'
              ? Promise.reject(new Error('secret partner text'))
              : Promise.resolve({ data: answer.data ?? null, error: answer.error ?? null })
          return result.then(onFulfilled, onRejected)
        },
      }
      return builder
    },
  }
  return { client: client as unknown as ServiceClient, queries }
}

let errorLog: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  errorLog.mockRestore()
  vi.unstubAllGlobals()
})

// ─── Loader ─────────────────────────────────────────────────────────────────────────────────────

describe('loadUnseenPartnerChange', () => {
  it('reads only the unseen, applied, driver-notice events of this assignment', async () => {
    const db = eventsDb({ data: [{ fields: ['pickup_time'], created_at: AT }] })
    await loadUnseenPartnerChange(db.client, ASSIGNMENT)

    expect(db.queries).toHaveLength(1)
    expect(db.queries[0].table).toBe('gnet_partner_events')
    expect(db.queries[0].select).toBe('fields, created_at')
    expect(db.queries[0].eq).toEqual([
      ['assignment_id', ASSIGNMENT],
      ['kind', 'update'],
      ['outcome', 'applied'],
      ['driver_notice', true],
    ])
    expect(db.queries[0].is).toEqual([['driver_seen_at', null]])
  })

  it('answers the union of the driver labels and the newest time, and nothing else', async () => {
    const db = eventsDb({
      data: [
        { fields: ['stops', 'luggage'], created_at: AT },
        { fields: ['pickup_time', 'stops', 'note:trip', 'passenger_contacts'], created_at: LATER },
      ],
    })
    expect(await loadUnseenPartnerChange(db.client, ASSIGNMENT)).toEqual({
      labels: ['Pickup time', 'Stops'],
      at: LATER,
    })
  })

  it('shows a change of the pickup zone alone as a time change', async () => {
    const db = eventsDb({ data: [{ fields: ['pickup_tz'], created_at: AT }] })
    expect(await loadUnseenPartnerChange(db.client, ASSIGNMENT)).toEqual({ labels: ['Pickup time'], at: AT })
  })

  it('takes the newest time whatever the row order', async () => {
    const db = eventsDb({
      data: [
        { fields: ['name_sign'], created_at: LATER },
        { fields: ['flight_number'], created_at: AT },
      ],
    })
    expect(await loadUnseenPartnerChange(db.client, ASSIGNMENT)).toEqual({ labels: ['Flight', 'Name sign'], at: LATER })
  })

  it('answers null when there is no row', async () => {
    expect(await loadUnseenPartnerChange(eventsDb({ data: [] }).client, ASSIGNMENT)).toBeNull()
  })

  it('answers null when no changed field has a driver label (hidden notes and office-only fields)', async () => {
    const db = eventsDb({
      data: [{ fields: ['luggage', 'vehicle_class', 'requested_vehicle_type', 'passenger_contacts', 'note:trip'], created_at: AT }],
    })
    expect(await loadUnseenPartnerChange(db.client, ASSIGNMENT)).toBeNull()
  })

  it('answers null on a database error and logs the code only', async () => {
    const db = eventsDb({ error: { code: '42P01', message: 'secret database text' } })
    expect(await loadUnseenPartnerChange(db.client, ASSIGNMENT)).toBeNull()
    expect(errorLog).toHaveBeenCalledTimes(1)
    expect(errorLog.mock.calls[0]).toContain('42P01')
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain('secret')
  })

  it('answers null when the client throws, and logs no thrown text', async () => {
    expect(await loadUnseenPartnerChange(eventsDb('throws').client, ASSIGNMENT)).toBeNull()
    expect(errorLog).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain('secret')
  })

  it('never queries bookings', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../lib/gnet-partner-driver.ts'), 'utf8')
    expect(src).not.toMatch(/\.from\(\s*['"`]bookings['"`]\s*\)/)
  })
})

// ─── The one loader of the token page and the cabinet ride ──────────────────────────────────────

describe('TripScreenForToken: who gets the partner change block', () => {
  const DRIVER = 'd0000000-0000-4000-8000-000000000001'
  let eventReads: number
  let events: ReturnType<typeof eventsDb>

  function setUp(
    booking: { booking_source?: string | null; status?: string; driver_id?: string } = {},
    answer: Parameters<typeof eventsDb>[0] = { data: [{ fields: ['pickup_time', 'stops'], created_at: AT }] },
  ) {
    const row = {
      id: ASSIGNMENT,
      driver_id: DRIVER,
      status: 'accepted',
      trip_note: null,
      vehicle_id: null,
      fleet_vehicles: null,
      drivers: { name: 'John Driver' },
      bookings: {
        id: 'b0000001-0000-4000-8000-000000000001',
        booking_reference: 'GNET-99',
        booking_source: 'gnet' as string | null,
        pickup_utc: null,
        pickup_date: '2026-12-29',
        pickup_time: '10:30',
        origin_address: 'Prague Airport',
        destination_address: 'Wenceslas Square',
        origin_lat: 50.1,
        origin_lng: 14.26,
        destination_lat: 50.08,
        destination_lng: 14.42,
        client_first_name: 'Alice',
        client_last_name: 'Smith',
        flight_number: null,
        flight_iata: null,
        vehicle_class: 'business',
        distance_km: 12.4,
        completed_at: null,
        no_show_requested_at: null,
        status: 'assigned',
        driver_id: DRIVER,
        ...booking,
      },
    }
    const reservationDb = createFakeReservationDb({
      bookings: { rows: [{ ...row.bookings, passengers: 1, booked_minutes: null }] },
    })
    events = eventsDb(answer)
    eventReads = 0
    h.db = {
      client: {
        from: (table: string) => {
          if (table === 'driver_assignments') {
            return { select: () => ({ eq: () => ({ single: async () => ({ data: row, error: null }) }) }) }
          }
          if (table === 'gnet_partner_events') {
            eventReads += 1
            return (events.client as unknown as { from: (t: string) => unknown }).from(table)
          }
          return reservationDb.client.from(table)
        },
      },
    }
  }

  async function loaderElement(options: { backHref?: string; showDriverFee?: boolean } = {}) {
    const mod = await import('@/app/(internal)/driver/trip/[token]/TripScreenForToken')
    return (await mod.default({ token: TOKEN, ...options })) as React.ReactElement
  }

  function partnerChangeOf(el: React.ReactElement): unknown {
    return (el.props as { partnerChange?: unknown }).partnerChange
  }

  beforeEach(() => {
    h.loadStopsSafe.mockResolvedValue([])
    h.getNoShowThresholds.mockResolvedValue({ airportMin: 60, cityMin: 15 })
    h.getStartGate.mockResolvedValue({ unlocksAtMs: null, open: true })
    h.getNoShowView.mockResolvedValue({ noShowAvailableAt: null, noShowRequestedAt: null })
  })

  it.each([
    ['the token page', {}],
    ['the cabinet ride', { backHref: '/driver/rides', showDriverFee: true }],
  ])('shows the block of a partner booking on %s, read for this assignment', async (_name, options) => {
    setUp()
    const el = await loaderElement(options)
    expect(partnerChangeOf(el)).toEqual({ labels: ['Pickup time', 'Stops'], at: AT })
    expect(events.queries[0].eq).toContainEqual(['assignment_id', ASSIGNMENT])

    render(el)
    expect(screen.getByRole('region', { name: 'Changed by partner' })).toBeInTheDocument()
  })

  it('never reads the events of a site booking', async () => {
    setUp({ booking_source: 'online' })
    const el = await loaderElement()
    expect(eventReads).toBe(0)
    expect(partnerChangeOf(el)).toBeUndefined()
  })

  it.each([
    ['cancelled', { status: 'cancelled' }],
    ['no_show', { status: 'no_show' }],
    ['completed', { status: 'completed' }],
    ['reassigned', { driver_id: 'd0000000-0000-4000-8000-000000000009' }],
  ])('never reads the events on a %s link', async (_name, booking) => {
    setUp(booking)
    await loaderElement()
    expect(eventReads).toBe(0)
  })

  it.each([
    ['there is nothing unseen', { data: [] }],
    ['the read fails', { error: { code: '57014', message: 'timeout' } }],
  ])('passes no prop and renders the sheet as before when %s', async (_name, answer) => {
    setUp({}, answer)
    const el = await loaderElement()
    expect(eventReads).toBe(1)
    expect(el.props).not.toHaveProperty('partnerChange')
    render(el)
    expect(screen.getByRole('region', { name: 'Trip' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Changed by partner' })).not.toBeInTheDocument()
  })
})

// ─── The block on the screen ────────────────────────────────────────────────────────────────────

const CHANGE = { labels: ['Pickup time', 'Stops'], at: AT }

function makeProps(overrides: Partial<TripScreenProps> = {}): TripScreenProps {
  return {
    token: TOKEN,
    view: { status: 'assigned', nextStep: 'en_route', lockReason: null, unlocksAt: null },
    trip: {
      bookingReference: 'GNET-99',
      pickupDate: '2026-12-29',
      pickupTime: '10:30',
      originAddress: 'Prague Airport',
      destinationAddress: 'Wenceslas Square',
      origin: { lat: 50.1, lng: 14.26 },
      destination: { lat: 50.08, lng: 14.42 },
      passengerName: 'Alice Smith',
      reservation: {
        ok: true,
        isPartner: true,
        passengers: [{ name: 'Alice Smith' }],
        hasPhones: true,
        phonesUnlockAt: null,
        nameSign: null,
        passengerCount: 1,
        notes: [],
        airport: { pickup: null, dropoff: null },
        bookedMinutes: null,
      },
      vehicleLabel: 'Business Class',
      vehicle: null,
      driverName: 'John Driver',
      flight: null,
      distanceKm: 12.4,
      landing: null,
      freeWaitUntil: null,
      stops: [],
      isPartner: true,
    },
    initialNote: null,
    noShow: { availableAt: null, requestedAt: null },
    ...overrides,
  }
}

function jsonResponse(status: number, body: unknown) {
  return Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as Response)
}

function block() {
  return screen.getByRole('region', { name: 'Changed by partner' })
}

function queryBlock() {
  return screen.queryByRole('region', { name: 'Changed by partner' })
}

describe('TripScreen: the "Changed by partner" block', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    h.refresh.mockClear()
  })

  it('names what changed in driver words, with a Seen button, above the passenger card and the sheet', () => {
    render(<TripScreen {...makeProps({ partnerChange: CHANGE })} />)

    expect(within(block()).getByRole('heading', { name: 'Changed by partner' })).toBeInTheDocument()
    expect(block()).toHaveTextContent('Changed: Pickup time, Stops. The details on this screen are up to date.')
    expect(within(block()).getByRole('button', { name: 'Seen' })).toBeEnabled()
    const sheet = screen.getByRole('region', { name: 'Trip' })
    expect(block().compareDocumentPosition(sheet) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(block().compareDocumentPosition(screen.getByText('Passenger')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('renders nothing of it without the prop', () => {
    render(<TripScreen {...makeProps()} />)
    expect(queryBlock()).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Seen' })).not.toBeInTheDocument()
  })

  it('blocks nothing: the step control and the note field stay usable', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps({ partnerChange: CHANGE })} />)

    const knob = screen.getByRole('button', { name: 'Next step: On my way. Double tap to confirm.' })
    expect(knob).not.toHaveAttribute('aria-disabled', 'true')
    await user.click(screen.getByRole('button', { name: 'Show trip details' }))
    expect(screen.getByRole('textbox')).toBeEnabled()
    knob.focus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('blocks nothing: the no-show request stays usable', () => {
    render(
      <TripScreen
        {...makeProps({
          partnerChange: CHANGE,
          view: { status: 'on_location', nextStep: 'on_board', lockReason: null, unlocksAt: null },
          noShow: { availableAt: '2020-01-01T00:00:00Z', requestedAt: null },
        })}
      />,
    )
    expect(block()).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /no-show/i })).toBeEnabled()
  })

  it('blocks nothing: the stop marks stay usable', () => {
    const props = makeProps({
      partnerChange: CHANGE,
      view: { status: 'on_board', nextStep: 'completed', lockReason: null, unlocksAt: null },
    })
    props.trip.stops = [{ position: 1, address: 'Karlovy Vary', waitMinutes: 0, lat: 50.23, lng: 12.87 }]
    render(<TripScreen {...props} />)
    expect(screen.getByRole('button', { name: 'Mark arrival at stop 1' })).toBeEnabled()
  })

  it('Seen posts the action with the time of the block on screen, and the block disappears on ok', async () => {
    fetchMock.mockImplementation(() => jsonResponse(200, { ok: true, seen: 1 }))
    const user = userEvent.setup()
    render(<TripScreen {...makeProps({ partnerChange: CHANGE })} />)

    await user.click(screen.getByRole('button', { name: 'Seen' }))

    await waitFor(() => expect(queryBlock()).not.toBeInTheDocument())
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`/api/driver/trip/${TOKEN}/progress`)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ action: 'ack_partner_change', at: AT })
  })

  it('a link that died meanwhile refreshes the page and shows no error line', async () => {
    fetchMock.mockImplementation(() => jsonResponse(400, { error: 'invalid_token' }))
    const user = userEvent.setup()
    render(<TripScreen {...makeProps({ partnerChange: CHANGE })} />)

    await user.click(screen.getByRole('button', { name: 'Seen' }))

    await waitFor(() => expect(h.refresh).toHaveBeenCalledTimes(1))
    expect(within(block()).queryByRole('alert')).not.toBeInTheDocument()
    expect(within(block()).getByRole('button', { name: 'Seen' })).toBeEnabled()
  })

  it.each([
    ['a 400 that is not a dead link', () => jsonResponse(400, { error: 'Invalid payload' })],
    ['a 500', () => jsonResponse(500, { error: 'update_failed' })],
    ['a 429', () => jsonResponse(429, { error: 'Too many requests' })],
    ['an ok status without ok: true', () => jsonResponse(200, {})],
    ['a network failure', () => Promise.reject(new Error('offline'))],
  ])('keeps the block and says so on %s', async (_name, answer) => {
    fetchMock.mockImplementation(answer)
    const user = userEvent.setup()
    render(<TripScreen {...makeProps({ partnerChange: CHANGE })} />)

    await user.click(screen.getByRole('button', { name: 'Seen' }))

    expect(await within(block()).findByRole('alert')).toHaveTextContent('Could not save. Try again.')
    expect(within(block()).getByRole('button', { name: 'Seen' })).toBeEnabled()
  })

  it('shows a saving state and posts once', async () => {
    let finish: (value: Response) => void = () => {}
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => (finish = resolve)))
    const user = userEvent.setup()
    render(<TripScreen {...makeProps({ partnerChange: CHANGE })} />)

    await user.click(screen.getByRole('button', { name: 'Seen' }))
    const saving = within(block()).getByRole('button', { name: 'Saving…' })
    expect(saving).toBeDisabled()
    await user.click(saving)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    finish(await jsonResponse(200, { ok: true, seen: 1 }))
    await waitFor(() => expect(queryBlock()).not.toBeInTheDocument())
  })

  it('shows the block again for a change that came after the one the driver confirmed', async () => {
    fetchMock.mockImplementation(() => jsonResponse(200, { ok: true, seen: 1 }))
    const user = userEvent.setup()
    const { rerender } = render(<TripScreen {...makeProps({ partnerChange: CHANGE })} />)
    await user.click(screen.getByRole('button', { name: 'Seen' }))
    await waitFor(() => expect(queryBlock()).not.toBeInTheDocument())

    // A stale server view still carrying the confirmed change stays hidden.
    rerender(<TripScreen {...makeProps({ partnerChange: { ...CHANGE } })} />)
    expect(queryBlock()).not.toBeInTheDocument()

    rerender(<TripScreen {...makeProps({ partnerChange: { labels: ['Flight'], at: LATER } })} />)
    expect(block()).toHaveTextContent('Changed: Flight. The details on this screen are up to date.')

    // The next press confirms the new block with its own time.
    await user.click(screen.getByRole('button', { name: 'Seen' }))
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ action: 'ack_partner_change', at: LATER })
  })
})
