import { describe, it, expect, vi, beforeEach } from 'vitest'

// A round trip is two leg rows paid as ONE payment. The admin PATCH lets the operator edit a leg's addresses or
// vehicle, and never changes the amounts the refund and fee split is built on (lib/payments/pay-now.ts).

const { authGetUser, supabaseFrom, mockComputeOutbound, mockComputeReturn, mockGetPricingConfig } = vi.hoisted(() => ({
  authGetUser: vi.fn(),
  supabaseFrom: vi.fn(),
  mockComputeOutbound: vi.fn(() => 400),
  mockComputeReturn: vi.fn(() => 360),
  mockGetPricingConfig: vi.fn(),
}))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: (fn: () => unknown) => { try { void fn() } catch { /* noop */ } } }
})

vi.mock('@/lib/supabase/server', () => ({
  getAdminUser: vi.fn(async () => {
    const { data: { user }, error } = await authGetUser()
    if (error || !user) return { user: null, error: '401' as const }
    return { user, error: null }
  }),
}))

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: vi.fn(() => ({ from: supabaseFrom, rpc: vi.fn() })),
}))

vi.mock('@/lib/booking-stops', () => ({
  loadStopsByBookingIds: vi.fn(async () => new Map()),
  attachStops: vi.fn(async (rows: unknown[]) => rows),
}))

vi.mock('@/lib/currency', () => ({
  czkToEur: vi.fn((czk: number) => Math.round(czk * 0.04)),
  eurToCzk: vi.fn((eur: number) => Math.round(eur * 25)),
}))
vi.mock('@/lib/server-pricing', () => ({
  computeOutboundLegTotal: mockComputeOutbound,
  computeReturnLegTotal: mockComputeReturn,
}))
vi.mock('@/lib/pricing-config', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/pricing-config')>()
  return { ...actual, getPricingConfig: mockGetPricingConfig }
})
vi.mock('@/lib/extras', () => ({ computeExtrasTotal: vi.fn(() => 0) }))
vi.mock('@/lib/email-log', () => ({ logEmail: vi.fn().mockResolvedValue(true) }))
vi.mock('@/lib/email', () => ({
  sendStatusConfirmedEmail: vi.fn(),
  sendBookingChangedEmail: vi.fn().mockResolvedValue(undefined),
  sendPaymentRequestEmail: vi.fn(),
}))
vi.mock('@/lib/stripe-payment-links', () => ({
  createBookingPaymentLink: vi.fn(),
  deactivateBookingPaymentLink: vi.fn().mockResolvedValue(undefined),
}))

import { PATCH } from '@/app/api/admin/bookings/route'

const ID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'

function patchRequest(body: Record<string, unknown>): Request {
  return new Request('http://localhost/api/admin/bookings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** The return leg of a paid round trip, Vienna to Prague: 9000 CZK of an 18 500 CZK trip. */
const returnLeg = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: ID,
  status: 'confirmed',
  booking_source: 'online',
  linked_booking_id: null,
  leg: 'return',
  payment_intent_id: 'pi_round_trip',
  trip_type: 'round_trip',
  pickup_date: '2026-12-23',
  pickup_time: '10:00',
  return_date: null,
  origin_address: 'Hotel Am Parkring, Vienna',
  origin_lat: 48.2046,
  origin_lng: 16.3777,
  destination_address: 'Hotel Paris Prague',
  destination_lat: 50.0878,
  destination_lng: 14.4283,
  distance_km: 333,
  vehicle_class: 'business',
  hours: null,
  is_airport: false,
  amount_czk: 9000,
  amount_eur: null,
  outbound_amount_czk: 9500,
  return_amount_czk: 9000,
  extra_child_seat: true,
  extra_meet_greet: false,
  extra_luggage: false,
  client_first_name: 'Jan',
  client_last_name: 'Novak',
  client_email: 'jan@example.com',
  client_phone: '+420600123456',
  flight_number: null,
  special_requests: null,
  operator_notes: null,
  payment_mode: null,
  payment_state: null,
  payment_link_url: null,
  ...over,
})

const NEW_DROP_OFF = {
  destination_address: 'Alchymist Grand Hotel and Spa, Prague',
  destination_lat: 50.0871,
  destination_lng: 14.4042,
  distance_km: 334,
}

let selects: Array<Record<string, unknown> | null>
let updates: Array<Record<string, unknown>>

