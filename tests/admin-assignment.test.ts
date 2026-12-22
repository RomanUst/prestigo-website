import { describe, it, expect, vi, beforeEach } from 'vitest'

// vi.hoisted ensures stubs are available inside vi.mock factories (hoisted before imports)
const {
  stubGetAdminUser,
  stubSupabaseFrom,
  stubRpc,
  stubLogEmail,
  stubSendDriverAssignmentEmail,
  stubSendDriverDeclineNotification,
  stubSendDriverAcceptedTripEmail,
  stubPushGnetForTransition,
  supabaseAuthStub,
} = vi.hoisted(() => {
  const supabaseAuthStub = {
    auth: {
      getUser: vi.fn(),
    },
  }

  const stubGetAdminUser = vi.fn()
  const stubSupabaseFrom = vi.fn()
  const stubRpc = vi.fn()
  const stubLogEmail = vi.fn().mockResolvedValue(true)
  const stubSendDriverAssignmentEmail = vi.fn().mockResolvedValue(undefined)
  const stubSendDriverDeclineNotification = vi.fn().mockResolvedValue(undefined)
  const stubSendDriverAcceptedTripEmail = vi.fn().mockResolvedValue('sent')
  const stubPushGnetForTransition = vi.fn().mockResolvedValue(undefined)

  return {
    stubGetAdminUser,
    stubSupabaseFrom,
    stubRpc,
    stubLogEmail,
    stubSendDriverAssignmentEmail,
    stubSendDriverDeclineNotification,
    stubSendDriverAcceptedTripEmail,
    stubPushGnetForTransition,
    supabaseAuthStub,
  }
})

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return {
    ...actual,
    after: (fn: () => unknown) => { try { void fn() } catch { /* noop */ } },
  }
})

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() => Promise.resolve(supabaseAuthStub)),
  getAdminUser: stubGetAdminUser,
}))

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: vi.fn(() => ({ from: stubSupabaseFrom, rpc: stubRpc })),
}))

vi.mock('@/lib/email-log', () => ({
  logEmail: stubLogEmail,
}))

vi.mock('@/lib/email', () => ({
  sendDriverAssignmentEmail: stubSendDriverAssignmentEmail,
  sendDriverDeclineNotification: stubSendDriverDeclineNotification,
}))

vi.mock('@/lib/driver-cabinet/offer-notify', () => ({
  notifyCabinetDriverOfOffer: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/driver-accept-email', () => ({
  sendDriverAcceptedTripEmail: stubSendDriverAcceptedTripEmail,
}))

// The push helper is asserted at its seam (plan 97-12): how it talks to GNet is covered by
// tests/gnet-push.test.ts and, after plan 97-04, tests/gnet-push-engine.test.ts.
vi.mock('@/lib/gnet-push', () => ({
  pushGnetForTransition: stubPushGnetForTransition,
}))

import { POST as assignPost } from '@/app/api/admin/bookings/[id]/assign/route'
import { GET as assignmentGet } from '@/app/api/admin/bookings/[id]/assignment/route'
import { POST as respondPost } from '@/app/api/driver/respond/route'

const bookingId = 'a0000001-0000-4000-8000-000000000001'
const driverId = 'a0000002-0000-4000-8000-000000000002'
const assignmentToken = 'a0000003-0000-4000-8000-000000000003'
const tripToken = 'a0000004-0000-4000-8000-000000000004'

