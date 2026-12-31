import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * Phase 97 plan 97-07 (D-08, STAT-07 driver part): changing the driver of a booking.
 * - at assigned and at the three in-progress steps the booking's driver_id follows the new driver, status untouched;
 * - a GNet booking then schedules one 'update' push so the partner receives the new chauffeur;
 * - a closed booking (completed, cancelled, no_show) is refused before anything is inserted.
 * The push helper is asserted at its seam; what the engine does with it is covered by the gnet-push tests.
 *
 * Phase 100 plan 100-09 (D-09, A-06): the two-sided "Test driver" rule, answered before the insert.
 */

const h = vi.hoisted(() => ({
  adminUser: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  push: vi.fn(),
  previous: vi.fn(),
  afterCallbacks: [] as Array<() => unknown>,
}))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: (fn: () => unknown) => { h.afterCallbacks.push(fn) } }
})
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), getAdminUser: h.adminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: h.from, rpc: h.rpc }) }))
vi.mock('@/lib/email-log', () => ({ logEmail: vi.fn().mockResolvedValue(true) }))
vi.mock('@/lib/email', () => ({ sendDriverAssignmentEmail: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/driver-cabinet/offer-notify', () => ({ notifyCabinetDriverOfOffer: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/gnet-push', () => ({ pushGnetForTransition: h.push }))
vi.mock('@/lib/driver-alerts/reassigned', () => ({ notifyPreviousDriver: h.previous }))

import { POST } from '@/app/api/admin/bookings/[id]/assign/route'

const bookingId = 'a0000001-0000-4000-8000-000000000001'
const driverId = 'a0000002-0000-4000-8000-000000000002'
const vehicleId = 'b0000001-0000-4000-8000-000000000001'

const req = () =>
  new Request(`http://localhost/api/admin/bookings/${bookingId}/assign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ driver_id: driverId }),
  })

let bookingUpdates: Array<Record<string, unknown>>
let assignmentInserts: number
let assignmentRows: Array<Record<string, unknown>>
let updateError: { message: string } | null
let insertError: { code: string; message: string } | null
let driverSelects: string[]

/** The separate read of drivers.is_test (lib/gnet-test-flag-read.ts). */
type FlagRead = { data: { is_test: boolean } | null; error: { code: string; message: string } | null }
let driverFlag: FlagRead

const testDriver = (isTest: boolean): FlagRead => ({ data: { is_test: isTest }, error: null })
const noColumn: FlagRead = { data: null, error: { code: '42703', message: 'column drivers.is_test does not exist' } }

/** Phase 104: the separate reads of the two demo marks (lib/driver-demo-flag.ts). */
type DemoRead = { data: { is_demo: boolean } | null; error: { code: string; message: string } | null }
let driverDemo: DemoRead
let bookingDemo: DemoRead
let bookingSelects: string[]

const demoMark = (isDemo: boolean): DemoRead => ({ data: { is_demo: isDemo }, error: null })
const noDemoColumn: DemoRead = { data: null, error: { code: '42703', message: 'column is_demo does not exist' } }

function install(bookingOverrides: Record<string, unknown>) {
  const booking = {
    id: bookingId,
    booking_reference: 'PRG-001',
    pickup_date: '2026-12-20',
    pickup_time: '10:00',
    origin_address: 'Prague Airport',
    destination_address: 'Old Town',
    status: 'en_route',
    booking_source: 'gnet',
    amount_eur: 150,
    vehicle_class: 'business',
    ...bookingOverrides,
  }
  h.from.mockImplementation((table: string) => {
    if (table === 'drivers') {
      return {
        select: (columns: string) => {
          driverSelects.push(columns)
          return {
            eq: () => ({
              single: async () => ({
                data: {
                  id: driverId,
                  name: 'New Driver',
                  email: 'd@example.com',
                  cabinet_enabled: false,
                  phone: '+420111222333',
                  default_vehicle_id: vehicleId,
                },
                error: null,
              }),
              maybeSingle: async () => (columns === 'is_demo' ? driverDemo : driverFlag),
            }),
          }
        },
      }
    }
    if (table === 'bookings') {
      return {
        select: (columns: string) => {
          bookingSelects.push(columns)
          return {
            eq: () => ({
              single: async () => ({ data: booking, error: null }),
              maybeSingle: async () => bookingDemo,
            }),
          }
        },
        update: (payload: Record<string, unknown>) => {
          bookingUpdates.push(payload)
          return { eq: async () => ({ data: null, error: updateError }) }
        },
      }
    }
    if (table === 'fleet_vehicles') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { id: vehicleId, vehicle_class: 'business', active: true }, error: null }),
          }),
        }),
      }
    }
    if (table === 'gnet_status_pushes') {
      // no ASSIGNED row delivered yet
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.eq = () => chain
      chain.in = () => chain
      chain.limit = async () => ({ data: [], error: null })
      return chain
    }
    if (table === 'driver_assignments') {
      return {
        insert: (row: Record<string, unknown>) => {
          assignmentRows.push(row)
          assignmentInserts++
          return {
            select: () => ({
              single: async () =>
                insertError
                  ? { data: null, error: insertError }
                  : {
                      data: { id: 'as-1', driver_id: driverId, status: 'pending', token: 't', trip_token: 'tt' },
                      error: null,
                    },
            }),
          }
        },
      }
    }
    // pricing_globals
    return {
      select: () => ({
        eq: () => ({ single: async () => ({ data: { notification_flags: { driver_assigned: false } }, error: null }) }),
      }),
    }
  })
}

async function run() {
  const res = await POST(req(), { params: Promise.resolve({ id: bookingId }) })
  for (const cb of h.afterCallbacks) await cb()
  return res
}

beforeEach(() => {
  vi.clearAllMocks()
  h.afterCallbacks.length = 0
  bookingUpdates = []
  assignmentInserts = 0
  assignmentRows = []
  updateError = null
  insertError = null
  driverSelects = []
  driverFlag = testDriver(false)
  bookingSelects = []
  driverDemo = demoMark(false)
  bookingDemo = demoMark(false)
  h.adminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
  h.push.mockResolvedValue(undefined)
})

describe('POST /api/admin/bookings/[id]/assign: driver change (D-08)', () => {
  it.each(['assigned', 'en_route', 'on_location', 'on_board'])(
    'a gnet booking at %s: driver_id updated, status untouched, one update push for the same status',
    async (status) => {
      install({ status })
      const res = await run()
      expect(res.status).toBe(201)
      expect((await res.json()).booking_status).toBe(status)
      expect(bookingUpdates).toEqual([{ driver_id: driverId }])
      // Phase 98 (D-09): the new assignment row carries the driver's default vehicle
      expect(assignmentRows).toEqual([{ booking_id: bookingId, driver_id: driverId, vehicle_id: vehicleId }])
      expect(h.rpc).not.toHaveBeenCalled()
      expect(h.push).toHaveBeenCalledTimes(1)
      expect(h.push).toHaveBeenCalledWith({
        bookingId,
        bookingSource: 'gnet',
        status,
        amountEur: 150,
        logTag: '[assign:gnet-reassign]',
        kind: 'update',
      })
    },
  )

  it.each(['en_route', 'on_location', 'on_board'])(
    'a site booking at %s: driver_id updated and nothing goes to GNet',
    async (status) => {
      install({ status, booking_source: 'website' })
      const res = await run()
      expect(res.status).toBe(201)
      expect(bookingUpdates).toEqual([{ driver_id: driverId }])
      expect(h.push).not.toHaveBeenCalled()
    },
  )

  it.each(['completed', 'cancelled', 'no_show'])(
    'a gnet booking at %s: 422 booking_closed, no assignment, no update, no push',
    async (status) => {
      install({ status })
      const res = await run()
      expect(res.status).toBe(422)
      expect((await res.json()).error).toBe('booking_closed')
      expect(assignmentInserts).toBe(0)
      expect(bookingUpdates).toEqual([])
      expect(h.push).not.toHaveBeenCalled()
    },
  )

  it('a failing driver_id update is logged and nothing is pushed', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    updateError = { message: 'boom' }
    install({ status: 'en_route' })
    const res = await run()
    expect(res.status).toBe(201)
    expect(h.push).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('[assign] bookings reassign update failed'), 'boom')
    errorSpy.mockRestore()
  })
})

describe('POST /api/admin/bookings/[id]/assign: the Test driver rule (D-09)', () => {
  const refused = async (res: Response, error: string, message: string) => {
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error, message })
    expect(assignmentInserts).toBe(0)
    expect(bookingUpdates).toEqual([])
    expect(h.afterCallbacks).toHaveLength(0)
    expect(h.push).not.toHaveBeenCalled()
  }

  it('a test booking with a driver who is not test: 422 test_driver_required, nothing written', async () => {
    install({ is_test: true })
    driverFlag = testDriver(false)
    await refused(await run(), 'test_driver_required', 'This is a test booking. Choose a driver marked Test driver.')
  })

  it('a real booking with a test driver: 422 test_driver_not_allowed, nothing written', async () => {
    install({ is_test: false })
    driverFlag = testDriver(true)
    await refused(await run(), 'test_driver_not_allowed', 'This driver is a test driver and cannot take a real booking.')
  })

  it.each([
    ['a test booking with a test driver', true, true],
    ['a real booking with a real driver', false, false],
  ])('%s proceeds as before', async (_label, bookingIsTest, driverIsTest) => {
    install({ is_test: bookingIsTest })
    driverFlag = testDriver(driverIsTest)
    const res = await run()
    expect(res.status).toBe(201)
    expect(assignmentInserts).toBe(1)
    expect(bookingUpdates).toEqual([{ driver_id: driverId }])
    expect(h.push).toHaveBeenCalledTimes(1)
  })

  it('before migration 121 (the flag column is missing) a real booking is assigned as today', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    install({})
    driverFlag = noColumn
    const res = await run()
    expect(res.status).toBe(201)
    expect(assignmentInserts).toBe(1)
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('code=42703'))
    errorSpy.mockRestore()
  })

  it('a failed flag read refuses a test booking as test_driver_required', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    install({ is_test: true })
    driverFlag = noColumn
    await refused(await run(), 'test_driver_required', 'This is a test booking. Choose a driver marked Test driver.')
    errorSpy.mockRestore()
  })

  it('the flag never rides in the driver select of the route', async () => {
    install({})
    await run()
    expect(driverSelects).toEqual(['id, name, email, cabinet_enabled, phone, default_vehicle_id', 'is_test'])
  })

  it('a refusal of the database trigger is 422 test_driver_rule and the log carries the code only', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    install({})
    insertError = { code: '23514', message: 'test_driver_rule' }
    const res = await run()
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({
      error: 'test_driver_rule',
      message: 'A TEST booking takes only a test driver, and a real booking never does. Reload the page and choose again.',
    })
    expect(bookingUpdates).toEqual([])
    expect(h.afterCallbacks).toHaveLength(0)
    const logged = errorSpy.mock.calls.map((call) => call.join(' ')).join('\n')
    expect(logged).toContain('23514')
    expect(logged).not.toContain('test_driver_rule')
    errorSpy.mockRestore()
  })

  it.each([
    ['another check violation', { code: '23514', message: 'violates check constraint "driver_assignments_status_check"' }],
    ['the rule name under another code', { code: '23505', message: 'test_driver_rule' }],
  ])('%s keeps the existing 500 answer', async (_label, error) => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    install({})
    insertError = error
    const res = await run()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Failed to create assignment' })
    errorSpy.mockRestore()
  })
})

// Phase 104 plan 104-08 (API-08, O-2; T-104-31): the demo driver of the store review takes the demo rides and nothing
// else, and no other test driver takes a demo ride. Without this the office could put the reviewer's login on a GNet
// certification trip, and a reviewer's taps would reach the partner.
describe('POST /api/admin/bookings/[id]/assign: the demo driver rule (104-08)', () => {
  const SENTENCE =
    'The demo driver takes only the three demo rides for store review, and no other driver takes them. Choose another driver.'

  const demoRide = { status: 'assigned', booking_source: 'manual', is_test: true }
  const partnerTest = { status: 'en_route', booking_source: 'gnet', is_test: true }

  function marks(booking: Record<string, unknown>, bookingIsDemo: boolean, driverIsDemo: boolean) {
    install(booking)
    driverFlag = testDriver(true)
    bookingDemo = demoMark(bookingIsDemo)
    driverDemo = demoMark(driverIsDemo)
  }

  const refused = async (res: Response) => {
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'demo_driver_rule', message: SENTENCE })
    expect(assignmentInserts).toBe(0)
    expect(bookingUpdates).toEqual([])
    expect(h.afterCallbacks).toHaveLength(0)
    expect(h.push).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  }

  it('a GNet test booking with the demo driver: 422 demo_driver_rule, no assignment row, no push', async () => {
    marks(partnerTest, false, true)
    await refused(await run())
  })

  it('a demo ride with another test driver: the same', async () => {
    marks(demoRide, true, false)
    await refused(await run())
  })

  it('a demo ride with the demo driver is assigned and nothing goes to GNet', async () => {
    marks(demoRide, true, true)
    const res = await run()
    expect(res.status).toBe(201)
    expect(assignmentRows).toEqual([{ booking_id: bookingId, driver_id: driverId, vehicle_id: vehicleId }])
    expect(bookingUpdates).toEqual([{ driver_id: driverId }])
    expect(h.push).not.toHaveBeenCalled()
  })

  it('a GNet test booking with an ordinary test driver is assigned and pushed as before', async () => {
    marks(partnerTest, false, false)
    const res = await run()
    expect(res.status).toBe(201)
    expect(assignmentInserts).toBe(1)
    expect(h.push).toHaveBeenCalledTimes(1)
  })

  it('a test pair reads each demo mark on its own, never inside the selects of the route', async () => {
    marks(demoRide, true, true)
    await run()
    expect(driverSelects).toEqual(['id, name, email, cabinet_enabled, phone, default_vehicle_id', 'is_test', 'is_demo'])
    expect(bookingSelects).toHaveLength(2)
    expect(bookingSelects[0]).not.toContain('is_demo')
    expect(bookingSelects[1]).toBe('is_demo')
  })

  it('a real booking with a real driver: not one additional read', async () => {
    install({})
    const res = await run()
    expect(res.status).toBe(201)
    expect(driverSelects).toEqual(['id, name, email, cabinet_enabled, phone, default_vehicle_id', 'is_test'])
    expect(bookingSelects).toHaveLength(1)
    expect(bookingSelects[0]).not.toContain('is_demo')
  })

  it('before migration 126 (no is_demo column) a GNet test booking is assigned as today', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    install(partnerTest)
    driverFlag = testDriver(true)
    bookingDemo = noDemoColumn
    driverDemo = noDemoColumn
    const res = await run()
    expect(res.status).toBe(201)
    expect(assignmentInserts).toBe(1)
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('[driver-demo-flag]'))
    errorSpy.mockRestore()
  })

  it('the demo driver is refused also when only the mark of the booking cannot be read', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    marks(demoRide, true, true)
    bookingDemo = noDemoColumn
    await refused(await run())
    errorSpy.mockRestore()
  })

  it('a refusal of the database trigger is 422 with the same body and the log carries ids and the code only', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    install({})
    insertError = { code: '23514', message: 'demo_driver_rule' }
    const res = await run()
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'demo_driver_rule', message: SENTENCE })
    expect(bookingUpdates).toEqual([])
    expect(h.afterCallbacks).toHaveLength(0)
    expect(errorSpy.mock.calls).toEqual([[`[assign] insert refused booking=${bookingId} driver=${driverId} code=23514`]])
    errorSpy.mockRestore()
  })

  it('the demo rule name under another code keeps the existing 500 answer', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    install({})
    insertError = { code: '23505', message: 'demo_driver_rule' }
    const res = await run()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Failed to create assignment' })
    errorSpy.mockRestore()
  })
})

describe('the driver who had the trip before (Phase 106)', () => {
  it('is handed over after the answer, with the driver the booking named before', async () => {
    install({ status: 'assigned', booking_source: 'website', driver_id: 'a0000009-0000-4000-8000-000000000009' })
    h.previous.mockReset().mockResolvedValue(undefined)
    const res = await POST(req(), { params: Promise.resolve({ id: bookingId }) })
    expect(res.status).toBe(201)
    const { assignment } = await res.json()
    expect(h.previous).not.toHaveBeenCalled()
    for (const fn of h.afterCallbacks) await fn()
    expect(h.previous.mock.calls).toEqual([
      [{ bookingId, newAssignmentId: assignment.id, previousDriverId: 'a0000009-0000-4000-8000-000000000009' }],
    ])
  })

  it('hears nothing about a refused assignment', async () => {
    install({ status: 'completed' })
    h.previous.mockReset()
    expect((await POST(req(), { params: Promise.resolve({ id: bookingId }) })).status).toBe(422)
    for (const fn of h.afterCallbacks) await fn()
    expect(h.previous).not.toHaveBeenCalled()
  })
})
