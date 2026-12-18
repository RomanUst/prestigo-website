// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeReservationDb, type FakeReservationDb } from './helpers/fake-reservation-db'

// Phase 96 plan 96-08: site bookings and placeholders through the driver loader, the shared passenger shape, and the
// office loaders (admin attach, calendar-safe loader).

const { dbHolder } = vi.hoisted(() => ({ dbHolder: { db: null as unknown } }))

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: vi.fn(() => (dbHolder.db as FakeReservationDb).client),
}))

import {
  attachReservationContent,
  loadDriverReservationContent,
  loadOfficeReservationContent,
  loadReservationContentSafe,
} from '@/lib/reservation-content'

const MIN = 60 * 1000
const PICKUP_ISO = '2027-03-10T10:00:00Z'
const P = Date.parse(PICKUP_ISO)

function setDb(tables: Parameters<typeof createFakeReservationDb>[0]) {
  const db = createFakeReservationDb(tables)
  dbHolder.db = db
  return db
}

const baseBooking = {
  id: 'b1',
  pickup_utc: PICKUP_ISO,
  pickup_date: '2027-03-10',
  pickup_time: '11:00',
  passengers: 1,
  booked_minutes: null,
  special_requests: null,
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('site booking through the driver loader', () => {
  const siteTables = () => ({
    bookings: {
      rows: [
        {
          ...baseBooking,
          booking_source: 'online',
          client_first_name: 'Anna',
          client_last_name: 'Novak',
          client_phone: '+420 1',
          special_requests: 'Child seat',
        },
      ],
    },
  })

  it('gives one passenger from the client columns and the client request as one trip note', async () => {
    setDb(siteTables())
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P - 30 * MIN })
    expect(view.ok).toBe(true)
    if (!view.ok) return
    expect(view.isPartner).toBe(false)
    expect(view.passengers).toEqual([{ name: 'Anna Novak', phones: ['+420 1'] }])
    expect(view.notes).toEqual([{ scope: 'trip', stopPosition: null, body: 'Child seat' }])
    expect(view.hasPhones).toBe(true)
    expect(view.phonesUnlockAt).toBeNull()
  })

  it('the same gate applies: before the window there is no phones key and no digits', async () => {
    setDb(siteTables())
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P - 61 * MIN })
    expect(view.ok).toBe(true)
    if (!view.ok) return
    expect(view.passengers).toEqual([{ name: 'Anna Novak' }])
    expect('phones' in view.passengers[0]).toBe(false)
    expect(view.hasPhones).toBe(true)
    expect(view.phonesUnlockAt).toBe('10:00')
    expect(JSON.stringify(view)).not.toContain('+420 1')
  })

  it('reads no passenger, note or part tables for a site booking', async () => {
    const db = setDb(siteTables())
    await loadDriverReservationContent({ bookingId: 'b1', nowMs: P })
    const tablesRead = new Set(db.queries.map((q) => q.table))
    expect(tablesRead).toEqual(new Set(['bookings']))
  })

  it('no special request means no note', async () => {
    const tables = siteTables()
    tables.bookings.rows[0].special_requests = '   '
    setDb(tables)
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P })
    expect(view.ok && view.notes).toEqual([])
  })
})

describe('placeholders (D-04)', () => {
  it('a GNet booking without passenger rows and GNet / Partner / unknown shows no name and no phone', async () => {
    setDb({
      bookings: {
        rows: [
          { ...baseBooking, booking_source: 'gnet', client_first_name: 'GNet', client_last_name: 'Partner', client_phone: 'unknown' },
        ],
      },
      booking_passengers: { rows: [] },
      booking_notes: { rows: [] },
      booking_location_parts: { rows: [] },
    })
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P })
    expect(view.ok).toBe(true)
    if (!view.ok) return
    expect(view.passengers).toEqual([{ name: null, phones: [] }])
    expect(view.hasPhones).toBe(false)
    expect(view.phonesUnlockAt).toBeNull()
  })

  it('before the window the same booking has no unlock time either (no number to unlock)', async () => {
    setDb({
      bookings: {
        rows: [
          { ...baseBooking, booking_source: 'gnet', client_first_name: 'GNet', client_last_name: 'Partner', client_phone: 'unknown' },
        ],
      },
      booking_passengers: { rows: [] },
      booking_notes: { rows: [] },
      booking_location_parts: { rows: [] },
    })
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P - 5 * 60 * MIN })
    expect(view.ok).toBe(true)
    if (!view.ok) return
    expect(view.passengers).toEqual([{ name: null }])
    expect(view.hasPhones).toBe(false)
    expect(view.phonesUnlockAt).toBeNull()
  })

  it('a GNet lead with real client columns and no rows falls back to them', async () => {
    setDb({
      bookings: {
        rows: [{ ...baseBooking, booking_source: 'gnet', client_first_name: 'Eva', client_last_name: 'Stone', client_phone: '+420 9' }],
      },
      booking_passengers: { rows: [] },
      booking_notes: { rows: [] },
      booking_location_parts: { rows: [] },
    })
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P })
    expect(view.ok && view.passengers).toEqual([{ name: 'Eva Stone', phones: ['+420 9'] }])
  })

  it('a phones array falls back to the single phone column and de-duplicates', async () => {
    setDb({
      bookings: { rows: [{ ...baseBooking, booking_source: 'gnet', client_first_name: 'GNet', client_last_name: 'Partner', client_phone: 'unknown' }] },
      booking_passengers: {
        rows: [
          { booking_id: 'b1', position: 1, first_name: 'A', middle_name: null, last_name: 'B', phone: '+420 5', phones: [] },
          { booking_id: 'b1', position: 2, first_name: 'C', middle_name: null, last_name: 'D', phone: null, phones: ['+420 6', '+420 6', ' ', 'unknown'] },
        ],
      },
      booking_notes: { rows: [] },
      booking_location_parts: { rows: [] },
    })
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P })
    expect(view.ok && view.passengers).toEqual([
      { name: 'A B', phones: ['+420 5'] },
      { name: 'C D', phones: ['+420 6'] },
    ])
  })
})

