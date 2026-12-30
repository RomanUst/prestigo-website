import { describe, it, expect, vi, beforeEach } from 'vitest'
import { alertDriverOfCancel, alertDriverOfOfficeChange } from '@/lib/driver-alerts/events'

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

const { stripeRefundsStub, MockStripeInvalidRequestError } = vi.hoisted(() => {
  const create = vi.fn()

  class MockStripeInvalidRequestError extends Error {
    type = 'StripeInvalidRequestError'
    constructor(message: string) {
      super(message)
      this.name = 'StripeInvalidRequestError'
    }
  }

  return { stripeRefundsStub: { create }, MockStripeInvalidRequestError }
})

// Phase 63 Plan 02 — trip-edit branch: notification AND-gate spies (logEmail
// dedup gate + the new sendBookingChangedEmail branded diff email).
const { stubLogEmail, stubSendBookingChangedEmail } = vi.hoisted(() => {
  return {
    stubLogEmail: vi.fn(),
    stubSendBookingChangedEmail: vi.fn(),
  }
})

// Phase 63 Plan 03 — price-affecting trip-edit branch: spy on pushGnetStatus
// so tests can assert it is NEVER called for a trip-detail edit (local-only,
// no GNet trip-detail-push API exists).
const { stubPushGnetStatus } = vi.hoisted(() => {
  return { stubPushGnetStatus: vi.fn().mockResolvedValue(undefined) }
})

// Phase 64 Plan 01 — ANEW-02/03: collect-payment POST branch spies.
const { stubCreateBookingPaymentLink, stubDeactivateBookingPaymentLink, stubSendPaymentRequestEmail } = vi.hoisted(() => {
  return {
    stubCreateBookingPaymentLink: vi.fn(),
    stubDeactivateBookingPaymentLink: vi.fn(),
    stubSendPaymentRequestEmail: vi.fn(),
  }
})

// Phase 91 (STOP-04, Pitfall 10): the stops loader is replaced by stubs, so the booking_stops read does not consume
// the ordered supabaseServiceStub.from() chains of the existing tests. The loader itself is tested in
// tests/booking-stops.test.ts and through the real route in tests/admin-bookings-dispatch.test.ts.
const { stubLoadStops, stubAttachStops } = vi.hoisted(() => ({
  stubLoadStops: vi.fn(),
  stubAttachStops: vi.fn(),
}))

// Phase 96 (RECV-04): the office reservation content loader is replaced by a stub that passes the rows through.
const { stubAttachReservation } = vi.hoisted(() => ({ stubAttachReservation: vi.fn() }))

// Phase 106: what these two say and to whom is tested in tests/driver-alerts-events.test.ts.
vi.mock('@/lib/driver-alerts/events', () => ({
  alertDriverOfCancel: vi.fn(async () => undefined),
  alertDriverOfOfficeChange: vi.fn(async () => undefined),
}))
vi.mock('@/lib/reservation-content', () => ({
  attachReservationContent: stubAttachReservation,
}))

vi.mock('@/lib/booking-stops', () => ({
  loadStopsByBookingIds: stubLoadStops,
  attachStops: stubAttachStops,
}))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return {
    ...actual,
    after: (fn: () => unknown) => { try { void fn() } catch { /* noop */ } },
  }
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

vi.mock('@/lib/booking-reference', () => ({
  generateBookingReference: vi.fn(() => 'PRG-20260403-AB12CD'),
}))

vi.mock('@/lib/currency', () => ({
  czkToEur: vi.fn((czk: number) => Math.round(czk * 0.04)),
  eurToCzk: vi.fn((_eur: number) => 1500),
}))

vi.mock('@/lib/server-pricing', () => ({
  computeOutboundLegTotal: vi.fn(() => 60),
}))

vi.mock('@/lib/extras', () => ({
  computeExtrasTotal: vi.fn(() => 0),
}))

vi.mock('@/lib/email-log', () => ({
  logEmail: stubLogEmail,
}))

vi.mock('@/lib/email', () => ({
  sendStatusConfirmedEmail: vi.fn().mockResolvedValue(undefined),
  sendStatusCancelledEmail: vi.fn().mockResolvedValue(undefined),
  sendPostTripEmail: vi.fn().mockResolvedValue(undefined),
  sendBookingChangedEmail: stubSendBookingChangedEmail,
  sendPaymentRequestEmail: stubSendPaymentRequestEmail,
}))

vi.mock('@/lib/stripe-payment-links', () => ({
  createBookingPaymentLink: stubCreateBookingPaymentLink,
  deactivateBookingPaymentLink: stubDeactivateBookingPaymentLink,
}))

vi.mock('@/lib/gnet-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/gnet-client')>('@/lib/gnet-client')
  return {
    ...actual,
    pushGnetStatus: stubPushGnetStatus,
  }
})

vi.mock('stripe', () => {
  const MockStripeDefault = function MockStripe() {
    return { refunds: stripeRefundsStub }
  } as unknown as { (...args: unknown[]): unknown; errors: { StripeInvalidRequestError: typeof MockStripeInvalidRequestError } }
  MockStripeDefault.errors = { StripeInvalidRequestError: MockStripeInvalidRequestError }
  return { default: MockStripeDefault }
})

// Phase 88-16 (D-20): the cancel route refunds through the shared payments Stripe client and alerts the operator
// when a refund fails after the cancel applied.
vi.mock('@/lib/payments/stripe', async () => {
  const actual = await vi.importActual<typeof import('@/lib/payments/stripe')>('@/lib/payments/stripe')
  return {
    ...actual,
    getPaymentsStripe: () => ({
      refunds: { ...stripeRefundsStub, list: async () => ({ data: [] }) },
      // Pay-now money facts come from the PaymentIntent (money CR-01): 19,000 cents paid.
      paymentIntents: { retrieve: async () => ({ status: 'succeeded', currency: 'eur', amount_received: 19000 }) },
    }),
  }
})
vi.mock('@/lib/payments/alerts', () => ({ sendPaymentOperatorAlert: vi.fn().mockResolvedValue('sent') }))

/** The lookup of a row sharing the PaymentIntent (money CR-02). trip_type says what a row is when there is none. */
// The sibling of a round-trip leg: same payment_intent_id, trip_type round_trip, another id.
const siblingLookup = (rows: Array<{ id: string }> = []) => ({
  select: () => ({ eq: () => ({ eq: () => ({ neq: async () => ({ data: rows, error: null }) }) }) }),
})

import { GET, PATCH, POST } from '@/app/api/admin/bookings/route'
import { POST as CANCEL_POST } from '@/app/api/admin/bookings/cancel/route'
import { GET as AUDIT_LOG_GET } from '@/app/api/admin/bookings/[id]/audit-log/route'
import { computeOutboundLegTotal } from '@/lib/server-pricing'
import { getPragueTodayISO, shiftIsoDate } from '@/lib/prague-date'

function makeRequest(url?: string): Request {
  return new Request(url ?? 'http://localhost/api/admin/bookings', {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  })
}

