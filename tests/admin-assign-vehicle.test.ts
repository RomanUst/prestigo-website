import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * Phase 98 plan 98-07 task 1 (STAT-04, STAT-05; D-01, D-05, D-06, D-07, D-09, D-13): assigning a driver with a vehicle.
 * The route is the single writer of the assignment, so the vehicle rules are enforced here, not in the browser.
 */

const h = vi.hoisted(() => ({
  adminUser: vi.fn(),
  from: vi.fn(),
  push: vi.fn(),
  advance: vi.fn(),
  afterCallbacks: [] as Array<() => unknown>,
}))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: (fn: () => unknown) => { h.afterCallbacks.push(fn) } }
})
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), getAdminUser: h.adminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: h.from }) }))
vi.mock('@/lib/email-log', () => ({ logEmail: vi.fn().mockResolvedValue(true) }))
vi.mock('@/lib/email', () => ({ sendDriverAssignmentEmail: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/driver-cabinet/offer-notify', () => ({ notifyCabinetDriverOfOffer: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/gnet-push', () => ({ pushGnetForTransition: h.push }))
vi.mock('@/lib/booking-status-service', () => ({ advanceBookingStatus: h.advance }))

import { POST } from '@/app/api/admin/bookings/[id]/assign/route'

const bookingId = 'a0000001-0000-4000-8000-000000000001'
const driverId = 'a0000002-0000-4000-8000-000000000002'
const V_BUSINESS = 'b0000001-0000-4000-8000-000000000001'
const V_FIRST = 'b0000002-0000-4000-8000-000000000002'
const V_VAN = 'b0000003-0000-4000-8000-000000000003'
const V_OFF = 'b0000004-0000-4000-8000-000000000004'
const V_UNKNOWN = 'b0000009-0000-4000-8000-000000000009'

const FLEET: Record<string, { id: string; vehicle_class: string; active: boolean }> = {
  [V_BUSINESS]: { id: V_BUSINESS, vehicle_class: 'business', active: true },
  [V_FIRST]: { id: V_FIRST, vehicle_class: 'first_class', active: true },
  [V_VAN]: { id: V_VAN, vehicle_class: 'business_van', active: true },
  [V_OFF]: { id: V_OFF, vehicle_class: 'business', active: false },
}

let inserts: Array<Record<string, unknown>>
let fleetReads: string[]
let ledgerRows: Array<{ id: string }>
let ledgerQueries: Array<Array<[string, unknown]>>

const req = (body: Record<string, unknown>) =>
  new Request(`http://localhost/api/admin/bookings/${bookingId}/assign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

function install(opts: {
  booking?: Record<string, unknown>
  driver?: Record<string, unknown>
}) {
  const booking = {
    id: bookingId,
    booking_reference: 'PRG-001',
    pickup_date: '2026-12-20',
    pickup_time: '10:00',
    origin_address: 'Prague Airport',
    destination_address: 'Old Town',
    status: 'confirmed',
    booking_source: 'gnet',
    amount_eur: 150,
    vehicle_class: 'business',
    ...opts.booking,
  }
  const driver = {
    id: driverId,
    name: 'New Driver',
    email: 'd@example.com',
    cabinet_enabled: false,
    phone: '+420111222333',
    default_vehicle_id: null,
    ...opts.driver,
  }
  h.from.mockImplementation((table: string) => {
    if (table === 'drivers') {
      // maybeSingle serves the separate drivers.is_test read (100-09): the fixture driver is not a test driver
      const read = async () => ({ data: driver, error: null })
      return { select: () => ({ eq: () => ({ single: read, maybeSingle: read }) }) }
    }
    if (table === 'bookings') {
      return {
        select: () => ({ eq: () => ({ single: async () => ({ data: booking, error: null }) }) }),
        update: () => ({ eq: async () => ({ data: null, error: null }) }),
      }
    }
    if (table === 'fleet_vehicles') {
      return {
        select: () => ({
          eq: (_col: string, id: string) => {
            fleetReads.push(id)
            return { maybeSingle: async () => ({ data: FLEET[id] ?? null, error: null }) }
          },
        }),
      }
    }
    if (table === 'driver_assignments') {
      return {
        insert: (row: Record<string, unknown>) => {
          inserts.push(row)
          return {
            select: () => ({
              single: async () => ({
                data: { id: 'as-1', driver_id: driverId, status: 'pending', token: 't', trip_token: 'tt', vehicle_id: row.vehicle_id ?? null },
                error: null,
              }),
            }),
          }
        },
      }
    }
    if (table === 'gnet_status_pushes') {
      const query: Array<[string, unknown]> = []
      ledgerQueries.push(query)
      const chain: Record<string, unknown> = {}
      const add = (name: string) => (...args: unknown[]) => {
        query.push([name, args])
        return chain
      }
      chain.select = add('select')
      chain.eq = add('eq')
      chain.in = add('in')
      chain.limit = () => Promise.resolve({ data: ledgerRows, error: null })
      return chain
    }
    // pricing_globals
    return {
      select: () => ({
        eq: () => ({ single: async () => ({ data: { notification_flags: { driver_assigned: false } }, error: null }) }),
      }),
    }
  })
}

async function run(body: Record<string, unknown>) {
  const res = await POST(req(body), { params: Promise.resolve({ id: bookingId }) })
  for (const cb of h.afterCallbacks) await cb()
  return res
}

beforeEach(() => {
  vi.clearAllMocks()
  h.afterCallbacks.length = 0
  inserts = []
  fleetReads = []
  ledgerRows = []
  ledgerQueries = []
  h.adminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
  h.push.mockResolvedValue(undefined)
  h.advance.mockResolvedValue({ ok: true })
})

describe('POST /api/admin/bookings/[id]/assign: vehicle (D-01, D-06, D-07, D-09)', () => {
  it('partner booking with an upgrade vehicle: 201 and the vehicle is written in the same insert', async () => {
    install({})
    const res = await run({ driver_id: driverId, vehicle_id: V_FIRST })
    expect(res.status).toBe(201)
    expect(inserts).toEqual([{ booking_id: bookingId, driver_id: driverId, vehicle_id: V_FIRST }])
    expect((await res.json()).assignment.vehicle_id).toBe(V_FIRST)
  })

  it('an absent vehicle_id takes the active, allowed default of the driver', async () => {
    install({ driver: { default_vehicle_id: V_BUSINESS } })
    const res = await run({ driver_id: driverId })
    expect(res.status).toBe(201)
    expect(inserts).toEqual([{ booking_id: bookingId, driver_id: driverId, vehicle_id: V_BUSINESS }])
  })

  it('an explicit null means no vehicle, even when the driver has a default', async () => {
    install({ booking: { booking_source: 'website' }, driver: { default_vehicle_id: V_BUSINESS } })
    const res = await run({ driver_id: driverId, vehicle_id: null })
    expect(res.status).toBe(201)
    expect(inserts).toEqual([{ booking_id: bookingId, driver_id: driverId, vehicle_id: null }])
    expect(fleetReads).toEqual([])
  })

  it('partner booking with no vehicle and no usable default: 422 vehicle_required, no insert (D-06)', async () => {
    install({})
    const res = await run({ driver_id: driverId })
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('vehicle_required')
    expect(inserts).toEqual([])
  })

  it('partner booking, explicit null: 422 vehicle_required', async () => {
    install({ driver: { default_vehicle_id: V_BUSINESS } })
    const res = await run({ driver_id: driverId, vehicle_id: null })
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('vehicle_required')
    expect(inserts).toEqual([])
  })

  it('an unusable default (switched off) falls back to no vehicle: partner 422, site 201 with null', async () => {
    install({ driver: { default_vehicle_id: V_OFF } })
    const partner = await run({ driver_id: driverId })
    expect(partner.status).toBe(422)
    expect((await partner.json()).error).toBe('vehicle_required')
    expect(inserts).toEqual([])

    install({ booking: { booking_source: 'website' }, driver: { default_vehicle_id: V_OFF } })
    const site = await run({ driver_id: driverId })
    expect(site.status).toBe(201)
    expect(inserts).toEqual([{ booking_id: bookingId, driver_id: driverId, vehicle_id: null }])
  })

  it('a default of a lower class than the booking falls back to no vehicle (never a downgrade)', async () => {
    install({ booking: { vehicle_class: 'first_class' }, driver: { default_vehicle_id: V_BUSINESS } })
    const res = await run({ driver_id: driverId })
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('vehicle_required')
    expect(inserts).toEqual([])
  })

  it('a site booking may be assigned with no vehicle', async () => {
    install({ booking: { booking_source: 'website' } })
    const res = await run({ driver_id: driverId, vehicle_id: null })
    expect(res.status).toBe(201)
    expect(inserts).toEqual([{ booking_id: bookingId, driver_id: driverId, vehicle_id: null }])
  })

  it('an unknown vehicle: 422 vehicle_not_found', async () => {
    install({})
    const res = await run({ driver_id: driverId, vehicle_id: V_UNKNOWN })
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('vehicle_not_found')
    expect(inserts).toEqual([])
  })

  it('a switched-off vehicle: 422 vehicle_inactive', async () => {
    install({})
    const res = await run({ driver_id: driverId, vehicle_id: V_OFF })
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('vehicle_inactive')
    expect(inserts).toEqual([])
  })

  it('a lower class than the booked one: 422 vehicle_class_not_allowed (D-07)', async () => {
    install({ booking: { vehicle_class: 'first_class' } })
    const res = await run({ driver_id: driverId, vehicle_id: V_BUSINESS })
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('vehicle_class_not_allowed')
    expect(inserts).toEqual([])
  })

  it('a van booking refuses a first class vehicle and a business booking accepts a van', async () => {
    install({ booking: { vehicle_class: 'business_van' } })
    const refused = await run({ driver_id: driverId, vehicle_id: V_FIRST })
    expect(refused.status).toBe(422)
    expect((await refused.json()).error).toBe('vehicle_class_not_allowed')

    install({})
    const ok = await run({ driver_id: driverId, vehicle_id: V_VAN })
    expect(ok.status).toBe(201)
  })

  it('a malformed vehicle_id is a 400 and nothing is written', async () => {
    install({})
    const res = await run({ driver_id: driverId, vehicle_id: 'not-a-uuid' })
    expect(res.status).toBe(400)
    expect(inserts).toEqual([])
  })

  it('a closed booking still answers booking_closed before any vehicle check', async () => {
    install({ booking: { status: 'cancelled' } })
    const res = await run({ driver_id: driverId, vehicle_id: V_UNKNOWN })
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('booking_closed')
    expect(fleetReads).toEqual([])
  })
})

describe('POST /api/admin/bookings/[id]/assign: partner driver phone (STAT-04, D-13)', () => {
  it.each([['empty', ''], ['spaces only', '   '], ['null', null]])(
    'partner booking, driver phone %s: 422 driver_phone_missing before any insert',
    async (_label, phone) => {
      install({ driver: { phone } })
      const res = await run({ driver_id: driverId, vehicle_id: V_FIRST })
      expect(res.status).toBe(422)
      expect((await res.json()).error).toBe('driver_phone_missing')
      expect(inserts).toEqual([])
    },
  )

  it('a site booking does not need a driver phone', async () => {
    install({ booking: { booking_source: 'website' }, driver: { phone: '' } })
    const res = await run({ driver_id: driverId, vehicle_id: null })
    expect(res.status).toBe(201)
  })

  it('vehicle_required is reported before driver_phone_missing', async () => {
    install({ driver: { phone: '' } })
    const res = await run({ driver_id: driverId })
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('vehicle_required')
  })
})

describe('POST /api/admin/bookings/[id]/assign: update push after a release (D-05, D-10)', () => {
  it('first assign, ASSIGNED already delivered: the status service runs and one update push is scheduled', async () => {
    ledgerRows = [{ id: 'row-1' }]
    install({})
    const res = await run({ driver_id: driverId, vehicle_id: V_FIRST })
    expect(res.status).toBe(201)
    expect(h.advance).toHaveBeenCalledTimes(1)
    expect(h.push).toHaveBeenCalledTimes(1)
    expect(h.push).toHaveBeenCalledWith({
      bookingId,
      bookingSource: 'gnet',
      status: 'assigned',
      amountEur: 150,
      logTag: '[assign:gnet-after-release]',
      kind: 'update',
    })
    // the ledger is asked for a delivered or sending ASSIGNED status row only
    const calls = ledgerQueries[0]
    expect(calls).toContainEqual(['eq', ['booking_id', bookingId]])
    expect(calls).toContainEqual(['eq', ['code', 'ASSIGNED']])
    expect(calls).toContainEqual(['eq', ['kind', 'status']])
    expect(calls).toContainEqual(['in', ['state', ['delivered', 'sending']]])
  })

  it('first assign with no ASSIGNED row yet: no update push', async () => {
    ledgerRows = []
    install({})
    const res = await run({ driver_id: driverId, vehicle_id: V_FIRST })
    expect(res.status).toBe(201)
    expect(h.push).not.toHaveBeenCalled()
  })

  it('a site booking never reads the ledger and never pushes', async () => {
    install({ booking: { booking_source: 'website' } })
    const res = await run({ driver_id: driverId, vehicle_id: null })
    expect(res.status).toBe(201)
    expect(ledgerQueries).toEqual([])
    expect(h.push).not.toHaveBeenCalled()
  })

  it('a lost compare-and-set plans no update push', async () => {
    ledgerRows = [{ id: 'row-1' }]
    h.advance.mockResolvedValue({ ok: false, code: 'conflict', currentStatus: 'cancelled' })
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    install({})
    const res = await run({ driver_id: driverId, vehicle_id: V_FIRST })
    expect(res.status).toBe(201)
    expect(h.push).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('a failing ledger read is logged and never fails the assignment', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    install({})
    const original = h.from.getMockImplementation()!
    h.from.mockImplementation((table: string) => {
      if (table === 'gnet_status_pushes') throw new Error('boom')
      return original(table)
    })
    const res = await run({ driver_id: driverId, vehicle_id: V_FIRST })
    expect(res.status).toBe(201)
    expect(h.push).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('[assign] ledger read failed'))
    errorSpy.mockRestore()
  })

  it('the reassign branch inserts the new row with the chosen vehicle and keeps its single update push', async () => {
    install({ booking: { status: 'assigned' } })
    const res = await run({ driver_id: driverId, vehicle_id: V_FIRST })
    expect(res.status).toBe(201)
    expect(inserts).toEqual([{ booking_id: bookingId, driver_id: driverId, vehicle_id: V_FIRST }])
    expect(h.push).toHaveBeenCalledTimes(1)
    expect(h.push).toHaveBeenCalledWith(expect.objectContaining({ logTag: '[assign:gnet-reassign]', kind: 'update' }))
  })
})
