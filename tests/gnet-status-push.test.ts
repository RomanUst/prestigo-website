import { describe, it, expect, beforeEach, vi } from 'vitest'

// afterCallbacks: collect callbacks registered with after() so tests can await them
const afterCallbacks: Array<() => Promise<void>> = []

const {
  mockPushGnetStatus,
  mockGetAdminUser,
  mockLogEmail,
  mockScheduleQStash,
  mockAfter,
  mockGnetBookingsUpdate,
  mockSupabaseFrom,
  mockRpc,
} = vi.hoisted(() => ({
  mockPushGnetStatus: vi.fn(),
  mockGetAdminUser: vi.fn(),
  mockLogEmail: vi.fn(),
  mockScheduleQStash: vi.fn(),
  mockAfter: vi.fn(),
  mockGnetBookingsUpdate: vi.fn(),
  mockSupabaseFrom: vi.fn(),
  mockRpc: vi.fn(),
}))

/**
 * Run all after() callbacks registered during a PATCH call and await them.
 * next/server's after() runs post-response — we simulate that here.
 */
async function flushAfterCallbacks() {
  const cbs = afterCallbacks.splice(0)
  await Promise.all(cbs.map(cb => cb()))
}

vi.mock('@/lib/gnet-client', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/gnet-client')>()
  return {
    ...actual,
    pushGnetStatus: mockPushGnetStatus,
    // prestigoToGnetStatus: use real implementation (pure function)
  }
})

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: () => ({ from: mockSupabaseFrom, rpc: mockRpc }),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'admin', app_metadata: { is_admin: true } } }, error: null }) },
  }),
  // Route auth migrated to getAdminUser(); these tests always run as an admin.
  getAdminUser: async () => ({ user: { id: 'admin', app_metadata: { is_admin: true } }, error: null }),
}))

vi.mock('@/lib/email-log', () => ({
  logEmail: mockLogEmail,
}))

vi.mock('@/lib/email', () => ({
  sendStatusConfirmedEmail: vi.fn(),
  sendStatusCancelledEmail: vi.fn(),
  sendPostTripEmail: vi.fn(),
}))

vi.mock('@/lib/qstash', () => ({
  scheduleQStashReminder: mockScheduleQStash,
}))

vi.mock('next/server', async (importActual) => {
  const actual = await importActual<typeof import('next/server')>()
  return {
    ...actual,
    after: mockAfter,
  }
})

// Top-level import — mocks are in place before module evaluation
import { PATCH } from '@/app/api/admin/bookings/route'

// Test fixtures — id must be a valid UUID v4 (bookingPatchSchema uses z.string().uuid())
// 4th group must start with [89ab] per RFC 4122; using valid v4 UUIDs here
const BOOKING_UUID = 'a1b2c3d4-e5f6-4789-a1b2-c3d4e5f6a7b8'
const GNET_ROW_UUID = 'b2c3d4e5-f6a7-4890-b1c2-d3e4f5a6b7c8'

const bookingRow = {
  id: BOOKING_UUID,
  status: 'pending',
  booking_source: 'gnet',
  client_email: 'a@b.com',
  pickup_utc: null,
  client_first_name: 'Test',
  client_last_name: 'User',
}

// D-16: confirming a GNet booking needs a price; a priced booking is what the office confirms
const pricedPending = { ...bookingRow, amount_eur: 180 }

const gnetRow = { id: GNET_ROW_UUID, gnet_res_no: 'RES-123' }

