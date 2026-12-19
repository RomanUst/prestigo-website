// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockGetAdminUser, mockFrom, mockRpc } = vi.hoisted(() => ({
  mockGetAdminUser: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ getAdminUser: mockGetAdminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom, rpc: mockRpc }) }))

import { GET, POST } from '@/app/api/admin/fleet/route'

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
