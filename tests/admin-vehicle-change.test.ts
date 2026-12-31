import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * Phase 98 plan 98-07 task 2 (STAT-07; D-07, D-08, D-09, D-10, D-11): the office changes the vehicle of a running trip.
 * The change is an in-place UPDATE of the current assignment row: no insert, so the driver's accepted state stays.
 */

const h = vi.hoisted(() => ({
  adminUser: vi.fn(),
  from: vi.fn(),
  push: vi.fn(),
  driverPush: vi.fn(),
  loadCurrent: vi.fn(),
  afterCallbacks: [] as Array<() => unknown>,
}))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: (fn: () => unknown) => { h.afterCallbacks.push(fn) } }
})
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), getAdminUser: h.adminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: h.from }) }))
vi.mock('@/lib/gnet-push', () => ({ pushGnetForTransition: h.push }))
vi.mock('@/lib/driver-cabinet/push', () => ({ sendDriverPush: h.driverPush }))
vi.mock('@/lib/fleet-vehicle', () => ({ loadCurrentAssignment: h.loadCurrent }))

import { PATCH } from '@/app/api/admin/bookings/[id]/vehicle/route'

const bookingId = 'a0000001-0000-4000-8000-000000000001'
const driverId = 'a0000002-0000-4000-8000-000000000002'
const assignmentId = 'a0000003-0000-4000-8000-000000000003'
const V1 = 'b0000001-0000-4000-8000-000000000001'
const V2 = 'b0000002-0000-4000-8000-000000000002'
const V_OFF = 'b0000004-0000-4000-8000-000000000004'
const V_UNKNOWN = 'b0000009-0000-4000-8000-000000000009'

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  make: 'Mercedes-Benz',
  model: 'S-Class',
  color: 'Black',
  plate: '1AB 2345',
  year: 2024,
  vehicle_class: 'first_class',
  active: true,
  ...over,
})

const FLEET: Record<string, ReturnType<typeof row>> = {
  [V1]: row(V1, { model: 'E-Class', plate: '5E1 0001', vehicle_class: 'business' }),
  [V2]: row(V2),
  [V_OFF]: row(V_OFF, { active: false }),
}

let assignmentUpdates: Array<{ patch: Record<string, unknown>; eq: [string, unknown] }>
let assignmentInserts: number
let audits: Array<Record<string, unknown>>
let auditError: { message: string } | null
let booking: Record<string, unknown> | null
// Phase 100 (D-09): the separate drivers.is_test read of lib/gnet-test-flag-read.ts.
let driverFlag: { data: { is_test: boolean } | null; error: { code: string } | null }
let driverFlagReads: Array<[string, string]>

const req = (body: unknown, rawBody?: string) =>
  new Request(`http://localhost/api/admin/bookings/${bookingId}/vehicle`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: rawBody ?? JSON.stringify(body),
  })

function install(over: Record<string, unknown> = {}) {
  booking = {
    id: bookingId,
    status: 'en_route',
    booking_source: 'gnet',
    vehicle_class: 'business',
    booking_reference: 'PRG-001',
    amount_eur: 150,
    ...over,
  }
  h.from.mockImplementation((table: string) => {
    if (table === 'bookings') {
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: booking, error: null }) }) }) }
    }
    if (table === 'drivers') {
      return {
        select: (cols: string) => ({
          eq: (_c: string, id: string) => ({
            maybeSingle: async () => {
              driverFlagReads.push([cols, id])
              return driverFlag
            },
          }),
        }),
      }
    }
    if (table === 'fleet_vehicles') {
      return {
        select: () => ({
          eq: (_c: string, id: string) => ({ maybeSingle: async () => ({ data: FLEET[id] ?? null, error: null }) }),
        }),
      }
    }
    if (table === 'driver_assignments') {
      return {
        update: (patch: Record<string, unknown>) => ({
          eq: async (col: string, val: unknown) => {
            assignmentUpdates.push({ patch, eq: [col, val] })
            return { data: null, error: null }
          },
        }),
        insert: () => {
          assignmentInserts++
          return Promise.resolve({ error: null })
        },
      }
    }
    if (table === 'booking_edit_audit_log') {
      return {
        insert: async (rows: Array<Record<string, unknown>>) => {
          audits.push(...rows)
          return { error: auditError }
        },
      }
    }
    throw new Error(`unexpected table ${table}`)
  })
}