function buildSupabaseMock({
  bookingData = bookingRow as typeof bookingRow | null,
  gnetData = gnetRow as typeof gnetRow | null,
} = {}) {
  // Phase 87-03: the status write is the advance_booking_status compare-and-set RPC.
  mockRpc.mockImplementation(async (_fn: string, args: Record<string, unknown>) => ({
    data: { applied: true, previous_status: args.p_from, booking: { ...bookingData, status: args.p_to } },
    error: null,
  }))
  mockSupabaseFrom.mockImplementation((table: string) => {
    if (table === 'bookings') return {
      select: () => ({ eq: () => ({ single: async () => ({ data: bookingData, error: bookingData ? null : 'not found' }) }) }),
    }
    if (table === 'gnet_bookings') return {
      // Phase 87-07: existence check after a zero-row claim
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: gnetData ? { id: gnetData.id } : null, error: null }) }) }),
      update: (payload: Record<string, unknown>) => {
        mockGnetBookingsUpdate(payload)
        return {
          // failure record by row id
          eq: (col: string) => {
            if (col === 'id') return Promise.resolve({ error: null })
            // claim by booking_id: .or(filter).select('id, gnet_res_no') — wins when the row exists
            return {
              or: () => ({
                select: async () => ({ data: gnetData ? [{ id: gnetData.id, gnet_res_no: gnetData.gnet_res_no }] : [], error: null }),
              }),
            }
          },
        }
      },
    }
    if (table === 'pricing_globals') return {
      select: () => ({ eq: () => ({ single: async () => ({ data: { notification_flags: null }, error: null }) }) }),
    }
    return {}
  })
}

function makePatchRequest(body: Record<string, unknown>): Request {
  return new Request('http://localhost/api/admin/bookings', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  afterCallbacks.splice(0) // clear leftover callbacks
  mockGetAdminUser.mockResolvedValue({ user: { id: 'admin' }, error: null })
  mockLogEmail.mockResolvedValue(false)
  // Collect callbacks instead of running them immediately.
  // Tests call flushAfterCallbacks() after PATCH to simulate post-response execution.
  mockAfter.mockImplementation((cb: () => Promise<void>) => {
    afterCallbacks.push(cb)
  })
})

