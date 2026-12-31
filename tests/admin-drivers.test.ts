import { describe, it, expect, vi, beforeEach } from 'vitest'

// vi.hoisted ensures stubs are available inside vi.mock factories (hoisted before imports)
const { supabaseAuthStub, supabaseServiceStub } = vi.hoisted(() => {
  const supabaseAuthStub = {
    auth: {
      getUser: vi.fn(),
    },
  }

  const supabaseServiceStub = {
    from: vi.fn(),
    rpc: vi.fn(),
  }

  return { supabaseAuthStub, supabaseServiceStub }
})

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() => Promise.resolve(supabaseAuthStub)),
  getAdminUser: vi.fn(async () => {
    const { data: { user }, error } = await supabaseAuthStub.auth.getUser()
    if (error || !user) return { user: null, error: '401' as const }
    if (!user.app_metadata?.is_admin) return { user: null, error: '403' as const }
    return { user, error: null }
  }),
}))

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: vi.fn(() => supabaseServiceStub),
}))

import { GET, POST } from '@/app/api/admin/drivers/route'
import { PATCH, DELETE } from '@/app/api/admin/drivers/[id]/route'

const mockDriver = {
  id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
  name: 'John Doe',
  email: 'john@example.com',
  phone: '+1234567890',
  vehicle_info: 'BMW X5',
  created_at: '2026-01-01T00:00:00Z',
}

const driverId = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'

function makeGetRequest(): Request {
  return new Request('http://localhost/api/admin/drivers', {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  })
}

function makePostRequest(body: Record<string, unknown>): Request {
  return new Request('http://localhost/api/admin/drivers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function makePatchRequest(id: string, body: Record<string, unknown>): Request {
  return new Request(`http://localhost/api/admin/drivers/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function makeDeleteRequest(id: string): Request {
  return new Request(`http://localhost/api/admin/drivers/${id}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
  })
}

beforeEach(() => {
  vi.clearAllMocks()

  // Default to admin user
  supabaseAuthStub.auth.getUser.mockResolvedValue({
    data: { user: { id: '1', app_metadata: { is_admin: true } } },
    error: null,
  })
})

describe('DRIVER-01: GET /api/admin/drivers', () => {
  it('Test 1: returns 401 without auth', async () => {
    supabaseAuthStub.auth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'No session' },
    })

    const res = await GET(makeGetRequest())
    expect(res.status).toBe(401)
  })

  it('Test 2: returns 403 for non-admin user', async () => {
    supabaseAuthStub.auth.getUser.mockResolvedValue({
      data: { user: { id: '1', app_metadata: { is_admin: false } } },
      error: null,
    })

    const res = await GET(makeGetRequest())
    expect(res.status).toBe(403)
  })

  it('Test 3: returns 200 with driver array when authed as admin', async () => {
    const orderFn = vi.fn().mockResolvedValue({
      data: [mockDriver],
      error: null,
    })
    const selectFn = vi.fn().mockReturnValue({ order: orderFn })
    supabaseServiceStub.from.mockReturnValue({ select: selectFn })

    const res = await GET(makeGetRequest())
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toHaveProperty('data')
    expect(Array.isArray(json.data)).toBe(true)
    expect(json.data).toHaveLength(1)
    expect(json.data[0]).toEqual(mockDriver)
  })

  // Phase 105 plan 105-13: who asked in the driver app to have the account deleted.
  function withRequests(answer: { data: unknown; error: unknown }) {
    const plain: typeof mockDriver & { deleted_at?: string } = { ...mockDriver, id: 'b1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' }
    supabaseServiceStub.from.mockImplementation((table: string) => {
      const order = vi.fn().mockResolvedValue(table === 'drivers' ? { data: [mockDriver, plain], error: null } : answer)
      return { select: vi.fn().mockReturnValue({ order, eq: vi.fn().mockReturnValue({ order }) }) }
    })
    return plain
  }

  it('marks only the driver who asked for the deletion of the account', async () => {
    const at = '2026-12-31T10:00:00Z'
    const plain = withRequests({ data: [{ aggregate_id: driverId, created_at: at }], error: null })
    const json = await (await GET(makeGetRequest())).json()
    expect(json.data).toEqual([{ ...mockDriver, deletion_requested_at: at }, plain])
  })

  it('does not list a deleted driver', async () => {
    const plain = withRequests({ data: [], error: null })
    plain.deleted_at = '2026-12-31T10:00:00Z'
    expect((await (await GET(makeGetRequest())).json()).data).toEqual([mockDriver])
  })

  it('still lists the drivers when the requests cannot be read', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const plain = withRequests({ data: null, error: { code: 'XX000' } })
    const res = await GET(makeGetRequest())
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual([mockDriver, plain])
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })
})