async function run(body: unknown, rawBody?: string) {
  const res = await PATCH(req(body, rawBody), { params: Promise.resolve({ id: bookingId }) })
  for (const cb of h.afterCallbacks) await cb()
  return res
}

beforeEach(() => {
  vi.clearAllMocks()
  h.afterCallbacks.length = 0
  assignmentUpdates = []
  assignmentInserts = 0
  audits = []
  auditError = null
  driverFlag = { data: { is_test: false }, error: null }
  driverFlagReads = []
  h.adminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
  h.push.mockResolvedValue(undefined)
  h.driverPush.mockResolvedValue({ sent: 1, pruned: 0 })
  h.loadCurrent.mockResolvedValue({ assignmentId, driverId, assignmentStatus: 'accepted', vehicle: FLEET[V1] })
})

describe('PATCH /api/admin/bookings/[id]/vehicle: the change (D-08, D-09, D-10, D-11)', () => {
  it('partner booking at en_route: one in-place update, no insert, a GNet update and a driver push', async () => {
    install()
    const res = await run({ vehicle_id: V2 })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(json.booking_status).toBe('en_route')
    expect(json.vehicle.id).toBe(V2)

    expect(assignmentUpdates).toEqual([{ patch: { vehicle_id: V2 }, eq: ['id', assignmentId] }])
    expect(assignmentInserts).toBe(0)

    expect(h.push).toHaveBeenCalledTimes(1)
    expect(h.push).toHaveBeenCalledWith({
      bookingId,
      bookingSource: 'gnet',
      status: 'en_route',
      amountEur: 150,
      logTag: '[vehicle:gnet-update]',
      kind: 'update',
    })
    expect(h.driverPush).toHaveBeenCalledTimes(1)
    const [, pushedDriver, payload] = h.driverPush.mock.calls[0]
    expect(pushedDriver).toBe(driverId)
    expect(payload).toEqual({
      title: 'Vehicle changed',
      body: 'PRG-001: Mercedes-Benz S-Class, 1AB 2345. Open the trip to check.',
      url: '/driver/rides',
      tag: `vehicle-changed-${bookingId}`,
      alert: expect.objectContaining({ kind: 'vehicle_changed', eventKey: expect.stringMatching(/^vehicle:/) }),
    })
  })

  it('site booking: no GNet push, the driver push is still sent', async () => {
    install({ booking_source: 'website' })
    const res = await run({ vehicle_id: V2 })
    expect(res.status).toBe(200)
    expect(h.push).not.toHaveBeenCalled()
    expect(h.driverPush).toHaveBeenCalledTimes(1)
    expect(assignmentInserts).toBe(0)
  })

  it('site booking, vehicle_id null: 200, the vehicle is cleared, no driver push', async () => {
    install({ booking_source: 'website' })
    const res = await run({ vehicle_id: null })
    expect(res.status).toBe(200)
    expect((await res.json()).vehicle).toBeNull()
    expect(assignmentUpdates).toEqual([{ patch: { vehicle_id: null }, eq: ['id', assignmentId] }])
    expect(h.push).not.toHaveBeenCalled()
    expect(h.driverPush).not.toHaveBeenCalled()
  })

  it.each(['completed', 'cancelled', 'no_show'])('a %s booking: 422 booking_closed, nothing written', async (status) => {
    install({ status })
    const res = await run({ vehicle_id: V2 })
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('booking_closed')
    expect(assignmentUpdates).toEqual([])
    expect(assignmentInserts).toBe(0)
    expect(h.push).not.toHaveBeenCalled()
    expect(h.driverPush).not.toHaveBeenCalled()
  })

  it('no current assignment: 422 no_assignment', async () => {
    install()
    h.loadCurrent.mockResolvedValue(null)
    const res = await run({ vehicle_id: V2 })
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('no_assignment')
    expect(assignmentUpdates).toEqual([])
  })

  it('the same vehicle: 200 unchanged, no update, no audit, no push', async () => {
    install()
    const res = await run({ vehicle_id: V1 })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, unchanged: true })
    expect(assignmentUpdates).toEqual([])
    expect(audits).toEqual([])
    expect(h.push).not.toHaveBeenCalled()
    expect(h.driverPush).not.toHaveBeenCalled()
  })

  it('partner booking, vehicle_id null: 422 vehicle_required', async () => {
    install()
    const res = await run({ vehicle_id: null })
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('vehicle_required')
    expect(assignmentUpdates).toEqual([])
  })

  it('unknown vehicle: 422 vehicle_not_found', async () => {
    install()
    const res = await run({ vehicle_id: V_UNKNOWN })
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('vehicle_not_found')
    expect(assignmentUpdates).toEqual([])
  })

  it('switched-off vehicle: 422 vehicle_inactive', async () => {
    install()
    const res = await run({ vehicle_id: V_OFF })
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('vehicle_inactive')
    expect(assignmentUpdates).toEqual([])
  })

  it('a lower class than the booked one: 422 vehicle_class_not_allowed (D-07)', async () => {
    install({ vehicle_class: 'first_class' })
    h.loadCurrent.mockResolvedValue({ assignmentId, driverId, assignmentStatus: 'accepted', vehicle: FLEET[V2] })
    const refused = await run({ vehicle_id: V1 })
    expect(refused.status).toBe(422)
    expect((await refused.json()).error).toBe('vehicle_class_not_allowed')
    expect(assignmentUpdates).toEqual([])
  })

  it('never inserts an assignment row in any case', async () => {
    install()
    await run({ vehicle_id: V2 })
    await run({ vehicle_id: V_OFF })
    await run({ vehicle_id: null })
    h.loadCurrent.mockResolvedValue(null)
    await run({ vehicle_id: V2 })
    expect(assignmentInserts).toBe(0)
  })
})