describe('invariant: the driver passenger shape is the same for GNet rows and site columns', () => {
  async function shapeOf(source: 'gnet' | 'online', nowMs: number) {
    if (source === 'gnet') {
      setDb({
        bookings: { rows: [{ ...baseBooking, booking_source: 'gnet', client_first_name: 'GNet', client_last_name: 'Partner', client_phone: 'unknown' }] },
        booking_passengers: {
          rows: [{ booking_id: 'b1', position: 1, first_name: 'Eva', middle_name: null, last_name: 'Stone', phone: '+420 7', phones: ['+420 7'] }],
        },
        booking_notes: { rows: [] },
        booking_location_parts: { rows: [] },
      })
    } else {
      setDb({
        bookings: { rows: [{ ...baseBooking, booking_source: 'online', client_first_name: 'Anna', client_last_name: 'Novak', client_phone: '+420 8' }] },
      })
    }
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs })
    if (!view.ok) throw new Error('expected ok')
    return Object.keys(view.passengers[0]).sort()
  }

  it('open window: the same key set', async () => {
    expect(await shapeOf('gnet', P)).toEqual(await shapeOf('online', P))
  })

  it('closed window: the same key set', async () => {
    expect(await shapeOf('gnet', P - 2 * 60 * MIN)).toEqual(await shapeOf('online', P - 2 * 60 * MIN))
  })
})

