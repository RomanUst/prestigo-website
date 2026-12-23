import { describe, it, expect, beforeEach, vi } from 'vitest'

// afterCallbacks: collect callbacks registered with after() so tests can await them
const afterCallbacks: Array<() => Promise<void>> = []

const {
  mockPushGnetForTransition,
  mockGetAdminUser,
  mockLogEmail,
  mockScheduleQStash,
  mockAfter,
  mockSupabaseFrom,
  mockRpc,
} = vi.hoisted(() => ({
  mockPushGnetForTransition: vi.fn(),
  mockGetAdminUser: vi.fn(),
  mockLogEmail: vi.fn(),
  mockScheduleQStash: vi.fn(),
  mockAfter: vi.fn(),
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

// The push helper is asserted at its seam (plan 97-12): how it talks to GNet is covered by
// tests/gnet-push.test.ts and, after plan 97-04, tests/gnet-push-engine.test.ts.
vi.mock('@/lib/gnet-push', () => ({
  pushGnetForTransition: mockPushGnetForTransition,
}))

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

function buildSupabaseMock({
  bookingData = bookingRow as typeof bookingRow | null,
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

function pushArgs(status: string) {
  return {
    bookingId: BOOKING_UUID,
    bookingSource: 'gnet',
    status,
    logTag: '[gnet-status-push]',
  }
}

describe('GNet status push — STATUS-01..04 + guards (asserted at the pushGnetForTransition seam)', () => {

  it('STATUS-01: confirmed status on GNet booking schedules the push for confirmed, with the booking amount', async () => {
    buildSupabaseMock({ bookingData: pricedPending })
    mockPushGnetForTransition.mockResolvedValue(undefined)

    const res = await PATCH(makePatchRequest({ id: BOOKING_UUID, status: 'confirmed' }))
    await flushAfterCallbacks()

    expect(res.status).toBe(200)
    expect(mockPushGnetForTransition).toHaveBeenCalledTimes(1)
    expect(mockPushGnetForTransition).toHaveBeenCalledWith({ ...pushArgs('confirmed'), amountEur: 180 })
    // a status transition is never an 'update' (no kind, or kind 'status')
    expect(mockPushGnetForTransition.mock.calls[0][0].kind).not.toBe('update')
  })

  it('STATUS-02: PATCH returns 200 ok:true even when the push rejects', async () => {
    buildSupabaseMock({ bookingData: pricedPending })
    mockPushGnetForTransition.mockRejectedValueOnce(new Error('GNet 503'))

    const res = await PATCH(makePatchRequest({ id: BOOKING_UUID, status: 'confirmed' }))
    await flushAfterCallbacks().catch(() => undefined)

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
  })

  it('STATUS-04 mapping: completed is handed to the push helper as completed', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, status: 'confirmed' } })
    mockPushGnetForTransition.mockResolvedValueOnce(undefined)

    await PATCH(makePatchRequest({ id: BOOKING_UUID, status: 'completed' }))
    await flushAfterCallbacks()

    expect(mockPushGnetForTransition).toHaveBeenCalledWith(expect.objectContaining(pushArgs('completed')))
  })

  // F-37: this case used to cancel a PENDING partner booking, which pinned the defect (GNet was told CANCEL for a
  // reservation the office never took). The mapping is now shown on a confirmed booking.
  it('STATUS-04 mapping: cancelled is handed to the push helper as cancelled', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, status: 'confirmed' } })
    mockPushGnetForTransition.mockResolvedValueOnce(undefined)

    await PATCH(makePatchRequest({ id: BOOKING_UUID, status: 'cancelled' }))
    await flushAfterCallbacks()

    expect(mockPushGnetForTransition).toHaveBeenCalledWith(expect.objectContaining(pushArgs('cancelled')))
  })

  it('F-37: a pending partner booking is not cancelled through PATCH: 422 and nothing is pushed', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, status: 'pending' } })

    const res = await PATCH(makePatchRequest({ id: BOOKING_UUID, status: 'cancelled' }))
    await flushAfterCallbacks()

    expect(res.status).toBe(422)
    expect(mockPushGnetForTransition).not.toHaveBeenCalled()
  })

  it('D-03 guard: non-GNet booking does NOT call pushGnetForTransition', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, booking_source: 'online' } })

    const res = await PATCH(makePatchRequest({ id: BOOKING_UUID, status: 'confirmed' }))
    await flushAfterCallbacks()

    expect(res.status).toBe(200)
    expect(mockPushGnetForTransition).not.toHaveBeenCalled()
    // gnet_bookings table should NOT be queried
    const gnetCalls = (mockSupabaseFrom as ReturnType<typeof vi.fn>).mock.calls
      .filter((args: unknown[]) => args[0] === 'gnet_bookings')
    expect(gnetCalls.length).toBe(0)
  })

  it('D-01 guard: unmapped status (pending) has no GNet equivalent', async () => {
    // The VALID_TRANSITIONS map in route.ts does not allow transitions to 'pending'
    // so we test this via direct helper import instead
    const { prestigoToGnetStatus } = await import('@/lib/gnet-client')
    expect(prestigoToGnetStatus('pending')).toBeNull()
    expect(mockPushGnetForTransition).not.toHaveBeenCalled()
  })

  it.each([
    ['confirmed', 'assigned'],
    ['assigned', 'en_route'],
    ['en_route', 'on_location'],
    ['on_location', 'completed'],
    ['on_location', 'on_board'],
  ])('Phase 52: %s -> %s schedules the push for the new status', async (from, to) => {
    buildSupabaseMock({ bookingData: { ...bookingRow, status: from, booking_source: 'gnet' } })
    const res = await PATCH(makePatchRequest({ id: BOOKING_UUID, status: to }))
    await flushAfterCallbacks()
    expect(res.status).toBe(200)
    expect(mockPushGnetForTransition).toHaveBeenCalledTimes(1)
    expect(mockPushGnetForTransition).toHaveBeenCalledWith(expect.objectContaining(pushArgs(to)))
  })

  it('Phase 52: invalid transition confirmed → en_route returns 422', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, status: 'confirmed', booking_source: 'gnet' } })
    const res = await PATCH(makePatchRequest({ id: BOOKING_UUID, status: 'en_route' }))
    expect(res.status).toBe(422)
    expect(mockPushGnetForTransition).not.toHaveBeenCalled()
  })

  it('Phase 52: backward transition assigned → confirmed returns 422', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, status: 'assigned', booking_source: 'gnet' } })
    const res = await PATCH(makePatchRequest({ id: BOOKING_UUID, status: 'confirmed' }))
    expect(res.status).toBe(422)
    expect(mockPushGnetForTransition).not.toHaveBeenCalled()
  })

  it('87-03: a lost compare-and-set (409) schedules no push', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, status: 'confirmed', booking_source: 'gnet' } })
    mockRpc.mockResolvedValue({ data: { applied: false, current_status: 'cancelled' }, error: null })
    const res = await PATCH(makePatchRequest({ id: BOOKING_UUID, status: 'assigned' }))
    await flushAfterCallbacks()
    expect(res.status).toBe(409)
    expect(mockPushGnetForTransition).not.toHaveBeenCalled()
  })

  it('89-09: on_location -> on_board schedules the push; PATCH no_show is refused (WR-04)', async () => {
    buildSupabaseMock({ bookingData: { ...bookingRow, status: 'on_location', booking_source: 'gnet' } })
    const res1 = await PATCH(makePatchRequest({ id: BOOKING_UUID, status: 'on_board' }))
    await flushAfterCallbacks()
    expect(res1.status).toBe(200)
    expect(mockPushGnetForTransition).toHaveBeenCalledWith(expect.objectContaining(pushArgs('on_board')))
    mockPushGnetForTransition.mockClear()

    // no_show now goes only through the no-show route (WR-04); PATCH answers use_no_show_route.
    const res2 = await PATCH(makePatchRequest({ id: BOOKING_UUID, status: 'no_show' }))
    await flushAfterCallbacks()
    expect(res2.status).toBe(422)
    expect(mockPushGnetForTransition).not.toHaveBeenCalled()
  })

})
