// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeReservationDb, type FakeReservationDb } from './helpers/fake-reservation-db'

// Phase 96 plan 96-08 (RECV-04, NOTE-02): the driver loader is the one place that decides whether a driver gets
// passenger phone numbers and which notes. These tests pin the 1-hour gate with a fake clock, the fail-closed
// behaviour and the note allow-list. The fake database never applies the visible_to_driver / scope filters, so the
// in-code filters are what is under test.

const { dbHolder } = vi.hoisted(() => ({ dbHolder: { db: null as unknown } }))

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: vi.fn(() => (dbHolder.db as FakeReservationDb).client),
}))

import { loadDriverReservationContent } from '@/lib/reservation-content'

const MIN = 60 * 1000
// 2027-03-10 10:00 UTC = 11:00 in Prague (CET), so pickup minus one hour is 10:00 Prague.
const PICKUP_ISO = '2027-03-10T10:00:00Z'
const P = Date.parse(PICKUP_ISO)

const PHONES = ['+420 111 111 111', '+420 222 222 222', '+420 333 333 333', '+420 444 444 444', '+420 555 555 555', '+420 666 666 666']

function gnetBooking(overrides: Record<string, unknown> = {}) {
  return {
    id: 'b1',
    booking_source: 'gnet',
    pickup_utc: PICKUP_ISO,
    pickup_date: '2027-03-10',
    pickup_time: '11:00',
    passengers: 3,
    booked_minutes: 150,
    client_first_name: 'GNet',
    client_last_name: 'Partner',
    client_phone: 'unknown',
    special_requests: 'OFFICE ONLY LINE: account A-100, requested SUV',
    ...overrides,
  }
}

const passengerRows = [
  { booking_id: 'b1', position: 1, first_name: 'Eva', middle_name: null, last_name: 'Stone', phone: PHONES[0], phones: [PHONES[0], PHONES[1]] },
  { booking_id: 'b1', position: 2, first_name: 'Adam', middle_name: 'J', last_name: 'Stone', phone: PHONES[2], phones: [PHONES[2], PHONES[3]] },
  { booking_id: 'b1', position: 3, first_name: 'Mia', middle_name: null, last_name: 'Stone', phone: PHONES[4], phones: [PHONES[4], PHONES[5]] },
]

function setDb(tables: Parameters<typeof createFakeReservationDb>[0]) {
  const db = createFakeReservationDb(tables)
  dbHolder.db = db
  return db
}

