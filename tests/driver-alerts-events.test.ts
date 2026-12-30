// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDriverCabinetDb, type FakeDriverCabinetDb, type Row } from './helpers/fake-driver-cabinet-db'

// Phase 106 plan 106-04 (PUSH-01, PUSH-06, PUSH-07): the office cancels or edits a trip; the driver who accepted it hears.

const h = vi.hoisted(() => ({ push: vi.fn(), headers: new Headers(), after: [] as Array<() => unknown>, client: null as unknown }))
vi.mock('@/lib/driver-cabinet/push', () => ({ sendDriverPush: h.push }))
vi.mock('next/headers', () => ({ headers: async () => h.headers }))
vi.mock('next/server', async () => ({
  ...(await vi.importActual<typeof import('next/server')>('next/server')),
  after: (fn: () => unknown) => void h.after.push(fn),
}))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.client }))

import { alertDriverOfCancel, alertDriverOfOfficeChange } from '@/lib/driver-alerts/events'
import { noteSeenOnWeb } from '@/lib/driver-alerts/web-seen'
import { alertRoute } from '@/lib/driver-alerts/text'

const ANA = 'd0000000-0000-4000-8000-000000000001'
const BORIS = 'd0000000-0000-4000-8000-000000000002'
const BOOKING = 'b0000000-0000-4000-8000-000000000001'
const RIDE = 'a0000000-0000-4000-8000-000000000001'
const NOW = Date.parse('2027-01-15T10:00:00Z')
const AT = '2027-01-15T10:00:00.000Z'

let db: FakeDriverCabinetDb
function seed(booking: Row = {}, assignment: Row = {}) {
  db = createFakeDriverCabinetDb({
    drivers: [ANA, BORIS].map((id) => ({ id, name: 'Driver', cabinet_enabled: true, is_test: false })),
    bookings: [
      {
        id: BOOKING, status: 'assigned', driver_id: ANA, booking_reference: 'PRG-1', pickup_date: '2027-01-16', pickup_time: '09:30:00',
        pickup_utc: '2027-01-16T08:30:00.000Z', client_first_name: 'Jane', client_phone: '+420777123456', is_test: false, ...booking,
      },
    ],
    driver_assignments: [
      { id: RIDE, booking_id: BOOKING, driver_id: ANA, status: 'accepted', released_at: null, created_at: '2027-01-10T08:00:00.000Z', ...assignment },
    ],
  })
  h.client = db.client
}
const change = (fields: string[]) => alertDriverOfOfficeChange(db.client as never, { bookingId: BOOKING, fields, at: AT })
const cancel = () => alertDriverOfCancel(db.client as never, BOOKING)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  h.push.mockReset().mockResolvedValue({ sent: 1, pruned: 0 })
  h.after = []
  h.headers = new Headers()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  seed()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('cancel', () => {
  it('tells the driver who accepted, under the key a partner cancel uses too', async () => {
    await cancel()
    expect(h.push.mock.calls[0].slice(1)).toEqual([
      ANA,
      {
        title: 'Trip cancelled',
        body: 'PRG-1 on 2027-01-16 at 09:30 was cancelled. You do not need to go.',
        url: '/driver/rides',
        tag: `cancel-${RIDE}`,
        alert: { kind: 'trip_cancelled', bookingId: BOOKING, assignmentId: RIDE, eventKey: `cancel:${RIDE}` },
      },
    ])
  })

  it('finds the driver when the booking row names none', async () => {
    seed({ driver_id: null })
    await cancel()
    expect(h.push).toHaveBeenCalledTimes(1)
  })

  it.each([['pending', { status: 'pending' }], ['declined', { status: 'declined' }], ['released', { released_at: AT }]])(
    'says nothing to a %s driver',
    async (_name, assignment) => {
      seed({}, assignment)
      await cancel()
      expect(h.push).not.toHaveBeenCalled()
    },
  )

  it('says nothing to a real driver about a test booking', async () => {
    seed({ is_test: true })
    await cancel()
    await change(['pickup_time'])
    expect(h.push).not.toHaveBeenCalled()
  })

  it('never throws', async () => {
    h.push.mockRejectedValue(new Error('x'))
    await expect(cancel()).resolves.toBeUndefined()
    await expect(alertDriverOfCancel({ from: () => { throw new Error('x') } }, BOOKING)).resolves.toBeUndefined()
  })
})

describe('office change', () => {
  it('names what changed once, without a value and without the passenger', async () => {
    await change(['pickup_time', 'client_first_name', 'client_phone', 'amount_czk'])
    const payload = h.push.mock.calls[0][2]
    expect(payload).toMatchObject({
      title: 'Trip changed',
      body: 'PRG-1: Pickup time, Passenger details changed. Open the trip.',
      url: `/driver/rides/${RIDE}`,
      alert: { kind: 'trip_changed', eventKey: `edit:${RIDE}:${AT}` },
    })
    expect(JSON.stringify(payload)).not.toMatch(/Jane|777|09:30/)
  })

  it('sends nothing when only the email, the price or the distance changed', async () => {
    await change(['client_email', 'amount_czk', 'distance_km'])
    expect(h.push).not.toHaveBeenCalled()
  })

  it('sends nothing about a finished or an old trip', async () => {
    seed({ status: 'completed' })
    await change(['pickup_time'])
    seed({ pickup_utc: '2027-01-15T03:00:00.000Z', pickup_date: '2027-01-15' })
    await change(['pickup_time'])
    expect(h.push).not.toHaveBeenCalled()
  })
})

describe('seen in the web cabinet', () => {
  const alert = (created: number) => ({
    id: `f-${created}`, driver_id: ANA, assignment_id: RIDE, created_at: new Date(NOW + created).toISOString(), seen_at: null, seen_via: null,
  })
  it('marks after the answer what the page showed, and not an alert that came later', async () => {
    db.tables.driver_alerts.push(alert(-1000), alert(1000))
    await noteSeenOnWeb(ANA, [RIDE], NOW)
    expect(db.tables.driver_alerts[0].seen_at).toBeNull()
    await h.after[0]()
    expect(db.tables.driver_alerts[0]).toMatchObject({ seen_via: 'seen' })
    expect(db.tables.driver_alerts[1].seen_at).toBeNull()
  })
  it.each(['next-router-prefetch', 'sec-purpose', 'purpose'])('does nothing for a prefetch (%s)', async (name) => {
    h.headers.set(name, name === 'next-router-prefetch' ? '1' : 'prefetch')
    await noteSeenOnWeb(ANA, [RIDE], NOW)
    expect(h.after).toHaveLength(0)
  })
})

describe('text', () => {
  it('leaves a phone number out of an address', () => {
    expect(alertRoute('Hotel Aria, call +420 777 123 456', 'Airport')).not.toMatch(/777/)
    expect(alertRoute('Airport', null)).toBe('Airport, as directed')
  })
})