function makeAssignRequest(body: Record<string, unknown>): Request {
  return new Request(`http://localhost/api/admin/bookings/${bookingId}/assign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function makeAssignmentGetRequest(): Request {
  return new Request(`http://localhost/api/admin/bookings/${bookingId}/assignment`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  })
}

function makeRespondRequest(body: Record<string, unknown>): Request {
  return new Request('http://localhost/api/driver/respond', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()

  // Default to admin user
  stubGetAdminUser.mockResolvedValue({ user: { id: '1', app_metadata: { is_admin: true } }, error: null })
  // Phase 87-03: the first-assign status write is the advance_booking_status RPC (applied by default)
  stubRpc.mockResolvedValue({ data: { applied: true }, error: null })
  stubLogEmail.mockResolvedValue(true)
  stubSendDriverAssignmentEmail.mockResolvedValue(undefined)
  stubSendDriverDeclineNotification.mockResolvedValue(undefined)
  stubSendDriverAcceptedTripEmail.mockResolvedValue('sent')
  stubPushGnetForTransition.mockResolvedValue(undefined)
})

describe('DRIVER-02: POST /api/admin/bookings/[id]/assign', () => {
  it('Test 1: returns 401 without session', async () => {
    stubGetAdminUser.mockResolvedValue({ user: null, error: '401' })

    const res = await assignPost(makeAssignRequest({ driver_id: driverId }), {
      params: Promise.resolve({ id: bookingId }),
    })
    expect(res.status).toBe(401)
  })

  it('Test 2: returns 403 for non-admin', async () => {
    stubGetAdminUser.mockResolvedValue({ user: null, error: '403' })

    const res = await assignPost(makeAssignRequest({ driver_id: driverId }), {
      params: Promise.resolve({ id: bookingId }),
    })
    expect(res.status).toBe(403)
  })

  it('Test 3: returns 201 with assignment object (status=pending)', async () => {
    const mockDriver = { id: driverId, name: 'John Driver', email: 'driver@example.com' }
    const mockBooking = {
      id: bookingId,
      booking_reference: 'PRG-001',
      pickup_date: '2026-05-01',
      pickup_time: '10:00',
      origin_address: 'Prague Airport',
      destination_address: 'Wenceslas Square',
      client_first_name: 'Alice',
      client_last_name: 'Smith',
      client_phone: '+420123456789',
      status: 'pending',
      booking_source: 'website',
    }
    const mockAssignment = { id: 'a1a2a3a4-0000-0000-0000-000000000001', driver_id: driverId, status: 'pending', token: assignmentToken, trip_token: tripToken }
    const mockNotificationFlags = { notification_flags: { driver_assigned: true } }

    let callCount = 0
    stubSupabaseFrom.mockImplementation(() => {
      callCount++
      if (callCount === 1) {
        // drivers lookup
        const singleFn = vi.fn().mockResolvedValue({ data: mockDriver, error: null })
        const eqFn = vi.fn().mockReturnValue({ single: singleFn })
        const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { select: selectFn }
      } else if (callCount === 2) {
        // bookings lookup
        const singleFn = vi.fn().mockResolvedValue({ data: mockBooking, error: null })
        const eqFn = vi.fn().mockReturnValue({ single: singleFn })
        const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { select: selectFn }
      } else if (callCount === 3) {
        // drivers.is_test, read on its own (100-09)
        const maybeSingleFn = vi.fn().mockResolvedValue({ data: { is_test: false }, error: null })
        const eqFn = vi.fn().mockReturnValue({ maybeSingle: maybeSingleFn })
        const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { select: selectFn }
      } else if (callCount === 4) {
        // insert assignment
        const singleFn = vi.fn().mockResolvedValue({ data: mockAssignment, error: null })
        const selectFn = vi.fn().mockReturnValue({ single: singleFn })
        const insertFn = vi.fn().mockReturnValue({ select: selectFn })
        return { insert: insertFn }
      } else {
        // notification_flags lookup
        const singleFn = vi.fn().mockResolvedValue({ data: mockNotificationFlags, error: null })
        const eqFn = vi.fn().mockReturnValue({ single: singleFn })
        const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { select: selectFn }
      }
    })

    const res = await assignPost(makeAssignRequest({ driver_id: driverId }), {
      params: Promise.resolve({ id: bookingId }),
    })
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json).toHaveProperty('assignment')
    expect(json.assignment.status).toBe('pending')
    // SEC-18-style discipline: raw trip_token must NOT be exposed in the POST response body
    expect(json.assignment).not.toHaveProperty('trip_token')
  })

  it('Test 4: returns 404 for unknown driver_id', async () => {
    // drivers lookup returns null
    const singleFn = vi.fn().mockResolvedValue({ data: null, error: { message: 'Not found' } })
    const eqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
    stubSupabaseFrom.mockReturnValue({ select: selectFn })

    const res = await assignPost(makeAssignRequest({ driver_id: driverId }), {
      params: Promise.resolve({ id: bookingId }),
    })
    expect(res.status).toBe(404)
  })

  it('Test 5: calls logEmail and sendDriverAssignmentEmail', async () => {
    const mockDriver = { id: driverId, name: 'John Driver', email: 'driver@example.com' }
    const mockBooking = {
      id: bookingId,
      booking_reference: 'PRG-001',
      pickup_date: '2026-05-01',
      pickup_time: '10:00',
      origin_address: 'Prague Airport',
      destination_address: 'Wenceslas Square',
      client_first_name: 'Alice',
      client_last_name: 'Smith',
      client_phone: '+420123456789',
      status: 'pending',
      booking_source: 'website',
      // Phase 91-14 (STOP-05): an airport booking carries its landing beside the pickup.
      landing_date: '2026-05-01',
      landing_time: '09:30',
      pickup_offset_min: 30,
    }
    const mockAssignment = { id: 'a1a2a3a4-0000-0000-0000-000000000001', driver_id: driverId, status: 'pending', token: assignmentToken, trip_token: tripToken }
    const mockNotificationFlags = { notification_flags: { driver_assigned: true } }

    let bookingSelect = ''
    let callCount = 0
    stubSupabaseFrom.mockImplementation(() => {
      callCount++
      if (callCount === 1) {
        const singleFn = vi.fn().mockResolvedValue({ data: mockDriver, error: null })
        const eqFn = vi.fn().mockReturnValue({ single: singleFn })
        const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { select: selectFn }
      } else if (callCount === 2) {
        const singleFn = vi.fn().mockResolvedValue({ data: mockBooking, error: null })
        const eqFn = vi.fn().mockReturnValue({ single: singleFn })
        const selectFn = vi.fn().mockImplementation((cols: string) => {
          bookingSelect = cols
          return { eq: eqFn }
        })
        return { select: selectFn }
      } else if (callCount === 3) {
        // drivers.is_test, read on its own (100-09)
        const maybeSingleFn = vi.fn().mockResolvedValue({ data: { is_test: false }, error: null })
        const eqFn = vi.fn().mockReturnValue({ maybeSingle: maybeSingleFn })
        const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { select: selectFn }
      } else if (callCount === 4) {
        const singleFn = vi.fn().mockResolvedValue({ data: mockAssignment, error: null })
        const selectFn = vi.fn().mockReturnValue({ single: singleFn })
        const insertFn = vi.fn().mockReturnValue({ select: selectFn })
        return { insert: insertFn }
      } else {
        const singleFn = vi.fn().mockResolvedValue({ data: mockNotificationFlags, error: null })
        const eqFn = vi.fn().mockReturnValue({ single: singleFn })
        const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { select: selectFn }
      }
    })

    await assignPost(makeAssignRequest({ driver_id: driverId }), {
      params: Promise.resolve({ id: bookingId }),
    })

    expect(stubLogEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        bookingId: null,
        emailType: expect.stringMatching(/^driver_assigned:/),
        recipient: 'driver@example.com',
      })
    )
    // sendDriverAssignmentEmail is fire-and-forget, give it a tick to run
    await new Promise((r) => setTimeout(r, 10))
    expect(stubSendDriverAssignmentEmail).toHaveBeenCalledTimes(1)
    expect(stubSendDriverAssignmentEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        tripUrl: expect.stringContaining('/driver/trip/'),
      })
    )
    // Phase 91-14: the booking id (for the stops) and the landing columns reach the email
    expect(bookingSelect).toContain('landing_time')
    expect(stubSendDriverAssignmentEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        bookingId,
        landingDate: '2026-05-01',
        landingTime: '09:30',
        pickupOffsetMin: 30,
      })
    )
  })
})

