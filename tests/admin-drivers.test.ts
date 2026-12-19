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

  it('Test 10: returns 409 when driver has active assignment', async () => {
    const limitFn = vi.fn().mockResolvedValue({
      data: [{ id: 'assignment-1' }],
      error: null,
    })
    const inFn = vi.fn().mockReturnValue({ limit: limitFn })
    const eqFn = vi.fn().mockReturnValue({ in: inFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
    supabaseServiceStub.from.mockReturnValue({ select: selectFn })

    const res = await DELETE(
      makeDeleteRequest(driverId),
      { params: Promise.resolve({ id: driverId }) }
    )

    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.error).toMatch(/active assignment/i)
  })

  it('Test 11: removes driver — returns 200 with { ok: true }', async () => {
    // First call: assignment check returns empty (no active assignments)
    // Second call: delete the driver
    let callCount = 0
    supabaseServiceStub.from.mockImplementation(() => {
      callCount++
      if (callCount === 1) {
        // Assignment check
        const limitFn = vi.fn().mockResolvedValue({ data: [], error: null })
        const inFn = vi.fn().mockReturnValue({ limit: limitFn })
        const eqFn = vi.fn().mockReturnValue({ in: inFn })
        const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { select: selectFn }
      } else {
        // Delete driver
        const eqFn = vi.fn().mockResolvedValue({ error: null })
        const deleteFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { delete: deleteFn }
      }
    })

    const res = await DELETE(
      makeDeleteRequest(driverId),
      { params: Promise.resolve({ id: driverId }) }
    )

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toEqual({ ok: true })
  })
})