describe('DRIVER-01: POST /api/admin/drivers', () => {
  it('Test 4: returns 401 without auth', async () => {
    supabaseAuthStub.auth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'No session' },
    })

    const res = await POST(makePostRequest({ name: 'John', email: 'john@example.com' }))
    expect(res.status).toBe(401)
  })

  it('Test 5: returns 400 on invalid payload (missing name)', async () => {
    const res = await POST(makePostRequest({ email: 'john@example.com' }))
    expect(res.status).toBe(400)
  })

  it('Test 6: creates driver — returns 201 with correct fields', async () => {
    const createdDriver = { ...mockDriver }
    const selectFn = vi.fn().mockResolvedValue({
      data: [createdDriver],
      error: null,
    })
    const insertFn = vi.fn().mockReturnValue({ select: selectFn })
    supabaseServiceStub.from.mockReturnValue({ insert: insertFn })

    const res = await POST(
      makePostRequest({
        name: 'John Doe',
        email: 'john@example.com',
        phone: '+1234567890',
        vehicle_info: 'BMW X5',
      })
    )

    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json).toHaveProperty('data')
  })
})

describe('DRIVER-01: PATCH /api/admin/drivers/[id]', () => {
  it('Test 7: returns 401 without auth', async () => {
    supabaseAuthStub.auth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'No session' },
    })

    const res = await PATCH(
      makePatchRequest(driverId, { name: 'Updated' }),
      { params: Promise.resolve({ id: driverId }) }
    )
    expect(res.status).toBe(401)
  })

  it('Test 8: updates driver fields — returns 200', async () => {
    const updatedDriver = { ...mockDriver, name: 'Updated Name' }
    const selectFn = vi.fn().mockResolvedValue({
      data: [updatedDriver],
      error: null,
    })
    const eqFn = vi.fn().mockReturnValue({ select: selectFn })
    const updateFn = vi.fn().mockReturnValue({ eq: eqFn })
    supabaseServiceStub.from.mockReturnValue({ update: updateFn })

    const res = await PATCH(
      makePatchRequest(driverId, { name: 'Updated Name' }),
      { params: Promise.resolve({ id: driverId }) }
    )

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toHaveProperty('data')
  })
})