describe('DRIVER-02/05: GET /api/admin/bookings/[id]/assignment', () => {
  it('Test 6: returns 401 without session', async () => {
    stubGetAdminUser.mockResolvedValue({ user: null, error: '401' })

    const res = await assignmentGet(makeAssignmentGetRequest(), {
      params: Promise.resolve({ id: bookingId }),
    })
    expect(res.status).toBe(401)
  })

  // Phase 98 (98-07): the read now has two queries (the newest assignment and the booking facts), so the mock is
  // table-based.
  function installAssignmentRead(assignment: Record<string, unknown> | null, booking: Record<string, unknown> | null) {
    const selects: Record<string, string> = {}
    stubSupabaseFrom.mockImplementation((table: string) => {
      if (table === 'driver_assignments') {
        const maybeSingleFn = vi.fn().mockResolvedValue({ data: assignment, error: null })
        const limitFn = vi.fn().mockReturnValue({ maybeSingle: maybeSingleFn })
        const orderFn = vi.fn().mockReturnValue({ limit: limitFn })
        const eqFn = vi.fn().mockReturnValue({ order: orderFn })
        const selectFn = vi.fn().mockImplementation((cols: string) => {
          selects[table] = cols
          return { eq: eqFn }
        })
        return { select: selectFn }
      }
      if (table === 'bookings') {
        const maybeSingleFn = vi.fn().mockResolvedValue({ data: booking, error: null })
        const selectFn = vi.fn().mockImplementation((cols: string) => {
          selects[table] = cols
          return { eq: vi.fn().mockReturnValue({ maybeSingle: maybeSingleFn }) }
        })
        return { select: selectFn }
      }
      throw new Error(`unexpected table ${table}`)
    })
    return selects
  }

  it('Test 7: returns 200 with latest assignment (driver name joined)', async () => {
    const mockAssignment = {
      id: 'a1a2a3a4-0000-0000-0000-000000000001',
      driver_id: driverId,
      status: 'pending',
      created_at: '2026-05-01T10:00:00Z',
      trip_token: tripToken,
      trip_progress: 'on_board',
      trip_note: null,
      trip_progress_updated_at: '2026-05-01T11:00:00Z',
      vehicle_id: null,
      drivers: { name: 'John Driver', email: 'driver@example.com' },
      fleet_vehicles: null,
    }
    installAssignmentRead(mockAssignment, { vehicle_class: 'business', booking_source: 'website', status: 'assigned', driver_id: driverId })

    const res = await assignmentGet(makeAssignmentGetRequest(), {
      params: Promise.resolve({ id: bookingId }),
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toHaveProperty('assignment')
    expect(json.assignment.drivers.name).toBe('John Driver')
    expect(json.assignment.trip_token).toBe(tripToken)
    // DTRIP-05: the admin read surface must carry the driver-reported trip_progress
    expect(json.assignment.trip_progress).toBe('on_board')
  })

  it('Test 7b (98-07): the answer carries vehicle_id, the embedded fleet vehicle and the booking facts', async () => {
    const vehicle = {
      id: 'b0000001-0000-4000-8000-000000000001',
      make: 'Mercedes-Benz',
      model: 'S-Class',
      color: 'Black',
      plate: '1AB 2345',
      year: 2024,
      vehicle_class: 'first_class',
      active: true,
    }
    const selects = installAssignmentRead(
      {
        id: 'a1a2a3a4-0000-0000-0000-000000000001',
        driver_id: driverId,
        status: 'accepted',
        created_at: '2026-05-01T10:00:00Z',
        vehicle_id: vehicle.id,
        drivers: { name: 'John Driver', email: 'driver@example.com' },
        fleet_vehicles: vehicle,
      },
      { vehicle_class: 'business', booking_source: 'gnet', status: 'assigned', driver_id: driverId },
    )

    const res = await assignmentGet(makeAssignmentGetRequest(), { params: Promise.resolve({ id: bookingId }) })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.assignment.vehicle_id).toBe(vehicle.id)
    expect(json.assignment.fleet_vehicles).toEqual(vehicle)
    expect(json.booking).toEqual({ vehicle_class: 'business', booking_source: 'gnet', status: 'assigned', driver_id: driverId })
    expect(selects['driver_assignments']).toContain('vehicle_id')
    expect(selects['driver_assignments']).toContain('fleet_vehicles(')
    expect(selects['bookings']).toBe('vehicle_class, booking_source, status, driver_id')
  })

  it('Test 7c (98-20, WR-01): a released newest row (vehicle switch-off) answers assignment null with the booking facts unchanged', async () => {
    const selects = installAssignmentRead(
      {
        id: 'a1a2a3a4-0000-0000-0000-000000000001',
        driver_id: driverId,
        status: 'declined',
        created_at: '2026-05-01T10:00:00Z',
        released_at: '2026-12-20T10:00:00Z',
        vehicle_id: 'b0000001-0000-4000-8000-000000000001',
        drivers: { name: 'John Driver', email: 'driver@example.com' },
        fleet_vehicles: { id: 'b0000001-0000-4000-8000-000000000001', active: false },
      },
      { vehicle_class: 'business', booking_source: 'gnet', status: 'confirmed', driver_id: null },
    )

    const res = await assignmentGet(makeAssignmentGetRequest(), { params: Promise.resolve({ id: bookingId }) })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.assignment).toBeNull()
    expect(json.booking).toEqual({ vehicle_class: 'business', booking_source: 'gnet', status: 'confirmed', driver_id: null })
    expect(selects['driver_assignments']).toContain('released_at')
  })

  it('Test 7d (98-20): a driver-declined newest row (released_at empty) is still returned', async () => {
    installAssignmentRead(
      {
        id: 'a1a2a3a4-0000-0000-0000-000000000001',
        driver_id: driverId,
        status: 'declined',
        created_at: '2026-05-01T10:00:00Z',
        released_at: null,
        vehicle_id: null,
        drivers: { name: 'John Driver', email: 'driver@example.com' },
        fleet_vehicles: null,
      },
      { vehicle_class: 'business', booking_source: 'website', status: 'confirmed', driver_id: null },
    )

    const res = await assignmentGet(makeAssignmentGetRequest(), { params: Promise.resolve({ id: bookingId }) })
    const json = await res.json()
    expect(json.assignment).not.toBeNull()
    expect(json.assignment.status).toBe('declined')
    expect(json.assignment.drivers.name).toBe('John Driver')
  })

  it('Test 8: returns 200 with null when no assignment exists', async () => {
    installAssignmentRead(null, { vehicle_class: 'business', booking_source: 'website', status: 'confirmed', driver_id: null })

    const res = await assignmentGet(makeAssignmentGetRequest(), {
      params: Promise.resolve({ id: bookingId }),
    })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toHaveProperty('assignment')
    expect(json.assignment).toBeNull()
    expect(json.booking.vehicle_class).toBe('business')
  })
})