describe('PATCH /api/admin/bookings/[id]/vehicle: audit (T-98-21)', () => {
  it('writes one audit row with the old and new short label and the operator', async () => {
    install()
    await run({ vehicle_id: V2 })
    expect(audits).toEqual([
      {
        booking_id: bookingId,
        field: 'vehicle',
        old_value: 'E-Class · 5E1 0001',
        new_value: 'S-Class · 1AB 2345',
        operator_id: 'admin-1',
      },
    ])
  })

  it('uses - for a missing old or new vehicle', async () => {
    install({ booking_source: 'website' })
    h.loadCurrent.mockResolvedValue({ assignmentId, driverId, assignmentStatus: 'accepted', vehicle: null })
    await run({ vehicle_id: V2 })
    expect(audits[0]).toMatchObject({ old_value: '-', new_value: 'S-Class · 1AB 2345' })

    audits = []
    h.loadCurrent.mockResolvedValue({ assignmentId, driverId, assignmentStatus: 'accepted', vehicle: FLEET[V1] })
    await run({ vehicle_id: null })
    expect(audits[0]).toMatchObject({ old_value: 'E-Class · 5E1 0001', new_value: '-' })
  })

  it('a failing audit insert is logged and does not fail the answer', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    auditError = { message: 'audit boom' }
    install()
    const res = await run({ vehicle_id: V2 })
    expect(res.status).toBe(200)
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('audit insert failed'), 'audit boom')
    errorSpy.mockRestore()
  })
})