describe('Phase 98 (D-01, D-02, D-04): default_vehicle_id replaces the free-text vehicle fields', () => {
  const V_ON = 'b0000001-0000-4000-8000-000000000001'
  const V_OFF = 'b0000004-0000-4000-8000-000000000004'
  const V_NONE = 'b0000009-0000-4000-8000-000000000009'
  const FLEET: Record<string, { id: string; active: boolean }> = {
    [V_ON]: { id: V_ON, active: true },
    [V_OFF]: { id: V_OFF, active: false },
  }

  function installCreate() {
    const selectFn = vi.fn().mockResolvedValue({ data: [mockDriver], error: null })
    const insertFn = vi.fn().mockReturnValue({ select: selectFn })
    supabaseServiceStub.from.mockImplementation((table: string) => {
      if (table === 'fleet_vehicles') {
        return {
          select: () => ({
            eq: (_c: string, id: string) => ({ maybeSingle: async () => ({ data: FLEET[id] ?? null, error: null }) }),
          }),
        }
      }
      return { insert: insertFn }
    })
    return insertFn
  }

  function installPatch() {
    const selectFn = vi.fn().mockResolvedValue({ data: [mockDriver], error: null })
    const eqFn = vi.fn().mockReturnValue({ select: selectFn })
    const updateFn = vi.fn().mockReturnValue({ eq: eqFn })
    supabaseServiceStub.from.mockImplementation((table: string) => {
      if (table === 'fleet_vehicles') {
        return {
          select: () => ({
            eq: (_c: string, id: string) => ({ maybeSingle: async () => ({ data: FLEET[id] ?? null, error: null }) }),
          }),
        }
      }
      return { update: updateFn }
    })
    return updateFn
  }

  it('create stores the default vehicle of an active vehicle', async () => {
    const insertFn = installCreate()
    const res = await POST(makePostRequest({ name: 'John', email: 'john@example.com', default_vehicle_id: V_ON }))
    expect(res.status).toBe(201)
    expect(insertFn.mock.calls[0][0].default_vehicle_id).toBe(V_ON)
  })

  it('create without a default stores null', async () => {
    const insertFn = installCreate()
    const res = await POST(makePostRequest({ name: 'John', email: 'john@example.com' }))
    expect(res.status).toBe(201)
    expect(insertFn.mock.calls[0][0].default_vehicle_id).toBeNull()
  })

  it('create refuses an unknown vehicle (422 vehicle_not_found) and a switched-off one (422 vehicle_inactive)', async () => {
    const insertFn = installCreate()
    const unknown = await POST(makePostRequest({ name: 'John', email: 'john@example.com', default_vehicle_id: V_NONE }))
    expect(unknown.status).toBe(422)
    expect((await unknown.json()).error).toBe('vehicle_not_found')
    const off = await POST(makePostRequest({ name: 'John', email: 'john@example.com', default_vehicle_id: V_OFF }))
    expect(off.status).toBe(422)
    expect((await off.json()).error).toBe('vehicle_inactive')
    expect(insertFn).not.toHaveBeenCalled()
  })

  it('create with a malformed vehicle id is a 400', async () => {
    const insertFn = installCreate()
    const res = await POST(makePostRequest({ name: 'John', email: 'john@example.com', default_vehicle_id: 'nope' }))
    expect(res.status).toBe(400)
    expect(insertFn).not.toHaveBeenCalled()
  })

  it('create never writes the old free-text columns, even when the body still carries them', async () => {
    const insertFn = installCreate()
    const res = await POST(
      makePostRequest({ name: 'John', email: 'john@example.com', vehicle_info: 'BMW X5', vehicle_plate: '1AB 2345' }),
    )
    expect(res.status).toBe(201)
    const written = insertFn.mock.calls[0][0] as Record<string, unknown>
    expect(written).not.toHaveProperty('vehicle_info')
    expect(written).not.toHaveProperty('vehicle_plate')
  })

  it('patch sets a default, null clears it, an unknown or switched-off vehicle is a 422', async () => {
    const updateFn = installPatch()
    const params = { params: Promise.resolve({ id: driverId }) }

    const set = await PATCH(makePatchRequest(driverId, { default_vehicle_id: V_ON }), params)
    expect(set.status).toBe(200)
    expect(updateFn.mock.calls[0][0]).toEqual({ default_vehicle_id: V_ON })

    const cleared = await PATCH(makePatchRequest(driverId, { default_vehicle_id: null }), params)
    expect(cleared.status).toBe(200)
    expect(updateFn.mock.calls[1][0]).toEqual({ default_vehicle_id: null })

    const unknown = await PATCH(makePatchRequest(driverId, { default_vehicle_id: V_NONE }), params)
    expect(unknown.status).toBe(422)
    expect((await unknown.json()).error).toBe('vehicle_not_found')
    const off = await PATCH(makePatchRequest(driverId, { default_vehicle_id: V_OFF }), params)
    expect(off.status).toBe(422)
    expect((await off.json()).error).toBe('vehicle_inactive')
    expect(updateFn).toHaveBeenCalledTimes(2)
  })

  it('patch never writes the old free-text columns', async () => {
    const updateFn = installPatch()
    const res = await PATCH(
      makePatchRequest(driverId, { name: 'Updated', vehicle_info: 'BMW X5', vehicle_plate: '1AB 2345' }),
      { params: Promise.resolve({ id: driverId }) },
    )
    expect(res.status).toBe(200)
    expect(updateFn.mock.calls[0][0]).toEqual({ name: 'Updated' })
  })
})