function gnetDb(bookingOverrides: Record<string, unknown> = {}, pickupTz: string | null = null) {
  return setDb({
    bookings: { rows: [gnetBooking(bookingOverrides)] },
    gnet_bookings: { rows: [{ booking_id: 'b1', pickup_tz: pickupTz }] },
    booking_passengers: { rows: passengerRows },
    booking_notes: { rows: [] },
    booking_location_parts: { rows: [] },
  })
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('phone gate (D-05, T-96-22)', () => {
  it('61 minutes before pickup: no phones key at all, no stored digit in the serialized view', async () => {
    gnetDb()
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P - 61 * MIN })
    expect(view.ok).toBe(true)
    if (!view.ok) return
    expect(view.passengers).toHaveLength(3)
    for (const passenger of view.passengers) {
      expect(Object.prototype.hasOwnProperty.call(passenger, 'phones')).toBe(false)
    }
    expect(view.hasPhones).toBe(true)
    expect(view.phonesUnlockAt).toBe('10:00')
    const json = JSON.stringify(view)
    for (const phone of PHONES) {
      expect(json).not.toContain(phone)
      expect(json).not.toContain(phone.replace(/\s/g, ''))
    }
    expect(json).not.toContain('"phones":')
  })

  it('60 minutes before pickup: the numbers are present and the unlock time is gone', async () => {
    gnetDb()
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P - 60 * MIN })
    expect(view.ok).toBe(true)
    if (!view.ok) return
    expect(view.passengers[0].phones).toEqual([PHONES[0], PHONES[1]])
    expect(view.passengers[1].phones).toEqual([PHONES[2], PHONES[3]])
    expect(view.passengers[2].phones).toEqual([PHONES[4], PHONES[5]])
    expect(view.hasPhones).toBe(true)
    expect(view.phonesUnlockAt).toBeNull()
  })

  it('59 minutes before pickup: the numbers are present', async () => {
    gnetDb()
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P - 59 * MIN })
    expect(view.ok).toBe(true)
    if (!view.ok) return
    expect(view.passengers.every((p) => Array.isArray(p.phones) && p.phones.length === 2)).toBe(true)
    expect(view.phonesUnlockAt).toBeNull()
  })

  it('an unknown pickup instant stays closed at any time', async () => {
    gnetDb({ pickup_utc: null, pickup_date: 'not-a-date', pickup_time: '??' })
    for (const nowMs of [0, P, P + 10 * 60 * MIN, Number.MAX_SAFE_INTEGER]) {
      const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs })
      expect(view.ok).toBe(true)
      if (!view.ok) continue
      expect(view.passengers.every((p) => !('phones' in p))).toBe(true)
      expect(view.hasPhones).toBe(true)
      expect(view.phonesUnlockAt).toBeNull()
      for (const phone of PHONES) expect(JSON.stringify(view)).not.toContain(phone)
    }
  })

  it('names, name sign, count, booked minutes stay visible while the numbers are closed', async () => {
    setDb({
      bookings: { rows: [gnetBooking()] },
      booking_passengers: { rows: passengerRows },
      booking_notes: { rows: [{ booking_id: 'b1', scope: 'name_sign', stop_position: null, body: 'STONE FAMILY', visible_to_driver: true }] },
      booking_location_parts: { rows: [] },
    })
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P - 24 * 60 * MIN })
    expect(view.ok).toBe(true)
    if (!view.ok) return
    expect(view.passengers.map((p) => p.name)).toEqual(['Eva Stone', 'Adam J Stone', 'Mia Stone'])
    expect(view.nameSign).toBe('STONE FAMILY')
    expect(view.passengerCount).toBe(3)
    expect(view.bookedMinutes).toBe(150)
    expect(view.isPartner).toBe(true)
  })

  it('the pickup comes from the booking row: wall clock fallback when pickup_utc is missing', async () => {
    gnetDb({ pickup_utc: null, pickup_date: '2027-03-10', pickup_time: '11:00' })
    const closed = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P - 61 * MIN })
    const open = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P - 60 * MIN })
    expect(closed.ok && closed.passengers.every((p) => !('phones' in p))).toBe(true)
    expect(open.ok && open.passengers.every((p) => 'phones' in p)).toBe(true)
  })
})

describe('end of the phone window inside the loader (WR-02, D-05, T-96-61)', () => {
  const HOUR = 60 * MIN

  it.each(['completed', 'cancelled', 'no_show'])('a %s booking inside the hour before pickup gets no phones key', async (status) => {
    gnetDb({ status })
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P - 30 * MIN })
    expect(view.ok).toBe(true)
    if (!view.ok) return
    expect(view.passengers.every((p) => !('phones' in p))).toBe(true)
    expect(view.phonesUnlockAt).toBeNull()
    for (const phone of PHONES) expect(JSON.stringify(view)).not.toContain(phone)
  })

  it('an active status keeps the numbers open', async () => {
    gnetDb({ status: 'on_board' })
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P + 30 * MIN })
    expect(view.ok && view.passengers.every((p) => Array.isArray(p.phones))).toBe(true)
  })

  it('a transfer: numbers at pickup + 12 h, none at pickup + 12 h + 1 min', async () => {
    gnetDb({ booked_minutes: null, hours: null })
    const atEnd = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P + 12 * HOUR })
    const past = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P + 12 * HOUR + MIN })
    expect(atEnd.ok && atEnd.passengers.every((p) => Array.isArray(p.phones))).toBe(true)
    expect(past.ok && past.passengers.every((p) => !('phones' in p))).toBe(true)
    expect(past.ok && past.phonesUnlockAt).toBeNull()
  })

  it('an hourly hire with booked_minutes 180: numbers at pickup + 14 h 59 min, none at pickup + 15 h + 1 min', async () => {
    gnetDb({ booked_minutes: 180, hours: 3 })
    const inside = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P + 14 * HOUR + 59 * MIN })
    const past = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P + 15 * HOUR + MIN })
    expect(inside.ok && inside.passengers.every((p) => Array.isArray(p.phones))).toBe(true)
    expect(past.ok && past.passengers.every((p) => !('phones' in p))).toBe(true)
  })

  it('booked_minutes null and hours 3 give the same bound', async () => {
    gnetDb({ booked_minutes: null, hours: 3 })
    const inside = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P + 15 * HOUR })
    const past = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P + 15 * HOUR + MIN })
    expect(inside.ok && inside.passengers.every((p) => Array.isArray(p.phones))).toBe(true)
    expect(past.ok && past.passengers.every((p) => !('phones' in p))).toBe(true)
  })

  it('a finished window does not show the "Phone appears at" hint', async () => {
    gnetDb({ status: 'completed' })
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P - 3 * HOUR })
    expect(view.ok && view.phonesUnlockAt).toBeNull()
  })

  it('the booking select adds status and hours but no client contact beyond the existing columns', async () => {
    const db = gnetDb()
    await loadDriverReservationContent({ bookingId: 'b1', nowMs: P })
    const sel = db.queriesFor('bookings')[0].select ?? ''
    expect(sel).toContain('status')
    expect(sel).toContain('hours')
    expect(sel).not.toContain('client_email')
    expect(sel).not.toContain('special_requests')
  })
})

