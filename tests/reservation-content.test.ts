// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeReservationDb, type FakeReservationDb } from './helpers/fake-reservation-db'

// Phase 96 plan 96-08: site bookings and placeholders through the driver loader, the shared passenger shape, and the
// office loaders (admin attach, calendar-safe loader).

const { dbHolder } = vi.hoisted(() => ({ dbHolder: { db: null as unknown } }))

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: vi.fn(() => (dbHolder.db as FakeReservationDb).client),
}))

import { loadDriverReservationContent } from '@/lib/reservation-content'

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