describe('PATCH /api/admin/bookings/[id]/vehicle: request handling', () => {
  it('unauthenticated: 401, forbidden: 403', async () => {
    install()
    h.adminUser.mockResolvedValue({ user: null, error: '401' })
    expect((await run({ vehicle_id: V2 })).status).toBe(401)
    h.adminUser.mockResolvedValue({ user: null, error: '403' })
    expect((await run({ vehicle_id: V2 })).status).toBe(403)
  })

  it('invalid booking id: 400', async () => {
    install()
    const res = await PATCH(req({ vehicle_id: V2 }), { params: Promise.resolve({ id: 'nope' }) })
    expect(res.status).toBe(400)
  })

  it('invalid JSON: 400', async () => {
    install()
    const res = await run(undefined, '{not json')
    expect(res.status).toBe(400)
  })

  it('unknown key, missing key or a malformed id: 422', async () => {
    install()
    expect((await run({ vehicle_id: V2, extra: 1 })).status).toBe(422)
    expect((await run({})).status).toBe(422)
    expect((await run({ vehicle_id: 'x' })).status).toBe(422)
    expect(assignmentUpdates).toEqual([])
  })

  it('a missing booking: 404', async () => {
    install()
    h.from.mockImplementation((table: string) => {
      if (table === 'bookings') {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }
      }
      throw new Error(`unexpected table ${table}`)
    })
    expect((await run({ vehicle_id: V2 })).status).toBe(404)
  })

  it('a failing assignment read: 500 and nothing written', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    install()
    h.loadCurrent.mockRejectedValue(new Error('assignment read failed'))
    const res = await run({ vehicle_id: V2 })
    expect(res.status).toBe(500)
    expect(assignmentUpdates).toEqual([])
    errorSpy.mockRestore()
  })
})

describe('PATCH /api/admin/bookings/[id]/vehicle: no notice to a real driver about a test booking (D-09)', () => {
  it('test booking, real driver: saved and answered as before, no driver push, one code-only log line', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    install({ is_test: true })
    const res = await run({ vehicle_id: V2 })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, vehicle: FLEET[V2], booking_status: 'en_route' })
    expect(assignmentUpdates).toEqual([{ patch: { vehicle_id: V2 }, eq: ['id', assignmentId] }])
    expect(h.driverPush).not.toHaveBeenCalled()
    // D-04: the flag changes nothing GNet sees.
    expect(h.push).toHaveBeenCalledTimes(1)
    expect(driverFlagReads).toEqual([['is_test', driverId]])
    expect(logSpy.mock.calls).toEqual([[`[vehicle] notice skipped booking=${bookingId} code=test_booking_real_driver`]])
    logSpy.mockRestore()
  })

  it('test booking, test driver: the push is sent as before (D-08)', async () => {
    install({ is_test: true })
    driverFlag = { data: { is_test: true }, error: null }
    expect((await run({ vehicle_id: V2 })).status).toBe(200)
    expect(h.driverPush).toHaveBeenCalledTimes(1)
    expect(h.driverPush.mock.calls[0][1]).toBe(driverId)
    expect(h.driverPush.mock.calls[0][2]).toMatchObject({ title: 'Vehicle changed' })
  })

  it('real booking, real driver: the push is sent and the driver flag is not read', async () => {
    install({ is_test: false })
    expect((await run({ vehicle_id: V2 })).status).toBe(200)
    expect(h.driverPush).toHaveBeenCalledTimes(1)
    expect(driverFlagReads).toEqual([])
  })

  it('the driver flag cannot be read: the push is sent', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    install({ is_test: true })
    driverFlag = { data: null, error: { code: '42703' } }
    expect((await run({ vehicle_id: V2 })).status).toBe(200)
    expect(h.driverPush).toHaveBeenCalledTimes(1)
    errorSpy.mockRestore()
  })
})