describe('effective passenger count (WR-05, D-03)', () => {
  it('five passenger rows with bookings.passengers 1 read 5', async () => {
    const rows = [1, 2, 3, 4, 5].map((n) => ({
      booking_id: 'b1', position: n, first_name: `P${n}`, middle_name: null, last_name: 'Stone', phone: null, phones: [],
    }))
    setDb({
      bookings: { rows: [gnetBooking({ passengers: 1 })] },
      booking_passengers: { rows },
      booking_notes: { rows: [] },
      booking_location_parts: { rows: [] },
    })
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P })
    expect(view.ok && view.passengerCount).toBe(5)
  })

  it('a site booking with passengers 2 and no rows reads 2', async () => {
    setDb({
      bookings: { rows: [gnetBooking({ booking_source: 'website', passengers: 2, client_first_name: 'Anna', client_last_name: 'Novak', client_phone: '+420 700 000 000' })] },
    })
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P })
    expect(view.ok && view.passengerCount).toBe(2)
  })

  it('a stated count above the rows wins', async () => {
    gnetDb({ passengers: 6 })
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P })
    expect(view.ok && view.passengerCount).toBe(6)
  })
})

describe('driver notes (NOTE-02, D-09, D-10, T-96-23)', () => {
  const noteRows = [
    { booking_id: 'b1', scope: 'trip', stop_position: null, body: 'Trip text', visible_to_driver: true, context: 'TRIP' },
    { booking_id: 'b1', scope: 'driver', stop_position: null, body: 'Driver text', visible_to_driver: true, context: null },
    { booking_id: 'b1', scope: 'other', stop_position: null, body: 'Other text switched off', visible_to_driver: false, context: 'WEIRD' },
    { booking_id: 'b1', scope: 'affiliate', stop_position: null, body: 'Affiliate text', visible_to_driver: false, context: null },
    // A malformed row the database CHECK forbids; the code filter must still drop it.
    { booking_id: 'b1', scope: 'affiliate', stop_position: null, body: 'Affiliate malformed visible', visible_to_driver: true, context: null },
    { booking_id: 'b1', scope: 'name_sign', stop_position: null, body: 'WELCOME STONE', visible_to_driver: true, context: null },
  ]

  function withNotes() {
    return setDb({
      bookings: { rows: [gnetBooking()] },
      booking_passengers: { rows: passengerRows },
      booking_notes: { rows: noteRows },
      booking_location_parts: { rows: [] },
    })
  }

  it('keeps trip and driver only, each with exactly scope, stopPosition and body', async () => {
    withNotes()
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P })
    expect(view.ok).toBe(true)
    if (!view.ok) return
    expect(view.notes).toEqual([
      { scope: 'trip', stopPosition: null, body: 'Trip text' },
      { scope: 'driver', stopPosition: null, body: 'Driver text' },
    ])
    for (const note of view.notes) expect(Object.keys(note).sort()).toEqual(['body', 'scope', 'stopPosition'])
    expect(view.nameSign).toBe('WELCOME STONE')
    const json = JSON.stringify(view)
    expect(json).not.toContain('Affiliate')
    expect(json).not.toContain('switched off')
    expect(json).not.toContain('WEIRD')
    expect(json).not.toContain('visibleToDriver')
    expect(json).not.toContain('context')
  })

  it('builds the query with the visible and affiliate filters', async () => {
    const db = withNotes()
    await loadDriverReservationContent({ bookingId: 'b1', nowMs: P })
    const q = db.queriesFor('booking_notes')[0]
    expect(q.eq).toContainEqual(['visible_to_driver', true])
    expect(q.neq).toContainEqual(['scope', 'affiliate'])
    expect(q.select).not.toContain('context')
  })

  it('a stop note carries its position and a switched-on other note reaches the driver as other', async () => {
    setDb({
      bookings: { rows: [gnetBooking()] },
      booking_passengers: { rows: passengerRows },
      booking_notes: {
        rows: [
          { booking_id: 'b1', scope: 'other', stop_position: null, body: 'Office switched me on', visible_to_driver: true, context: 'WEIRD' },
          { booking_id: 'b1', scope: 'stop', stop_position: 2, body: 'Second stop', visible_to_driver: true, context: null },
          { booking_id: 'b1', scope: 'stop', stop_position: 1, body: 'First stop', visible_to_driver: true, context: null },
        ],
      },
      booking_location_parts: { rows: [] },
    })
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P })
    expect(view.ok).toBe(true)
    if (!view.ok) return
    expect(view.notes).toEqual([
      { scope: 'stop', stopPosition: 1, body: 'First stop' },
      { scope: 'stop', stopPosition: 2, body: 'Second stop' },
      { scope: 'other', stopPosition: null, body: 'Office switched me on' },
    ])
    expect(JSON.stringify(view)).not.toContain('WEIRD')
  })
})

