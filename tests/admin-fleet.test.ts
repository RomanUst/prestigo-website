// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockGetAdminUser, mockFrom, mockRpc } = vi.hoisted(() => ({
  mockGetAdminUser: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
}))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: () => {} }
})
vi.mock('@/lib/fleet-release-notify', async () => ({
  ...(await vi.importActual<typeof import('@/lib/fleet-release-notify')>('@/lib/fleet-release-notify')),
  notifyReleasedDrivers: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({ getAdminUser: mockGetAdminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom, rpc: mockRpc }) }))

import { GET, POST } from '@/app/api/admin/fleet/route'
import { PATCH } from '@/app/api/admin/fleet/[id]/route'
import { GET as GET_TRIPS } from '@/app/api/admin/fleet/[id]/trips/route'

type Result = { data?: unknown; error?: { code?: string; message: string } | null }
type Call = { table: string; ops: Array<[string, unknown[]]> }

// One queued result per from(table) call; every chained method returns the same thenable builder.
let queues: Record<string, Result[]>
let calls: Call[]

function builder(table: string) {
  const entry: Call = { table, ops: [] }
  calls.push(entry)
  const result: Result = queues[table]?.shift() ?? { data: null, error: null }
  const b: unknown = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === 'then') return (res: (v: Result) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(result).then(res, rej)
        return (...args: unknown[]) => {
          entry.ops.push([prop, args])
          return b
        }
      },
    },
  )
  return b
}

const opsOf = (table: string) => calls.filter((c) => c.table === table)
const hasOp = (call: Call, name: string, ...args: unknown[]) =>
  call.ops.some(([n, a]) => n === name && args.every((x, i) => JSON.stringify(a[i]) === JSON.stringify(x)))

const VEHICLE = {
  id: '22222222-2222-4222-8222-222222222222',
  make: 'Mercedes-Benz',
  model: 'E-Class',
  color: 'Black',
  plate: '1AB 2345',
  year: 2023,
  vehicle_class: 'business',
  active: true,
}
const D1 = '33333333-3333-4333-8333-333333333333'
const D2 = '44444444-4444-4444-8444-444444444444'

const post = (body: unknown, raw = false) =>
  POST(
    new Request('https://rideprestigo.com/api/admin/fleet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: raw ? (body as string) : JSON.stringify(body),
    }),
  )

const valid = { make: 'Mercedes-Benz', model: 'E-Class', color: 'Black', plate: '1ab  2345', year: 2023, vehicle_class: 'business' }

beforeEach(() => {
  vi.clearAllMocks()
  queues = {}
  calls = []
  mockFrom.mockImplementation((table: string) => builder(table))
  mockGetAdminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
})