describe('DRIVER-04: POST /api/driver/respond', () => {
  it('Test 9: returns 200 with ok:true for valid token + action=accepted', async () => {
    const mockAssignment = {
      id: 'a1a2a3a4-0000-0000-0000-000000000001',
      booking_id: bookingId,
      driver_id: driverId,
      status: 'pending',
      token_used_at: null,
      token_expires_at: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
    }

    let callCount = 0
    stubSupabaseFrom.mockImplementation(() => {
      callCount++
      if (callCount === 1) {
        // token lookup
        const singleFn = vi.fn().mockResolvedValue({ data: mockAssignment, error: null })
        const eqFn = vi.fn().mockReturnValue({ single: singleFn })
        const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { select: selectFn }
      } else {
        // update assignment
        const singleFn = vi.fn().mockResolvedValue({ data: { ...mockAssignment, status: 'accepted', token_used_at: new Date().toISOString() }, error: null })
        const gtFn = vi.fn().mockReturnValue({ is: vi.fn().mockReturnValue({ is: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: singleFn }) }) }) })
        const eqFn = vi.fn().mockReturnValue({ gt: gtFn })
        const updateFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { update: updateFn }
      }
    })

    const res = await respondPost(makeRespondRequest({ token: assignmentToken, action: 'accepted' }))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toHaveProperty('ok', true)

    // 87-15: accepting schedules the accept email once, with the assignment id
    await new Promise((r) => setTimeout(r, 10))
    expect(stubSendDriverAcceptedTripEmail).toHaveBeenCalledTimes(1)
    expect(stubSendDriverAcceptedTripEmail).toHaveBeenCalledWith('a1a2a3a4-0000-0000-0000-000000000001')
  })

  it('Test 9b (98-20, WR-03): a released row (vehicle switch-off) answers 400 invalid_token for accept and decline, with no update and no email', async () => {
    const mockAssignment = {
      id: 'a1a2a3a4-0000-0000-0000-000000000001',
      booking_id: bookingId,
      driver_id: driverId,
      status: 'declined',
      released_at: '2026-12-20T10:00:00Z',
      token_used_at: null,
      token_expires_at: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
    }
    const updateFn = vi.fn()
    stubSupabaseFrom.mockImplementation(() => {
      const singleFn = vi.fn().mockResolvedValue({ data: mockAssignment, error: null })
      const eqFn = vi.fn().mockReturnValue({ single: singleFn })
      return { select: vi.fn().mockReturnValue({ eq: eqFn }), update: updateFn }
    })

    for (const action of ['accepted', 'declined'] as const) {
      const res = await respondPost(makeRespondRequest({ token: assignmentToken, action }))
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'invalid_token' })
    }
    await new Promise((r) => setTimeout(r, 10))
    expect(updateFn).not.toHaveBeenCalled()
    expect(stubSendDriverAcceptedTripEmail).not.toHaveBeenCalled()
    expect(stubSendDriverDeclineNotification).not.toHaveBeenCalled()
  })

  it('Test 10: returns 200 with ok:true for valid token + action=declined', async () => {
    const mockAssignment = {
      id: 'a1a2a3a4-0000-0000-0000-000000000001',
      booking_id: bookingId,
      driver_id: driverId,
      status: 'pending',
      token_used_at: null,
      token_expires_at: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
    }

    // Need drivers + bookings for decline notification
    let callCount = 0
    stubSupabaseFrom.mockImplementation(() => {
      callCount++
      if (callCount === 1) {
        // token lookup
        const singleFn = vi.fn().mockResolvedValue({ data: mockAssignment, error: null })
        const eqFn = vi.fn().mockReturnValue({ single: singleFn })
        const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { select: selectFn }
      } else if (callCount === 2) {
        // update assignment
        const singleFn = vi.fn().mockResolvedValue({ data: { ...mockAssignment, status: 'declined', token_used_at: new Date().toISOString() }, error: null })
        const isFn = vi.fn().mockReturnValue({ is: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: singleFn }) }) })
        const gtFn = vi.fn().mockReturnValue({ is: isFn })
        const eqFn = vi.fn().mockReturnValue({ gt: gtFn })
        const updateFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { update: updateFn }
      } else if (callCount === 3) {
        // driver lookup
        const singleFn = vi.fn().mockResolvedValue({ data: { name: 'John Driver' }, error: null })
        const eqFn = vi.fn().mockReturnValue({ single: singleFn })
        const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { select: selectFn }
      } else {
        // booking lookup
        const singleFn = vi.fn().mockResolvedValue({ data: {
          booking_reference: 'PRG-001',
          pickup_date: '2026-05-01',
          pickup_time: '10:00',
          origin_address: 'Prague Airport',
          destination_address: 'Wenceslas Square',
        }, error: null })
        const eqFn = vi.fn().mockReturnValue({ single: singleFn })
        const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { select: selectFn }
      }
    })

    const res = await respondPost(makeRespondRequest({ token: assignmentToken, action: 'declined' }))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toHaveProperty('ok', true)

    // 87-15: declining never sends the accept email
    await new Promise((r) => setTimeout(r, 10))
    expect(stubSendDriverAcceptedTripEmail).not.toHaveBeenCalled()
  })

  it('Test 11: returns 400 with uniform error=invalid_token for expired token (anti-enumeration)', async () => {
    const mockAssignment = {
      id: 'a1a2a3a4-0000-0000-0000-000000000001',
      booking_id: bookingId,
      driver_id: driverId,
      status: 'pending',
      token_used_at: null,
      token_expires_at: new Date(Date.now() - 1000).toISOString(), // expired
    }

    const singleFn = vi.fn().mockResolvedValue({ data: mockAssignment, error: null })
    const eqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
    stubSupabaseFrom.mockReturnValue({ select: selectFn })

    const res = await respondPost(makeRespondRequest({ token: assignmentToken, action: 'accepted' }))
    expect(res.status).toBe(400)
    const json = await res.json()
     expect(json.error).toBe('invalid_token')
  })

  it('Test 12: returns 400 with uniform error=invalid_token for already-used token (anti-enumeration)', async () => {
    const mockAssignment = {
      id: 'a1a2a3a4-0000-0000-0000-000000000001',
      booking_id: bookingId,
      driver_id: driverId,
      status: 'accepted',
      token_used_at: '2026-04-01T10:00:00Z', // already used
      token_expires_at: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
    }

    const singleFn = vi.fn().mockResolvedValue({ data: mockAssignment, error: null })
    const eqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
    stubSupabaseFrom.mockReturnValue({ select: selectFn })

    const res = await respondPost(makeRespondRequest({ token: assignmentToken, action: 'accepted' }))
    expect(res.status).toBe(400)
    const json = await res.json()
     expect(json.error).toBe('invalid_token')
  })

  it('Test 13: returns 400 with uniform error=invalid_token for unknown token (anti-enumeration)', async () => {
    const singleFn = vi.fn().mockResolvedValue({ data: null, error: { message: 'Not found' } })
    const eqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
    stubSupabaseFrom.mockReturnValue({ select: selectFn })

    const res = await respondPost(makeRespondRequest({ token: assignmentToken, action: 'accepted' }))
    expect(res.status).toBe(400)
    const json = await res.json()
     expect(json.error).toBe('invalid_token')
  })

  it('Test 14: calls sendDriverDeclineNotification when action=declined', async () => {
    const mockAssignment = {
      id: 'a1a2a3a4-0000-0000-0000-000000000001',
      booking_id: bookingId,
      driver_id: driverId,
      status: 'pending',
      token_used_at: null,
      token_expires_at: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
    }

    let callCount = 0
    stubSupabaseFrom.mockImplementation(() => {
      callCount++
      if (callCount === 1) {
        const singleFn = vi.fn().mockResolvedValue({ data: mockAssignment, error: null })
        const eqFn = vi.fn().mockReturnValue({ single: singleFn })
        const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { select: selectFn }
      } else if (callCount === 2) {
        const singleFn = vi.fn().mockResolvedValue({ data: { ...mockAssignment, status: 'declined', token_used_at: new Date().toISOString() }, error: null })
        const isFn = vi.fn().mockReturnValue({ is: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: singleFn }) }) })
        const gtFn = vi.fn().mockReturnValue({ is: isFn })
        const eqFn = vi.fn().mockReturnValue({ gt: gtFn })
        const updateFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { update: updateFn }
      } else if (callCount === 3) {
        const singleFn = vi.fn().mockResolvedValue({ data: { name: 'John Driver' }, error: null })
        const eqFn = vi.fn().mockReturnValue({ single: singleFn })
        const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { select: selectFn }
      } else {
        const singleFn = vi.fn().mockResolvedValue({ data: {
          booking_reference: 'PRG-001',
          pickup_date: '2026-05-01',
          pickup_time: '10:00',
          origin_address: 'Prague Airport',
          destination_address: 'Wenceslas Square',
        }, error: null })
        const eqFn = vi.fn().mockReturnValue({ single: singleFn })
        const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
        return { select: selectFn }
      }
    })

    await respondPost(makeRespondRequest({ token: assignmentToken, action: 'declined' }))

    await new Promise((r) => setTimeout(r, 10))
    expect(stubSendDriverDeclineNotification).toHaveBeenCalledTimes(1)
    expect(stubSendDriverAcceptedTripEmail).not.toHaveBeenCalled()
  })
})