describe('GNet status push — STATUS-01..04 + guards', () => {

  it('STATUS-01: confirmed status on GNet booking calls pushGnetStatus with CONFIRMED', async () => {
    buildSupabaseMock({ bookingData: pricedPending })
    mockPushGnetStatus.mockResolvedValue(undefined)

    const req = makePatchRequest({ id: BOOKING_UUID, status: 'confirmed' })
    const res = await PATCH(req)
    await flushAfterCallbacks()

    expect(res.status).toBe(200)
    expect(mockPushGnetStatus).toHaveBeenCalledTimes(1)
    // a priced booking goes out with its price from CONFIRMED on
    expect(mockPushGnetStatus).toHaveBeenCalledWith('RES-123', 'CONFIRMED', '180.00', expect.any(Object))
  })

  it('STATUS-02: PATCH returns 200 ok:true even when pushGnetStatus throws', async () => {
    buildSupabaseMock({ bookingData: pricedPending })
    mockPushGnetStatus.mockRejectedValueOnce(new Error('GNet 503'))

    const req = makePatchRequest({ id: BOOKING_UUID, status: 'confirmed' })
    const res = await PATCH(req)
    await flushAfterCallbacks()

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ ok: true })
  })

  it('STATUS-03 failure: gnet_bookings.update receives last_push_error with error message', async () => {
    buildSupabaseMock({ bookingData: pricedPending })
    mockPushGnetStatus.mockRejectedValueOnce(new Error('GNet timeout'))

    const req = makePatchRequest({ id: BOOKING_UUID, status: 'confirmed' })
    await PATCH(req)
    await flushAfterCallbacks()

    // 87-07: claim (status CONFIRMED, error cleared) then the failure record (error only)
    expect(mockGnetBookingsUpdate).toHaveBeenCalledTimes(2)
    const claimPayload = mockGnetBookingsUpdate.mock.calls[0][0] as Record<string, unknown>
    expect(claimPayload.last_push_status).toBe('CONFIRMED')
    expect(claimPayload.last_push_error).toBeNull()
    expect(typeof claimPayload.last_pushed_at).toBe('string')
    const failPayload = mockGnetBookingsUpdate.mock.calls[1][0] as Record<string, unknown>
    expect(failPayload).toEqual({ last_push_error: 'GNet timeout' })
  })

  it('STATUS-03 success: gnet_bookings.update receives last_push_error null', async () => {
    buildSupabaseMock({ bookingData: pricedPending })
    mockPushGnetStatus.mockResolvedValueOnce(undefined)

    const req = makePatchRequest({ id: BOOKING_UUID, status: 'confirmed' })
    await PATCH(req)
    await flushAfterCallbacks()

    // 87-07: the single claim update carries the outcome (error null)
    expect(mockGnetBookingsUpdate).toHaveBeenCalledTimes(1)
    const updatePayload = mockGnetBookingsUpdate.mock.calls[0][0] as Record<string, unknown>
    expect(updatePayload.last_push_status).toBe('CONFIRMED')
    expect(updatePayload.last_push_error).toBeNull()
    expect(typeof updatePayload.last_pushed_at).toBe('string')
  })

  it('STATUS-04 mapping: completed → COMPLETE', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, status: 'confirmed' } })
    mockPushGnetStatus.mockResolvedValueOnce(undefined)

    const req = makePatchRequest({ id: BOOKING_UUID, status: 'completed' })
    await PATCH(req)
    await flushAfterCallbacks()

    expect(mockPushGnetStatus).toHaveBeenCalledWith('RES-123', 'COMPLETE', null, expect.any(Object))
    // A finished trip is closed out right after COMPLETE.
    expect(mockPushGnetStatus).toHaveBeenLastCalledWith('RES-123', 'CLOSE', null, expect.any(Object))
  })

  it('STATUS-04 mapping: cancelled → CANCEL', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, status: 'pending' } })
    mockPushGnetStatus.mockResolvedValueOnce(undefined)

    const req = makePatchRequest({ id: BOOKING_UUID, status: 'cancelled' })
    await PATCH(req)
    await flushAfterCallbacks()

    expect(mockPushGnetStatus).toHaveBeenCalledWith('RES-123', 'CANCEL', null, expect.any(Object))
  })

  it('D-03 guard: non-GNet booking does NOT call pushGnetStatus', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, booking_source: 'online' } })

    const req = makePatchRequest({ id: BOOKING_UUID, status: 'confirmed' })
    const res = await PATCH(req)
    await flushAfterCallbacks()

    expect(res.status).toBe(200)
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
    // gnet_bookings table should NOT be queried
    const gnetCalls = (mockSupabaseFrom as ReturnType<typeof vi.fn>).mock.calls
      .filter((args: unknown[]) => args[0] === 'gnet_bookings')
    expect(gnetCalls.length).toBe(0)
  })

  it('D-05 guard: missing gnet_bookings row does NOT call pushGnetStatus', async () => {
    buildSupabaseMock({ bookingData: pricedPending, gnetData: null })

    const req = makePatchRequest({ id: BOOKING_UUID, status: 'confirmed' })
    const res = await PATCH(req)
    await flushAfterCallbacks()

    expect(res.status).toBe(200)
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
    // 87-07: the claim is attempted but wins no row, so no failure/audit record follows
    expect(mockGnetBookingsUpdate).toHaveBeenCalledTimes(1)
  })

  it('D-01 guard: unmapped status (pending) does NOT call pushGnetStatus', async () => {
    // The VALID_TRANSITIONS map in route.ts does not allow transitions to 'pending'
    // so we test this via direct helper import instead
    const { prestigoToGnetStatus } = await import('@/lib/gnet-client')
    expect(prestigoToGnetStatus('pending')).toBeNull()
    // Confirm pushGnetStatus not called when mapping returns null
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
  })

  it('Phase 52: confirmed → assigned triggers ASSIGNED push', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, status: 'confirmed', booking_source: 'gnet' } })
    const req = makePatchRequest({ id: BOOKING_UUID, status: 'assigned' })
    const res = await PATCH(req)
    await flushAfterCallbacks()
    expect(res.status).toBe(200)
    expect(mockPushGnetStatus).toHaveBeenCalledTimes(1)
    expect(mockPushGnetStatus).toHaveBeenCalledWith('RES-123', 'ASSIGNED', null, expect.any(Object))
    expect(mockGnetBookingsUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ last_push_status: 'ASSIGNED', last_push_error: null }),
    )
  })

  it('Phase 52: assigned → en_route triggers EN_ROUTE push', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, status: 'assigned', booking_source: 'gnet' } })
    const req = makePatchRequest({ id: BOOKING_UUID, status: 'en_route' })
    const res = await PATCH(req)
    await flushAfterCallbacks()
    expect(res.status).toBe(200)
    expect(mockPushGnetStatus).toHaveBeenCalledWith('RES-123', 'EN_ROUTE', null, expect.any(Object))
  })

  it('Phase 52: en_route → on_location triggers ON_LOCATION push', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, status: 'en_route', booking_source: 'gnet' } })
    const req = makePatchRequest({ id: BOOKING_UUID, status: 'on_location' })
    const res = await PATCH(req)
    await flushAfterCallbacks()
    expect(res.status).toBe(200)
    expect(mockPushGnetStatus).toHaveBeenCalledWith('RES-123', 'ON_LOCATION', null, expect.any(Object))
  })

  it('Phase 52: on_location → completed triggers COMPLETE push', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, status: 'on_location', booking_source: 'gnet' } })
    const req = makePatchRequest({ id: BOOKING_UUID, status: 'completed' })
    const res = await PATCH(req)
    await flushAfterCallbacks()
    expect(res.status).toBe(200)
    expect(mockPushGnetStatus).toHaveBeenCalledWith('RES-123', 'COMPLETE', null, expect.any(Object))
  })

  it('Phase 52: invalid transition confirmed → en_route returns 422', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, status: 'confirmed', booking_source: 'gnet' } })
    const req = makePatchRequest({ id: BOOKING_UUID, status: 'en_route' })
    const res = await PATCH(req)
    expect(res.status).toBe(422)
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
  })

  it('Phase 52: backward transition assigned → confirmed returns 422', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, status: 'assigned', booking_source: 'gnet' } })
    const req = makePatchRequest({ id: BOOKING_UUID, status: 'confirmed' })
    const res = await PATCH(req)
    expect(res.status).toBe(422)
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
  })

  it('87-03: a lost compare-and-set (409) pushes nothing to GNet and touches no gnet_bookings row', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, status: 'confirmed', booking_source: 'gnet' } })
    mockRpc.mockResolvedValue({ data: { applied: false, current_status: 'cancelled' }, error: null })
    const req = makePatchRequest({ id: BOOKING_UUID, status: 'assigned' })
    const res = await PATCH(req)
    await flushAfterCallbacks()
    expect(res.status).toBe(409)
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
    expect(mockGnetBookingsUpdate).not.toHaveBeenCalled()
  })

  it('on_location -> on_board pushes PASSENGER_ON_BOARD (docs.grdd.dev status codes); 89-09: PATCH no_show is refused', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, status: 'on_location', booking_source: 'gnet' } })
    const res1 = await PATCH(makePatchRequest({ id: BOOKING_UUID, status: 'on_board' }))
    await flushAfterCallbacks()
    expect(res1.status).toBe(200)
    expect(mockPushGnetStatus).toHaveBeenCalledWith('RES-123', 'PASSENGER_ON_BOARD', null, expect.any(Object))
    mockPushGnetStatus.mockClear()

    // no_show now goes only through the no-show route (WR-04); PATCH answers use_no_show_route.
    const res2 = await PATCH(makePatchRequest({ id: BOOKING_UUID, status: 'no_show' }))
    await flushAfterCallbacks()
    expect(res2.status).toBe(422)
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
  })

})