describe('POST /api/admin/fleet', () => {
  it('401 without an admin and 403 for a non-admin, before anything is read or written', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    expect((await post(valid)).status).toBe(401)
    mockGetAdminUser.mockResolvedValue({ user: null, error: '403' })
    expect((await post(valid)).status).toBe(403)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('413 for an oversized body', async () => {
    const big = new Request('https://rideprestigo.com/api/admin/fleet', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': '999999' },
      body: '{}',
    })
    expect((await POST(big)).status).toBe(413)
    expect(mockGetAdminUser).not.toHaveBeenCalled()
  })

  it('400 for unparseable JSON', async () => {
    expect((await post('{nope', true)).status).toBe(400)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('422 for an unknown key, a bad plate, a missing colour and a year out of range', async () => {
    for (const body of [
      { ...valid, extra: 1 },
      { ...valid, plate: '1AB_2345' },
      { ...valid, color: undefined },
      { ...valid, year: 1989 },
      { ...valid, year: new Date().getUTCFullYear() + 2 },
      { ...valid, vehicle_class: 'economy' },
      { ...valid, make: '   ' },
      { ...valid, default_driver_ids: ['nope'] },
    ]) {
      const res = await post(body)
      expect(res.status).toBe(422)
      expect((await res.json()).details).toBeDefined()
    }
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('stores the normalised plate and answers 201 with the vehicle', async () => {
    queues.fleet_vehicles = [{ data: VEHICLE, error: null }]
    const res = await post(valid)
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ vehicle: VEHICLE, defaultFor: [] })
    const insert = opsOf('fleet_vehicles')[0].ops.find(([n]) => n === 'insert')
    expect(insert?.[1][0]).toMatchObject({ plate: '1AB 2345', make: 'Mercedes-Benz', year: 2023, vehicle_class: 'business' })
  })

  it('a null or missing year is stored as null', async () => {
    queues.fleet_vehicles = [{ data: { ...VEHICLE, year: null }, error: null }]
    const { year: _year, ...noYear } = valid
    void _year
    expect((await post(noYear)).status).toBe(201)
    const insert = opsOf('fleet_vehicles')[0].ops.find(([n]) => n === 'insert')
    expect((insert?.[1][0] as { year: unknown }).year).toBeNull()
  })

  it('409 duplicate_plate when the database refuses a normalised duplicate', async () => {
    queues.fleet_vehicles = [{ data: null, error: { code: '23505', message: 'duplicate' } }]
    const res = await post(valid)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'duplicate_plate' })
  })

  it('500 on any other insert error, without leaking the message', async () => {
    queues.fleet_vehicles = [{ data: null, error: { code: '57014', message: 'secret internals' } }]
    const res = await post(valid)
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('secret')
  })

  it('links the listed drivers: default_vehicle_id = the new vehicle for exactly those ids', async () => {
    queues.fleet_vehicles = [{ data: VEHICLE, error: null }]
    queues.drivers = [{ data: [{ id: D1, name: 'Ada' }, { id: D2, name: 'Bo' }], error: null }]
    const res = await post({ ...valid, default_driver_ids: [D1, D2, D1] })
    expect(res.status).toBe(201)
    expect((await res.json()).defaultFor).toEqual([{ id: D1, name: 'Ada' }, { id: D2, name: 'Bo' }])
    const drivers = opsOf('drivers')[0]
    expect(hasOp(drivers, 'update', { default_vehicle_id: VEHICLE.id })).toBe(true)
    expect(hasOp(drivers, 'in', 'id', [D1, D2])).toBe(true)
  })

  it('a failed driver link keeps the vehicle and says so', async () => {
    queues.fleet_vehicles = [{ data: VEHICLE, error: null }]
    queues.drivers = [{ data: null, error: { message: 'boom' } }]
    const res = await post({ ...valid, default_driver_ids: [D1] })
    expect(res.status).toBe(201)
    expect(await res.json()).toMatchObject({ vehicle: VEHICLE, warning: 'default_drivers_failed' })
  })

  it('never reads the old free-text driver vehicle fields (D-04)', async () => {
    queues.fleet_vehicles = [{ data: VEHICLE, error: null }]
    await post(valid)
    expect(JSON.stringify(calls)).not.toContain('vehicle_info')
  })
})