describe('GNet office lines (T-96-24, T-96-63)', () => {
  it('never selects special_requests or the payload for a GNet booking; gnet_bookings is read for pickup_tz only', async () => {
    const db = gnetDb()
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P })
    expect(view.ok).toBe(true)
    const gnetReads = db.queriesFor('gnet_bookings')
    expect(gnetReads).toHaveLength(1)
    expect(gnetReads[0].select).toBe('pickup_tz')
    for (const q of db.queries) {
      expect(q.select ?? '').not.toContain('special_requests')
      expect(q.select ?? '').not.toContain('raw_payload')
    }
    expect(JSON.stringify(view)).not.toContain('OFFICE ONLY LINE')
  })

  it('a site booking issues no gnet_bookings query at all', async () => {
    const db = setDb({
      bookings: { rows: [gnetBooking({ booking_source: 'website', special_requests: 'Child seat please' })] },
      booking_passengers: { rows: [] },
    })
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P })
    expect(view.ok).toBe(true)
    expect(db.queriesFor('gnet_bookings')).toHaveLength(0)
  })

  it('a gnet_bookings read error fails closed: { ok: false }, no phone, no note', async () => {
    setDb({
      bookings: { rows: [gnetBooking()] },
      gnet_bookings: { error: { message: 'Eva +420 111 111 111' } },
      booking_passengers: { rows: passengerRows },
      booking_notes: { rows: [] },
      booking_location_parts: { rows: [] },
    })
    expect(await loadDriverReservationContent({ bookingId: 'b1', nowMs: P })).toEqual({ ok: false })
  })
})