describe('office loader (D-01, D-02, D-08)', () => {
  const officeTables = () => ({
    booking_passengers: {
      rows: [
        { booking_id: 'b1', position: 2, first_name: 'Adam', middle_name: 'J', last_name: 'Stone', email: 'a@x.com', phone: '+420 2', phones: ['+420 2', '+420 22'] },
        { booking_id: 'b1', position: 1, first_name: 'Eva', middle_name: null, last_name: 'Stone', email: null, phone: '+420 1', phones: [] },
        { booking_id: 'b2', position: 1, first_name: 'Other', middle_name: null, last_name: 'Booking', email: null, phone: null, phones: [] },
      ],
    },
    booking_notes: {
      rows: [
        { booking_id: 'b1', scope: 'affiliate', stop_position: null, body: 'Affiliate text', visible_to_driver: false, context: null },
        { booking_id: 'b1', scope: 'name_sign', stop_position: null, body: 'STONE', visible_to_driver: true, context: null },
        { booking_id: 'b1', scope: 'trip', stop_position: null, body: 'Trip text', visible_to_driver: true, context: null },
        { booking_id: 'b1', scope: 'other', stop_position: null, body: 'Odd text', visible_to_driver: false, context: 'WEIRD' },
      ],
    },
    booking_location_parts: {
      rows: [
        { booking_id: 'b1', role: 'pickup', line: 'Terminal 2', city: 'Prague', state: null, postcode: '16000', country: 'CZ', airport_iata: 'PRG', airline_code: 'LH', flight_number: '1234', landmark: 'Door 3' },
        { booking_id: 'b1', role: 'dropoff', line: 'Hotel Road 1', city: 'Prague', state: null, postcode: null, country: null, airport_iata: null, airline_code: null, flight_number: null, landmark: null },
      ],
    },
  })

  it('returns passengers in position order with every phone, the name sign, the parts and all notes with flags', async () => {
    setDb(officeTables())
    const map = await loadOfficeReservationContent(['b1', 'b2'])
    const b1 = map.get('b1')!
    expect(b1.passengers.map((p) => p.position)).toEqual([1, 2])
    expect(b1.passengers[0]).toEqual({ position: 1, firstName: 'Eva', middleName: null, lastName: 'Stone', email: null, phones: ['+420 1'] })
    expect(b1.passengers[1].phones).toEqual(['+420 2', '+420 22'])
    expect(b1.passengers[1].email).toBe('a@x.com')
    expect(b1.nameSign).toBe('STONE')
    expect(b1.locationParts.pickup).toEqual({
      line: 'Terminal 2', city: 'Prague', state: null, postcode: '16000', country: 'CZ',
      airportIata: 'PRG', airlineCode: 'LH', flightNumber: '1234', landmark: 'Door 3',
    })
    expect(b1.locationParts.dropoff?.line).toBe('Hotel Road 1')
    expect(b1.notes.map((n) => n.scope)).toEqual(['trip', 'other', 'affiliate'])
    expect(b1.notes[1]).toEqual({ scope: 'other', stopPosition: null, body: 'Odd text', visibleToDriver: false, context: 'WEIRD' })
    expect(b1.notes.some((n) => n.scope === 'name_sign')).toBe(false)
    expect(map.get('b2')!.passengers).toHaveLength(1)
    expect(map.get('b2')!.nameSign).toBeNull()
  })

  it('reads ids in chunks of 200', async () => {
    const db = setDb({ booking_passengers: { rows: [] }, booking_notes: { rows: [] }, booking_location_parts: { rows: [] } })
    const ids = Array.from({ length: 450 }, (_, i) => `id-${i}`)
    const map = await loadOfficeReservationContent(ids)
    expect(map.size).toBe(450)
    const passengerQueries = db.queriesFor('booking_passengers')
    expect(passengerQueries).toHaveLength(3)
    expect(passengerQueries.map((q) => q.in[0][1].length)).toEqual([200, 200, 50])
  })

  it('makes no query for an empty list', async () => {
    const db = setDb({})
    expect((await loadOfficeReservationContent([])).size).toBe(0)
    expect(db.queries).toHaveLength(0)
  })

  it('throws a fixed message on a database error, without content', async () => {
    setDb({ ...officeTables(), booking_notes: { error: { message: 'Eva +420 1' } } })
    await expect(loadOfficeReservationContent(['b1'])).rejects.toThrow('reservation content read failed')
  })
})

describe('attachReservationContent', () => {
  it('leaves non-gnet rows untouched and adds reservation to gnet rows', async () => {
    setDb({
      booking_passengers: { rows: [{ booking_id: 'g1', position: 1, first_name: 'Eva', middle_name: null, last_name: 'Stone', email: null, phone: '+420 1', phones: [] }] },
      booking_notes: { rows: [] },
      booking_location_parts: { rows: [] },
    })
    const site = { id: 's1', booking_source: 'online' }
    const gnet = { id: 'g1', booking_source: 'gnet' }
    const out = await attachReservationContent([site, gnet])
    expect(out[0]).toBe(site)
    expect('reservation' in out[0]).toBe(false)
    expect(out[1].reservation?.passengers[0].firstName).toBe('Eva')
  })

  it('makes no query when no row is gnet', async () => {
    const db = setDb({})
    const rows = [{ id: 's1', booking_source: 'online' }]
    expect(await attachReservationContent(rows)).toBe(rows)
    expect(db.queries).toHaveLength(0)
  })

  it('a read error leaves the rows unchanged and never throws', async () => {
    setDb({ booking_passengers: { error: { message: 'Eva +420 1' } } })
    const rows = [{ id: 'g1', booking_source: 'gnet' }, { id: 's1', booking_source: 'online' }]
    const out = await attachReservationContent(rows)
    expect(out).toBe(rows)
    expect('reservation' in out[0]).toBe(false)
  })
})

describe('loadReservationContentSafe', () => {
  it('returns the office view', async () => {
    setDb({
      booking_passengers: { rows: [{ booking_id: 'b1', position: 1, first_name: 'Eva', middle_name: null, last_name: 'Stone', email: null, phone: null, phones: ['+420 1'] }] },
      booking_notes: { rows: [] },
      booking_location_parts: { rows: [] },
    })
    const view = await loadReservationContentSafe('b1')
    expect(view?.passengers[0].phones).toEqual(['+420 1'])
  })

  it('returns null on a read error and logs the id without content', async () => {
    setDb({ booking_passengers: { error: { message: 'Eva +420 1' } } })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await loadReservationContentSafe('b1')).toBeNull()
    const logged = spy.mock.calls.map((c) => c.map(String).join(' ')).join('\n')
    expect(logged).toContain('b1')
    expect(logged).not.toContain('+420')
  })
})