describe('Phase 100 (D-08, A-06): the Test driver flag of the driver routes', () => {
  const OTHER_DRIVER = 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e'
  const params = () => ({ params: Promise.resolve({ id: driverId }) })

  type Assignment = { id: string; driver_id: string; status: string; created_at: string; released_at: string | null }

  function assignment(over: Partial<Assignment> = {}): Assignment {
    return { id: 'as-1', driver_id: driverId, status: 'accepted', created_at: '2026-12-01T10:00:00Z', released_at: null, ...over }
  }

  /** One row of the trip read: the driver's assignment with its booking and every assignment of that booking. */
  function trip(over: {
    driver_id?: string | null
    status?: string
    is_test?: boolean
    rows?: Assignment[]
  } = {}) {
    return {
      bookings: {
        driver_id: over.driver_id === undefined ? driverId : over.driver_id,
        status: over.status ?? 'confirmed',
        is_test: over.is_test ?? false,
        driver_assignments: over.rows ?? [assignment()],
      },
    }
  }

  function installSwitch(trips: unknown[], readError: { code: string; message: string } | null = null) {
    const selectFn = vi.fn().mockResolvedValue({ data: [mockDriver], error: null })
    const eqFn = vi.fn().mockReturnValue({ select: selectFn })
    const updateFn = vi.fn().mockReturnValue({ eq: eqFn })
    const calls: Array<[string, unknown[]]> = []
    const result = { data: readError ? null : trips, error: readError }
    const query: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'neq', 'is', 'not']) {
      query[method] = (...args: unknown[]) => {
        calls.push([method, args])
        return query
      }
    }
    query.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject)
    supabaseServiceStub.from.mockImplementation((table: string) => {
      if (table === 'driver_assignments') return query
      return { update: updateFn }
    })
    return { updateFn, calls }
  }

  function tablesRead(): string[] {
    return supabaseServiceStub.from.mock.calls.map((c) => c[0] as string)
  }

  function installCreate() {
    const selectFn = vi.fn().mockResolvedValue({ data: [mockDriver], error: null })
    const insertFn = vi.fn().mockReturnValue({ select: selectFn })
    supabaseServiceStub.from.mockReturnValue({ insert: insertFn })
    return insertFn
  }

  it('create carries is_test only when it is true', async () => {
    const insertFn = installCreate()
    const base = { name: 'John', email: 'john@example.com' }
    expect((await POST(makePostRequest({ ...base, is_test: true }))).status).toBe(201)
    expect((await POST(makePostRequest({ ...base, is_test: false }))).status).toBe(201)
    expect((await POST(makePostRequest(base))).status).toBe(201)
    expect(insertFn.mock.calls[0][0].is_test).toBe(true)
    expect(insertFn.mock.calls[1][0]).not.toHaveProperty('is_test')
    expect(insertFn.mock.calls[2][0]).not.toHaveProperty('is_test')
  })

  it('create and patch refuse a value that is not a boolean with 400 and touch nothing', async () => {
    const insertFn = installCreate()
    const created = await POST(makePostRequest({ name: 'John', email: 'john@example.com', is_test: 'yes' }))
    expect(created.status).toBe(400)
    expect(insertFn).not.toHaveBeenCalled()

    supabaseServiceStub.from.mockClear()
    const { updateFn } = installSwitch([])
    const patched = await PATCH(makePatchRequest(driverId, { is_test: 1 }), params())
    expect(patched.status).toBe(400)
    expect(updateFn).not.toHaveBeenCalled()
    expect(tablesRead()).toEqual([])
  })

  it('a patch without is_test reads no assignment and writes no is_test key', async () => {
    const { updateFn } = installSwitch([trip()])
    const res = await PATCH(makePatchRequest(driverId, { name: 'Updated' }), params())
    expect(res.status).toBe(200)
    expect(updateFn.mock.calls[0][0]).toEqual({ name: 'Updated' })
    expect(tablesRead()).not.toContain('driver_assignments')
  })

  it('turning ON is refused while the driver holds a live trip that is not test', async () => {
    const { updateFn } = installSwitch([trip({ is_test: true }), trip({ is_test: false })])
    const res = await PATCH(makePatchRequest(driverId, { name: 'Updated', is_test: true }), params())
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({
      error: 'driver_has_real_trips',
      message: 'This driver has trips that are not test. Finish or reassign them first.',
    })
    expect(updateFn).not.toHaveBeenCalled()
  })

  it('turning ON passes with only TEST trips and finished real trips', async () => {
    const { updateFn } = installSwitch([
      trip({ is_test: true }),
      trip({ status: 'completed' }),
      trip({ status: 'cancelled' }),
      trip({ status: 'no_show' }),
    ])
    const res = await PATCH(makePatchRequest(driverId, { is_test: true }), params())
    expect(res.status).toBe(200)
    expect(updateFn.mock.calls[0][0]).toEqual({ is_test: true })
  })

  it('turning OFF is refused while the driver is on a live TEST reservation', async () => {
    const { updateFn } = installSwitch([trip({ is_test: true })])
    const res = await PATCH(makePatchRequest(driverId, { is_test: false }), params())
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({
      error: 'driver_has_test_trips',
      message: 'This driver is on TEST reservations. Reassign them first.',
    })
    expect(updateFn).not.toHaveBeenCalled()
  })

  it('turning OFF passes with only real trips and finished TEST trips', async () => {
    const { updateFn } = installSwitch([trip({ is_test: false }), trip({ is_test: true, status: 'completed' })])
    const res = await PATCH(makePatchRequest(driverId, { is_test: false }), params())
    expect(res.status).toBe(200)
    expect(updateFn.mock.calls[0][0]).toEqual({ is_test: false })
  })

  it('does not count a trip that is no longer his: another booking driver', async () => {
    const { updateFn } = installSwitch([trip({ driver_id: OTHER_DRIVER })])
    const res = await PATCH(makePatchRequest(driverId, { is_test: true }), params())
    expect(res.status).toBe(200)
    expect(updateFn).toHaveBeenCalledTimes(1)
  })

  it('a booking without a driver counts only when the newest row of the booking is his', async () => {
    const newer = assignment({ id: 'as-2', driver_id: OTHER_DRIVER, created_at: '2026-12-02T10:00:00Z' })
    const gone = installSwitch([trip({ driver_id: null, rows: [assignment(), newer] })])
    const passed = await PATCH(makePatchRequest(driverId, { is_test: true }), params())
    expect(passed.status).toBe(200)
    expect(gone.updateFn).toHaveBeenCalledTimes(1)

    const older = assignment({ id: 'as-0', driver_id: OTHER_DRIVER, created_at: '2026-11-30T10:00:00Z' })
    const held = installSwitch([trip({ driver_id: null, rows: [older, assignment({ status: 'pending' })] })])
    const refused = await PATCH(makePatchRequest(driverId, { is_test: true }), params())
    expect(refused.status).toBe(422)
    expect(held.updateFn).not.toHaveBeenCalled()
  })

  it('asks only for his rows that are neither declined nor released, on unfinished bookings', async () => {
    const { calls } = installSwitch([])
    await PATCH(makePatchRequest(driverId, { is_test: true }), params())
    expect(calls).toEqual(
      expect.arrayContaining([
        ['eq', ['driver_id', driverId]],
        ['neq', ['status', 'declined']],
        ['is', ['released_at', null]],
        ['not', ['bookings.status', 'in', '(completed,cancelled,no_show)']],
      ]),
    )
  })

  it('a failed read of the trips answers 500, writes nothing and logs a code only', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { updateFn } = installSwitch([], { code: '57014', message: 'secret database text' })
    const res = await PATCH(makePatchRequest(driverId, { is_test: true }), params())
    expect(res.status).toBe(500)
    expect(updateFn).not.toHaveBeenCalled()
    const logged = log.mock.calls.flat().join(' ')
    expect(logged).toContain('57014')
    expect(logged).not.toContain('secret database text')
    log.mockRestore()
  })

  // Phase 100 plan 37 (SIN-08): the check and the write are two statements, so an assignment can commit between them.
  // The route reads the trips once more after the write and takes the flag back when the new value is now forbidden.
  type DbError = { code: string; message: string }

  /** Each read of the trips answers the next entry of `reads`; the write-back answers `writeBackError`. */
  function installCrossing(reads: Array<unknown[] | DbError>, writeBackError: DbError | null = null) {
    const pending = [...reads]
    const selectFn = vi.fn().mockResolvedValue({ data: [mockDriver], error: null })
    const eqFn = vi.fn().mockImplementation(() => ({
      select: selectFn,
      then: (resolve: (v: unknown) => unknown) => Promise.resolve({ error: writeBackError }).then(resolve),
    }))
    const updateFn = vi.fn().mockReturnValue({ eq: eqFn })
    supabaseServiceStub.from.mockImplementation((table: string) => {
      if (table !== 'driver_assignments') return { update: updateFn }
      const next = pending.shift() ?? []
      const result = Array.isArray(next) ? { data: next, error: null } : { data: null, error: next }
      const query: Record<string, unknown> = {}
      for (const method of ['select', 'eq', 'neq', 'is', 'not']) query[method] = () => query
      query.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve)
      return query
    })
    return { updateFn, eqFn }
  }

  const tripReads = () => tablesRead().filter((table) => table === 'driver_assignments').length

  it.each([
    [
      'ON and a real trip appears',
      true,
      trip({ is_test: false }),
      'driver_has_real_trips',
      'This driver has trips that are not test. Finish or reassign them first.',
    ],
    [
      'OFF and a TEST trip appears',
      false,
      trip({ is_test: true }),
      'driver_has_test_trips',
      'This driver is on TEST reservations. Reassign them first.',
    ],
  ])('turned %s between the check and the write: written back and refused', async (_name, value, crossed, code, message) => {
    const { updateFn, eqFn } = installCrossing([[], [crossed]])
    const res = await PATCH(makePatchRequest(driverId, { name: 'Updated', is_test: value }), params())
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: code, message })
    expect(tripReads()).toBe(2)
    // The other fields of the request stay saved: the write-back carries the flag only, for that driver only.
    expect(updateFn.mock.calls.map((c) => c[0])).toEqual([{ name: 'Updated', is_test: value }, { is_test: !value }])
    expect(eqFn.mock.calls[1]).toEqual(['id', driverId])
  })

  it('answers the saved row when the second read finds nothing', async () => {
    const { updateFn } = installCrossing([[], []])
    const res = await PATCH(makePatchRequest(driverId, { is_test: true }), params())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: [mockDriver] })
    expect(tripReads()).toBe(2)
    expect(updateFn).toHaveBeenCalledTimes(1)
  })

  it('keeps the saved value and logs one line when the second read fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { updateFn } = installCrossing([[], { code: '57014', message: 'secret database text' }])
    const res = await PATCH(makePatchRequest(driverId, { is_test: true }), params())
    expect(res.status).toBe(200)
    expect(updateFn).toHaveBeenCalledTimes(1)
    expect(log.mock.calls).toEqual([[`[admin-drivers] trip read failed driver=${driverId} code=57014`]])
    log.mockRestore()
  })

  it('answers 500 and logs one line with a code when the write-back fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { updateFn } = installCrossing([[], [trip()]], { code: '40001', message: 'secret database text' })
    const res = await PATCH(makePatchRequest(driverId, { is_test: true }), params())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB update failed' })
    expect(updateFn).toHaveBeenCalledTimes(2)
    expect(log.mock.calls).toEqual([[`[admin-drivers] flag write-back failed driver=${driverId} code=40001`]])
    log.mockRestore()
  })

  it('a request without is_test makes neither read', async () => {
    const { updateFn } = installCrossing([[trip()], [trip()]])
    const res = await PATCH(makePatchRequest(driverId, { phone: '+420000000000' }), params())
    expect(res.status).toBe(200)
    expect(tripReads()).toBe(0)
    expect(updateFn).toHaveBeenCalledTimes(1)
  })
})