describe('phone window in the pickup zone (WR-01, D-05, T-96-60)', () => {
  // 10:00 local wall clock on 2027-01-15; pickup_utc stays the Prague reading the intake wrote (09:00 UTC).
  const base = { pickup_utc: '2027-01-15T09:00:00Z', pickup_date: '2027-01-15', pickup_time: '10:00' }
  const londonPickup = Date.UTC(2027, 0, 15, 10, 0)
  const istanbulPickup = Date.UTC(2027, 0, 15, 7, 0)

  it('London: closed at 08:59 London, open at 09:00 London; the hint reads 09:00', async () => {
    gnetDb(base, 'Europe/London')
    const closed = await loadDriverReservationContent({ bookingId: 'b1', nowMs: londonPickup - 61 * MIN })
    expect(closed.ok).toBe(true)
    if (!closed.ok) return
    expect(closed.passengers.every((p) => !('phones' in p))).toBe(true)
    expect(closed.phonesUnlockAt).toBe('09:00')
    const open = await loadDriverReservationContent({ bookingId: 'b1', nowMs: londonPickup - 60 * MIN })
    expect(open.ok && open.passengers.every((p) => Array.isArray(p.phones))).toBe(true)
    expect(open.ok && open.phonesUnlockAt).toBeNull()
  })

  it('Istanbul: closed at 08:59 Istanbul, open at 09:00 Istanbul; the hint reads 09:00', async () => {
    gnetDb(base, 'Europe/Istanbul')
    const closed = await loadDriverReservationContent({ bookingId: 'b1', nowMs: istanbulPickup - 61 * MIN })
    expect(closed.ok && closed.passengers.every((p) => !('phones' in p))).toBe(true)
    expect(closed.ok && closed.phonesUnlockAt).toBe('09:00')
    const open = await loadDriverReservationContent({ bookingId: 'b1', nowMs: istanbulPickup - 60 * MIN })
    expect(open.ok && open.passengers.every((p) => Array.isArray(p.phones))).toBe(true)
  })

  it('a London pickup is not opened early by the Prague reading of the same clock time', async () => {
    gnetDb(base, 'Europe/London')
    // The Prague reading of 10:00 is 09:00 UTC; one hour before it is 08:00 UTC, which is two hours before London's window.
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: Date.UTC(2027, 0, 15, 8, 30) })
    expect(view.ok && view.passengers.every((p) => !('phones' in p))).toBe(true)
  })

  it.each([null, 'Europe/Prague', 'Mars/Base', ''])('pickup_tz %j keeps the Prague computation', async (tz) => {
    gnetDb(base, tz)
    const pragueP = Date.parse(base.pickup_utc)
    const closed = await loadDriverReservationContent({ bookingId: 'b1', nowMs: pragueP - 61 * MIN })
    expect(closed.ok && closed.passengers.every((p) => !('phones' in p))).toBe(true)
    expect(closed.ok && closed.phonesUnlockAt).toBe('09:00')
    const open = await loadDriverReservationContent({ bookingId: 'b1', nowMs: pragueP - 60 * MIN })
    expect(open.ok && open.passengers.every((p) => Array.isArray(p.phones))).toBe(true)
  })

  it('a zone with an unparseable wall clock falls back to the Prague reading', async () => {
    gnetDb({ pickup_utc: '2027-03-10T10:00:00Z', pickup_date: 'bad', pickup_time: '??' }, 'Europe/London')
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P - 60 * MIN })
    expect(view.ok && view.passengers.every((p) => Array.isArray(p.phones))).toBe(true)
  })
})

describe('airport legs and failures', () => {
  it('builds the airport line per leg from the parts', async () => {
    setDb({
      bookings: { rows: [gnetBooking()] },
      booking_passengers: { rows: passengerRows },
      booking_notes: { rows: [] },
      booking_location_parts: {
        rows: [
          { booking_id: 'b1', role: 'pickup', airport_iata: 'PRG', airline_code: 'LH', flight_number: '1234' },
          { booking_id: 'b1', role: 'dropoff', airport_iata: null, airline_code: null, flight_number: null },
        ],
      },
    })
    const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P })
    expect(view.ok && view.airport).toEqual({ pickup: 'PRG · LH 1234', dropoff: null })
  })

  it.each(['bookings', 'booking_passengers', 'booking_notes', 'booking_location_parts'])(
    'a read error on %s returns { ok: false } and logs the booking id only',
    async (failing) => {
      const secret = 'Eva Stone +420 111 111 111 OFFICE ONLY LINE'
      const tables: Parameters<typeof createFakeReservationDb>[0] = {
        bookings: { rows: [gnetBooking()] },
        booking_passengers: { rows: passengerRows },
        booking_notes: { rows: [] },
        booking_location_parts: { rows: [] },
      }
      tables[failing] = { error: { message: secret } }
      setDb(tables)
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const view = await loadDriverReservationContent({ bookingId: 'b1', nowMs: P })
      expect(view).toEqual({ ok: false })
      const logged = spy.mock.calls.map((c) => c.map(String).join(' ')).join('\n')
      expect(logged).toContain('b1')
      expect(logged).not.toContain('Eva')
      expect(logged).not.toContain('+420')
      expect(logged).not.toContain('OFFICE ONLY')
    },
  )

  it('a missing booking returns { ok: false }', async () => {
    setDb({ bookings: { rows: [] } })
    expect(await loadDriverReservationContent({ bookingId: 'nope', nowMs: P })).toEqual({ ok: false })
  })

  it('a thrown client error returns { ok: false }', async () => {
    dbHolder.db = {
      client: {
        from() {
          throw new Error('boom Eva +420 111 111 111')
        },
      },
    }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await loadDriverReservationContent({ bookingId: 'b1', nowMs: P })).toEqual({ ok: false })
    expect(spy.mock.calls.map((c) => c.map(String).join(' ')).join('\n')).not.toContain('+420')
  })
})