// Call order (5b-bis removed — status read from first booking fetch):
// 1: drivers select (5a)
// 2: bookings select for email + status (5b)
// 3: insert assignment (5c)
// 4: bookings update (5c-bis) — only on REASSIGN (a plain driver_id update). The first-assign
//    status write is the advance_booking_status RPC (Phase 87-03) and is not a from() call.
// 4+: notification_flags select (5d) + async after() gnet calls

// Helper for assign tests. Phase 98: table-based, because the route now also reads fleet_vehicles and (on a partner
// first assign) the gnet_status_pushes ledger; the driver carries a phone and a default vehicle for partner bookings.
const defaultVehicleId = 'b0000001-0000-4000-8000-000000000001'
let lastAssignmentInsert: Record<string, unknown> | null = null

function makeFullAssignMock(
  bookingOverrides: Record<string, unknown>,
  opts: { includeBookingsUpdate?: boolean } = {}
) {
  void opts
  lastAssignmentInsert = null
  const mockDriver = {
    id: driverId,
    name: 'John Driver',
    email: 'driver@example.com',
    phone: '+420111222333',
    default_vehicle_id: defaultVehicleId,
  }
  const mockBooking = {
    id: bookingId,
    booking_reference: 'PRG-001',
    pickup_date: '2026-05-01',
    pickup_time: '10:00',
    origin_address: 'Prague Airport',
    destination_address: 'Wenceslas Square',
    client_first_name: 'Alice',
    client_last_name: 'Smith',
    client_phone: '+420123456789',
    status: 'confirmed',
    booking_source: 'website',
    vehicle_class: 'business',
    ...bookingOverrides,
  }
  const mockAssignment = { id: 'a1a2a3a4-0000-0000-0000-000000000001', driver_id: driverId, status: 'pending', token: assignmentToken, trip_token: tripToken }
  const mockNotificationFlags = { notification_flags: { driver_assigned: false } }

  stubSupabaseFrom.mockImplementation((table: string) => {
    if (table === 'drivers') {
      const singleFn = vi.fn().mockResolvedValue({ data: mockDriver, error: null })
      // drivers.is_test, read on its own (100-09)
      const maybeSingleFn = vi.fn().mockResolvedValue({ data: { is_test: false }, error: null })
      return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: singleFn, maybeSingle: maybeSingleFn }) }) }
    }
    if (table === 'bookings') {
      const singleFn = vi.fn().mockResolvedValue({ data: mockBooking, error: null })
      return {
        select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: singleFn }) }),
        update: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ data: null, error: null }) }),
      }
    }
    if (table === 'fleet_vehicles') {
      const maybeSingleFn = vi.fn().mockResolvedValue({ data: { id: defaultVehicleId, vehicle_class: 'business', active: true }, error: null })
      return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ maybeSingle: maybeSingleFn }) }) }
    }
    if (table === 'gnet_status_pushes') {
      // no ASSIGNED status row delivered yet
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.eq = () => chain
      chain.in = () => chain
      chain.limit = async () => ({ data: [], error: null })
      return chain
    }
    if (table === 'driver_assignments') {
      const singleFn = vi.fn().mockResolvedValue({ data: mockAssignment, error: null })
      const selectFn = vi.fn().mockReturnValue({ single: singleFn })
      const insertFn = vi.fn().mockImplementation((row: Record<string, unknown>) => {
        lastAssignmentInsert = row
        return { select: selectFn }
      })
      return { insert: insertFn }
    }
    // pricing_globals (notification_flags)
    const singleFn = vi.fn().mockResolvedValue({ data: mockNotificationFlags, error: null })
    return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: singleFn }) }) }
  })

  return { mockDriver, mockBooking, mockAssignment }
}