describe('DRIVER-01: DELETE /api/admin/drivers/[id]', () => {
  it('Test 9: returns 401 without auth', async () => {
    supabaseAuthStub.auth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'No session' },
    })

    const res = await DELETE(
      makeDeleteRequest(driverId),
      { params: Promise.resolve({ id: driverId }) }
    )
    expect(res.status).toBe(401)
  })

  const remove = () => DELETE(makeDeleteRequest(driverId), { params: Promise.resolve({ id: driverId }) })
  const answer = (data: unknown, error: unknown = null) => supabaseServiceStub.rpc.mockResolvedValue({ data, error })

  it('Test 10: returns 409 with the references while the driver has open rides', async () => {
    answer({ status: 'open_trips', trips: ['PR-1', 'PR-2'] })
    const res = await remove()
    expect(res.status).toBe(409)
    expect((await res.json()).error).toContain('PR-1, PR-2')
  })

  it.each(['deleted', 'anonymised'])('Test 11: removes the driver (%s) in one database call', async (status) => {
    supabaseServiceStub.from.mockClear()
    supabaseServiceStub.rpc.mockClear()
    answer({ status, trips: [] })
    const res = await remove()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(supabaseServiceStub.rpc.mock.calls).toEqual([['delete_driver', { p_driver_id: driverId }]])
    expect(supabaseServiceStub.from).not.toHaveBeenCalled()
  })

  it.each([
    [{ status: 'not_found', trips: [] }, null, 404],
    [{ status: 'demo_driver', trips: [] }, null, 409],
    [{ status: 'something_new' }, null, 500],
    [null, null, 500],
    [null, { code: '42883' }, 500],
  ])('Test 12: never says ok for %j', async (data, error, status) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    answer(data, error)
    expect((await remove()).status).toBe(status)
    log.mockRestore()
  })
})