function wire(current: Record<string, unknown>) {
  selects = [current, current]
  updates = []
  supabaseFrom.mockImplementation((table: string) => {
    if (table === 'bookings') {
      return {
        select: () => ({ eq: () => ({ single: async () => ({ data: selects.shift() ?? null, error: null }) }) }),
        update: (payload: Record<string, unknown>) => {
          updates.push(payload)
          return { eq: async () => ({ error: null }) }
        },
      }
    }
    return {
      insert: async () => ({ error: null }),
      select: () => ({ eq: () => ({ single: async () => ({ data: null, error: null }) }) }),
    }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  authGetUser.mockResolvedValue({ data: { user: { id: 'admin-1', app_metadata: { is_admin: true } } }, error: null })
  mockGetPricingConfig.mockResolvedValue({ globals: { extraChildSeat: 10, extraLuggage: 10 } })
})

describe('PATCH admin booking: a round-trip leg', () => {
  it('a new drop-off is saved and the paid amounts stay as they were', async () => {
    wire(returnLeg())
    // the amount the panel sends is the stored one; the standard rate (360 EUR = 9000 CZK here) is irrelevant
    const res = await PATCH(patchRequest({ id: ID, ...NEW_DROP_OFF, amount_czk: 9000 }))
    expect(res.status).toBe(200)
    expect(updates[0]).toMatchObject(NEW_DROP_OFF)
    for (const column of ['amount_czk', 'amount_eur', 'outbound_amount_czk', 'return_amount_czk', 'operator_notes']) {
      expect(updates[0]).not.toHaveProperty(column)
    }
  })

  it('the amount stays even when the standard rate of the new route is far from it', async () => {
    mockComputeReturn.mockReturnValueOnce(900)
    wire(returnLeg())
    const res = await PATCH(patchRequest({ id: ID, ...NEW_DROP_OFF, amount_czk: 9000 }))
    expect(res.status).toBe(200)
    expect(updates[0]).toMatchObject(NEW_DROP_OFF)
    expect(updates[0]).not.toHaveProperty('amount_czk')
    const body = await res.json()
    expect(body.payment_effect ?? null).toBeNull()
  })

  it('the return leg is priced by the return-leg rule over its own pickup, the outbound leg as a transfer', async () => {
    wire(returnLeg())
    await PATCH(patchRequest({ id: ID, ...NEW_DROP_OFF, amount_czk: 9000 }))
    expect(mockComputeReturn).toHaveBeenCalledTimes(1)
    expect((mockComputeReturn.mock.calls[0] as unknown[]).slice(0, 5)).toEqual(['business', 334, '2026-12-23', '10:00', false])
    expect(mockComputeOutbound).not.toHaveBeenCalled()

    vi.clearAllMocks()
    authGetUser.mockResolvedValue({ data: { user: { id: 'admin-1', app_metadata: { is_admin: true } } }, error: null })
    mockGetPricingConfig.mockResolvedValue({ globals: { extraChildSeat: 10, extraLuggage: 10 } })
    wire(returnLeg({ leg: 'outbound', amount_czk: 9500 }))
    const res = await PATCH(patchRequest({ id: ID, ...NEW_DROP_OFF, amount_czk: 9500 }))
    expect(res.status).toBe(200)
    expect(mockComputeReturn).not.toHaveBeenCalled()
    expect(mockComputeOutbound).toHaveBeenCalledTimes(1)
    expect((mockComputeOutbound.mock.calls[0] as unknown[])[4]).toBe('transfer')
  })

  it('a vehicle change keeps the amount too', async () => {
    wire(returnLeg())
    const res = await PATCH(patchRequest({ id: ID, vehicle_class: 'business_van', amount_czk: 9000 }))
    expect(res.status).toBe(200)
    expect(updates[0]).toMatchObject({ vehicle_class: 'business_van' })
    expect(updates[0]).not.toHaveProperty('amount_czk')
  })

  it('an operator amount is refused with ROUND_TRIP_PRICE_FIXED and nothing is written', async () => {
    wire(returnLeg())
    const res = await PATCH(patchRequest({ id: ID, ...NEW_DROP_OFF, amount_czk: 9900, override_price: true }))
    expect(res.status).toBe(422)
    expect((await res.json()).code).toBe('ROUND_TRIP_PRICE_FIXED')
    expect(updates).toHaveLength(0)
  })

  it('a live payment link does not block the address edit: the amount it charges is unchanged', async () => {
    wire(returnLeg({ payment_link_url: 'https://pay.example/link', payment_link_id: 'plink_1' }))
    const res = await PATCH(patchRequest({ id: ID, ...NEW_DROP_OFF, amount_czk: 9000 }))
    expect(res.status).toBe(200)
    expect(updates[0]).not.toHaveProperty('payment_link_url')
  })

  it('a distance far below the straight line between the new points is still refused', async () => {
    wire(returnLeg())
    const res = await PATCH(patchRequest({ id: ID, ...NEW_DROP_OFF, distance_km: 5, amount_czk: 9000 }))
    expect(res.status).toBe(422)
    expect(updates).toHaveLength(0)
  })

  it('a one-way transfer is still re-priced', async () => {
    wire(returnLeg({ trip_type: 'transfer', leg: 'outbound' }))
    // 400 EUR standard rate = 10 000 CZK (extras are mocked to 0)
    const res = await PATCH(patchRequest({ id: ID, ...NEW_DROP_OFF, amount_czk: 10000 }))
    expect(res.status).toBe(200)
    expect(updates[0]).toMatchObject({ amount_czk: 10000 })
  })
})