describe('DRIVER-ASSIGN-02: bookings.driver_id + status transition (D-04, D-05, D-07)', () => {
  // Call order: 1=drivers(5a) 2=bookings-email+status(5b) 3=drivers.is_test 4=insert(5c) 5=bookings-update(5c-bis) 6+=nf/gnet

  it('Test A: confirmed → assigned transition writes driver_id + status through the compare-and-set RPC', async () => {
    const mockDriver = { id: driverId, name: 'John Driver', email: 'driver@example.com' }
    const mockBooking = {
      id: bookingId, booking_reference: 'PRG-001', pickup_date: '2026-05-01', pickup_time: '10:00',
      origin_address: 'Prague Airport', destination_address: 'Wenceslas Square',
      client_first_name: 'Alice', client_last_name: 'Smith', client_phone: '+420123456789',
      status: 'confirmed', booking_source: 'website',
    }
    const mockAssignment = { id: 'a1a2a3a4-0000-0000-0000-000000000001', driver_id: driverId, status: 'pending', token: assignmentToken, trip_token: tripToken }
    const mockNotificationFlags = { notification_flags: { driver_assigned: false } }

    let callCount = 0
    stubSupabaseFrom.mockImplementation(() => {
      callCount++
      if (callCount === 1) {
        const singleFn = vi.fn().mockResolvedValue({ data: mockDriver, error: null })
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: singleFn }) }) }
      } else if (callCount === 2) {
        const singleFn = vi.fn().mockResolvedValue({ data: mockBooking, error: null })
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: singleFn }) }) }
      } else if (callCount === 3) {
        // drivers.is_test, read on its own (100-09)
        const maybeSingleFn = vi.fn().mockResolvedValue({ data: { is_test: false }, error: null })
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ maybeSingle: maybeSingleFn }) }) }
      } else if (callCount === 4) {
        const singleFn = vi.fn().mockResolvedValue({ data: mockAssignment, error: null })
        return { insert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: singleFn }) }) }
      } else {
        const singleFn = vi.fn().mockResolvedValue({ data: mockNotificationFlags, error: null })
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: singleFn }) }) }
      }
    })

    const res = await assignPost(makeAssignRequest({ driver_id: driverId }), {
      params: Promise.resolve({ id: bookingId }),
    })
    expect(res.status).toBe(201)
    expect(stubRpc).toHaveBeenCalledWith('advance_booking_status', {
      p_booking_id: bookingId,
      p_from: 'confirmed',
      p_to: 'assigned',
      p_actor_type: 'admin',
      p_actor_id: '1',
      p_source: 'admin_assign',
      p_patch: { driver_id: driverId },
    })
    expect(stubPushGnetForTransition).not.toHaveBeenCalled()
    const json = await res.json()
    expect(json.booking_status).toBe('assigned')
  })

  it('Test B: reassign (D-07) — updates only driver_id, status untouched', async () => {
    let updateArgs: unknown[] = []
    const mockDriver = { id: driverId, name: 'John Driver', email: 'driver@example.com' }
    const mockBooking = {
      id: bookingId, booking_reference: 'PRG-001', pickup_date: '2026-05-01', pickup_time: '10:00',
      origin_address: 'Prague Airport', destination_address: 'Wenceslas Square',
      client_first_name: 'Alice', client_last_name: 'Smith', client_phone: '+420123456789',
      status: 'assigned', booking_source: 'website', driver_id: 'a0000009-0000-4000-8000-000000000099',
    }
    const mockAssignment = { id: 'a1a2a3a4-0000-0000-0000-000000000001', driver_id: driverId, status: 'pending', token: assignmentToken, trip_token: tripToken }
    const mockNotificationFlags = { notification_flags: { driver_assigned: false } }

    let callCount = 0
    stubSupabaseFrom.mockImplementation(() => {
      callCount++
      if (callCount === 1) {
        const singleFn = vi.fn().mockResolvedValue({ data: mockDriver, error: null })
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: singleFn }) }) }
      } else if (callCount === 2) {
        const singleFn = vi.fn().mockResolvedValue({ data: mockBooking, error: null })
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: singleFn }) }) }
      } else if (callCount === 3) {
        // drivers.is_test, read on its own (100-09)
        const maybeSingleFn = vi.fn().mockResolvedValue({ data: { is_test: false }, error: null })
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ maybeSingle: maybeSingleFn }) }) }
      } else if (callCount === 4) {
        const singleFn = vi.fn().mockResolvedValue({ data: mockAssignment, error: null })
        return { insert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: singleFn }) }) }
      } else if (callCount === 5) {
        // 5c-bis: bookings update for reassign — capture args
        const eqFn = vi.fn().mockResolvedValue({ data: null, error: null })
        const updateFn = vi.fn().mockImplementation((args) => { updateArgs = [args]; return { eq: eqFn } })
        return { update: updateFn }
      } else {
        const singleFn = vi.fn().mockResolvedValue({ data: mockNotificationFlags, error: null })
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: singleFn }) }) }
      }
    })

    const res = await assignPost(makeAssignRequest({ driver_id: driverId }), {
      params: Promise.resolve({ id: bookingId }),
    })
    expect(res.status).toBe(201)
    expect(updateArgs[0]).toMatchObject({ driver_id: driverId })
    expect((updateArgs[0] as Record<string, unknown>).status).toBeUndefined()
    expect(stubPushGnetForTransition).not.toHaveBeenCalled()
  })

  it('Test C: GNet first-assign push (D-05) — schedules the push for assigned on a gnet booking, assign log prefix', async () => {
    makeFullAssignMock({ status: 'confirmed', booking_source: 'gnet', amount_eur: 150 })

    const res = await assignPost(makeAssignRequest({ driver_id: driverId }), {
      params: Promise.resolve({ id: bookingId }),
    })
    expect(res.status).toBe(201)
    // after() mock runs synchronously in test env — wait a tick
    await new Promise((r) => setTimeout(r, 10))
    expect(stubPushGnetForTransition).toHaveBeenCalledTimes(1)
    expect(stubPushGnetForTransition).toHaveBeenCalledWith({
      bookingId,
      bookingSource: 'gnet',
      status: 'assigned',
      amountEur: 150,
      logTag: '[assign:gnet-push]',
    })
    // a status transition, not a driver update
    expect(stubPushGnetForTransition.mock.calls[0][0].kind).not.toBe('update')
    // Phase 98 (D-01, D-09): the driver's default vehicle is written in the same insert
    expect(lastAssignmentInsert).toEqual({ booking_id: bookingId, driver_id: driverId, vehicle_id: defaultVehicleId })
  })

  it('87-03: first assign loses the compare-and-set — assignment kept, no GNet push, logged, 201 with the current status', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    stubRpc.mockResolvedValue({ data: { applied: false, current_status: 'cancelled' }, error: null })
    makeFullAssignMock({ status: 'confirmed', booking_source: 'gnet' })

    const res = await assignPost(makeAssignRequest({ driver_id: driverId }), {
      params: Promise.resolve({ id: bookingId }),
    })
    await new Promise((r) => setTimeout(r, 10))
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.booking_status).toBe('cancelled')
    expect(json.assignment.driver_id).toBe(driverId)
    expect(stubPushGnetForTransition).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('[assign] status changed concurrently'),
      expect.anything(),
    )
    errorSpy.mockRestore()
  })

  it('Test D: GNet reassign (D-07) — one push of the current status as an update, assign reassign log prefix', async () => {
    // booking status: 'assigned', booking_source: 'gnet' → reassign: the partner must see the new chauffeur
    makeFullAssignMock({ status: 'assigned', booking_source: 'gnet', amount_eur: 150 }, { includeBookingsUpdate: true })

    const res = await assignPost(makeAssignRequest({ driver_id: driverId }), {
      params: Promise.resolve({ id: bookingId }),
    })
    expect(res.status).toBe(201)
    await new Promise((r) => setTimeout(r, 10))
    expect(stubPushGnetForTransition).toHaveBeenCalledTimes(1)
    expect(stubPushGnetForTransition).toHaveBeenCalledWith({
      bookingId,
      bookingSource: 'gnet',
      status: 'assigned',
      amountEur: 150,
      logTag: '[assign:gnet-reassign]',
      kind: 'update',
    })
  })

  it('Test E: disallowed transition — pending booking, assignment insert succeeds, status untouched', async () => {
    // booking status: 'pending' → pending → assigned NOT in VALID_TRANSITIONS
    // driver_assignments insert still runs; bookings.status stays 'pending'
    let updateCallCount = 0
    const mockDriver = { id: driverId, name: 'John Driver', email: 'driver@example.com' }
    const mockBooking = {
      id: bookingId, booking_reference: 'PRG-001', pickup_date: '2026-05-01', pickup_time: '10:00',
      origin_address: 'Prague Airport', destination_address: 'Wenceslas Square',
      client_first_name: 'Alice', client_last_name: 'Smith', client_phone: '+420123456789',
      status: 'pending', booking_source: 'website',
    }
    const mockAssignment = { id: 'a1a2a3a4-0000-0000-0000-000000000001', driver_id: driverId, status: 'pending', token: assignmentToken, trip_token: tripToken }
    const mockNotificationFlags = { notification_flags: { driver_assigned: false } }

    let callCount = 0
    stubSupabaseFrom.mockImplementation(() => {
      callCount++
      if (callCount === 1) {
        const singleFn = vi.fn().mockResolvedValue({ data: mockDriver, error: null })
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: singleFn }) }) }
      } else if (callCount === 2) {
        const singleFn = vi.fn().mockResolvedValue({ data: mockBooking, error: null })
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: singleFn }) }) }
      } else if (callCount === 3) {
        // drivers.is_test, read on its own (100-09)
        const maybeSingleFn = vi.fn().mockResolvedValue({ data: { is_test: false }, error: null })
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ maybeSingle: maybeSingleFn }) }) }
      } else if (callCount === 4) {
        const singleFn = vi.fn().mockResolvedValue({ data: mockAssignment, error: null })
        return { insert: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: singleFn }) }) }
      } else {
        // notification_flags — no update should occur (pending has no valid → assigned transition)
        const eqFn = vi.fn().mockResolvedValue({ data: null, error: null })
        const updateFn = vi.fn().mockImplementation(() => { updateCallCount++; return { eq: eqFn } })
        const singleFn = vi.fn().mockResolvedValue({ data: mockNotificationFlags, error: null })
        return {
          select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: singleFn }) }),
          update: updateFn,
        }
      }
    })

    const res = await assignPost(makeAssignRequest({ driver_id: driverId }), {
      params: Promise.resolve({ id: bookingId }),
    })
    expect(res.status).toBe(201)
    expect(updateCallCount).toBe(0)
    const json = await res.json()
    expect(json.booking_status).toBe('pending')
  })

  it('Test F: booking fetch failure (5b) returns 404 — no assignment created', async () => {
    // 5b unified fetch fails → route returns 404 before insert; no assignment row created.
    const mockDriver = { id: driverId, name: 'John Driver', email: 'driver@example.com' }

    let callCount = 0
    stubSupabaseFrom.mockImplementation(() => {
      callCount++
      if (callCount === 1) {
        // 5a: drivers lookup — succeeds
        const singleFn = vi.fn().mockResolvedValue({ data: mockDriver, error: null })
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: singleFn }) }) }
      } else {
        // 5b: bookings fetch — FAILS with DB error
        const singleFn = vi.fn().mockResolvedValue({ data: null, error: { message: 'DB connection error' } })
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: singleFn }) }) }
      }
    })

    const res = await assignPost(makeAssignRequest({ driver_id: driverId }), {
      params: Promise.resolve({ id: bookingId }),
    })
    expect(res.status).toBe(404)
    const json = await res.json()
    expect(json).toHaveProperty('error', 'Booking not found')
  })
})