function makePatchRequest(body: Record<string, unknown>): Request {
  return new Request('http://localhost/api/admin/bookings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function makePostRequest(body: Record<string, unknown>): Request {
  return new Request('http://localhost/api/admin/bookings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

// Phase 89 D-20: the cancel route requires who cancelled. These Phase 27/87 tests are about the in-time money paths,
// which a Prestigo cancel always is (free whatever the time); see tests/admin-bookings-cancel.test.ts for the rule itself.
function makeCancelRequest(body: Record<string, unknown>): Request {
  return new Request('http://localhost/api/admin/bookings/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cancelled_by: 'prestigo', ...body }),
  })
}


// ═══════════════════════════════════════════════════════════════════════════
// Wave 0 shared fixtures — PATCH trip-edit describe block (Phase 63, Plan 02/03)
// Seeded in Plan 01 (63-01) so downstream plans can import/extend without
// re-deriving the mock shape. See 63-RESEARCH.md "Validation Architecture".
// ═══════════════════════════════════════════════════════════════════════════

/** A representative "current row" for a trip-editable booking (confirmed, non-GNet, standalone leg). */
const mockCurrentTripEditBooking: Record<string, unknown> = {
  id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
  status: 'confirmed',
  booking_source: 'website',
  linked_booking_id: null,
  leg: null,
  payment_intent_id: 'pi_test_123',
  trip_type: 'transfer',
  pickup_date: '2026-04-10',
  pickup_time: '14:00',
  return_date: null,
  origin_address: 'Prague Airport Terminal 1',
  destination_address: 'Hotel Four Seasons Prague',
  distance_km: 20,
  vehicle_class: 'business',
  hours: 2,
  is_airport: true,
  amount_czk: 1500,
  client_first_name: 'Jan',
  client_last_name: 'Novak',
  client_email: 'jan@example.com',
  client_phone: '+420600123456',
  flight_number: 'OK123',
  special_requests: null,
}

/**
 * Wires supabaseServiceStub.from() to the realistic call sequence a
 * PATCH-trip-edit request drives once Plan 02 lands: current-row select ->
 * bookings.update -> booking_edit_audit_log.insert -> (optional)
 * pricing_globals select -> (optional) email_log insert (logEmail dedup).
 * Plan 02/03 tests call this then override any returned mock as needed —
 * e.g. `mockTripEditSupabaseChain({ notificationFlags: { booking_changed: false } })`.
 *
 * Deviation (63-02, Task 1): the shipped PATCH trip-edit branch resolves the
 * notification decision (pricing_globals flags select + logEmail) BEFORE the
 * booking_edit_audit_log insert, so the audit rows' `notified` column can be
 * set correctly in a single insert — the opposite order this Wave-0 helper
 * assumed. 63-02's own tests build their own inline mock chains instead (see
 * the "PATCH /api/admin/bookings — trip-edit" describe block below). Left
 * here, unused-but-not-deleted, in case Plan 03 finds its (still-representative)
 * shape useful for the price-affecting branch.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- see deviation note above
function mockTripEditSupabaseChain(overrides?: {
  currentRow?: Record<string, unknown> | null
  notificationFlags?: Record<string, boolean> | null
}) {
  const currentRow = overrides?.currentRow ?? mockCurrentTripEditBooking

  const singleFn = vi.fn().mockResolvedValue({ data: currentRow, error: null })
  const selectEqFn = vi.fn().mockReturnValue({ single: singleFn })
  const selectChainFn = vi.fn().mockReturnValue({ eq: selectEqFn })

  const updateEqFn = vi.fn().mockResolvedValue({ error: null })
  const updateFn = vi.fn().mockReturnValue({ eq: updateEqFn })

  const auditInsertFn = vi.fn().mockResolvedValue({ error: null })

  const flagsSingleFn = vi.fn().mockResolvedValue({
    data: { notification_flags: overrides?.notificationFlags ?? null },
    error: null,
  })
  const flagsEqFn = vi.fn().mockReturnValue({ single: flagsSingleFn })
  const flagsSelectFn = vi.fn().mockReturnValue({ eq: flagsEqFn })

  const emailLogInsertFn = vi.fn().mockResolvedValue({ error: null })

  supabaseServiceStub.from
    .mockReturnValueOnce({ select: selectChainFn })    // 1. current booking row (SELECT * WHERE id = ...)
    .mockReturnValueOnce({ update: updateFn })         // 2. bookings.update(...)
    .mockReturnValueOnce({ insert: auditInsertFn })    // 3. booking_edit_audit_log.insert([...])
    .mockReturnValueOnce({ select: flagsSelectFn })    // 4. pricing_globals.select('notification_flags')
    .mockReturnValueOnce({ insert: emailLogInsertFn }) // 5. email_log.insert(...) (logEmail dedup gate)

  return { singleFn, selectEqFn, updateFn, updateEqFn, auditInsertFn, flagsSelectFn, flagsSingleFn, emailLogInsertFn }
}

const validPostPayload = {
  trip_type: 'transfer',
  pickup_date: '2026-04-10',
  pickup_time: '14:00',
  origin_address: 'Prague Airport Terminal 1',
  destination_address: 'Hotel Four Seasons Prague',
  vehicle_class: 'business',
  passengers: 2,
  luggage: 3,
  // amount_czk matches eurToCzk mock return value (1500) so price check passes
  amount_czk: 1500,
  distance_km: 20,
  client_first_name: 'Jan',
  client_last_name: 'Novak',
  client_email: 'jan@example.com',
  client_phone: '+420600123456',
  channel: 'phone',
}

beforeEach(() => {
  vi.resetAllMocks()

  // Default to admin user
  supabaseAuthStub.auth.getUser.mockResolvedValue({
    data: { user: { id: '1', app_metadata: { is_admin: true } } },
    error: null,
  })

  // Phase 63 Plan 02 trip-edit notification spies — default to "send succeeds".
  // Individual tests override with .mockResolvedValueOnce(false) etc. as needed.
  stubLogEmail.mockResolvedValue(true)
  stubSendBookingChangedEmail.mockResolvedValue(undefined)

  // Phase 63 Plan 03 — pushGnetStatus spy: default resolved; trip-edit tests
  // assert it is never called (no GNet trip-detail-push API exists).
  stubPushGnetStatus.mockResolvedValue(undefined)

  // Phase 64 Plan 01 — collect-payment POST branch: default happy-path resolves.
  stubCreateBookingPaymentLink.mockResolvedValue({ url: 'https://buy.stripe.com/test_x', id: 'plink_123' })
  stubDeactivateBookingPaymentLink.mockResolvedValue(undefined)
  stubSendPaymentRequestEmail.mockResolvedValue(undefined)

  // Phase 91: no stops by default; a test that needs stops overrides these.
  stubLoadStops.mockResolvedValue(new Map())
  stubAttachStops.mockImplementation(async (rows: Array<{ id: string }>) => rows.map((row) => ({ ...row, stops: [] })))
  stubAttachReservation.mockImplementation(async (rows: unknown[]) => rows)

  // Default rpc: returns empty result set (used by GET handler via admin_search_bookings)
  supabaseServiceStub.rpc.mockResolvedValue({
    data: [{ rows: [], total_count: 0 }],
    error: null,
  })

  // Default from() chain: fully chainable so ancillary calls
  // (pricing_globals, email_log) don't throw in PATCH/POST tests.
  const makeChainable = (): Record<string, unknown> => {
    const chain: Record<string, unknown> = {}
    const chainFn = () => chain
    chain.select   = vi.fn(chainFn)
    chain.insert   = vi.fn(chainFn)
    chain.update   = vi.fn(chainFn)
    chain.upsert   = vi.fn(chainFn)
    chain.delete   = vi.fn(chainFn)
    chain.eq       = vi.fn(chainFn)
    chain.neq      = vi.fn(chainFn)
    chain.gte      = vi.fn(chainFn)
    chain.lte      = vi.fn(chainFn)
    chain.or       = vi.fn(chainFn)
    chain.order    = vi.fn(chainFn)
    chain.range    = vi.fn(() => Promise.resolve({ data: [], count: 0, error: null }))
    chain.limit    = vi.fn(chainFn)
    chain.single   = vi.fn(() => Promise.resolve({ data: null, error: null }))
    chain.maybeSingle = vi.fn(() => Promise.resolve({ data: null, error: null }))
    // Make the chain itself thenable so `await supabase.from(...).insert(...)` resolves
    chain.then     = undefined
    return chain
  }
  supabaseServiceStub.from.mockImplementation(() => makeChainable())
})

describe('/api/admin/bookings', () => {
  it('Test 1: returns 401 when no session', async () => {
    supabaseAuthStub.auth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'No session' },
    })

    const res = await GET(makeRequest())
    expect(res.status).toBe(401)
  })

  it('Test 2: returns 403 for non-admin user', async () => {
    supabaseAuthStub.auth.getUser.mockResolvedValue({
      data: { user: { id: '2', app_metadata: { is_admin: false } } },
      error: null,
    })

    const res = await GET(makeRequest())
    expect(res.status).toBe(403)
  })

  it('Test 3: returns 200 with { bookings, total, page, limit } for admin', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const res = await GET(makeRequest())
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toMatchObject({ bookings: [], total: 0, page: 0, limit: 20 })
  })

  it('Test 4: page=1&limit=5 passes p_offset=5, p_limit=5 to rpc', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const res = await GET(makeRequest('http://localhost/api/admin/bookings?page=1&limit=5'))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({ p_offset: 5, p_limit: 5 }),
    )
  })

  it('Test 5: search=Smith passes p_query="Smith" to rpc', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const res = await GET(makeRequest('http://localhost/api/admin/bookings?search=Smith'))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({ p_query: 'Smith' }),
    )
  })

  it('Test 6: tripType=hourly passes p_trip_type="hourly" to rpc', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const res = await GET(makeRequest('http://localhost/api/admin/bookings?tripType=hourly'))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({ p_trip_type: 'hourly' }),
    )
  })

  it('Test 7: GET calls rpc("admin_search_bookings") with all expected params', async () => {
    supabaseAuthStub.auth.getUser.mockResolvedValue({
      data: { user: { id: 'admin-uid', app_metadata: { is_admin: true } } },
      error: null,
    })

    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [{ id: 'b1', booking_reference: 'PRG-20260401-AA00BB' }], total_count: 1 }],
      error: null,
    })

    const res = await GET(makeRequest('http://localhost/api/admin/bookings?page=0&limit=20'))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toMatchObject({ total: 1, page: 0, limit: 20 })
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({ p_offset: 0, p_limit: 20, p_query: null }),
    )
  })

  it('Test 8: status=unpaid passes p_status="unpaid" to rpc (D-08, ABND-04)', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const res = await GET(makeRequest('http://localhost/api/admin/bookings?status=unpaid'))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({ p_status: 'unpaid' }),
    )
  })

  it('Test 9: no status param passes p_status=null to rpc (Pitfall 5 — never mixes in pending)', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const res = await GET(makeRequest('http://localhost/api/admin/bookings'))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({ p_status: null }),
    )
  })

  it('Test 10: an unknown status value is whitelisted away — p_status=null, not forwarded raw', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const res = await GET(makeRequest('http://localhost/api/admin/bookings?status=not-a-real-status'))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({ p_status: null }),
    )
  })

  it.each([
    ['hideCancelled=1&horizon=future', true],
    ['hideCancelled=1&horizon=last_n_days&horizonDays=7', true],
    ['hideCancelled=1&startDate=2099-01-01&endDate=2099-01-31', true],
    ['hideCancelled=1&horizon=past', false],
    ['hideCancelled=1&horizon=all', false],
    ['hideCancelled=1&startDate=2020-01-01&endDate=2020-01-31', false],
    ['hideCancelled=1&horizon=future&search=PRG-1', false],
    ['hideCancelled=1&horizon=future&status=cancelled', false],
    ['horizon=future', false],
    ['startDate=2099-01-01&endDate=2099-01-31&limit=100', false],
  ])('cancelled bookings leave the working list and stay in the history: ?%s -> p_hide_cancelled=%s', async (query, expected) => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const res = await GET(makeRequest(`http://localhost/api/admin/bookings?${query}`))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenLastCalledWith(
      'admin_search_bookings',
      expect.objectContaining({ p_hide_cancelled: expected }),
    )
  })

  it('87-03 D-02: ?status=on_board is forwarded as p_status on_board', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const res = await GET(makeRequest('http://localhost/api/admin/bookings?status=on_board'))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({ p_status: 'on_board' }),
    )
  })

  it('87-03 D-02: ?status=no_show is forwarded; ?status=arrived is treated as no filter', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    await GET(makeRequest('http://localhost/api/admin/bookings?status=no_show'))
    expect(supabaseServiceStub.rpc).toHaveBeenLastCalledWith(
      'admin_search_bookings',
      expect.objectContaining({ p_status: 'no_show' }),
    )

    await GET(makeRequest('http://localhost/api/admin/bookings?status=arrived'))
    expect(supabaseServiceStub.rpc).toHaveBeenLastCalledWith(
      'admin_search_bookings',
      expect.objectContaining({ p_status: null }),
    )
  })
})

// Phase 100 plan 17 (D-13, A-01): test=hide | test=only reaches admin_search_bookings as p_test. The key is sent only
// for those two words, so the default call keeps its nine arguments and resolves before migration 121. The KPI cards
// send test=hide on every load, so a database without p_test must still answer.
describe('GET /api/admin/bookings — the test filter', () => {
  const EMPTY = { data: [{ rows: [], total_count: 0 }], error: null }
  const notFound = (code: string) => ({ data: null, error: { code, message: 'function not found' } })
  const get = (query: string) => GET(makeRequest(`http://localhost/api/admin/bookings?${query}`))
  const rpcArgs = (call: number) => supabaseServiceStub.rpc.mock.calls[call][1] as Record<string, unknown>
  const BASE = 'page=1&limit=20&tripType=hourly&status=confirmed&horizon=all&search=PRG'
  const BASE_ARGS = {
    p_query: 'PRG',
    p_start_date: null,
    p_end_date: null,
    p_trip_type: 'hourly',
    p_status: 'confirmed',
    p_sort: 'pickup_desc',
    p_offset: 20,
    p_limit: 20,
    p_hide_cancelled: false,
  }

  it.each(['hide', 'only'])('test=%s passes p_test and leaves every other argument alone', async (value) => {
    supabaseServiceStub.rpc.mockResolvedValue(EMPTY)

    const res = await get(`${BASE}&test=${value}`)

    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledTimes(1)
    expect(supabaseServiceStub.rpc.mock.calls[0][0]).toBe('admin_search_bookings')
    expect(rpcArgs(0)).toStrictEqual({ ...BASE_ARGS, p_test: value })
  })

  it.each([
    '',
    '&test=',
    '&test=all',
    '&test=HIDE',
    '&test=Only',
    '&test=hide%20',
    '&test=1',
    "&test=only'%3B--",
  ])('sends no p_test key at all for "%s"', async (suffix) => {
    supabaseServiceStub.rpc.mockResolvedValue(EMPTY)

    const res = await get(`${BASE}${suffix}`)

    expect(res.status).toBe(200)
    expect(rpcArgs(0)).toStrictEqual(BASE_ARGS)
    expect(Object.keys(rpcArgs(0))).not.toContain('p_test')
  })

  // SWR-04: the second answer is not filtered by the database. The route filters the page itself by the stored flag
  // and says so, because the total and the paging still count every booking.
  const MIXED = [{ id: 'real-1', is_test: false }, { id: 'test-1', is_test: true }, { id: 'real-2' }]
  const fallBack = (code: string) => {
    supabaseServiceStub.rpc
      .mockResolvedValueOnce(notFound(code))
      .mockResolvedValueOnce({ data: [{ rows: MIXED, total_count: 7 }], error: null })
  }
  const ids = (json: { bookings: Array<{ id: string }> }) => json.bookings.map((b) => b.id)

  it.each(['PGRST202', '42883'])(
    'calls once more without p_test, hides the test rows itself and says so (%s)',
    async (code) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      fallBack(code)

      const res = await get(`${BASE}&test=hide`)

      expect(res.status).toBe(200)
      const json = await res.json()
      // A row without the field counts as not test.
      expect(ids(json)).toEqual(['real-1', 'real-2'])
      expect(json.testFilterFallback).toBe(true)
      expect(json.total).toBe(7)
      expect(supabaseServiceStub.rpc).toHaveBeenCalledTimes(2)
      expect(supabaseServiceStub.rpc.mock.calls[1][0]).toBe('admin_search_bookings')
      expect(rpcArgs(0)).toStrictEqual({ ...BASE_ARGS, p_test: 'hide' })
      expect(rpcArgs(1)).toStrictEqual(BASE_ARGS)
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn).toHaveBeenCalledWith(`[admin/bookings] p_test unavailable code=${code}`)
      warn.mockRestore()
    },
  )

  it.each(['PGRST202', '42883'])('"Only test" never shows a real booking in the fallback (%s)', async (code) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    fallBack(code)

    const res = await get(`${BASE}&test=only`)

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(ids(json)).toEqual(['test-1'])
    expect(json.testFilterFallback).toBe(true)
    expect(json.total).toBe(7)
    warn.mockRestore()
  })

  it.each(['hide', 'only'])('returns the database rows and no fallback key when test=%s works', async (value) => {
    supabaseServiceStub.rpc.mockResolvedValue({ data: [{ rows: MIXED, total_count: 3 }], error: null })

    const res = await get(`${BASE}&test=${value}`)

    const json = await res.json()
    expect(ids(json)).toEqual(['real-1', 'test-1', 'real-2'])
    expect(Object.keys(json)).not.toContain('testFilterFallback')
  })

  it('leaves the rows alone and adds no key without a test filter', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({ data: [{ rows: MIXED, total_count: 3 }], error: null })

    const res = await get(BASE)

    const json = await res.json()
    expect(ids(json)).toEqual(['real-1', 'test-1', 'real-2'])
    expect(Object.keys(json)).not.toContain('testFilterFallback')
    expect(supabaseServiceStub.rpc).toHaveBeenCalledTimes(1)
  })

  it('retries at most once: a second failure is a 500', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    supabaseServiceStub.rpc.mockResolvedValue(notFound('PGRST202'))

    const res = await get('test=only')

    expect(res.status).toBe(500)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledTimes(2)
    warn.mockRestore()
    error.mockRestore()
  })

  // SIN-11: the log of a failed RPC carries the code of the database answer, never its message.
  it.each([
    [{ code: '57014', message: 'canceling statement for jane@example.com' }, '57014'],
    [{ code: '', message: 'fetch failed for jane@example.com' }, 'unknown'],
    [{ message: 'fetch failed for jane@example.com' }, 'unknown'],
  ])('logs only the code of a failed RPC (%#)', async (dbError, logged) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    supabaseServiceStub.rpc.mockResolvedValue({ data: null, error: dbError })

    const res = await get('page=0')

    expect(res.status).toBe(500)
    expect(error.mock.calls).toEqual([[`[admin/bookings.GET] RPC failed: code=${logged}`]])
    error.mockRestore()
  })

  it.each(['57014', 'PGRST203', '42501'])('does not retry another error (%s)', async (code) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    supabaseServiceStub.rpc.mockResolvedValue(notFound(code))

    const res = await get('test=hide')

    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB read failed' })
    expect(supabaseServiceStub.rpc).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })

  it.each(['PGRST202', '42883'])('does not retry "%s" on a call that carried no p_test', async (code) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    supabaseServiceStub.rpc.mockResolvedValue(notFound(code))

    const res = await get('page=0')

    expect(res.status).toBe(500)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })
})

describe('PATCH /api/admin/bookings', () => {
  it('Test 1: returns 401 when no session', async () => {
    supabaseAuthStub.auth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'No session' },
    })

    const res = await PATCH(makePatchRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', status: 'confirmed' }))
    expect(res.status).toBe(401)
  })

  it('Test 2: returns 403 for non-admin user', async () => {
    supabaseAuthStub.auth.getUser.mockResolvedValue({
      data: { user: { id: '2', app_metadata: { is_admin: false } } },
      error: null,
    })

    const res = await PATCH(makePatchRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', status: 'confirmed' }))
    expect(res.status).toBe(403)
  })

  it('Test 3: returns 200 for valid transition (pending -> confirmed)', async () => {
    const singleFn = vi.fn().mockResolvedValue({ data: { status: 'pending' }, error: null })
    const selectEqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectChainFn = vi.fn().mockReturnValue({ eq: selectEqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectChainFn })
    supabaseServiceStub.rpc.mockResolvedValue({ data: { applied: true }, error: null })

    const res = await PATCH(makePatchRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', status: 'confirmed' }))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toMatchObject({ ok: true })
  })

  it('Test 4: returns 422 for invalid transition (completed -> pending)', async () => {
    const singleFn = vi.fn().mockResolvedValue({ data: { status: 'completed' }, error: null })
    const selectEqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectChainFn = vi.fn().mockReturnValue({ eq: selectEqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectChainFn })

    const res = await PATCH(makePatchRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', status: 'pending' }))
    expect(res.status).toBe(422)
    const json = await res.json()
    expect(json.error).toContain("Cannot transition from 'completed' to 'pending'")
  })

  it('Test 5: returns 422 for invalid transition (cancelled -> confirmed)', async () => {
    const singleFn = vi.fn().mockResolvedValue({ data: { status: 'cancelled' }, error: null })
    const selectEqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectChainFn = vi.fn().mockReturnValue({ eq: selectEqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectChainFn })

    const res = await PATCH(makePatchRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', status: 'confirmed' }))
    expect(res.status).toBe(422)
    const json = await res.json()
    expect(json.error).toContain("Cannot transition from 'cancelled' to 'confirmed'")
  })

  it('Test 6: returns 404 when booking not found', async () => {
    const singleFn = vi.fn().mockResolvedValue({ data: null, error: { code: 'PGRST116', message: 'no rows' } })
    const selectEqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectChainFn = vi.fn().mockReturnValue({ eq: selectEqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectChainFn })

    const res = await PATCH(makePatchRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', status: 'confirmed' }))
    expect(res.status).toBe(404)
  })

  it('Test 7: returns 400 when neither status nor operator_notes provided', async () => {
    const res = await PATCH(makePatchRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' }))
    expect(res.status).toBe(400)
  })

  it('Test 8: returns 200 for operator_notes update (no status)', async () => {
    const updateEqFn = vi.fn().mockResolvedValue({ error: null })
    const updateFn = vi.fn().mockReturnValue({ eq: updateEqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ update: updateFn })

    const res = await PATCH(makePatchRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', operator_notes: 'VIP client' }))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toMatchObject({ ok: true })
  })

  it('Test 9: returns 200 for valid transition (unpaid -> confirmed) — D-04, D-10', async () => {
    const singleFn = vi.fn().mockResolvedValue({ data: { status: 'unpaid', client_email: 'a@b.com' }, error: null })
    const selectEqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectChainFn = vi.fn().mockReturnValue({ eq: selectEqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectChainFn })
    supabaseServiceStub.rpc.mockResolvedValue({ data: { applied: true }, error: null })

    const res = await PATCH(makePatchRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', status: 'confirmed' }))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toMatchObject({ ok: true })
  })

  it('CR-02: unpaid -> confirmed on a linked booking clears + deactivates the stale payment link', async () => {
    const singleFn = vi.fn().mockResolvedValue({
      data: {
        status: 'unpaid',
        client_email: 'a@b.com',
        payment_link_id: 'plink_stale',
        payment_link_url: 'https://buy.stripe.com/stale',
      },
      error: null,
    })
    const selectEqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectChainFn = vi.fn().mockReturnValue({ eq: selectEqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectChainFn })
    supabaseServiceStub.rpc.mockResolvedValue({ data: { applied: true }, error: null })

    const res = await PATCH(makePatchRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', status: 'confirmed' }))
    expect(res.status).toBe(200)
    // The compare-and-set RPC clears the link fields so the UI stops showing a live link…
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'advance_booking_status',
      expect.objectContaining({
        p_from: 'unpaid',
        p_to: 'confirmed',
        p_patch: { clear_payment_link: true },
      }),
    )
    // …and the stale Stripe link is deactivated so it can no longer be paid.
    expect(stubDeactivateBookingPaymentLink).toHaveBeenCalledWith('plink_stale')
  })

  it('CR-02: a status change on a booking with NO link makes no deactivation call', async () => {
    const singleFn = vi.fn().mockResolvedValue({
      data: { status: 'unpaid', client_email: 'a@b.com', payment_link_id: null, payment_link_url: null },
      error: null,
    })
    const selectEqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectChainFn = vi.fn().mockReturnValue({ eq: selectEqFn })
    supabaseServiceStub.from.mockReturnValueOnce({ select: selectChainFn })
    supabaseServiceStub.rpc.mockResolvedValue({ data: { applied: true }, error: null })

    const res = await PATCH(makePatchRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', status: 'confirmed' }))
    expect(res.status).toBe(200)
    expect(stubDeactivateBookingPaymentLink).not.toHaveBeenCalled()
  })

  it('Test 10: returns 200 for valid transition (unpaid -> cancelled) — D-04, D-10', async () => {
    const singleFn = vi.fn().mockResolvedValue({ data: { status: 'unpaid', client_email: 'a@b.com' }, error: null })
    const selectEqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectChainFn = vi.fn().mockReturnValue({ eq: selectEqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectChainFn })
    supabaseServiceStub.rpc.mockResolvedValue({ data: { applied: true }, error: null })

    const res = await PATCH(makePatchRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', status: 'cancelled' }))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toMatchObject({ ok: true })
  })

  it('Test 11: returns 422 for invalid transition (unpaid -> completed) — no transition into unpaid skips other statuses', async () => {
    const singleFn = vi.fn().mockResolvedValue({ data: { status: 'unpaid' }, error: null })
    const selectEqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectChainFn = vi.fn().mockReturnValue({ eq: selectEqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectChainFn })

    const res = await PATCH(makePatchRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', status: 'completed' }))
    expect(res.status).toBe(422)
    const json = await res.json()
    expect(json.error).toContain("Cannot transition from 'unpaid' to 'completed'")
  })

  it('Test 12: returns 422 for a manual transition INTO unpaid (confirmed -> unpaid is never allowed)', async () => {
    const singleFn = vi.fn().mockResolvedValue({ data: { status: 'confirmed' }, error: null })
    const selectEqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectChainFn = vi.fn().mockReturnValue({ eq: selectEqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectChainFn })

    const res = await PATCH(makePatchRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', status: 'unpaid' }))
    expect(res.status).toBe(422)
    const json = await res.json()
    expect(json.error).toContain("Cannot transition from 'confirmed' to 'unpaid'")
  })

  // ── Phase 87-03: compare-and-set via advance_booking_status (D-01, PAYF-02) ──
  const PATCH_ID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'

  function wireStatusRow(row: Record<string, unknown>) {
    const singleFn = vi.fn().mockResolvedValue({ data: row, error: null })
    const selectEqFn = vi.fn().mockReturnValue({ single: singleFn })
    supabaseServiceStub.from.mockReturnValueOnce({ select: vi.fn().mockReturnValue({ eq: selectEqFn }) })
  }

  it('87-03: the status write is one RPC call with p_from = the read status, the admin actor and source admin_patch', async () => {
    wireStatusRow({ id: PATCH_ID, status: 'pending', client_email: 'a@b.com' })
    supabaseServiceStub.rpc.mockResolvedValue({ data: { applied: true }, error: null })

    const res = await PATCH(makePatchRequest({ id: PATCH_ID, status: 'confirmed' }))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledTimes(1)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith('advance_booking_status', {
      p_booking_id: PATCH_ID,
      p_from: 'pending',
      p_to: 'confirmed',
      p_actor_type: 'admin',
      p_actor_id: '1',
      p_source: 'admin_patch',
      p_patch: {},
    })
  })

  it('87-03: a lost race (rpc applied false) is 409 status_conflict with the winner status and no side effect', async () => {
    wireStatusRow({ id: PATCH_ID, status: 'confirmed', client_email: 'a@b.com', booking_source: 'gnet' })
    supabaseServiceStub.rpc.mockResolvedValue({
      data: { applied: false, current_status: 'en_route' },
      error: null,
    })

    const res = await PATCH(makePatchRequest({ id: PATCH_ID, status: 'cancelled' }))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'status_conflict', currentStatus: 'en_route' })
    expect(stubLogEmail).not.toHaveBeenCalled()
    expect(stubPushGnetStatus).not.toHaveBeenCalled()
    expect(stubDeactivateBookingPaymentLink).not.toHaveBeenCalled()
  })

  // 88-REVIEW T5 (C-CR-03): a card booking is never cancelled by a bare status change.
  it('88-review T5: status cancelled on a card_hold booking is 422 use_cancel_route with no write and no side effect', async () => {
    wireStatusRow({ id: PATCH_ID, status: 'confirmed', client_email: 'a@b.com', payment_mode: 'card_hold', payment_state: 'authorized' })
    const res = await PATCH(makePatchRequest({ id: PATCH_ID, status: 'cancelled' }))
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ error: 'use_cancel_route' })
    expect(supabaseServiceStub.rpc).not.toHaveBeenCalled()
    expect(stubLogEmail).not.toHaveBeenCalled()
    expect(stubDeactivateBookingPaymentLink).not.toHaveBeenCalled()
  })

  it('88-review T5: a pay-now booking is still cancelled through PATCH, with the row read once', async () => {
    wireStatusRow({ id: PATCH_ID, status: 'confirmed', client_email: 'a@b.com', payment_mode: 'pay_now' })
    supabaseServiceStub.rpc.mockResolvedValue({ data: { applied: true }, error: null })
    const res = await PATCH(makePatchRequest({ id: PATCH_ID, status: 'cancelled' }))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.from.mock.calls.filter((c: unknown[]) => c[0] === 'bookings')).toHaveLength(1)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith('advance_booking_status', expect.objectContaining({ p_from: 'confirmed', p_to: 'cancelled' }))
    expect(vi.mocked(alertDriverOfCancel).mock.calls.at(-1)?.[1]).toBe(PATCH_ID)
  })

  it('87-03: expected_status different from the stored status is 409 before any write', async () => {
    wireStatusRow({ id: PATCH_ID, status: 'en_route', client_email: 'a@b.com' })

    const res = await PATCH(makePatchRequest({ id: PATCH_ID, status: 'cancelled', expected_status: 'assigned' }))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'status_conflict', currentStatus: 'en_route' })
    expect(supabaseServiceStub.rpc).not.toHaveBeenCalled()
    expect(stubLogEmail).not.toHaveBeenCalled()
  })

  it('87-03: expected_status equal to the stored status proceeds (200)', async () => {
    wireStatusRow({ id: PATCH_ID, status: 'assigned', client_email: 'a@b.com' })
    supabaseServiceStub.rpc.mockResolvedValue({ data: { applied: true }, error: null })

    const res = await PATCH(makePatchRequest({ id: PATCH_ID, status: 'en_route', expected_status: 'assigned' }))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledTimes(1)
  })

  it('87-03: an unknown expected_status is rejected by the schema (400)', async () => {
    const res = await PATCH(makePatchRequest({ id: PATCH_ID, status: 'confirmed', expected_status: 'arrived' }))
    expect(res.status).toBe(400)
  })

  it('87-03: rpc error is 500 DB update failed', async () => {
    wireStatusRow({ id: PATCH_ID, status: 'pending', client_email: 'a@b.com' })
    supabaseServiceStub.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } })

    const res = await PATCH(makePatchRequest({ id: PATCH_ID, status: 'confirmed' }))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB update failed' })
  })

  it('87-03 D-02: on_board is accepted from on_location', async () => {
    wireStatusRow({ id: PATCH_ID, status: 'on_location', client_email: 'a@b.com' })
    supabaseServiceStub.rpc.mockResolvedValue({ data: { applied: true }, error: null })

    const res = await PATCH(makePatchRequest({ id: PATCH_ID, status: 'on_board' }))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'advance_booking_status',
      expect.objectContaining({ p_from: 'on_location', p_to: 'on_board' }),
    )
  })

  it('89-09 WR-04: no_show is no longer reachable from PATCH (422 use_no_show_route, nothing written, no email)', async () => {
    const res = await PATCH(makePatchRequest({ id: PATCH_ID, status: 'no_show' }))
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ error: 'use_no_show_route' })
    expect(supabaseServiceStub.rpc).not.toHaveBeenCalled()
    expect(stubLogEmail).not.toHaveBeenCalled()
  })

  it('87-03 D-02: arrived is not a booking status (400 Invalid payload)', async () => {
    const res = await PATCH(makePatchRequest({ id: PATCH_ID, status: 'arrived' }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid payload' })
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// PATCH /api/admin/bookings — trip-edit branch (Phase 63 Plan 02)
// TRACER: cheap-field edit (pickup date/time + passenger/contact + flight
// number) -> persist -> per-field audit -> notify_client && booking_changed
// AND-gate -> optional branded email. See 63-02-PLAN.md Task 1.
// ═══════════════════════════════════════════════════════════════════════════

describe('PATCH /api/admin/bookings — trip-edit (Phase 63 Plan 02)', () => {
  function makeSelectSingleChain(data: unknown, error: unknown = null) {
    const singleFn = vi.fn().mockResolvedValue({ data, error })
    const eqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
    return { chain: { select: selectFn }, singleFn, eqFn, selectFn }
  }

  function makeUpdateChain(error: unknown = null) {
    const updateEqFn = vi.fn().mockResolvedValue({ error })
    const updateFn = vi.fn().mockReturnValue({ eq: updateEqFn })
    return { chain: { update: updateFn }, updateFn, updateEqFn }
  }

  function makeInsertChain(error: unknown = null) {
    const insertFn = vi.fn().mockResolvedValue({ error })
    return { chain: { insert: insertFn }, insertFn }
  }

  it('Test 1: pickup_time edit persists, DB update scoped by id, inserts one audit row', async () => {
    const current = makeSelectSingleChain(mockCurrentTripEditBooking)
    const update = makeUpdateChain()
    const audit = makeInsertChain()

    supabaseServiceStub.from
      .mockReturnValueOnce(current.chain)
      .mockReturnValueOnce(update.chain)
      .mockReturnValueOnce(audit.chain)

    const res = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      pickup_time: '11:00',
    }))

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toMatchObject({ ok: true })

    expect(update.updateFn).toHaveBeenCalledWith({ pickup_time: '11:00' })
    expect(update.updateEqFn).toHaveBeenCalledWith('id', mockCurrentTripEditBooking.id)

    expect(audit.insertFn).toHaveBeenCalledTimes(1)
    const insertedRows = audit.insertFn.mock.calls[0][0]
    expect(insertedRows).toHaveLength(1)
    expect(insertedRows[0]).toMatchObject({
      booking_id: mockCurrentTripEditBooking.id,
      field: 'pickup_time',
      old_value: '14:00',
      new_value: '11:00',
      notified: false,
    })
  })

  it('Test 2: changing 3 cheap fields inserts exactly 3 audit rows sharing one changed_at', async () => {
    const current = makeSelectSingleChain(mockCurrentTripEditBooking)
    const update = makeUpdateChain()
    const audit = makeInsertChain()

    supabaseServiceStub.from
      .mockReturnValueOnce(current.chain)
      .mockReturnValueOnce(update.chain)
      .mockReturnValueOnce(audit.chain)

    const res = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      pickup_time: '11:00',
      flight_number: 'OK999',
      client_phone: '+420600999999',
    }))

    expect(res.status).toBe(200)
    expect(audit.insertFn).toHaveBeenCalledTimes(1)
    const insertedRows = audit.insertFn.mock.calls[0][0] as Array<{ changed_at: string; field: string }>
    expect(insertedRows).toHaveLength(3)
    const changedAts = new Set(insertedRows.map(r => r.changed_at))
    expect(changedAts.size).toBe(1)
    expect(insertedRows.map(r => r.field).sort()).toEqual(['client_phone', 'flight_number', 'pickup_time'])
  })

  it('Test 3: client_email with CRLF injection returns 400 (NO_CRLF guard)', async () => {
    const res = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      client_email: 'a@b.com\r\nBcc:x@y.com',
    }))
    expect(res.status).toBe(400)
  })

  it('Test 4: notify_client=true + booking_changed flag enabled -> logEmail called once, then sendBookingChangedEmail fired via after()', async () => {
    const current = makeSelectSingleChain(mockCurrentTripEditBooking)
    const update = makeUpdateChain()
    const flags = makeSelectSingleChain({ notification_flags: null })
    const audit = makeInsertChain()

    supabaseServiceStub.from
      .mockReturnValueOnce(current.chain)
      .mockReturnValueOnce(update.chain)
      .mockReturnValueOnce(flags.chain)
      .mockReturnValueOnce(audit.chain)

    const res = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      pickup_time: '11:00',
      notify_client: true,
    }))

    expect(res.status).toBe(200)
    expect(stubLogEmail).toHaveBeenCalledTimes(1)
    expect(stubLogEmail).toHaveBeenCalledWith({
      bookingId: mockCurrentTripEditBooking.id,
      emailType: 'booking_changed',
      recipient: mockCurrentTripEditBooking.client_email,
    })
    expect(stubSendBookingChangedEmail).toHaveBeenCalledTimes(1)

    // logEmail is the dedup gate — it must fire BEFORE the send.
    const logEmailOrder = stubLogEmail.mock.invocationCallOrder[0]
    const sendOrder = stubSendBookingChangedEmail.mock.invocationCallOrder[0]
    expect(logEmailOrder).toBeLessThan(sendOrder)

    const insertedRows = audit.insertFn.mock.calls[0][0]
    expect(insertedRows[0].notified).toBe(true)
  })

  it('Test 5: notify_client=false -> logEmail and sendBookingChangedEmail NOT called (toggle off)', async () => {
    const current = makeSelectSingleChain(mockCurrentTripEditBooking)
    const update = makeUpdateChain()
    const audit = makeInsertChain()

    supabaseServiceStub.from
      .mockReturnValueOnce(current.chain)
      .mockReturnValueOnce(update.chain)
      .mockReturnValueOnce(audit.chain)

    const res = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      pickup_time: '11:00',
      notify_client: false,
    }))

    expect(res.status).toBe(200)
    expect(stubLogEmail).not.toHaveBeenCalled()
    expect(stubSendBookingChangedEmail).not.toHaveBeenCalled()

    const insertedRows = audit.insertFn.mock.calls[0][0]
    expect(insertedRows[0].notified).toBe(false)
  })

  it('Test 6: notify_client=true but notification_flags.booking_changed=false -> not sent (flag off) even though toggle on', async () => {
    const current = makeSelectSingleChain(mockCurrentTripEditBooking)
    const update = makeUpdateChain()
    const flags = makeSelectSingleChain({ notification_flags: { booking_changed: false } })
    const audit = makeInsertChain()

    supabaseServiceStub.from
      .mockReturnValueOnce(current.chain)
      .mockReturnValueOnce(update.chain)
      .mockReturnValueOnce(flags.chain)
      .mockReturnValueOnce(audit.chain)

    const res = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      pickup_time: '11:00',
      notify_client: true,
    }))

    expect(res.status).toBe(200)
    expect(stubLogEmail).not.toHaveBeenCalled()
    expect(stubSendBookingChangedEmail).not.toHaveBeenCalled()

    const insertedRows = audit.insertFn.mock.calls[0][0]
    expect(insertedRows[0].notified).toBe(false)
  })

  it('Test 7: trip-field edit on a completed booking returns 422 (terminal status)', async () => {
    const current = makeSelectSingleChain({ ...mockCurrentTripEditBooking, status: 'completed' })
    supabaseServiceStub.from.mockReturnValueOnce(current.chain)

    const res = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      pickup_time: '11:00',
    }))

    expect(res.status).toBe(422)
    const json = await res.json()
    expect(json.error).toContain('completed')
  })

  it('Test 8: trip-field edit on a cancelled booking returns 422 (terminal status)', async () => {
    const current = makeSelectSingleChain({ ...mockCurrentTripEditBooking, status: 'cancelled' })
    supabaseServiceStub.from.mockReturnValueOnce(current.chain)

    const res = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      pickup_time: '11:00',
    }))

    expect(res.status).toBe(422)
    const json = await res.json()
    expect(json.error).toContain('cancelled')
  })

  it('Test 9: a no-op edit (new value equals current) writes no audit row and sends no email', async () => {
    const current = makeSelectSingleChain(mockCurrentTripEditBooking)
    const update = makeUpdateChain()

    supabaseServiceStub.from
      .mockReturnValueOnce(current.chain)
      .mockReturnValueOnce(update.chain)

    const res = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      pickup_time: mockCurrentTripEditBooking.pickup_time as string, // same value — no-op
      notify_client: true,
    }))

    expect(res.status).toBe(200)
    // Only 2 supabase.from calls: select current + update. No flags lookup, no audit insert.
    expect(supabaseServiceStub.from).toHaveBeenCalledTimes(2)
    expect(stubLogEmail).not.toHaveBeenCalled()
    expect(stubSendBookingChangedEmail).not.toHaveBeenCalled()
  })

  it('Test 10: update is scoped strictly by booking id — never payment_intent_id or linked leg (AEDIT-06)', async () => {
    const current = makeSelectSingleChain(mockCurrentTripEditBooking)
    const update = makeUpdateChain()
    const audit = makeInsertChain()

    supabaseServiceStub.from
      .mockReturnValueOnce(current.chain)
      .mockReturnValueOnce(update.chain)
      .mockReturnValueOnce(audit.chain)

    await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      pickup_time: '11:00',
    }))

    for (const call of update.updateEqFn.mock.calls) {
      expect(call[0]).toBe('id')
      expect(call[0]).not.toBe('payment_intent_id')
      expect(call[0]).not.toBe('linked_booking_id')
    }
    expect(update.updateEqFn).toHaveBeenCalledWith('id', mockCurrentTripEditBooking.id)
    expect(current.eqFn).toHaveBeenCalledWith('id', mockCurrentTripEditBooking.id)
  })

  it('Test 11: returns 404 when booking not found', async () => {
    const current = makeSelectSingleChain(null, { message: 'not found' })
    supabaseServiceStub.from.mockReturnValueOnce(current.chain)

    const res = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      pickup_time: '11:00',
    }))

    expect(res.status).toBe(404)
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// PATCH /api/admin/bookings — price-affecting trip-edit (Phase 63 Plan 03)
// AEDIT-02 (vehicle class), AEDIT-03 (route), AEDIT-07 (review/override).
// computeOutboundLegTotal is mocked to always return 60 EUR, computeExtrasTotal
// always returns 0, and eurToCzk is mocked to always return 1500 CZK (see
// top-of-file mocks) — so the server-recomputed price is deterministic across
// every test: computedCzk is always 1500 regardless of the actual inputs.
// ═══════════════════════════════════════════════════════════════════════════

describe('PATCH /api/admin/bookings — price-affecting trip-edit (Phase 63 Plan 03)', () => {
  function makeSelectSingleChain(data: unknown, error: unknown = null) {
    const singleFn = vi.fn().mockResolvedValue({ data, error })
    const eqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
    return { chain: { select: selectFn }, singleFn, eqFn, selectFn }
  }

  function makeUpdateChain(error: unknown = null) {
    const updateEqFn = vi.fn().mockResolvedValue({ error })
    const updateFn = vi.fn().mockReturnValue({ eq: updateEqFn })
    return { chain: { update: updateFn }, updateFn, updateEqFn }
  }

  function makeInsertChain(error: unknown = null) {
    const insertFn = vi.fn().mockResolvedValue({ error })
    return { chain: { insert: insertFn }, insertFn }
  }

  it('Test 1: vehicle_class change with matching recomputed amount_czk -> 200, saves recomputed amount, audits vehicle_class + amount_czk', async () => {
    const currentRow: Record<string, unknown> = { ...mockCurrentTripEditBooking, amount_czk: 1400 }
    const current = makeSelectSingleChain(currentRow)
    const update = makeUpdateChain()
    const audit = makeInsertChain()

    supabaseServiceStub.from
      .mockReturnValueOnce(current.chain)
      .mockReturnValueOnce(update.chain)
      .mockReturnValueOnce(audit.chain)

    const res = await PATCH(makePatchRequest({
      id: currentRow.id as string,
      vehicle_class: 'first_class',
      amount_czk: 1500, // matches the mocked recompute (eurToCzk always returns 1500)
    }))

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toMatchObject({ ok: true })

    expect(update.updateFn).toHaveBeenCalledWith(
      expect.objectContaining({ vehicle_class: 'first_class', amount_czk: 1500, amount_eur: 60 })
    )
    expect(update.updateEqFn).toHaveBeenCalledWith('id', currentRow.id)

    expect(audit.insertFn).toHaveBeenCalledTimes(1)
    const insertedRows = audit.insertFn.mock.calls[0][0] as Array<{ field: string; old_value: string | null; new_value: string | null }>
    expect(insertedRows).toHaveLength(2)
    expect(insertedRows.find(r => r.field === 'amount_czk')).toMatchObject({ old_value: '1400', new_value: '1500' })
    expect(insertedRows.find(r => r.field === 'vehicle_class')).toMatchObject({ old_value: 'business', new_value: 'first_class' })
  })

  it('Test 2: submitted amount diverges by more than tolerance without override_price -> 422 with computedCzk/submittedCzk', async () => {
    const current = makeSelectSingleChain(mockCurrentTripEditBooking)
    supabaseServiceStub.from.mockReturnValueOnce(current.chain)

    const res = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      vehicle_class: 'first_class',
      amount_czk: 1550, // off by 50 from the mocked 1500 recompute (tolerance is 2)
    }))

    expect(res.status).toBe(422)
    const json = await res.json()
    expect(json).toMatchObject({ computedCzk: 1500, submittedCzk: 1550 })
    // No DB write occurred — only the current-row select happened.
    expect(supabaseServiceStub.from).toHaveBeenCalledTimes(1)
  })

  it('Test 3: same divergence WITH override_price=true -> 200, saves submitted amount, appends override note, audits amount_czk', async () => {
    const current = makeSelectSingleChain(mockCurrentTripEditBooking)
    const update = makeUpdateChain()
    const audit = makeInsertChain()

    supabaseServiceStub.from
      .mockReturnValueOnce(current.chain)
      .mockReturnValueOnce(update.chain)
      .mockReturnValueOnce(audit.chain)

    const res = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      vehicle_class: 'first_class',
      amount_czk: 1550,
      override_price: true,
    }))

    expect(res.status).toBe(200)
    expect(update.updateFn).toHaveBeenCalledWith(
      expect.objectContaining({
        amount_czk: 1550,
        operator_notes: expect.stringContaining(
          'Price manually overridden by admin: 1550 CZK (standard rate would be 1500 CZK).'
        ),
      })
    )

    const insertedRows = audit.insertFn.mock.calls[0][0] as Array<{ field: string; old_value: string | null; new_value: string | null }>
    expect(insertedRows.find(r => r.field === 'amount_czk')).toMatchObject({ old_value: '1500', new_value: '1550' })
  })

  it('Test 4: route edit recomputes using the supplied distance_km (no second geocode call)', async () => {
    const current = makeSelectSingleChain(mockCurrentTripEditBooking)
    const update = makeUpdateChain()
    const audit = makeInsertChain()

    supabaseServiceStub.from
      .mockReturnValueOnce(current.chain)
      .mockReturnValueOnce(update.chain)
      .mockReturnValueOnce(audit.chain)

    const res = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      origin_address: 'New Origin Address',
      destination_address: 'New Destination Address',
      distance_km: 35,
      amount_czk: 1500,
    }))

    expect(res.status).toBe(200)
    // Recompute uses the freshly supplied distance_km, everything else overlaid from current row.
    expect(computeOutboundLegTotal).toHaveBeenCalledWith(
      mockCurrentTripEditBooking.vehicle_class,
      35,
      mockCurrentTripEditBooking.hours,
      1,
      mockCurrentTripEditBooking.trip_type,
      mockCurrentTripEditBooking.pickup_date,
      mockCurrentTripEditBooking.pickup_time,
      mockCurrentTripEditBooking.is_airport,
      expect.any(Object),
    )
    expect(update.updateFn).toHaveBeenCalledWith(
      expect.objectContaining({
        origin_address: 'New Origin Address',
        destination_address: 'New Destination Address',
        distance_km: 35,
      })
    )
  })

  it('Test 4b (WR-02): distance_km implausibly small for the submitted coordinates -> 422, requires override_price', async () => {
    // origin/destination ~1 degree of longitude apart at the equator ->
    // haversine ~111km. Submitting distance_km: 10 is far below even
    // haversine/2 (~55.5km) — implausible for any real road route.
    const current = makeSelectSingleChain(mockCurrentTripEditBooking)
    supabaseServiceStub.from.mockReturnValueOnce(current.chain)

    const res = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      distance_km: 10,
      origin_lat: 0,
      origin_lng: 0,
      destination_lat: 0,
      destination_lng: 1,
      amount_czk: 1500,
    }))

    expect(res.status).toBe(422)
    const json = await res.json()
    expect(json.error).toContain('implausibly small')
    // No DB write occurred — only the current-row select happened.
    expect(supabaseServiceStub.from).toHaveBeenCalledTimes(1)
  })

  it('Test 4c (WR-02): same implausible distance_km WITH override_price=true -> 200, bypasses the sanity check', async () => {
    const current = makeSelectSingleChain(mockCurrentTripEditBooking)
    const update = makeUpdateChain()
    const audit = makeInsertChain()

    supabaseServiceStub.from
      .mockReturnValueOnce(current.chain)
      .mockReturnValueOnce(update.chain)
      .mockReturnValueOnce(audit.chain)

    const res = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      distance_km: 10,
      origin_lat: 0,
      origin_lng: 0,
      destination_lat: 0,
      destination_lng: 1,
      amount_czk: 1500,
      override_price: true,
    }))

    expect(res.status).toBe(200)
  })

  it('Test 4d (WR-02): no coordinates submitted -> sanity check skipped, existing distance_km-only behavior unchanged', async () => {
    const current = makeSelectSingleChain(mockCurrentTripEditBooking)
    const update = makeUpdateChain()
    const audit = makeInsertChain()

    supabaseServiceStub.from
      .mockReturnValueOnce(current.chain)
      .mockReturnValueOnce(update.chain)
      .mockReturnValueOnce(audit.chain)

    const res = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      distance_km: 10, // implausible per WR-02 IF coordinates were known, but none are submitted here
      amount_czk: 1500,
    }))

    expect(res.status).toBe(200)
  })

  it('Test 5: price change on a booking_source=gnet booking persists+audits locally; pushGnetStatus is NOT called', async () => {
    const gnetRow: Record<string, unknown> = { ...mockCurrentTripEditBooking, booking_source: 'gnet', amount_czk: 1400 }
    const current = makeSelectSingleChain(gnetRow)
    const update = makeUpdateChain()
    const audit = makeInsertChain()

    supabaseServiceStub.from
      .mockReturnValueOnce(current.chain)
      .mockReturnValueOnce(update.chain)
      .mockReturnValueOnce(audit.chain)

    const res = await PATCH(makePatchRequest({
      id: gnetRow.id as string,
      vehicle_class: 'first_class',
      amount_czk: 1500,
    }))

    expect(res.status).toBe(200)
    expect(stubPushGnetStatus).not.toHaveBeenCalled()
  })

  it('Test 6 (CR-02): price edit on a booking with a live payment_link_url is blocked with 409 unless override_price is set', async () => {
    const linkedRow: Record<string, unknown> = {
      ...mockCurrentTripEditBooking,
      status: 'unpaid',
      payment_link_url: 'https://buy.stripe.com/live_link',
      payment_link_id: 'plink_live_123',
    }
    const current = makeSelectSingleChain(linkedRow)
    supabaseServiceStub.from.mockReturnValueOnce(current.chain)

    const res = await PATCH(makePatchRequest({
      id: linkedRow.id as string,
      vehicle_class: 'first_class',
      amount_czk: 1500,
    }))

    expect(res.status).toBe(409)
    // No DB write occurred — only the current-row select happened.
    expect(supabaseServiceStub.from).toHaveBeenCalledTimes(1)
  })

  it('Test 6b (CR-02): price edit on a live-link booking succeeds when override_price=true', async () => {
    const linkedRow: Record<string, unknown> = {
      ...mockCurrentTripEditBooking,
      status: 'unpaid',
      payment_link_url: 'https://buy.stripe.com/live_link',
      payment_link_id: 'plink_live_123',
    }
    const current = makeSelectSingleChain(linkedRow)
    const update = makeUpdateChain()
    const audit = makeInsertChain()

    supabaseServiceStub.from
      .mockReturnValueOnce(current.chain)
      .mockReturnValueOnce(update.chain)
      .mockReturnValueOnce(audit.chain)

    const res = await PATCH(makePatchRequest({
      id: linkedRow.id as string,
      vehicle_class: 'first_class',
      amount_czk: 1500,
      override_price: true,
    }))

    expect(res.status).toBe(200)
    expect(update.updateFn).toHaveBeenCalledWith(expect.objectContaining({ vehicle_class: 'first_class' }))
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// PATCH /api/admin/bookings — leg isolation, idempotency, precision
// (Phase 63 Plan 03, Task 2 — AEDIT-06, AEDIT-05, AEDIT-07)
// ═══════════════════════════════════════════════════════════════════════════

describe('PATCH /api/admin/bookings — leg isolation, idempotency, precision (Phase 63 Plan 03, Task 2)', () => {
  function makeSelectSingleChain(data: unknown, error: unknown = null) {
    const singleFn = vi.fn().mockResolvedValue({ data, error })
    const eqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
    return { chain: { select: selectFn }, singleFn, eqFn, selectFn }
  }

  function makeUpdateChain(error: unknown = null) {
    const updateEqFn = vi.fn().mockResolvedValue({ error })
    const updateFn = vi.fn().mockReturnValue({ eq: updateEqFn })
    return { chain: { update: updateFn }, updateFn, updateEqFn }
  }

  function makeInsertChain(error: unknown = null) {
    const insertFn = vi.fn().mockResolvedValue({ error })
    return { chain: { insert: insertFn }, insertFn }
  }

  const OUTBOUND_ID = mockCurrentTripEditBooking.id as string
  const RETURN_LEG_ID = 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e'
  const SHARED_PAYMENT_INTENT_ID = 'pi_test_shared_roundtrip'

  it('Test 1: AEDIT-06 — a price-affecting edit on the outbound leg never references the linked return leg id or payment_intent_id', async () => {
    const outboundRow: Record<string, unknown> = {
      ...mockCurrentTripEditBooking,
      id: OUTBOUND_ID,
      leg: 'outbound',
      linked_booking_id: RETURN_LEG_ID,
      payment_intent_id: SHARED_PAYMENT_INTENT_ID,
      amount_czk: 1400,
    }
    const current = makeSelectSingleChain(outboundRow)
    const update = makeUpdateChain()
    const audit = makeInsertChain()

    supabaseServiceStub.from
      .mockReturnValueOnce(current.chain)
      .mockReturnValueOnce(update.chain)
      .mockReturnValueOnce(audit.chain)

    const res = await PATCH(makePatchRequest({
      id: OUTBOUND_ID,
      vehicle_class: 'first_class',
      amount_czk: 1500,
    }))

    expect(res.status).toBe(200)
    expect(vi.mocked(alertDriverOfOfficeChange).mock.calls.at(-1)?.[1]).toMatchObject({
      bookingId: OUTBOUND_ID,
      fields: expect.arrayContaining(['vehicle_class']),
    })
    // Exactly 3 supabase.from() calls — no extra query was ever issued against
    // the return leg (a payment_intent_id-scoped read/write would show up here).
    expect(supabaseServiceStub.from).toHaveBeenCalledTimes(3)

    // Every .eq() scoping call — on the select AND the update — must reference
    // ONLY the outbound booking's own id.
    const allEqCalls = [...current.eqFn.mock.calls, ...update.updateEqFn.mock.calls]
    expect(allEqCalls.length).toBeGreaterThan(0)
    for (const [key, value] of allEqCalls) {
      expect(key).toBe('id')
      expect(key).not.toBe('payment_intent_id')
      expect(key).not.toBe('linked_booking_id')
      expect(value).toBe(OUTBOUND_ID)
      expect(value).not.toBe(RETURN_LEG_ID)
    }

    // The audit trail is scoped to the outbound booking_id only — the return
    // leg's row is never touched, i.e. byte-identical afterward.
    const insertedRows = audit.insertFn.mock.calls[0][0] as Array<{ booking_id: string }>
    expect(insertedRows.length).toBeGreaterThan(0)
    for (const row of insertedRows) {
      expect(row.booking_id).toBe(OUTBOUND_ID)
      expect(row.booking_id).not.toBe(RETURN_LEG_ID)
    }
  })

  it('Test 2: AEDIT-05 — repeating the same edit twice consults logEmail on each request but sends at most once (dedup gate)', async () => {
    // First PATCH — logEmail's dedup window is fresh -> should send.
    const current1 = makeSelectSingleChain(mockCurrentTripEditBooking)
    const update1 = makeUpdateChain()
    const flags1 = makeSelectSingleChain({ notification_flags: null })
    const audit1 = makeInsertChain()

    supabaseServiceStub.from
      .mockReturnValueOnce(current1.chain)
      .mockReturnValueOnce(update1.chain)
      .mockReturnValueOnce(flags1.chain)
      .mockReturnValueOnce(audit1.chain)

    stubLogEmail.mockResolvedValueOnce(true)

    const res1 = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      pickup_time: '11:00',
      notify_client: true,
    }))
    expect(res1.status).toBe(200)

    // Second PATCH — the identical edit repeated. logEmail's own dedup window
    // (out of scope here — lib/email-log.ts owns that) reports "already sent".
    const current2 = makeSelectSingleChain(mockCurrentTripEditBooking)
    const update2 = makeUpdateChain()
    const flags2 = makeSelectSingleChain({ notification_flags: null })
    const audit2 = makeInsertChain()

    supabaseServiceStub.from
      .mockReturnValueOnce(current2.chain)
      .mockReturnValueOnce(update2.chain)
      .mockReturnValueOnce(flags2.chain)
      .mockReturnValueOnce(audit2.chain)

    stubLogEmail.mockResolvedValueOnce(false)

    const res2 = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      pickup_time: '11:00',
      notify_client: true,
    }))
    expect(res2.status).toBe(200)

    // The dedup gate is consulted on EVERY request...
    expect(stubLogEmail).toHaveBeenCalledTimes(2)
    // ...but the actual branded email fires at most once across both requests.
    expect(stubSendBookingChangedEmail).toHaveBeenCalledTimes(1)

    // Both audit inserts still record `notified` correctly per-request outcome.
    const firstAuditRows = audit1.insertFn.mock.calls[0][0] as Array<{ notified: boolean }>
    const secondAuditRows = audit2.insertFn.mock.calls[0][0] as Array<{ notified: boolean }>
    expect(firstAuditRows[0].notified).toBe(true)
    expect(secondAuditRows[0].notified).toBe(false)
  })

  it('Test 3: AEDIT-07 — saved amount_czk is an integer equal to the recomputed CZK amount on the non-override path', async () => {
    const current = makeSelectSingleChain(mockCurrentTripEditBooking)
    const update = makeUpdateChain()
    const audit = makeInsertChain()

    supabaseServiceStub.from
      .mockReturnValueOnce(current.chain)
      .mockReturnValueOnce(update.chain)
      .mockReturnValueOnce(audit.chain)

    const res = await PATCH(makePatchRequest({
      id: mockCurrentTripEditBooking.id as string,
      vehicle_class: 'first_class',
      amount_czk: 1500, // matches the mocked recompute exactly — non-override path
    }))

    expect(res.status).toBe(200)
    const savedPayload = update.updateFn.mock.calls[0][0] as { amount_czk: number }
    expect(Number.isInteger(savedPayload.amount_czk)).toBe(true)
    // eurToCzk is mocked to always return 1500 (the "recomputed EUR -> CZK"
    // value) — the saved amount must equal it exactly on the non-diverging,
    // non-override path (no second rounding rule is introduced).
    expect(savedPayload.amount_czk).toBe(1500)
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// GET /api/admin/bookings/[id]/audit-log — history read (Phase 63 Plan 02, Task 2)
// ═══════════════════════════════════════════════════════════════════════════

describe('GET /api/admin/bookings/[id]/audit-log', () => {
  function makeAuditLogRequest(bookingId: string): Request {
    return new Request(`http://localhost/api/admin/bookings/${bookingId}/audit-log`, {
      method: 'GET',
    })
  }

  function makeAuditLogCtx(bookingId: string) {
    return { params: Promise.resolve({ id: bookingId }) }
  }

  it('Test 1: returns 401 when no session', async () => {
    supabaseAuthStub.auth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'No session' },
    })

    const res = await AUDIT_LOG_GET(
      makeAuditLogRequest(mockCurrentTripEditBooking.id as string),
      makeAuditLogCtx(mockCurrentTripEditBooking.id as string),
    )
    expect(res.status).toBe(401)
  })

  it('Test 2: returns 403 for non-admin user', async () => {
    supabaseAuthStub.auth.getUser.mockResolvedValue({
      data: { user: { id: '2', app_metadata: { is_admin: false } } },
      error: null,
    })

    const res = await AUDIT_LOG_GET(
      makeAuditLogRequest(mockCurrentTripEditBooking.id as string),
      makeAuditLogCtx(mockCurrentTripEditBooking.id as string),
    )
    expect(res.status).toBe(403)
  })

  it('Test 3: returns 200 with rows ordered changed_at DESC for an admin session', async () => {
    const rows = [
      { id: 'audit-2', field: 'pickup_time', old_value: '10:00', new_value: '11:00', operator_id: '1', changed_at: '2026-04-10T12:00:00Z', notified: true },
      { id: 'audit-1', field: 'flight_number', old_value: 'OK100', new_value: 'OK123', operator_id: '1', changed_at: '2026-04-09T08:00:00Z', notified: false },
    ]
    const orderFn = vi.fn().mockResolvedValue({ data: rows, error: null })
    const eqFn = vi.fn().mockReturnValue({ order: orderFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectFn })

    const res = await AUDIT_LOG_GET(
      makeAuditLogRequest(mockCurrentTripEditBooking.id as string),
      makeAuditLogCtx(mockCurrentTripEditBooking.id as string),
    )

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toEqual({ rows })
    expect(eqFn).toHaveBeenCalledWith('booking_id', mockCurrentTripEditBooking.id)
    expect(orderFn).toHaveBeenCalledWith('changed_at', { ascending: false })
  })

  it('Test 4: returns 200 with { rows: [] } for a booking with zero audit rows (not 404)', async () => {
    const orderFn = vi.fn().mockResolvedValue({ data: [], error: null })
    const eqFn = vi.fn().mockReturnValue({ order: orderFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectFn })

    const res = await AUDIT_LOG_GET(
      makeAuditLogRequest(mockCurrentTripEditBooking.id as string),
      makeAuditLogCtx(mockCurrentTripEditBooking.id as string),
    )

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toEqual({ rows: [] })
  })

  it('Test 5: returns 500 when the DB read fails', async () => {
    const orderFn = vi.fn().mockResolvedValue({ data: null, error: { message: 'db down' } })
    const eqFn = vi.fn().mockReturnValue({ order: orderFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectFn })

    const res = await AUDIT_LOG_GET(
      makeAuditLogRequest(mockCurrentTripEditBooking.id as string),
      makeAuditLogCtx(mockCurrentTripEditBooking.id as string),
    )

    expect(res.status).toBe(500)
  })

  it('Test 6: answers 400 to an id that is not a uuid, before any read', async () => {
    supabaseServiceStub.from.mockClear()

    const res = await AUDIT_LOG_GET(makeAuditLogRequest('1 or 1=1'), makeAuditLogCtx('1 or 1=1'))

    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid booking id' })
    expect(supabaseServiceStub.from).not.toHaveBeenCalled()
  })

  it('Test 7: the session is checked before the id (401 and 403)', async () => {
    supabaseAuthStub.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: { message: 'No session' } })
    expect((await AUDIT_LOG_GET(makeAuditLogRequest('x'), makeAuditLogCtx('x'))).status).toBe(401)

    supabaseAuthStub.auth.getUser.mockResolvedValueOnce({
      data: { user: { id: '2', app_metadata: { is_admin: false } } },
      error: null,
    })
    expect((await AUDIT_LOG_GET(makeAuditLogRequest('x'), makeAuditLogCtx('x'))).status).toBe(403)
  })

  it.each([
    [{ code: '57014', message: 'canceling statement: Ivan Petrov' }, '57014'],
    [{ message: 'connection to Ivan Petrov lost' }, 'unknown'],
  ])('Test 8: logs the database error code only (%o)', async (dbError, code) => {
    const orderFn = vi.fn().mockResolvedValue({ data: null, error: dbError })
    const eqFn = vi.fn().mockReturnValue({ order: orderFn })
    supabaseServiceStub.from.mockReturnValueOnce({ select: vi.fn().mockReturnValue({ eq: eqFn }) })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    const res = await AUDIT_LOG_GET(
      makeAuditLogRequest(mockCurrentTripEditBooking.id as string),
      makeAuditLogCtx(mockCurrentTripEditBooking.id as string),
    )

    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB read failed' })
    expect(log.mock.calls).toEqual([['[admin/bookings/audit-log.GET] DB read failed:', code]])
    log.mockRestore()
  })
})

describe('POST /api/admin/bookings', () => {
  it('Test 1: returns 401 when no session', async () => {
    supabaseAuthStub.auth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'No session' },
    })

    const res = await POST(makePostRequest(validPostPayload))
    expect(res.status).toBe(401)
  })

  it('Test 2: returns 403 for non-admin user', async () => {
    supabaseAuthStub.auth.getUser.mockResolvedValue({
      data: { user: { id: '2', app_metadata: { is_admin: false } } },
      error: null,
    })

    const res = await POST(makePostRequest(validPostPayload))
    expect(res.status).toBe(403)
  })

  it('Test 3: returns 400 when required fields missing (no trip_type)', async () => {
    const { trip_type: _omitted, ...payloadWithoutTripType } = validPostPayload
    const res = await POST(makePostRequest(payloadWithoutTripType))
    expect(res.status).toBe(400)
  })

  it('Test 4: returns 400 when amount_czk is zero or negative', async () => {
    const res = await POST(makePostRequest({ ...validPostPayload, amount_czk: 0 }))
    expect(res.status).toBe(400)
  })

  it('Test 5: returns 201 with { booking } for valid payload and correct DB fields', async () => {
    // getPricingConfig() short-circuits to PRICING_FALLBACK when SUPABASE_URL /
    // SUPABASE_SERVICE_ROLE_KEY are absent (as in this test env) — it issues
    // ZERO supabase.from() calls in that path. computeOutboundLegTotal /
    // eurToCzk / czkToEur are separately mocked above and ignore `rates`
    // entirely, so the fallback's actual field values never matter here.
    // The bookings insert is therefore the FIRST and ONLY supabase.from() call.
    const singleFn = vi.fn().mockResolvedValue({
      data: { id: 'test-id', booking_reference: 'PRG-20260403-AB12CD' },
      error: null,
    })
    const selectFn = vi.fn().mockReturnValue({ single: singleFn })
    const insertFn = vi.fn().mockReturnValue({ select: selectFn })

    supabaseServiceStub.from.mockReturnValue({ insert: insertFn })

    const res = await POST(makePostRequest(validPostPayload))
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json).toHaveProperty('booking')
    expect(json.booking).toMatchObject({ id: 'test-id', booking_reference: 'PRG-20260403-AB12CD' })

    // Verify insert was called with correct booking_source, payment_intent_id, status, booking_type.
    // Phase 64 D-02: a no-link save (no collect_payment, no explicit status)
    // defaults to 'confirmed' — 'pending' was the pre-Phase-64 default.
    expect(insertFn).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          booking_source: 'manual',
          payment_intent_id: null,
          status: 'confirmed',
          booking_type: 'confirmed',
        }),
      ])
    )
    expect(stubCreateBookingPaymentLink).not.toHaveBeenCalled()
    expect(stubSendPaymentRequestEmail).not.toHaveBeenCalled()
  })

  it('Test 5a (D-08): stores the chosen channel as lead_channel on the inserted row', async () => {
    const singleFn = vi.fn().mockResolvedValue({
      data: { id: 'test-id', booking_reference: 'PRG-20260403-AB12CD' },
      error: null,
    })
    const selectFn = vi.fn().mockReturnValue({ single: singleFn })
    const insertFn = vi.fn().mockReturnValue({ select: selectFn })
    supabaseServiceStub.from.mockReturnValue({ insert: insertFn })

    const res = await POST(makePostRequest({ ...validPostPayload, channel: 'whatsapp' }))
    expect(res.status).toBe(201)
    expect(insertFn).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ lead_channel: 'whatsapp' })])
    )
  })

  it('Test 5c (D-08): returns 400 and inserts nothing when channel is missing', async () => {
    const insertFn = vi.fn()
    supabaseServiceStub.from.mockReturnValue({ insert: insertFn })
    const { channel: _omitted, ...payloadWithoutChannel } = validPostPayload

    const res = await POST(makePostRequest(payloadWithoutChannel))
    expect(res.status).toBe(400)
    expect(insertFn).not.toHaveBeenCalled()
  })

  it('Test 5d (D-08): returns 400 for a channel outside the whitelist', async () => {
    const insertFn = vi.fn()
    supabaseServiceStub.from.mockReturnValue({ insert: insertFn })

    const res = await POST(makePostRequest({ ...validPostPayload, channel: 'telegram' }))
    expect(res.status).toBe(400)
    expect(insertFn).not.toHaveBeenCalled()
  })

  it('Test 5b (WR-02): distance_km implausibly small for the submitted coordinates -> 422, requires override_price', async () => {
    const res = await POST(makePostRequest({
      ...validPostPayload,
      distance_km: 10,
      origin_lat: 0,
      origin_lng: 0,
      destination_lat: 0,
      destination_lng: 1,
    }))

    expect(res.status).toBe(422)
    const json = await res.json()
    expect(json.error).toContain('implausibly small')
    // No DB write occurred.
    expect(supabaseServiceStub.from).not.toHaveBeenCalled()
  })

  it('Test 5c (WR-02): same implausible distance_km WITH override_price=true -> 201, bypasses the sanity check', async () => {
    const singleFn = vi.fn().mockResolvedValue({
      data: { id: 'test-id', booking_reference: 'PRG-20260403-AB12CD' },
      error: null,
    })
    const selectFn = vi.fn().mockReturnValue({ single: singleFn })
    const insertFn = vi.fn().mockReturnValue({ select: selectFn })
    supabaseServiceStub.from.mockReturnValue({ insert: insertFn })

    const res = await POST(makePostRequest({
      ...validPostPayload,
      distance_km: 10,
      origin_lat: 0,
      origin_lng: 0,
      destination_lat: 0,
      destination_lng: 1,
      override_price: true,
    }))

    expect(res.status).toBe(201)
  })

  it('Test 6: POST generates booking_reference matching PRG-YYYYMMDD-XXXX pattern', async () => {
    const singleFn = vi.fn().mockResolvedValue({
      data: { id: 'test-id', booking_reference: 'PRG-20260403-AB12CD' },
      error: null,
    })
    const selectFn = vi.fn().mockReturnValue({ single: singleFn })
    const insertFn = vi.fn().mockReturnValue({ select: selectFn })

    supabaseServiceStub.from.mockReturnValue({ insert: insertFn })

    await POST(makePostRequest(validPostPayload))

    expect(insertFn).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          booking_reference: expect.stringMatching(/^PRG-\d{8}-[A-F0-9]{6}$/),
        }),
      ])
    )
  })

  // Phase 89 plan 89-07 (D-18): the admin create stores the terms only while the policy is public for the client email.
  function wirePolicyDb(settings: Record<string, unknown>) {
    const singleFn = vi.fn().mockResolvedValue({
      data: { id: 'test-id', booking_reference: 'PRG-20260403-AB12CD' },
      error: null,
    })
    const insertFn = vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ single: singleFn }) })
    supabaseServiceStub.from.mockImplementation((table: string) => {
      if (table === 'pricing_globals') {
        const b = { select: () => b, eq: () => b, single: () => Promise.resolve({ data: settings, error: null }) }
        return b
      }
      return { insert: insertFn }
    })
    return insertFn
  }
  const policySettings = {
    payment_hold_lead_hours: 72,
    card_flow_canary_emails: ['canary@example.com'],
    cancel_free_km_threshold: 100,
    cancel_free_hours_short: 1,
    cancel_free_hours_long: 12,
    cancel_free_hours_hourly: 12,
    cancel_fee_percent: 100,
  }

  it('89-07: POST stores the policy snapshot when the policy is public for the client email', async () => {
    const insertFn = wirePolicyDb({ ...policySettings, card_flow_mode: 'canary' })
    const res = await POST(makePostRequest({ ...validPostPayload, client_email: 'Canary@Example.com' }))
    expect(res.status).toBe(201)
    expect(insertFn.mock.calls[0][0][0]).toMatchObject({
      cancel_policy_version: '2026-11-1',
      cancel_policy: {
        version: '2026-11-1',
        kmThreshold: 100,
        freeHoursShort: 1,
        freeHoursLong: 12,
        freeHoursHourly: 12,
        feePercent: 100,
      },
    })
  })

  it('89-07: POST adds no policy columns while the flag is closed or the client is not listed', async () => {
    for (const settings of [
      { ...policySettings, card_flow_mode: 'off' },
      { ...policySettings, card_flow_mode: 'canary' },
    ]) {
      const insertFn = wirePolicyDb(settings)
      const res = await POST(makePostRequest({ ...validPostPayload, client_email: 'stranger@example.com' }))
      expect(res.status).toBe(201)
      const row = insertFn.mock.calls[0][0][0]
      expect('cancel_policy_version' in row).toBe(false)
      expect('cancel_policy' in row).toBe(false)
    }
  })

  it('89-07: POST with mode on stores the snapshot for any client', async () => {
    const insertFn = wirePolicyDb({ ...policySettings, card_flow_mode: 'on', card_flow_canary_emails: [] })
    const res = await POST(makePostRequest({ ...validPostPayload, client_email: 'anyone@example.com' }))
    expect(res.status).toBe(201)
    expect(insertFn.mock.calls[0][0][0].cancel_policy_version).toBe('2026-11-1')
  })

  // Phase 64 Plan 01 — ANEW-01/02/03/05 (D-01/D-02): collect-payment branch +
  // operator status choice for no-link saves.

  it('Test 7: collect_payment=true yields status "unpaid", generates + persists a payment link, sends the payment-request email, returns paymentLinkUrl', async () => {
    const singleFn = vi.fn().mockResolvedValue({
      data: { id: 'test-id', booking_reference: 'PRG-20260403-AB12CD' },
      error: null,
    })
    const selectFn = vi.fn().mockReturnValue({ single: singleFn })
    const insertFn = vi.fn().mockReturnValue({ select: selectFn })

    const updateEqFn = vi.fn().mockResolvedValue({ data: null, error: null })
    const updateFn = vi.fn().mockReturnValue({ eq: updateEqFn })

    // First from('bookings') call is the insert; every subsequent call
    // (the payment-link persist UPDATE) gets the update chain.
    // Phase 89 (89-07): the POST also reads pricing_globals (payment settings), which fails closed here.
    let bookingsCalls = 0
    supabaseServiceStub.from.mockImplementation((table: string) => {
      if (table !== 'bookings') return {}
      bookingsCalls += 1
      return bookingsCalls === 1 ? { insert: insertFn } : { update: updateFn }
    })

    const res = await POST(makePostRequest({ ...validPostPayload, collect_payment: true }))
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.paymentLinkUrl).toBe('https://buy.stripe.com/test_x')
    expect(json.booking).toMatchObject({ id: 'test-id' })

    expect(insertFn).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ status: 'unpaid', payment_intent_id: null, booking_source: 'manual' }),
      ])
    )

    // T-64-01: amount is the server-recomputed amount_eur, never a client field.
    expect(stubCreateBookingPaymentLink).toHaveBeenCalledWith(
      expect.objectContaining({
        bookingId: 'test-id',
        bookingReference: 'PRG-20260403-AB12CD',
        amountEur: 60,
        leg: null,
      })
    )
    expect(updateFn).toHaveBeenCalledWith({ payment_link_url: 'https://buy.stripe.com/test_x', payment_link_id: 'plink_123' })
    expect(updateEqFn).toHaveBeenCalledWith('id', 'test-id')

    expect(stubLogEmail).toHaveBeenCalledWith(
      expect.objectContaining({ bookingId: 'test-id', emailType: 'payment_request', recipient: 'jan@example.com' })
    )
    expect(stubSendPaymentRequestEmail).toHaveBeenCalledTimes(1)
  })

  it('Test 8: explicit status="pending" (no collect_payment) persists status "pending", no Stripe call, no email, response has no paymentLinkUrl key (D-02)', async () => {
    const singleFn = vi.fn().mockResolvedValue({
      data: { id: 'test-id', booking_reference: 'PRG-20260403-AB12CD' },
      error: null,
    })
    const selectFn = vi.fn().mockReturnValue({ single: singleFn })
    const insertFn = vi.fn().mockReturnValue({ select: selectFn })

    supabaseServiceStub.from.mockReturnValue({ insert: insertFn })

    const res = await POST(makePostRequest({ ...validPostPayload, status: 'pending' }))
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json).not.toHaveProperty('paymentLinkUrl')

    expect(insertFn).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ status: 'pending', payment_intent_id: null }),
      ])
    )
    expect(stubCreateBookingPaymentLink).not.toHaveBeenCalled()
    expect(stubSendPaymentRequestEmail).not.toHaveBeenCalled()
  })

  it('Test 9: collect_payment=true still returns 201 with paymentLinkUrl: null when the payment-link step throws — booking is never lost', async () => {
    stubCreateBookingPaymentLink.mockRejectedValueOnce(new Error('stripe down'))

    const singleFn = vi.fn().mockResolvedValue({
      data: { id: 'test-id', booking_reference: 'PRG-20260403-AB12CD' },
      error: null,
    })
    const selectFn = vi.fn().mockReturnValue({ single: singleFn })
    const insertFn = vi.fn().mockReturnValue({ select: selectFn })

    supabaseServiceStub.from.mockReturnValue({ insert: insertFn })

    const res = await POST(makePostRequest({ ...validPostPayload, collect_payment: true }))
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.paymentLinkUrl).toBeNull()
    expect(json.booking).toMatchObject({ id: 'test-id' })

    expect(insertFn).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ status: 'unpaid' })])
    )
    expect(stubSendPaymentRequestEmail).not.toHaveBeenCalled()
  })
})

describe('POST /api/admin/bookings/cancel', () => {
  it('Test 1: returns 401 when no session', async () => {
    supabaseAuthStub.auth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'No session' },
    })

    const res = await CANCEL_POST(makeCancelRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' }))
    expect(res.status).toBe(401)
  })

  it('Test 2: returns 403 for non-admin user', async () => {
    supabaseAuthStub.auth.getUser.mockResolvedValue({
      data: { user: { id: '2', app_metadata: { is_admin: false } } },
      error: null,
    })

    const res = await CANCEL_POST(makeCancelRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' }))
    expect(res.status).toBe(403)
  })

  it('Test 3: returns 404 when booking not found', async () => {
    const singleFn = vi.fn().mockResolvedValue({ data: null, error: { message: 'not found' } })
    const eqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
    supabaseServiceStub.from.mockReturnValueOnce({ select: selectFn })

    const res = await CANCEL_POST(makeCancelRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' }))
    expect(res.status).toBe(404)
  })

  it("Test 4: returns 422 when booking status is 'cancelled'", async () => {
    const singleFn = vi.fn().mockResolvedValue({ data: { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', status: 'cancelled', payment_intent_id: null }, error: null })
    const eqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
    supabaseServiceStub.from.mockReturnValueOnce({ select: selectFn })

    const res = await CANCEL_POST(makeCancelRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' }))
    expect(res.status).toBe(422)
    const json = await res.json()
    expect(json.error).toContain("Cannot cancel a booking with status 'cancelled'")
  })

  it("Test 5: returns 422 when booking status is 'completed'", async () => {
    const singleFn = vi.fn().mockResolvedValue({ data: { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', status: 'completed', payment_intent_id: null }, error: null })
    const eqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })
    supabaseServiceStub.from.mockReturnValueOnce({ select: selectFn })

    const res = await CANCEL_POST(makeCancelRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' }))
    expect(res.status).toBe(422)
    const json = await res.json()
    expect(json.error).toContain("Cannot cancel a booking with status 'completed'")
  })

  it('Test 6: returns 200 and sets status=cancelled for manual booking, stripe NOT called', async () => {
    const singleFn = vi.fn().mockResolvedValue({ data: { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', status: 'pending', payment_intent_id: null }, error: null })
    const eqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectFn })
    supabaseServiceStub.rpc.mockResolvedValue({ data: { applied: true }, error: null })

    const res = await CANCEL_POST(makeCancelRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' }))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toMatchObject({ ok: true })
    expect(stripeRefundsStub.create).not.toHaveBeenCalled()
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'advance_booking_status',
      expect.objectContaining({ p_to: 'cancelled', p_actor_type: 'admin', p_source: 'admin_cancel' }),
    )
  })

  it('Test 7: returns 200 and calls stripe.refunds.create for Stripe-paid booking', async () => {
    const singleFn = vi.fn().mockResolvedValue({ data: { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', status: 'confirmed', payment_intent_id: 'pi_xxx' }, error: null })
    const eqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectFn })
    supabaseServiceStub.rpc.mockResolvedValue({ data: { applied: true }, error: null })

    stripeRefundsStub.create.mockResolvedValue({ id: 're_test123' })

    const res = await CANCEL_POST(makeCancelRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' }))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toMatchObject({ ok: true, refund_id: 're_test123' })
    // D-20: the status compare-and-set runs first, then the refund with its idempotency key
    expect(stripeRefundsStub.create).toHaveBeenCalledWith(
      { payment_intent: 'pi_xxx' },
      { idempotencyKey: 'refund:a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d:full' },
    )
    expect(supabaseServiceStub.rpc.mock.invocationCallOrder[0]).toBeLessThan(stripeRefundsStub.create.mock.invocationCallOrder[0])
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'advance_booking_status',
      expect.objectContaining({ p_to: 'cancelled', p_actor_type: 'admin', p_source: 'admin_cancel' }),
    )
  })

  it('Test 8: returns 502 refund_failed when stripe.refunds.create throws — the cancel already applied and stays (D-20)', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const singleFn = vi.fn().mockResolvedValue({ data: { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', status: 'pending', payment_intent_id: 'pi_xxx' }, error: null })
    const eqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectFn })
    supabaseServiceStub.rpc.mockImplementation(async (name: string) =>
      name === 'append_payment_event' ? { data: { inserted: true }, error: null } : { data: { applied: true }, error: null },
    )

    stripeRefundsStub.create.mockRejectedValue(new Error('charge_already_refunded'))

    const res = await CANCEL_POST(makeCancelRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' }))
    expect(res.status).toBe(502)
    expect(await res.json()).toMatchObject({ error: 'refund_failed', cancelled: true })
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'advance_booking_status',
      expect.objectContaining({ p_to: 'cancelled' }),
    )
    errorSpy.mockRestore()
  })

  it('Test 9: the outbound row of a round trip — Stripe gets its share of what was paid + metadata.leg', async () => {
    const singleFn = vi.fn().mockResolvedValue({
      data: {
        id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
        status: 'confirmed',
        payment_intent_id: 'pi_xxx',
        leg: 'outbound',
        trip_type: 'round_trip',
        outbound_amount_czk: 5000,
        return_amount_czk: 4500,
      },
      error: null,
    })
    const eqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectFn }).mockReturnValueOnce(siblingLookup())
    supabaseServiceStub.rpc.mockResolvedValue({ data: { applied: true }, error: null })

    stripeRefundsStub.create.mockResolvedValue({ id: 're_test123' })

    const res = await CANCEL_POST(makeCancelRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' }))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toMatchObject({ ok: true, refund_id: 're_test123' })
    // 19,000 cents paid, 5000 of 9500 CZK: 10,000 cents
    expect(stripeRefundsStub.create).toHaveBeenCalledWith(
      {
        payment_intent: 'pi_xxx',
        amount: 10000,
        metadata: { leg: 'outbound' },
      },
      { idempotencyKey: 'refund:a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d:outbound' },
    )
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'advance_booking_status',
      expect.objectContaining({ p_from: 'confirmed', p_to: 'cancelled', p_source: 'admin_cancel' }),
    )
    // status write scoped to id, not payment_intent_id
    expect(supabaseServiceStub.rpc.mock.calls[0][1]).toMatchObject({ p_booking_id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' })
  })

  it('Test 10: the return row of a round trip — its share is the rest of the payment', async () => {
    const singleFn = vi.fn().mockResolvedValue({
      data: {
        id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
        status: 'confirmed',
        payment_intent_id: 'pi_yyy',
        leg: 'return',
        trip_type: 'round_trip',
        outbound_amount_czk: 5000,
        return_amount_czk: 4500,
      },
      error: null,
    })
    const eqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectFn }).mockReturnValueOnce(siblingLookup())
    supabaseServiceStub.rpc.mockResolvedValue({ data: { applied: true }, error: null })

    stripeRefundsStub.create.mockResolvedValue({ id: 're_test456' })

    const res = await CANCEL_POST(makeCancelRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' }))
    expect(res.status).toBe(200)
    // 19,000 cents paid minus the outbound 10,000
    expect(stripeRefundsStub.create).toHaveBeenCalledWith(
      {
        payment_intent: 'pi_yyy',
        amount: 9000,
        metadata: { leg: 'return' },
      },
      { idempotencyKey: 'refund:a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d:return' },
    )
  })

  it('Test 11: DB update after partial refund is scoped to id, never payment_intent_id', async () => {
    const singleFn = vi.fn().mockResolvedValue({
      data: {
        id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
        status: 'confirmed',
        payment_intent_id: 'pi_shared_round_trip',
        outbound_amount_czk: 5000,
        return_amount_czk: 4500,
      },
      error: null,
    })
    const fetchEqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectFn = vi.fn().mockReturnValue({ eq: fetchEqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectFn })
    supabaseServiceStub.rpc.mockResolvedValue({ data: { applied: true }, error: null })

    stripeRefundsStub.create.mockResolvedValue({ id: 're_scope' })

    await CANCEL_POST(makeCancelRequest({
      id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
      leg: 'outbound',
    }))

    // CRITICAL regression guard: the status write targets the booking id only, never the shared
    // payment_intent_id (the paired round-trip leg must stay untouched).
    // (Phase 89: the operator's choice is also recorded as an admin_action ledger row, a second RPC; one status write.)
    const statusWrites = supabaseServiceStub.rpc.mock.calls.filter((c) => c[0] === 'advance_booking_status')
    expect(statusWrites).toHaveLength(1)
    expect(supabaseServiceStub.rpc.mock.calls[0][0]).toBe('advance_booking_status')
    const rpcArgs = statusWrites[0][1] as Record<string, unknown>
    expect(rpcArgs.p_booking_id).toBe('a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d')
    expect(JSON.stringify(rpcArgs)).not.toContain('payment_intent_id')
    expect(JSON.stringify(rpcArgs)).not.toContain('pi_shared_round_trip')
  })

  it('Test 12: a Stripe over-refund error after the cancel applied is a 502 refund_failed (booking stays cancelled, D-20)', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const singleFn = vi.fn().mockResolvedValue({
      data: {
        id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
        status: 'confirmed',
        payment_intent_id: 'pi_overrefund',
        leg: 'outbound',
        trip_type: 'round_trip',
        outbound_amount_czk: 5000,
        return_amount_czk: 4500,
      },
      error: null,
    })
    const eqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectFn }).mockReturnValueOnce(siblingLookup())
    supabaseServiceStub.rpc.mockImplementation(async (name: string) =>
      name === 'append_payment_event' ? { data: { inserted: true }, error: null } : { data: { applied: true }, error: null },
    )

    stripeRefundsStub.create.mockRejectedValue(new MockStripeInvalidRequestError('Amount exceeds remaining refundable'))

    const res = await CANCEL_POST(makeCancelRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' }))
    expect(res.status).toBe(502)
    expect(await res.json()).toMatchObject({ error: 'refund_failed', cancelled: true, amount_minor: 10000, currency: 'eur' })
    errorSpy.mockRestore()
  })

  it('Test 13: returns 422 when the row shares its payment with a sibling but the leg amounts are null', async () => {
    const singleFn = vi.fn().mockResolvedValue({
      data: {
        id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
        status: 'confirmed',
        payment_intent_id: 'pi_missing_amount',
        leg: 'outbound',
        trip_type: 'round_trip',
        outbound_amount_czk: null,
        return_amount_czk: null,
      },
      error: null,
    })
    const eqFn = vi.fn().mockReturnValue({ single: singleFn })
    const selectFn = vi.fn().mockReturnValue({ eq: eqFn })

    supabaseServiceStub.from.mockReturnValueOnce({ select: selectFn }).mockReturnValueOnce(siblingLookup([{ id: 'return-row' }]))

    const res = await CANCEL_POST(makeCancelRequest({ id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' }))
    expect(res.status).toBe(422)
    const json = await res.json()
    expect(json.error).toBe('Cannot compute per-leg refund: missing leg amount')
    // Stripe NOT called
    expect(stripeRefundsStub.create).not.toHaveBeenCalled()
    // DB update NOT called — only 1 supabase.from call (the select)
    expect(supabaseServiceStub.from).toHaveBeenCalledTimes(2) // reads only: the booking and its sibling
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// GET /api/admin/bookings — horizon resolution (Phase 65 Plan 02, Task 2)
// DISP-01/DISP-03: per-horizon p_start_date/p_end_date/p_sort resolution,
// D-07 manual-date precedence, and the KNOWN_HORIZONS whitelist/clamp. Uses
// the REAL getPragueTodayISO()/shiftIsoDate() helpers (not mocked) so
// expected dates stay deterministic against whatever "today" the route
// handler computes at test-run time — both sides call the same function.
// ═══════════════════════════════════════════════════════════════════════════

describe('GET /api/admin/bookings — horizon resolution (Phase 65 Plan 02)', () => {
  it('horizon=future -> p_start_date=Prague-today, p_end_date=null, p_sort=pickup_asc', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const today = getPragueTodayISO()
    const res = await GET(makeRequest('http://localhost/api/admin/bookings?horizon=future'))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({
        p_start_date: today,
        p_end_date: null,
        p_sort: 'pickup_asc',
      }),
    )
  })

  it('horizon=past -> p_end_date=today-1, p_start_date=null, p_sort=pickup_desc', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const today = getPragueTodayISO()
    const res = await GET(makeRequest('http://localhost/api/admin/bookings?horizon=past'))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({
        p_start_date: null,
        p_end_date: shiftIsoDate(today, -1),
        p_sort: 'pickup_desc',
      }),
    )
  })

  it('horizon=all -> no date bound, p_sort=pickup_desc', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const res = await GET(makeRequest('http://localhost/api/admin/bookings?horizon=all'))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({
        p_start_date: null,
        p_end_date: null,
        p_sort: 'pickup_desc',
      }),
    )
  })

  it('horizon=last_n_days&horizonDays=3 -> p_start_date=today-3, p_end_date=null (open-ended, D-06), p_sort=pickup_desc', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const today = getPragueTodayISO()
    const res = await GET(makeRequest('http://localhost/api/admin/bookings?horizon=last_n_days&horizonDays=3'))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({
        p_start_date: shiftIsoDate(today, -3),
        p_end_date: null,
        p_sort: 'pickup_desc',
      }),
    )
  })

  it('horizon=last_n_days with missing horizonDays clamps to 7', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const today = getPragueTodayISO()
    const res = await GET(makeRequest('http://localhost/api/admin/bookings?horizon=last_n_days'))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({
        p_start_date: shiftIsoDate(today, -7),
        p_end_date: null,
        p_sort: 'pickup_desc',
      }),
    )
  })

  it('horizon=last_n_days with garbage horizonDays (non-numeric) clamps to 7', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const today = getPragueTodayISO()
    const res = await GET(makeRequest('http://localhost/api/admin/bookings?horizon=last_n_days&horizonDays=not-a-number'))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({
        p_start_date: shiftIsoDate(today, -7),
        p_end_date: null,
        p_sort: 'pickup_desc',
      }),
    )
  })

  it('horizon=last_n_days with negative horizonDays clamps to 7', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const today = getPragueTodayISO()
    const res = await GET(makeRequest('http://localhost/api/admin/bookings?horizon=last_n_days&horizonDays=-3'))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({
        p_start_date: shiftIsoDate(today, -7),
        p_end_date: null,
        p_sort: 'pickup_desc',
      }),
    )
  })

  it('D-07: explicit startDate takes precedence over horizon=future — manual bound used as-is, sort stays created_desc', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const res = await GET(makeRequest('http://localhost/api/admin/bookings?startDate=2026-01-01&horizon=future'))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({
        p_start_date: '2026-01-01',
        p_end_date: null,
        p_sort: 'created_desc',
      }),
    )
  })

  it('D-07: explicit endDate takes precedence over horizon=past — manual bound used as-is, sort stays created_desc', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const res = await GET(makeRequest('http://localhost/api/admin/bookings?endDate=2026-02-01&horizon=past'))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({
        p_start_date: null,
        p_end_date: '2026-02-01',
        p_sort: 'created_desc',
      }),
    )
  })

  it('horizon=bogus_value is whitelisted away — treated as no override, p_sort stays created_desc, no horizon-derived date bound', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const res = await GET(makeRequest('http://localhost/api/admin/bookings?horizon=bogus_value'))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({
        p_start_date: null,
        p_end_date: null,
        p_sort: 'created_desc',
      }),
    )
  })

  it('no horizon param at all -> default created_desc sort, no date bound (backward-compatible)', async () => {
    supabaseServiceStub.rpc.mockResolvedValue({
      data: [{ rows: [], total_count: 0 }],
      error: null,
    })

    const res = await GET(makeRequest('http://localhost/api/admin/bookings'))
    expect(res.status).toBe(200)
    expect(supabaseServiceStub.rpc).toHaveBeenCalledWith(
      'admin_search_bookings',
      expect.objectContaining({
        p_start_date: null,
        p_end_date: null,
        p_sort: 'created_desc',
      }),
    )
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// Phase 91 plan 12 — STOP-04 (stops on the list GET), Pitfall 10 (price edit of a booking with stops),
// D-07 / D-18 (a manual pickup edit keeps landing + offset equal to the pickup). Threats T-91-37, T-91-38, T-91-47.
// ═══════════════════════════════════════════════════════════════════════════

const STOP_KARLOVY_VARY = {
  position: 1,
  address: 'Karlovy Vary',
  lat: 50.23,
  lng: 12.87,
  waitMinutes: 45,
  freeMinutes: 15,
  blocks: 2,
  feePerBlockEur: 12,
  feeEur: 24,
}
const STOP_PILSEN = { ...STOP_KARLOVY_VARY, position: 2, address: 'Pilsen', waitMinutes: 15, blocks: 0, feePerBlockEur: null, feeEur: 0 }

describe('GET /api/admin/bookings — stops and landing (Phase 91, STOP-04)', () => {
  it('attaches the stops of each booking in position order and [] for a booking without stops', async () => {
    const rpcRows = [
      { id: 'b1', landing_date: '2027-06-10', landing_time: '14:00', pickup_offset_min: 30 },
      { id: 'b2', landing_date: null, landing_time: null, pickup_offset_min: null },
    ]
    supabaseServiceStub.rpc.mockResolvedValue({ data: [{ rows: rpcRows, total_count: 2 }], error: null })
    stubAttachStops.mockImplementation(async (rows: Array<{ id: string }>) =>
      rows.map((row) => ({ ...row, stops: row.id === 'b1' ? [STOP_KARLOVY_VARY, STOP_PILSEN] : [] })),
    )

    const res = await GET(makeRequest())
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(stubAttachStops).toHaveBeenCalledWith(rpcRows)
    expect(json.bookings[0]).toMatchObject({ id: 'b1', landing_date: '2027-06-10', landing_time: '14:00', pickup_offset_min: 30 })
    expect(json.bookings[0].stops.map((st: { position: number }) => st.position)).toEqual([1, 2])
    expect(json.bookings[0].stops[0]).toMatchObject({ address: 'Karlovy Vary', waitMinutes: 45, blocks: 2, feeEur: 24 })
    expect(json.bookings[1].stops).toEqual([])
    expect(json).toMatchObject({ total: 2, page: 0, limit: 20 })
  })

  it('attaches the office reservation content to the stops-enriched rows (Phase 96, RECV-04)', async () => {
    const rpcRows = [
      { id: 'g1', booking_source: 'gnet' },
      { id: 's1', booking_source: 'online' },
    ]
    supabaseServiceStub.rpc.mockResolvedValue({ data: [{ rows: rpcRows, total_count: 2 }], error: null })
    const reservation = { passengers: [{ position: 1, firstName: 'Anna', middleName: null, lastName: 'Smith', email: null, phones: ['+420111'] }], nameSign: null, locationParts: { pickup: null, dropoff: null }, notes: [] }
    stubAttachReservation.mockImplementation(async (rows: Array<{ id: string; booking_source?: string }>) =>
      rows.map((row) => (row.booking_source === 'gnet' ? { ...row, reservation } : row)),
    )

    const res = await GET(makeRequest())
    const json = await res.json()

    expect(res.status).toBe(200)
    // it runs last in the chain: it receives the output of attachStops (and attachGnetInfo, which passes site rows through)
    expect(stubAttachReservation).toHaveBeenCalledTimes(1)
    expect(stubAttachReservation.mock.calls[0][0]).toEqual([
      { id: 'g1', booking_source: 'gnet', stops: [] },
      { id: 's1', booking_source: 'online', stops: [] },
    ])
    expect(json.bookings[0].reservation).toEqual(reservation)
    expect(json.bookings[1]).not.toHaveProperty('reservation')
  })

  it('answers the existing 500 DB read failed shape when the stops read fails, and logs no address', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    supabaseServiceStub.rpc.mockResolvedValue({ data: [{ rows: [{ id: 'b1' }], total_count: 1 }], error: null })
    stubAttachStops.mockRejectedValue(new Error('booking stops read failed'))

    const res = await GET(makeRequest())

    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB read failed' })
    expect(JSON.stringify(spy.mock.calls)).not.toContain('Karlovy Vary')
    spy.mockRestore()
  })

  it('never reads stops for an unauthenticated request', async () => {
    supabaseAuthStub.auth.getUser.mockResolvedValue({ data: { user: null }, error: { message: 'No session' } })
    const res = await GET(makeRequest())
    expect(res.status).toBe(401)
    expect(stubAttachStops).not.toHaveBeenCalled()
  })
})

describe('PATCH /api/admin/bookings — booking with stops (Phase 91, Pitfall 10, T-91-38)', () => {
  const bookingId = mockCurrentTripEditBooking.id as string

  function wireChains(currentRow: Record<string, unknown>) {
    const singleFn = vi.fn().mockResolvedValue({ data: currentRow, error: null })
    const current = { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: singleFn }) }) }
    const updateFn = vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) })
    const insertFn = vi.fn().mockResolvedValue({ error: null })
    supabaseServiceStub.from
      .mockReturnValueOnce(current)
      .mockReturnValueOnce({ update: updateFn })
      .mockReturnValueOnce({ insert: insertFn })
    return { updateFn, insertFn }
  }

  it('answers 422 stops_edit_unsupported for a vehicle class and amount edit without override_price, and writes nothing', async () => {
    stubLoadStops.mockResolvedValue(new Map([[bookingId, [STOP_KARLOVY_VARY]]]))
    const { updateFn, insertFn } = wireChains(mockCurrentTripEditBooking)

    const res = await PATCH(makePatchRequest({ id: bookingId, vehicle_class: 'first_class', amount_czk: 1500 }))

    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'stops_edit_unsupported' })
    expect(updateFn).not.toHaveBeenCalled()
    expect(insertFn).not.toHaveBeenCalled()
    expect(supabaseServiceStub.from).toHaveBeenCalledTimes(1) // only the current-row read
  })

  it('answers 422 stops_edit_unsupported for an address edit too', async () => {
    stubLoadStops.mockResolvedValue(new Map([[bookingId, [STOP_KARLOVY_VARY, STOP_PILSEN]]]))
    const { updateFn } = wireChains(mockCurrentTripEditBooking)

    const res = await PATCH(makePatchRequest({
      id: bookingId,
      origin_address: 'New origin',
      distance_km: 35,
      amount_czk: 1500,
    }))

    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'stops_edit_unsupported' })
    expect(updateFn).not.toHaveBeenCalled()
  })

  // Phase 96 (RESEARCH Pitfall 4): partner stops now exist for GNet bookings. The route has no GNet refusal: trip-field
  // edits of a booking_source 'gnet' booking are local-only (comment at the "GNet guard" in route.ts). A trip edit that
  // carries no price field never reaches the stops check, so partner stops cannot trip stops_edit_unsupported there.
  it('a pickup_time edit of a GNet booking that has stops is applied locally, never reaches stops_edit_unsupported and pushes nothing to GNet', async () => {
    const gnetRow = { ...mockCurrentTripEditBooking, booking_source: 'gnet' }
    stubLoadStops.mockResolvedValue(new Map([[bookingId, [STOP_KARLOVY_VARY, STOP_PILSEN]]]))
    const { updateFn } = wireChains(gnetRow)

    const res = await PATCH(makePatchRequest({ id: bookingId, pickup_time: '11:00' }))

    expect(res.status).toBe(200)
    expect(await res.json()).not.toEqual({ error: 'stops_edit_unsupported' })
    expect(updateFn).toHaveBeenCalledWith({ pickup_time: '11:00' })
    expect(stubLoadStops).not.toHaveBeenCalled()
    expect(stubPushGnetStatus).not.toHaveBeenCalled()
  })

  it('accepts the same edit with override_price true (the existing override path, audited)', async () => {
    stubLoadStops.mockResolvedValue(new Map([[bookingId, [STOP_KARLOVY_VARY]]]))
    const { updateFn, insertFn } = wireChains(mockCurrentTripEditBooking)

    const res = await PATCH(makePatchRequest({
      id: bookingId,
      vehicle_class: 'first_class',
      amount_czk: 2100,
      override_price: true,
    }))

    expect(res.status).toBe(200)
    expect(updateFn).toHaveBeenCalledWith(expect.objectContaining({ vehicle_class: 'first_class', amount_czk: 2100 }))
    const rows = insertFn.mock.calls[0][0] as Array<{ field: string }>
    expect(rows.map((r) => r.field)).toContain('amount_czk')
  })

  it('does not look at stops for an edit without a price field (pickup_time only, no landing): unchanged behaviour', async () => {
    stubLoadStops.mockResolvedValue(new Map([[bookingId, [STOP_KARLOVY_VARY]]]))
    const { updateFn } = wireChains(mockCurrentTripEditBooking)

    const res = await PATCH(makePatchRequest({ id: bookingId, pickup_time: '11:00' }))

    expect(res.status).toBe(200)
    expect(updateFn).toHaveBeenCalledWith({ pickup_time: '11:00' })
    expect(stubLoadStops).not.toHaveBeenCalled()
  })

  it('a booking without stops is repriced as before', async () => {
    const { updateFn } = wireChains(mockCurrentTripEditBooking)

    const res = await PATCH(makePatchRequest({ id: bookingId, vehicle_class: 'first_class', amount_czk: 1500 }))

    expect(res.status).toBe(200)
    expect(stubLoadStops).toHaveBeenCalledTimes(1)
    expect(updateFn).toHaveBeenCalledWith(expect.objectContaining({ vehicle_class: 'first_class' }))
  })

  it('fails closed when the stops read fails: 500, nothing written, no address logged', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    stubLoadStops.mockRejectedValue(new Error('booking stops read failed'))
    const { updateFn } = wireChains(mockCurrentTripEditBooking)

    const res = await PATCH(makePatchRequest({ id: bookingId, vehicle_class: 'first_class', amount_czk: 1500 }))

    expect(res.status).toBe(500)
    expect(updateFn).not.toHaveBeenCalled()
    expect(JSON.stringify(spy.mock.calls)).not.toContain('Karlovy Vary')
    spy.mockRestore()
  })
})

describe('PATCH /api/admin/bookings — landing and pickup_offset_min (Phase 91, D-07, D-18, T-91-47)', () => {
  const landingRow = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    ...mockCurrentTripEditBooking,
    pickup_date: '2027-06-10',
    pickup_time: '14:30',
    landing_date: '2027-06-10',
    landing_time: '14:00',
    pickup_offset_min: 30,
    ...overrides,
  })

  // The update is a chain of .eq() filters (WR-04: compare-and-set on landing + pickup); `casRows` is what .select('id') answers.
  function wire(currentRow: Record<string, unknown>, casRows: Array<{ id: string }> = [{ id: 'b' }]) {
    const singleFn = vi.fn().mockResolvedValue({ data: currentRow, error: null })
    const current = { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: singleFn }) }) }
    const eqCalls: Array<[string, unknown]> = []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      eq: vi.fn((col: string, val: unknown) => {
        eqCalls.push([col, val])
        return chain
      }),
      select: vi.fn().mockResolvedValue({ data: casRows, error: null }),
    }
    const updateFn = vi.fn().mockReturnValue(chain)
    const insertFn = vi.fn().mockResolvedValue({ error: null })
    supabaseServiceStub.from
      .mockReturnValueOnce(current)
      .mockReturnValueOnce({ update: updateFn })
      .mockReturnValueOnce({ insert: insertFn })
    return { updateFn, insertFn, eqCalls, chain }
  }
  const id = mockCurrentTripEditBooking.id as string

  it('pickup_time 15:00 = landing 14:00 + 60: 200, pickup_time and pickup_offset_min 60 are written together, offset 30 -> 60 audited', async () => {
    const { updateFn, insertFn } = wire(landingRow())

    const res = await PATCH(makePatchRequest({ id, pickup_time: '15:00' }))

    expect(res.status).toBe(200)
    expect(updateFn).toHaveBeenCalledTimes(1)
    expect(updateFn).toHaveBeenCalledWith({ pickup_time: '15:00', pickup_offset_min: 60 })
    const rows = insertFn.mock.calls[0][0] as Array<{ field: string; old_value: string | null; new_value: string | null }>
    expect(rows.find((r) => r.field === 'pickup_offset_min')).toMatchObject({ old_value: '30', new_value: '60' })
    expect(rows.find((r) => r.field === 'pickup_time')).toMatchObject({ old_value: '14:30', new_value: '15:00' })
  })

  it('pickup_time 14:40 is not landing + an allowed offset: 422 landing_pickup_mismatch, no update, no audit row', async () => {
    const { updateFn, insertFn } = wire(landingRow())

    const res = await PATCH(makePatchRequest({ id, pickup_time: '14:40' }))

    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'landing_pickup_mismatch' })
    expect(updateFn).not.toHaveBeenCalled()
    expect(insertFn).not.toHaveBeenCalled()
    expect(supabaseServiceStub.from).toHaveBeenCalledTimes(1)
  })

  it.each([['14:00', 0], ['14:15', 15], ['14:45', 45], ['15:30', 90]] as Array<[string, number]>)(
    'pickup_time %s = landing 14:00 + %i is accepted with pickup_offset_min %i',
    async (time, offset) => {
      const { updateFn } = wire(landingRow())
      const res = await PATCH(makePatchRequest({ id, pickup_time: time }))
      expect(res.status).toBe(200)
      expect(updateFn).toHaveBeenCalledWith({ pickup_time: time, pickup_offset_min: offset })
    },
  )

  it('midnight roll-over: landing 23:50, pickup_date 2027-06-11 with pickup_time 00:50 -> 200 with pickup_offset_min 60', async () => {
    const { updateFn } = wire(landingRow({ landing_time: '23:50', pickup_date: '2027-06-10', pickup_time: '00:20', pickup_offset_min: 30 }))

    const res = await PATCH(makePatchRequest({ id, pickup_date: '2027-06-11', pickup_time: '00:50' }))

    expect(res.status).toBe(200)
    expect(updateFn).toHaveBeenCalledWith({ pickup_date: '2027-06-11', pickup_time: '00:50', pickup_offset_min: 60 })
  })

  it('midnight roll-over: 00:50 on the landing day itself is not landing + offset (422 landing_pickup_mismatch)', async () => {
    const { updateFn } = wire(landingRow({ landing_time: '23:50', pickup_time: '00:20', pickup_date: '2027-06-11' }))

    const res = await PATCH(makePatchRequest({ id, pickup_date: '2027-06-10', pickup_time: '00:50' }))

    expect(res.status).toBe(422)
    expect(updateFn).not.toHaveBeenCalled()
  })

  it('a pickup_date edit alone that moves the pickup off the landing day is refused', async () => {
    const { updateFn } = wire(landingRow())

    const res = await PATCH(makePatchRequest({ id, pickup_date: '2027-06-12' }))

    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'landing_pickup_mismatch' })
    expect(updateFn).not.toHaveBeenCalled()
  })

  // 2027-10-31 is the autumn change: landing 01:50 + 30 min (CEST) and + 90 min (CET) are both written 02:20.
  describe('IN-05: the autumn ambiguous hour (2027-10-31)', () => {
    const autumn = (over: Record<string, unknown> = {}) =>
      landingRow({ landing_date: '2027-10-31', landing_time: '01:50', pickup_date: '2027-10-31', pickup_time: '02:00', ...over })

    it('keeps the stored offset 90 when it is one of the matches (the offset is not rewritten to 30, no offset audit row)', async () => {
      const { updateFn, insertFn } = wire(autumn({ pickup_offset_min: 90 }))

      const res = await PATCH(makePatchRequest({ id, pickup_time: '02:20' }))

      expect(res.status).toBe(200)
      expect(updateFn).toHaveBeenCalledWith({ pickup_time: '02:20', pickup_offset_min: 90 })
      const rows = insertFn.mock.calls[0][0] as Array<{ field: string }>
      expect(rows.some((r) => r.field === 'pickup_offset_min')).toBe(false)
    })

    it('keeps the stored offset 30 when it is one of the matches', async () => {
      const { updateFn } = wire(autumn({ pickup_offset_min: 30 }))
      const res = await PATCH(makePatchRequest({ id, pickup_time: '02:20' }))
      expect(res.status).toBe(200)
      expect(updateFn).toHaveBeenCalledWith({ pickup_time: '02:20', pickup_offset_min: 30 })
    })

    it('when the stored offset is not among the matches, the smallest match wins (30)', async () => {
      const { updateFn, insertFn } = wire(autumn({ pickup_offset_min: 60, pickup_time: '02:50' }))
      const res = await PATCH(makePatchRequest({ id, pickup_time: '02:20' }))
      expect(res.status).toBe(200)
      expect(updateFn).toHaveBeenCalledWith({ pickup_time: '02:20', pickup_offset_min: 30 })
      const rows = insertFn.mock.calls[0][0] as Array<{ field: string; old_value: string | null; new_value: string | null }>
      expect(rows.find((r) => r.field === 'pickup_offset_min')).toMatchObject({ old_value: '60', new_value: '30' })
    })
  })

  it('WR-04: the pickup edit is compare-and-set on the landing and the pickup it read', async () => {
    const { eqCalls, chain } = wire(landingRow())

    const res = await PATCH(makePatchRequest({ id, pickup_time: '15:00' }))

    expect(res.status).toBe(200)
    expect(eqCalls).toEqual([
      ['id', id],
      ['landing_date', '2027-06-10'],
      ['landing_time', '14:00'],
      ['pickup_date', '2027-06-10'],
      ['pickup_time', '14:30'],
    ])
    expect(chain.select).toHaveBeenCalledWith('id')
  })

  it('WR-04: a concurrent Move pickup / edit (the compare-and-set matches no row) answers 409 stale with no audit row and no side effect', async () => {
    const { insertFn } = wire(landingRow(), [])

    const res = await PATCH(makePatchRequest({ id, pickup_time: '15:00' }))

    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'stale' })
    expect(insertFn).not.toHaveBeenCalled()
    expect(stubSendBookingChangedEmail).not.toHaveBeenCalled()
  })

  it('WR-04: an edit that does not derive an offset is not compare-and-set (id only)', async () => {
    const { eqCalls } = wire(landingRow())

    const res = await PATCH(makePatchRequest({ id, client_phone: '+420600999999' }))

    expect(res.status).toBe(200)
    expect(eqCalls).toEqual([['id', id]])
  })

  it('an edit that leaves the pickup as it is (same time) does not touch pickup_offset_min', async () => {
    const { updateFn } = wire(landingRow())

    const res = await PATCH(makePatchRequest({ id, pickup_time: '14:30', flight_number: 'OK999' }))

    expect(res.status).toBe(200)
    expect(updateFn).toHaveBeenCalledWith({ pickup_time: '14:30', flight_number: 'OK999' })
  })

  it('a non-pickup edit of a booking with a landing is unaffected', async () => {
    const { updateFn } = wire(landingRow())

    const res = await PATCH(makePatchRequest({ id, client_phone: '+420600999999' }))

    expect(res.status).toBe(200)
    expect(updateFn).toHaveBeenCalledWith({ client_phone: '+420600999999' })
  })

  it('a booking without landing columns accepts any pickup edit exactly as before', async () => {
    const { updateFn } = wire(mockCurrentTripEditBooking)

    const res = await PATCH(makePatchRequest({ id, pickup_time: '11:40' }))

    expect(res.status).toBe(200)
    expect(updateFn).toHaveBeenCalledWith({ pickup_time: '11:40' })
  })

  it('a stored pickup_time with seconds (14:30:00) counts as 14:30', async () => {
    const { updateFn } = wire(landingRow({ pickup_time: '14:30:00' }))

    const res = await PATCH(makePatchRequest({ id, pickup_time: '14:45' }))

    expect(res.status).toBe(200)
    expect(updateFn).toHaveBeenCalledWith({ pickup_time: '14:45', pickup_offset_min: 45 })
  })
})
