// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDriverCabinetDb, type Row } from './helpers/fake-driver-cabinet-db'

// Phase 106 (owner's decision of 2026-12-31): the driver who had accepted a trip hears that another driver has it now.

const h = vi.hoisted(() => ({ push: vi.fn(), mail: vi.fn(), log: vi.fn(), client: null as unknown }))
vi.mock('@/lib/driver-cabinet/push', () => ({ sendDriverPush: h.push }))
vi.mock('@/lib/email-log', () => ({ logEmail: h.log }))
vi.mock('@/lib/email', () => ({ sendDriverTripRemovedEmail: h.mail }))
vi.mock('@/lib/partner-notice-email', () => ({ sendPartnerNoticeEmail: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.client }))

import { notifyPreviousDriver } from '@/lib/driver-alerts/reassigned'

const [ANA, BORIS, CYRIL] = [1, 2, 3].map((n) => `d0000000-0000-4000-8000-00000000000${n}`)
const BOOKING = 'b0000000-0000-4000-8000-000000000001'
const [OLD, NEW, LATER] = [1, 2, 3].map((n) => `a0000000-0000-4000-8000-00000000000${n}`)
const NOW = Date.parse('2027-01-15T10:00:00Z')

const row = (id: string, driver: string, minute: number, extra: Row = {}): Row => ({
  id, booking_id: BOOKING, driver_id: driver, status: 'pending', released_at: null, created_at: `2027-01-15T09:${minute}:00.000Z`, ...extra,
})
function seed(assignments: Row[], booking: Row = {}) {
  h.client = createFakeDriverCabinetDb({
    drivers: [ANA, BORIS, CYRIL].map((id) => ({ id, name: 'Driver', email: `${id}@example.com`, cabinet_enabled: true, is_test: false })),
    bookings: [
      {
        id: BOOKING, status: 'assigned', driver_id: BORIS, booking_reference: 'PRG-1', pickup_date: '2027-01-16', pickup_time: '09:30:00',
        pickup_utc: '2027-01-16T08:30:00.000Z', is_test: false, ...booking,
      },
    ],
    driver_assignments: assignments,
  }).client
}
const accepted = row(OLD, ANA, 10, { status: 'accepted' })
const run = (previousDriverId: string | null = ANA, newAssignmentId = NEW) =>
  notifyPreviousDriver({ bookingId: BOOKING, newAssignmentId, previousDriverId })
const told = () => h.push.mock.calls.map((c) => c[1])

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  h.push.mockReset().mockResolvedValue({ sent: 1, pruned: 0 })
  h.mail.mockReset().mockResolvedValue(true)
  h.log.mockReset().mockResolvedValue(true)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  seed([accepted, row(NEW, BORIS, 20)])
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the driver who had the trip before', () => {
  it('gets one alert and one email', async () => {
    await run()
    expect(h.push.mock.calls.map((c) => c.slice(1))).toEqual([
      [
        ANA,
        {
          title: 'Trip removed',
          body: 'PRG-1 was given to another driver by the office. You do not need to go.',
          url: '/driver/rides',
          tag: `trip-removed-${BOOKING}`,
          alert: { kind: 'trip_removed', bookingId: BOOKING, assignmentId: OLD, eventKey: `removed:${OLD}` },
        },
      ],
    ])
    expect(h.mail.mock.calls).toEqual([
      [{ driverEmail: `${ANA}@example.com`, bookingReference: 'PRG-1', pickupDate: '2027-01-16', pickupTime: '09:30', reason: 'reassigned' }],
    ])
  })

  it('is found on a trip assigned before it was confirmed', async () => {
    seed([accepted, row(NEW, BORIS, 20)], { status: 'pending', driver_id: null })
    await run(null)
    expect(told()).toEqual([ANA])
  })

  it.each([
    ['only had an open offer', row(OLD, ANA, 10)],
    ['had declined', row(OLD, ANA, 10, { status: 'declined' })],
    ['had lost the trip before and was told then', row(OLD, ANA, 10, { status: 'accepted', released_at: '2027-01-15T09:15:00.000Z' })],
  ])('hears nothing when he %s', async (_name, old) => {
    seed([old, row(NEW, BORIS, 20)])
    await run()
    expect(told()).toEqual([])
    expect(h.mail).not.toHaveBeenCalled()
  })

  it('hears nothing when he was assigned again, or when the booking still names him', async () => {
    seed([accepted, row(NEW, ANA, 20)], { driver_id: ANA })
    await run()
    seed([accepted, row(NEW, BORIS, 20)], { driver_id: ANA })
    await run()
    expect(told()).toEqual([])
  })

  it('is told once when the trip moves on to a third driver', async () => {
    seed([accepted, row(NEW, BORIS, 20), row(LATER, CYRIL, 21)], { driver_id: CYRIL })
    await run(ANA, NEW)
    await run(BORIS, LATER)
    expect(told()).toEqual([ANA])
  })

  it('hears nothing about a trip long over, or a test trip', async () => {
    seed([accepted, row(NEW, BORIS, 20)], { pickup_date: '2027-01-14', pickup_utc: '2027-01-14T08:30:00.000Z' })
    await run()
    seed([accepted, row(NEW, BORIS, 20)], { is_test: true })
    await run()
    expect(told()).toEqual([])
  })

  it('never throws', async () => {
    h.client = { from: () => { throw new Error('down') } }
    await expect(run()).resolves.toBeUndefined()
  })
})