describe('GET /api/admin/fleet', () => {
  it('401 and 403 without an admin', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    expect((await GET()).status).toBe(401)
    mockGetAdminUser.mockResolvedValue({ user: null, error: '403' })
    expect((await GET()).status).toBe(403)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('lists active first, then make, model, plate, with defaultFor and futureTripCount', async () => {
    const A = { ...VEHICLE, id: 'a0000000-0000-4000-8000-000000000001', make: 'Mercedes-Benz', model: 'V-Class', plate: 'ZZ 1', active: true }
    const B = { ...VEHICLE, id: 'b0000000-0000-4000-8000-000000000002', make: 'Audi', model: 'A8', plate: 'AA 1', active: false }
    const C = { ...VEHICLE, id: 'c0000000-0000-4000-8000-000000000003', make: 'Mercedes-Benz', model: 'E-Class', plate: 'MM 1', active: true }
    queues.fleet_vehicles = [{ data: [A, B, C], error: null }]
    queues.drivers = [{ data: [{ id: D2, name: 'Bo', default_vehicle_id: C.id }, { id: D1, name: 'Ada', default_vehicle_id: C.id }], error: null }]
    // bookings with a live assignment on a listed vehicle
    queues.driver_assignments = [
      { data: [{ booking_id: 'k1' }, { booking_id: 'k2' }, { booking_id: 'k3' }], error: null },
      {
        data: [
          // k1: older assignment on C, newer one on A -> counts for A only
          { id: 'x1', booking_id: 'k1', vehicle_id: C.id, created_at: '2026-12-01T10:00:00Z', bookings: { status: 'assigned' } },
          { id: 'x2', booking_id: 'k1', vehicle_id: A.id, created_at: '2026-12-02T10:00:00Z', bookings: { status: 'assigned' } },
          // k2: on C, booking finished -> not counted
          { id: 'x3', booking_id: 'k2', vehicle_id: C.id, created_at: '2026-12-01T10:00:00Z', bookings: { status: 'completed' } },
          // k3: on C, embedded as an array, still to come
          { id: 'x4', booking_id: 'k3', vehicle_id: C.id, created_at: '2026-12-01T10:00:00Z', bookings: [{ status: 'confirmed' }] },
        ],
        error: null,
      },
    ]
    const res = await GET()
    expect(res.status).toBe(200)
    const { vehicles } = await res.json()
    expect(vehicles.map((v: { id: string }) => v.id)).toEqual([C.id, A.id, B.id])
    const byId = Object.fromEntries(vehicles.map((v: { id: string }) => [v.id, v]))
    expect(byId[C.id].defaultFor).toEqual([{ id: D1, name: 'Ada' }, { id: D2, name: 'Bo' }])
    expect(byId[C.id].futureTripCount).toBe(1)
    expect(byId[A.id].futureTripCount).toBe(1)
    expect(byId[B.id].futureTripCount).toBe(0)
    const first = opsOf('driver_assignments')[0]
    expect(hasOp(first, 'neq', 'status', 'declined')).toBe(true)
    expect(hasOp(first, 'is', 'released_at', null)).toBe(true)
  })

  it('an empty fleet answers an empty list without reading assignments', async () => {
    queues.fleet_vehicles = [{ data: [], error: null }]
    queues.drivers = [{ data: [], error: null }]
    const res = await GET()
    expect(res.status).toBe(200)
    expect((await res.json()).vehicles).toEqual([])
    expect(opsOf('driver_assignments')).toHaveLength(0)
  })

  it('500 when the vehicle read fails', async () => {
    queues.fleet_vehicles = [{ data: null, error: { message: 'down' } }]
    const res = await GET()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB read failed' })
  })
})

const VID = VEHICLE.id
const patch = (body: unknown, id = VID, raw = false) =>
  PATCH(
    new Request(`https://rideprestigo.com/api/admin/fleet/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: raw ? (body as string) : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  )

describe('PATCH /api/admin/fleet/[id]', () => {
  it('401 and 403 without an admin, before anything is read', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    expect((await patch({ color: 'Grey' })).status).toBe(401)
    mockGetAdminUser.mockResolvedValue({ user: null, error: '403' })
    expect((await patch({ color: 'Grey' })).status).toBe(403)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('400 for a bad id and for unparseable JSON, 422 for an empty or unknown body', async () => {
    expect((await patch({ color: 'Grey' }, 'x')).status).toBe(400)
    expect((await patch('{nope', VID, true)).status).toBe(400)
    expect((await patch({})).status).toBe(422)
    expect((await patch({ colour: 'Grey' })).status).toBe(422)
    expect((await patch({ active: false, color: 'Grey', confirm: true })).status).toBe(422)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('404 for an unknown vehicle', async () => {
    queues.fleet_vehicles = [{ data: null, error: null }]
    expect((await patch({ color: 'Grey' })).status).toBe(404)
  })

  it('edits fields and answers the saved vehicle with its default drivers', async () => {
    queues.fleet_vehicles = [{ data: VEHICLE, error: null }, { data: { ...VEHICLE, color: 'Grey' }, error: null }]
    queues.drivers = [{ data: [{ id: D1, name: 'Ada' }], error: null }]
    const res = await patch({ color: ' Grey ', plate: '9zz  1' })
    expect(res.status).toBe(200)
    expect((await res.json()).vehicle.color).toBe('Grey')
    const update = opsOf('fleet_vehicles')[1].ops.find(([n]) => n === 'update')
    expect(update?.[1][0]).toEqual({ color: 'Grey', plate: '9ZZ 1' })
  })

  it('409 duplicate_plate when the new plate collides', async () => {
    queues.fleet_vehicles = [{ data: VEHICLE, error: null }, { data: null, error: { code: '23505', message: 'dup' } }]
    const res = await patch({ plate: 'AB 1' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'duplicate_plate' })
  })

  it('class change while the vehicle has a trip answers 422 class_locked', async () => {
    queues.fleet_vehicles = [{ data: VEHICLE, error: null }]
    mockRpc.mockResolvedValue({ data: { trips: [{ booking_id: 'b1' }], started: [], default_drivers: [] }, error: null })
    const res = await patch({ vehicle_class: 'first_class' })
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'class_locked' })
    expect(mockRpc).toHaveBeenCalledWith('fleet_vehicle_trips', { p_vehicle_id: VID })
    expect(opsOf('fleet_vehicles')).toHaveLength(1)
  })

  it('a started trip locks the class too', async () => {
    queues.fleet_vehicles = [{ data: VEHICLE, error: null }]
    mockRpc.mockResolvedValue({ data: { trips: [], started: [{ booking_reference: 'PRG-1' }], default_drivers: [] }, error: null })
    expect((await patch({ vehicle_class: 'business_van' })).status).toBe(422)
  })

  it('class change with no trips is applied; the same class asks nothing', async () => {
    queues.fleet_vehicles = [{ data: VEHICLE, error: null }, { data: { ...VEHICLE, vehicle_class: 'first_class' }, error: null }]
    mockRpc.mockResolvedValue({ data: { trips: [], started: [], default_drivers: [] }, error: null })
    expect((await patch({ vehicle_class: 'first_class' })).status).toBe(200)
    expect(mockRpc).toHaveBeenCalledTimes(1)

    mockRpc.mockClear()
    queues.fleet_vehicles = [{ data: VEHICLE, error: null }, { data: VEHICLE, error: null }]
    expect((await patch({ vehicle_class: 'business' })).status).toBe(200)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('switch on is applied at once', async () => {
    queues.fleet_vehicles = [{ data: { ...VEHICLE, active: false }, error: null }, { data: VEHICLE, error: null }]
    const res = await patch({ active: true })
    expect(res.status).toBe(200)
    const update = opsOf('fleet_vehicles')[1].ops.find(([n]) => n === 'update')
    expect(update?.[1][0]).toEqual({ active: true })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('switch off without confirm answers 422 confirm_required and changes nothing', async () => {
    queues.fleet_vehicles = [{ data: VEHICLE, error: null }]
    const res = await patch({ active: false })
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'confirm_required' })
    expect(mockRpc).not.toHaveBeenCalled()
    expect(opsOf('fleet_vehicles')).toHaveLength(1)
  })

  it('default_driver_ids replaces the set: others cleared, listed set', async () => {
    queues.fleet_vehicles = [{ data: VEHICLE, error: null }]
    queues.drivers = [
      { data: null, error: null },
      { data: null, error: null },
      { data: [{ id: D2, name: 'Bo' }], error: null },
    ]
    const res = await patch({ default_driver_ids: [D2] })
    expect(res.status).toBe(200)
    expect((await res.json()).defaultFor).toEqual([{ id: D2, name: 'Bo' }])
    const [clear, set] = opsOf('drivers')
    expect(hasOp(clear, 'update', { default_vehicle_id: null })).toBe(true)
    expect(hasOp(clear, 'eq', 'default_vehicle_id', VID)).toBe(true)
    expect(hasOp(clear, 'not', 'id', 'in', `(${D2})`)).toBe(true)
    expect(hasOp(set, 'update', { default_vehicle_id: VID })).toBe(true)
    expect(hasOp(set, 'in', 'id', [D2])).toBe(true)
  })

  it('an empty list clears every default of the vehicle', async () => {
    queues.fleet_vehicles = [{ data: VEHICLE, error: null }]
    queues.drivers = [{ data: null, error: null }, { data: [], error: null }]
    expect((await patch({ default_driver_ids: [] })).status).toBe(200)
    const [clear] = opsOf('drivers')
    expect(hasOp(clear, 'update', { default_vehicle_id: null })).toBe(true)
    expect(clear.ops.some(([n]) => n === 'not')).toBe(false)
  })

  it('refuses drivers for a switched-off vehicle', async () => {
    queues.fleet_vehicles = [{ data: { ...VEHICLE, active: false }, error: null }]
    const res = await patch({ default_driver_ids: [D1] })
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'vehicle_inactive' })
  })
})

describe('GET /api/admin/fleet/[id]/trips', () => {
  const get = (id = VID) =>
    GET_TRIPS(new Request(`https://rideprestigo.com/api/admin/fleet/${id}/trips`), { params: Promise.resolve({ id }) })

  it('401, 403 and 400', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    expect((await get()).status).toBe(401)
    mockGetAdminUser.mockResolvedValue({ user: null, error: '403' })
    expect((await get()).status).toBe(403)
    mockGetAdminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
    expect((await get('x')).status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('maps the RPC answer to the preview', async () => {
    mockRpc.mockResolvedValue({
      data: {
        trips: [
          { booking_id: 'b1', booking_reference: 'PRG-1', pickup_date: '2026-12-24', pickup_time: '10:00', booking_source: 'gnet', driver_name: 'Ada', result: 'back_to_confirmed' },
          { booking_id: 'b2', booking_reference: 'PRG-2', pickup_date: '2026-12-25', pickup_time: '11:30', booking_source: 'web', driver_name: null, result: 'status_unchanged' },
        ],
        started: [{ booking_id: 'b3', booking_reference: 'PRG-3' }],
        default_drivers: [{ id: D1, name: 'Ada' }],
      },
      error: null,
    })
    const res = await get()
    expect(res.status).toBe(200)
    expect(mockRpc).toHaveBeenCalledWith('fleet_vehicle_trips', { p_vehicle_id: VID })
    expect(await res.json()).toEqual({
      trips: [
        { bookingId: 'b1', reference: 'PRG-1', pickupDate: '2026-12-24', pickupTime: '10:00', driverName: 'Ada', source: 'gnet', result: 'back_to_confirmed' },
        { bookingId: 'b2', reference: 'PRG-2', pickupDate: '2026-12-25', pickupTime: '11:30', driverName: null, source: 'site', result: 'status_unchanged' },
      ],
      started: ['PRG-3'],
      defaultDrivers: ['Ada'],
    })
  })

  it('500 DB read failed on an RPC error', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'x' } })
    const res = await get()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB read failed' })
  })
})
