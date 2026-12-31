import { describe, it, expect, vi, beforeEach } from 'vitest'

// vi.hoisted ensures this runs before vi.mock factories AND before imports
const { stripeStub } = vi.hoisted(() => {
  const constructEvent = vi.fn()
  return { stripeStub: { constructEvent, refundsList: vi.fn() } }
})

const { supabaseServiceStub } = vi.hoisted(() => {
  const supabaseServiceStub = { from: vi.fn() }
  return { supabaseServiceStub }
})

// Mock lib/supabase
vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return {
    ...actual,
    after: (fn: () => unknown) => { try { void fn() } catch { /* noop */ } },
  }
})

vi.mock('@/lib/supabase', () => ({
  saveBooking: vi.fn().mockResolvedValue([{ id: 'new-booking-uuid' }]),
  withRetry: vi.fn().mockImplementation((fn: () => Promise<unknown>) => fn()),
  buildBookingRow: vi.fn().mockReturnValue({ booking_reference: 'PRG-20260330-1234', booking_type: 'confirmed', leg: 'outbound' }),
  buildBookingRows: vi.fn().mockReturnValue({
    outbound: { booking_reference: 'PRG-20260415-ABCDEF', leg: 'outbound', booking_type: 'confirmed' },
    return:   { booking_reference: 'PRG-20260417-DEF456', leg: 'return',   booking_type: 'confirmed' },
  }),
  saveRoundTripBookings: vi.fn().mockResolvedValue({ outbound_id: 'uuid-out', return_id: 'uuid-ret' }),
  // Phase 62 D-11: default to "no unpaid row matched" so every pre-existing
  // test in this file (written before Task 3) falls through to the original
  // saveBooking-based insert path unchanged.
  reconcileBookingToConfirmed: vi.fn().mockResolvedValue([]),
  // Phase 62-02 D-07/D-11: same "no unpaid row matched" default for the
  // round-trip reconcile — pre-existing Round-trip (Phase 27) tests fall
  // through to the original saveRoundTripBookings RPC-insert path unchanged.
  reconcileRoundTripToConfirmed: vi.fn().mockResolvedValue([]),
  createSupabaseServiceClient: vi.fn(() => supabaseServiceStub),
}))

// WR-06: the stops-missing alert path (the stops read and the operator alert are spies; both are only reached when the
// PaymentIntent metadata carries stopCount, so every other test of this file is unaffected).
const { stubLoadStops, stubOperatorAlert } = vi.hoisted(() => ({
  stubLoadStops: vi.fn(),
  stubOperatorAlert: vi.fn(),
}))
vi.mock('@/lib/booking-stops', () => ({ loadStopsByBookingIds: stubLoadStops }))
vi.mock('@/lib/payments/alerts', () => ({ sendPaymentOperatorAlert: stubOperatorAlert }))

// Mock lib/email
vi.mock('@/lib/email', () => ({
  sendClientConfirmation: vi.fn().mockResolvedValue(undefined),
  sendManagerAlert: vi.fn().mockResolvedValue(undefined),
  sendEmergencyAlert: vi.fn().mockResolvedValue(undefined),
  sendRoundTripClientConfirmation: vi.fn().mockResolvedValue(undefined),
  sendRoundTripManagerAlert: vi.fn().mockResolvedValue(undefined),
  sendGroupClientConfirmation: vi.fn().mockResolvedValue(undefined),
  sendGroupManagerAlert: vi.fn().mockResolvedValue(undefined),
}))

// Mock lib/ics
vi.mock('@/lib/ics', () => ({
  buildIcs: vi.fn().mockReturnValue('STUB-ICS'),
}))

// Mock lib/qstash — fire-and-forget, never throws in tests
vi.mock('@/lib/qstash', () => ({
  scheduleQStashReminder: vi.fn().mockResolvedValue(undefined),
}))

// Mock lib/analytics-server — real implementation no-ops without GA4 env vars,
// which would silently hide the "called exactly once" assertions in the new
// D-11 test cases below.
vi.mock('@/lib/analytics-server', () => ({
  sendGa4Purchase: vi.fn().mockResolvedValue(true),
}))

// Mock Stripe — use a constructor function because route does `new Stripe(...)`
vi.mock('stripe', () => {
  return {
    default: function MockStripe() {
      return {
        webhooks: stripeStub,
        refunds: { list: stripeStub.refundsList },
      }
    },
  }
})

import { saveBooking, withRetry, buildBookingRow, buildBookingRows, saveRoundTripBookings, reconcileBookingToConfirmed, reconcileRoundTripToConfirmed } from '@/lib/supabase'
import {
  sendClientConfirmation, sendManagerAlert, sendEmergencyAlert,
  sendRoundTripClientConfirmation, sendRoundTripManagerAlert,
} from '@/lib/email'
import { buildIcs } from '@/lib/ics'
import { scheduleQStashReminder } from '@/lib/qstash'
import { sendGa4Purchase } from '@/lib/analytics-server'
import { POST } from '@/app/api/webhooks/stripe/route'

const mockPaymentIntentRoundTrip = {
  id: 'pi_test_rt',
  amount: 658500, // 6585 CZK in hellers — combined post-promo
  currency: 'czk',
  metadata: {
    bookingReference: 'PRG-20260415-ABCDEF',
    returnBookingReference: 'PRG-20260417-DEF456',
    tripType: 'round_trip',
    originAddress: 'Prague Airport',
    originLat: '50.1008',
    originLng: '14.2632',
    destinationAddress: 'Hotel Alcron',
    destinationLat: '50.0801',
    destinationLng: '14.4293',
    pickupDate: '2026-04-15',
    pickupTime: '14:00',
    returnDate: '2026-04-17',
    returnTime: '18:30',
    vehicleClass: 'business',
    passengers: '2',
    luggage: '2',
    distanceKm: '18.5',
    amountCzk: '6585',
    amountEur: '263',
    outboundAmountCzk: '3500',
    returnAmountCzk: '3150',
    returnDiscountPct: '10',
    extraChildSeat: 'false',
    extraMeetGreet: 'true',
    extraLuggage: 'false',
    firstName: 'Jan',
    lastName: 'Novak',
    email: 'jan@example.com',
    phone: '+420123456789',
    flightNumber: 'OK123',
    terminal: '1',
    specialRequests: 'No onions',
    promoCode: '',
    discountPct: '0',
  },
}

// D-18 amount-matching fallback requires outbound_amount_czk AND return_amount_czk on the row.
// Plan 27-02 buildBookingRows writes both columns on BOTH rows — the refund handler can read
// them from either row. Tests mirror this by carrying both columns on both rows.
const ROUND_TRIP_ROWS = [
  { id: 'uuid-out', leg: 'outbound', amount_czk: 3500, outbound_amount_czk: 3500, return_amount_czk: 3150, status: 'confirmed' },
  { id: 'uuid-ret', leg: 'return',   amount_czk: 3150, outbound_amount_czk: 3500, return_amount_czk: 3150, status: 'confirmed' },
]
const ONE_WAY_ROWS = [
  { id: 'uuid-single', leg: 'outbound', amount_czk: 2500, outbound_amount_czk: null, return_amount_czk: null, status: 'confirmed' },
]

// Helper: set up supabaseServiceStub.from() chain for refund tests.
// The webhook calls: supabase.from('bookings').select(...).eq('payment_intent_id', pi)
//         then:      supabase.from('bookings').update({status: 'cancelled'}).eq('id'|'payment_intent_id', ...)
function mockFromChain(rows: Array<Record<string, unknown>>) {
  // .eq() is awaitable and also chains .not('status', 'in', '(completed,no_show,cancelled)').select() (refund guard).
  // Who hears about the changed rows is tested in tests/webhooks-stripe-refund-driver.test.ts.
  const updateNot = vi.fn().mockReturnValue({ select: vi.fn().mockResolvedValue({ data: [], error: null }) })
  const updateEq = vi.fn().mockImplementation(() =>
    Object.assign(Promise.resolve({ data: null, error: null }), { not: updateNot }),
  )
  const update = vi.fn().mockReturnValue({ eq: updateEq })
  const inFn = vi.fn().mockResolvedValue({ data: [], error: null })
  // .select().eq() for refund lookup must resolve with rows
  const selectEqResolved = vi.fn().mockResolvedValue({ data: rows, error: null })
  const select = vi.fn().mockReturnValue({ eq: selectEqResolved, in: inFn })
  supabaseServiceStub.from.mockImplementation((table: string) => {
    if (table === 'stripe_processed_events') {
      // WR-02: charge.refunded now read-checks (select→eq→maybeSingle) BEFORE
      // running the handler, then claims (insert) AFTER — the SEC-10 ordering.
      // Default read-check returns null (not yet processed) so the handler runs.
      const speMaybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
      const speEq = vi.fn().mockReturnValue({ maybeSingle: speMaybeSingle })
      const speSelect = vi.fn().mockReturnValue({ eq: speEq })
      return { insert: vi.fn().mockResolvedValue({ error: null }), select: speSelect }
    }
    return { select, update }
  })
  return { update, updateEq, updateNot, select, selectEq: selectEqResolved }
}

const mockPaymentIntent = {
  id: 'pi_test_123',
  amount: 250000, // 2500 CZK in hellers
  currency: 'czk',
  metadata: {
    bookingReference: 'PRG-20260330-1234',
    tripType: 'transfer',
    originAddress: 'Prague Airport',
    destinationAddress: 'Hotel Alcron',
    pickupDate: '2026-04-15',
    pickupTime: '14:00',
    vehicleClass: 'business',
    passengers: '2',
    luggage: '2',
    amountCzk: '2500',
    extraChildSeat: 'false',
    extraMeetGreet: 'true',
    extraLuggage: 'false',
    firstName: 'Jan',
    lastName: 'Novak',
    email: 'jan@example.com',
    phone: '+420123456789',
  },
}

function makeRequest(body = 'raw-body', sig = 'valid-sig'): Request {
  return new Request('http://localhost/api/webhooks/stripe', {
    method: 'POST',
    headers: { 'stripe-signature': sig },
    body,
  })
}

beforeEach(() => {
  vi.clearAllMocks()

  // Default: valid payment_intent.succeeded event
  stripeStub.constructEvent.mockReturnValue({
    type: 'payment_intent.succeeded',
    data: { object: mockPaymentIntent },
  })
  ;(withRetry as ReturnType<typeof vi.fn>).mockImplementation((fn: () => Promise<unknown>) => fn())
  ;(buildBookingRow as ReturnType<typeof vi.fn>).mockReturnValue({ booking_reference: 'PRG-20260330-1234', booking_type: 'confirmed' })
  ;(saveBooking as ReturnType<typeof vi.fn>).mockResolvedValue([{ id: 'new-booking-uuid' }])
  ;(sendClientConfirmation as ReturnType<typeof vi.fn>).mockResolvedValue(undefined)
  ;(sendManagerAlert as ReturnType<typeof vi.fn>).mockResolvedValue(undefined)
  ;(sendEmergencyAlert as ReturnType<typeof vi.fn>).mockResolvedValue(undefined)
  ;(buildBookingRows as ReturnType<typeof vi.fn>).mockReturnValue({
    outbound: { booking_reference: 'PRG-20260415-ABCDEF', leg: 'outbound', booking_type: 'confirmed' },
    return:   { booking_reference: 'PRG-20260417-DEF456', leg: 'return',   booking_type: 'confirmed' },
  })
  ;(saveRoundTripBookings as ReturnType<typeof vi.fn>).mockResolvedValue({ outbound_id: 'uuid-out', return_id: 'uuid-ret' })
  ;(sendRoundTripClientConfirmation as ReturnType<typeof vi.fn>).mockResolvedValue(undefined)
  ;(sendRoundTripManagerAlert as ReturnType<typeof vi.fn>).mockResolvedValue(undefined)
  ;(buildIcs as ReturnType<typeof vi.fn>).mockReturnValue('STUB-ICS')
  // Phase 62 D-11 default: no unpaid row matched — pre-existing tests exercise
  // the original saveBooking-based insert path unchanged.
  ;(reconcileBookingToConfirmed as ReturnType<typeof vi.fn>).mockResolvedValue([])
  // Phase 62-02 D-07/D-11 default: no unpaid legs matched — pre-existing
  // round-trip tests exercise the original saveRoundTripBookings RPC path.
  ;(reconcileRoundTripToConfirmed as ReturnType<typeof vi.fn>).mockResolvedValue([])
  ;(scheduleQStashReminder as ReturnType<typeof vi.fn>).mockResolvedValue(undefined)
  ;(sendGa4Purchase as ReturnType<typeof vi.fn>).mockResolvedValue(true)

  // Default: supabase.from('stripe_processed_events') supports both the
  // pre-existing insert() claim AND the SEC-10 duplicate-check select() —
  // the select() chain was missing here (pre-existing gap, unrelated to
  // Phase 62; fixed per deviation Rule 3 since it 500s every single test in
  // this file before Task 3's changes are even reached).
  supabaseServiceStub.from.mockImplementation((table: string) => {
    if (table === 'stripe_processed_events') {
      const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
      const eq = vi.fn().mockReturnValue({ maybeSingle })
      const select = vi.fn().mockReturnValue({ eq })
      return {
        select,
        insert: vi.fn().mockResolvedValue({ error: null }),
      }
    }
    // Default fallback for 'bookings' or any other table — no-op chains
    // Supports: .select().eq().single(), .select().eq(), .select().in(), .update().eq()
    const single = vi.fn().mockResolvedValue({ data: null, error: null })
    const inFn = vi.fn().mockResolvedValue({ data: [], error: null })
    const selectEq = vi.fn().mockReturnValue({ single })
    const select = vi.fn().mockReturnValue({ eq: selectEq, in: inFn })
    const updateEq = vi.fn().mockImplementation(() =>
      Object.assign(Promise.resolve({ data: null, error: null }), {
        not: vi.fn().mockResolvedValue({ data: null, error: null }),
      }),
    )
    const update = vi.fn().mockReturnValue({ eq: updateEq })
    return { select, update }
  })
})

describe('/api/webhooks/stripe', () => {
  describe('Webhook basics', () => {
    it('returns 400 on missing stripe-signature header', async () => {
      const req = new Request('http://localhost/api/webhooks/stripe', {
        method: 'POST',
        body: 'raw-body',
      })
      const res = await POST(req)
      expect(res.status).toBe(400)
      const json = await res.json()
      expect(json.error).toMatch(/missing stripe-signature/i)
    })

    it('returns 400 on invalid signature', async () => {
      stripeStub.constructEvent.mockImplementation(() => {
        throw new Error('No signatures found matching the expected signature')
      })
      const res = await POST(makeRequest())
      expect(res.status).toBe(400)
      const json = await res.json()
      expect(json.error).toContain('Webhook signature verification failed')
    })

    it('returns { received: true } on valid event', async () => {
      const res = await POST(makeRequest())
      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json).toEqual({ received: true })
    })
  })

  describe('BACK-01: Booking saved to Supabase', () => {
    it('calls buildBookingRow with metadata and paymentIntentId', async () => {
      await POST(makeRequest())
      expect(buildBookingRow).toHaveBeenCalledWith(
        mockPaymentIntent.metadata,
        'pi_test_123',
        'confirmed'
      )
    })

    it('calls saveBooking via withRetry with 3 attempts', async () => {
      await POST(makeRequest())
      expect(withRetry).toHaveBeenCalledWith(
        expect.any(Function),
        3,
        1000
      )
      expect(saveBooking).toHaveBeenCalled()
    })
  })

  describe('BACK-02: Client confirmation email sent', () => {
    it('calls sendClientConfirmation with correct BookingEmailData', async () => {
      await POST(makeRequest())
      expect(sendClientConfirmation).toHaveBeenCalledOnce()
      const arg = (sendClientConfirmation as ReturnType<typeof vi.fn>).mock.calls[0][0]
      expect(arg.bookingReference).toBe('PRG-20260330-1234')
      expect(arg.tripType).toBe('transfer')
      expect(arg.passengers).toBe(2)
    })

    it('sendClientConfirmation receives correct email address from metadata', async () => {
      await POST(makeRequest())
      const arg = (sendClientConfirmation as ReturnType<typeof vi.fn>).mock.calls[0][0]
      expect(arg.email).toBe('jan@example.com')
    })

    it('Phase 91-14: a landing booking passes bookingId and the landing fields to the client and manager emails', async () => {
      stripeStub.constructEvent.mockReturnValue({
        type: 'payment_intent.succeeded',
        data: {
          object: {
            ...mockPaymentIntent,
            metadata: { ...mockPaymentIntent.metadata, landingDate: '2027-06-10', landingTime: '14:00', pickupOffsetMin: '30' },
          },
        },
      })
      await POST(makeRequest())
      for (const sender of [sendClientConfirmation, sendManagerAlert]) {
        const arg = (sender as ReturnType<typeof vi.fn>).mock.calls[0][0]
        expect(arg.bookingId).toBe('new-booking-uuid')
        expect(arg.landingDate).toBe('2027-06-10')
        expect(arg.landingTime).toBe('14:00')
        expect(arg.pickupOffsetMin).toBe(30)
      }
    })

    it('Phase 91-14: a booking without landing keeps the landing fields undefined but still passes bookingId', async () => {
      await POST(makeRequest())
      const arg = (sendClientConfirmation as ReturnType<typeof vi.fn>).mock.calls[0][0]
      expect(arg.bookingId).toBe('new-booking-uuid')
      expect(arg.landingDate).toBeUndefined()
      expect(arg.landingTime).toBeUndefined()
      expect(arg.pickupOffsetMin).toBeUndefined()
    })
  })

  describe('BACK-03: Manager alert email sent', () => {
    it('calls sendManagerAlert with booking data', async () => {
      await POST(makeRequest())
      expect(sendManagerAlert).toHaveBeenCalledOnce()
      const arg = (sendManagerAlert as ReturnType<typeof vi.fn>).mock.calls[0][0]
      expect(arg.bookingReference).toBe('PRG-20260330-1234')
    })
  })

  describe('BACK-04: Retry logic and emergency fallback', () => {
    it('calls withRetry with maxAttempts=3 and baseDelayMs=1000', async () => {
      await POST(makeRequest())
      expect(withRetry).toHaveBeenCalledWith(expect.any(Function), 3, 1000)
    })

    it('calls sendEmergencyAlert when withRetry throws', async () => {
      ;(withRetry as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('Supabase down'))
      await POST(makeRequest())
      expect(sendEmergencyAlert).toHaveBeenCalledWith(
        'PRG-20260330-1234',
        expect.objectContaining({ booking_reference: 'PRG-20260330-1234' })
      )
    })

    it('returns 200 even when saveBooking fails', async () => {
      ;(withRetry as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('Supabase down'))
      const res = await POST(makeRequest())
      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json).toEqual({ received: true })
    })

    it('returns 200 even when sendClientConfirmation would fail', async () => {
      // sendClientConfirmation is non-fatal (catches internally in email.ts)
      ;(sendClientConfirmation as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('Resend down'))
      const res = await POST(makeRequest())
      expect(res.status).toBe(200)
    })
  })

  describe('BACK-05: Idempotency', () => {
    it('skips emails and returns 200 when saveBooking signals duplicate (returns [])', async () => {
      // Simulate: DB upsert with ignoreDuplicates=true found an existing row — returns empty array
      ;(saveBooking as ReturnType<typeof vi.fn>).mockResolvedValue([])

      const res = await POST(makeRequest())
      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json).toEqual({ received: true })

      // saveBooking was still called (DB handles dedup), but emails must be skipped
      expect(saveBooking).toHaveBeenCalled()
      expect(sendClientConfirmation).not.toHaveBeenCalled()
      expect(sendManagerAlert).not.toHaveBeenCalled()
    })
  })

  describe('ABND-06/D-11: unpaid→confirmed reconciliation (Phase 62 Task 3)', () => {
    it('(a) fresh unpaid→confirmed reconcile fires all four side-effects exactly once, no fallback insert', async () => {
      ;(reconcileBookingToConfirmed as ReturnType<typeof vi.fn>).mockResolvedValue([{ id: 'unpaid-row-id' }])
      supabaseServiceStub.from.mockImplementation((table: string) => {
        if (table === 'stripe_processed_events') {
          const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
          const eq = vi.fn().mockReturnValue({ maybeSingle })
          const select = vi.fn().mockReturnValue({ eq })
          return { select, insert: vi.fn().mockResolvedValue({ error: null }) }
        }
        const single = vi.fn().mockResolvedValue({ data: { pickup_utc: '2026-04-15T12:00:00Z' }, error: null })
        const selectEq = vi.fn().mockReturnValue({ single })
        const select = vi.fn().mockReturnValue({ eq: selectEq })
        return { select }
      })

      const res = await POST(makeRequest())
      expect(res.status).toBe(200)

      expect(reconcileBookingToConfirmed).toHaveBeenCalledWith('pi_test_123', 'outbound')
      expect(saveBooking).not.toHaveBeenCalled()

      expect(sendClientConfirmation).toHaveBeenCalledTimes(1)
      expect(sendManagerAlert).toHaveBeenCalledTimes(1)
      expect(scheduleQStashReminder).toHaveBeenCalledTimes(1)
      expect(scheduleQStashReminder).toHaveBeenCalledWith('unpaid-row-id', expect.any(Number))
      expect(sendGa4Purchase).toHaveBeenCalledTimes(1)
    })

    it('D-11: handleOneWaySucceeded passes siteLocale from metadata.locale, missing metadata.locale defaults through normalizeSiteLocale to "en"', async () => {
      ;(reconcileBookingToConfirmed as ReturnType<typeof vi.fn>).mockResolvedValue([{ id: 'unpaid-row-id' }])
      supabaseServiceStub.from.mockImplementation((table: string) => {
        if (table === 'stripe_processed_events') {
          const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
          const eq = vi.fn().mockReturnValue({ maybeSingle })
          const select = vi.fn().mockReturnValue({ eq })
          return { select, insert: vi.fn().mockResolvedValue({ error: null }) }
        }
        const single = vi.fn().mockResolvedValue({ data: { pickup_utc: '2026-04-15T12:00:00Z' }, error: null })
        const selectEq = vi.fn().mockReturnValue({ single })
        const select = vi.fn().mockReturnValue({ eq: selectEq })
        return { select }
      })
      stripeStub.constructEvent.mockReturnValue({
        type: 'payment_intent.succeeded',
        data: { object: { ...mockPaymentIntent, metadata: { ...mockPaymentIntent.metadata, locale: 'ru' } } },
      })

      const res = await POST(makeRequest())
      expect(res.status).toBe(200)
      expect(sendGa4Purchase).toHaveBeenCalledWith(expect.objectContaining({ siteLocale: 'ru' }))
    })

    it('(b) duplicate/late webhook on an already-confirmed row fires zero side-effects, inserts nothing new', async () => {
      ;(reconcileBookingToConfirmed as ReturnType<typeof vi.fn>).mockResolvedValue([])
      ;(saveBooking as ReturnType<typeof vi.fn>).mockResolvedValue([])

      const res = await POST(makeRequest())
      expect(res.status).toBe(200)

      expect(sendClientConfirmation).not.toHaveBeenCalled()
      expect(sendManagerAlert).not.toHaveBeenCalled()
      expect(scheduleQStashReminder).not.toHaveBeenCalled()
      expect(sendGa4Purchase).not.toHaveBeenCalled()
    })

    it('(c) lost-capture defensive insert fires side-effects exactly once', async () => {
      ;(reconcileBookingToConfirmed as ReturnType<typeof vi.fn>).mockResolvedValue([])
      ;(saveBooking as ReturnType<typeof vi.fn>).mockResolvedValue([{ id: 'fresh-insert-id' }])

      const res = await POST(makeRequest())
      expect(res.status).toBe(200)

      expect(sendClientConfirmation).toHaveBeenCalledTimes(1)
      expect(sendManagerAlert).toHaveBeenCalledTimes(1)
      expect(sendGa4Purchase).toHaveBeenCalledTimes(1)
    })
  })

  describe('ABND-01/06/D-07/D-11: round-trip unpaid→confirmed reconciliation (Phase 62-02)', () => {
    beforeEach(() => {
      stripeStub.constructEvent.mockReturnValue({
        type: 'payment_intent.succeeded',
        data: { object: mockPaymentIntentRoundTrip },
      })
    })

    it('(a) fresh round-trip reconcile flips BOTH legs and fires side-effects exactly once for the pair, no fallback insert', async () => {
      ;(reconcileRoundTripToConfirmed as ReturnType<typeof vi.fn>).mockResolvedValue([
        { id: 'uuid-out' },
        { id: 'uuid-ret' },
      ])
      supabaseServiceStub.from.mockImplementation((table: string) => {
        if (table === 'stripe_processed_events') {
          const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
          const eq = vi.fn().mockReturnValue({ maybeSingle })
          const select = vi.fn().mockReturnValue({ eq })
          return { select, insert: vi.fn().mockResolvedValue({ error: null }) }
        }
        const inFn = vi.fn().mockResolvedValue({
          data: [
            { id: 'uuid-out', pickup_utc: '2026-04-15T12:00:00Z' },
            { id: 'uuid-ret', pickup_utc: '2026-04-17T16:30:00Z' },
          ],
          error: null,
        })
        const select = vi.fn().mockReturnValue({ in: inFn })
        return { select }
      })

      const res = await POST(makeRequest())
      expect(res.status).toBe(200)

      expect(reconcileRoundTripToConfirmed).toHaveBeenCalledWith('pi_test_rt')
      expect(saveRoundTripBookings).not.toHaveBeenCalled()

      expect(sendRoundTripClientConfirmation).toHaveBeenCalledTimes(1)
      expect(sendRoundTripManagerAlert).toHaveBeenCalledTimes(1)
      expect(scheduleQStashReminder).toHaveBeenCalledTimes(2)
      expect(scheduleQStashReminder).toHaveBeenCalledWith('uuid-out', expect.any(Number))
      expect(scheduleQStashReminder).toHaveBeenCalledWith('uuid-ret', expect.any(Number))
      expect(sendGa4Purchase).toHaveBeenCalledTimes(1)
    })

    it('D-11: handleRoundTripSucceeded passes siteLocale "zh" from metadata.locale', async () => {
      ;(reconcileRoundTripToConfirmed as ReturnType<typeof vi.fn>).mockResolvedValue([
        { id: 'uuid-out' },
        { id: 'uuid-ret' },
      ])
      supabaseServiceStub.from.mockImplementation((table: string) => {
        if (table === 'stripe_processed_events') {
          const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
          const eq = vi.fn().mockReturnValue({ maybeSingle })
          const select = vi.fn().mockReturnValue({ eq })
          return { select, insert: vi.fn().mockResolvedValue({ error: null }) }
        }
        const inFn = vi.fn().mockResolvedValue({
          data: [
            { id: 'uuid-out', pickup_utc: '2026-04-15T12:00:00Z' },
            { id: 'uuid-ret', pickup_utc: '2026-04-17T16:30:00Z' },
          ],
          error: null,
        })
        const select = vi.fn().mockReturnValue({ in: inFn })
        return { select }
      })
      stripeStub.constructEvent.mockReturnValue({
        type: 'payment_intent.succeeded',
        data: { object: { ...mockPaymentIntentRoundTrip, metadata: { ...mockPaymentIntentRoundTrip.metadata, locale: 'zh' } } },
      })

      const res = await POST(makeRequest())
      expect(res.status).toBe(200)
      expect(sendGa4Purchase).toHaveBeenCalledWith(expect.objectContaining({ siteLocale: 'zh' }))
    })

    it('(b) redelivery (both legs already confirmed) fires zero side-effects and creates zero rows', async () => {
      ;(reconcileRoundTripToConfirmed as ReturnType<typeof vi.fn>).mockResolvedValue([])
      ;(saveRoundTripBookings as ReturnType<typeof vi.fn>).mockResolvedValue(null)

      const res = await POST(makeRequest())
      expect(res.status).toBe(200)

      expect(sendRoundTripClientConfirmation).not.toHaveBeenCalled()
      expect(sendRoundTripManagerAlert).not.toHaveBeenCalled()
      expect(scheduleQStashReminder).not.toHaveBeenCalled()
      expect(sendGa4Purchase).not.toHaveBeenCalled()
    })

    it('(c) lost-capture round-trip falls back to saveRoundTripBookings and still fires side-effects once', async () => {
      ;(reconcileRoundTripToConfirmed as ReturnType<typeof vi.fn>).mockResolvedValue([])
      ;(saveRoundTripBookings as ReturnType<typeof vi.fn>).mockResolvedValue({
        outbound_id: 'uuid-out',
        return_id: 'uuid-ret',
      })

      const res = await POST(makeRequest())
      expect(res.status).toBe(200)

      expect(sendRoundTripClientConfirmation).toHaveBeenCalledTimes(1)
      expect(sendRoundTripManagerAlert).toHaveBeenCalledTimes(1)
      expect(sendGa4Purchase).toHaveBeenCalledTimes(1)
    })

    it('(d) CR-01: PARTIAL capture (exactly one leg pre-captured) backfills the MISSING leg and fires side-effects once for the full pair', async () => {
      // Only the outbound leg was pre-captured; reconcile flips just that one.
      ;(reconcileRoundTripToConfirmed as ReturnType<typeof vi.fn>).mockResolvedValue([
        { id: 'uuid-out', leg: 'outbound' },
      ])
      // The missing return leg must be backfilled via saveBooking (NOT the
      // all-or-nothing saveRoundTripBookings, which would 23505 on the leg that
      // already exists and drop both).
      ;(saveBooking as ReturnType<typeof vi.fn>).mockResolvedValue([{ id: 'uuid-ret-backfill' }])

      supabaseServiceStub.from.mockImplementation((table: string) => {
        if (table === 'stripe_processed_events') {
          const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
          const eq = vi.fn().mockReturnValue({ maybeSingle })
          const select = vi.fn().mockReturnValue({ eq })
          return { select, insert: vi.fn().mockResolvedValue({ error: null }) }
        }
        const inFn = vi.fn().mockResolvedValue({
          data: [
            { id: 'uuid-out', pickup_utc: '2026-04-15T12:00:00Z' },
            { id: 'uuid-ret-backfill', pickup_utc: '2026-04-17T16:30:00Z' },
          ],
          error: null,
        })
        const select = vi.fn().mockReturnValue({ in: inFn })
        return { select }
      })

      const res = await POST(makeRequest())
      expect(res.status).toBe(200)

      // The missing (return) leg was backfilled; the all-or-nothing RPC was NOT used.
      expect(saveBooking).toHaveBeenCalledTimes(1)
      expect(saveBooking).toHaveBeenCalledWith(
        expect.objectContaining({ leg: 'return' })
      )
      expect(saveRoundTripBookings).not.toHaveBeenCalled()

      // Side-effects fire once for the full (now-complete) pair, both legs scheduled.
      expect(sendRoundTripClientConfirmation).toHaveBeenCalledTimes(1)
      expect(sendRoundTripManagerAlert).toHaveBeenCalledTimes(1)
      expect(sendGa4Purchase).toHaveBeenCalledTimes(1)
      expect(scheduleQStashReminder).toHaveBeenCalledTimes(2)
      expect(scheduleQStashReminder).toHaveBeenCalledWith('uuid-out', expect.any(Number))
      expect(scheduleQStashReminder).toHaveBeenCalledWith('uuid-ret-backfill', expect.any(Number))
    })
  })
})

describe('WR-06: a fallback insert that loses the stops the client paid for tells the operator', () => {
  const withStops = (stopCount: string | undefined) => ({
    ...mockPaymentIntent,
    metadata: { ...mockPaymentIntent.metadata, ...(stopCount === undefined ? {} : { stopCount }) },
  })
  const deliver = (pi: unknown) => {
    stripeStub.constructEvent.mockReturnValue({ id: 'evt_stops', type: 'payment_intent.succeeded', data: { object: pi } })
    return POST(makeRequest())
  }
  beforeEach(() => {
    stubLoadStops.mockReset()
    stubOperatorAlert.mockReset()
    stubOperatorAlert.mockResolvedValue('sent')
    ;(buildBookingRow as ReturnType<typeof vi.fn>).mockReturnValue({
      booking_reference: 'PRG-20260330-1234',
      client_first_name: 'Jan',
      client_last_name: 'Novak',
      pickup_date: '2026-04-15',
      pickup_time: '14:00',
    })
  })

  it('stopCount in the metadata, a fresh fallback insert and no stored stops: one ops_attention alert, ids only', async () => {
    stubLoadStops.mockResolvedValue(new Map())
    const res = await deliver(withStops('2'))
    expect(res.status).toBe(200)
    expect(stubLoadStops).toHaveBeenCalledWith(['new-booking-uuid'])
    expect(stubOperatorAlert).toHaveBeenCalledTimes(1)
    const [kind, booking, details] = stubOperatorAlert.mock.calls[0]
    expect(kind).toBe('ops_attention')
    expect(booking).toMatchObject({ id: 'new-booking-uuid', booking_reference: 'PRG-20260330-1234' })
    expect(details).toMatchObject({ eventKey: 'alert:stops_missing:new-booking-uuid', code: 'stops_missing', note: 'stops_missing' })
    // the confirmation flow still runs: the alert never blocks the booking
    expect(sendClientConfirmation).toHaveBeenCalledTimes(1)
  })

  it('a stops read that fails is treated as unknown: the operator is alerted, the webhook still answers 200', async () => {
    stubLoadStops.mockRejectedValue(new Error('booking stops read failed'))
    const res = await deliver(withStops('1'))
    expect(res.status).toBe(200)
    expect(stubOperatorAlert).toHaveBeenCalledTimes(1)
  })

  it('an alert that throws never fails the webhook', async () => {
    stubLoadStops.mockResolvedValue(new Map())
    stubOperatorAlert.mockRejectedValue(new Error('resend down'))
    const res = await deliver(withStops('1'))
    expect(res.status).toBe(200)
    expect(sendClientConfirmation).toHaveBeenCalledTimes(1)
  })

  it('stops that are stored (as many as were priced): no alert', async () => {
    stubLoadStops.mockResolvedValue(new Map([['new-booking-uuid', [{}, {}]]]))
    await deliver(withStops('2'))
    expect(stubOperatorAlert).not.toHaveBeenCalled()
  })

  it('no stopCount (a trip without stops): no stops read and no alert', async () => {
    await deliver(withStops(undefined))
    expect(stubLoadStops).not.toHaveBeenCalled()
    expect(stubOperatorAlert).not.toHaveBeenCalled()
  })

  it('a booking reconciled from the unpaid capture row (stops saved at checkout) is not checked', async () => {
    ;(reconcileBookingToConfirmed as ReturnType<typeof vi.fn>).mockResolvedValue([{ id: 'captured-id' }])
    await deliver(withStops('2'))
    expect(stubLoadStops).not.toHaveBeenCalled()
    expect(stubOperatorAlert).not.toHaveBeenCalled()
  })
})

describe('IN-08: the pay-now confirmation carries the currency the client paid in', () => {
  it.each([['czk', 'czk'], ['eur', 'eur']] as const)('PaymentIntent currency %s -> BookingEmailData.currency %s', async (piCurrency, expected) => {
    stripeStub.constructEvent.mockReturnValue({
      id: `evt_cur_${piCurrency}`,
      type: 'payment_intent.succeeded',
      data: { object: { ...mockPaymentIntent, currency: piCurrency } },
    })
    await POST(makeRequest())
    expect(sendClientConfirmation).toHaveBeenCalledWith(expect.objectContaining({ currency: expected }))
  })
})

describe('charge.refunded webhook', () => {
  it('charge.refunded event updates booking status to cancelled via payment_intent lookup', async () => {
    stripeStub.constructEvent.mockReturnValue({
      type: 'charge.refunded',
      data: { object: { payment_intent: 'pi_test_123', refunded: true, amount: 250000, amount_refunded: 250000, refunds: { data: [{ id: 're_1', amount: 250000, metadata: {} }] } } },
    })

    const chain = mockFromChain(ONE_WAY_ROWS)

    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toEqual({ received: true })
    expect(supabaseServiceStub.from).toHaveBeenCalledWith('bookings')
    expect(chain.update).toHaveBeenCalledWith({ status: 'cancelled' })
    expect(chain.updateEq).toHaveBeenCalledWith('id', 'uuid-single')
  })
})

describe('Round-trip (Phase 27)', () => {
  beforeEach(() => {
    stripeStub.constructEvent.mockReturnValue({
      type: 'payment_intent.succeeded',
      data: { object: mockPaymentIntentRoundTrip },
    })
  })

  it("RT-01: branches on tripType=round_trip — calls saveRoundTripBookings, not saveBooking", async () => {
    await POST(makeRequest())
    expect(saveRoundTripBookings).toHaveBeenCalledTimes(1)
    expect(saveBooking).not.toHaveBeenCalled()
    expect(buildBookingRows).toHaveBeenCalledTimes(1)
  })

  it("RT-02: saveRoundTripBookings receives outbound + return rows from buildBookingRows", async () => {
    await POST(makeRequest())
    const [outArg, retArg] = (saveRoundTripBookings as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(outArg).toEqual(expect.objectContaining({ booking_reference: 'PRG-20260415-ABCDEF', leg: 'outbound' }))
    expect(retArg).toEqual(expect.objectContaining({ booking_reference: 'PRG-20260417-DEF456', leg: 'return' }))
  })

  it("RT-03: on fresh insert, sendRoundTripClientConfirmation + sendRoundTripManagerAlert fire exactly once", async () => {
    await POST(makeRequest())
    expect(sendRoundTripClientConfirmation).toHaveBeenCalledTimes(1)
    expect(sendRoundTripManagerAlert).toHaveBeenCalledTimes(1)
    expect(sendClientConfirmation).not.toHaveBeenCalled()
    expect(sendManagerAlert).not.toHaveBeenCalled()
  })

  it("RT-04: idempotent retry (saveRoundTripBookings returns null) → no emails", async () => {
    ;(saveRoundTripBookings as ReturnType<typeof vi.fn>).mockResolvedValueOnce(null)
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(sendRoundTripClientConfirmation).not.toHaveBeenCalled()
    expect(sendRoundTripManagerAlert).not.toHaveBeenCalled()
  })

  it("RT-05: non-idempotency RPC error → sendEmergencyAlert fires, no client email", async () => {
    ;(saveRoundTripBookings as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('create_round_trip_bookings RPC failed: relation does not exist')
    )
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(sendEmergencyAlert).toHaveBeenCalledTimes(1)
    expect((sendEmergencyAlert as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe('PRG-20260415-ABCDEF')
    expect(sendRoundTripClientConfirmation).not.toHaveBeenCalled()
  })

  it("RT-06: ICS built with 2 IcsEvents and passed as 2nd arg to sendRoundTripClientConfirmation", async () => {
    await POST(makeRequest())
    expect(buildIcs).toHaveBeenCalledTimes(1)
    const icsArg = (buildIcs as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(Array.isArray(icsArg)).toBe(true)
    expect(icsArg).toHaveLength(2)
    // Assert Plan 27-01 IcsEvent shape: date + time fields (not start/startTime)
    expect(icsArg[0]).toEqual(expect.objectContaining({
      date: expect.any(String), time: expect.any(String),
      uid: expect.stringContaining('PRG-20260415-ABCDEF'),
      summary: expect.any(String), description: expect.any(String), location: expect.any(String),
    }))
    expect(icsArg[1].uid).toContain('PRG-20260417-DEF456')
    // The ICS body is passed as the second arg to sendRoundTripClientConfirmation
    const [, icsBody] = (sendRoundTripClientConfirmation as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(icsBody).toBe('STUB-ICS')
  })

  it("RT-07: charge.refunded FULL on round-trip PI cancels BOTH rows via bulk update", async () => {
    const chain = mockFromChain(ROUND_TRIP_ROWS)
    stripeStub.constructEvent.mockReturnValue({
      type: 'charge.refunded',
      data: {
        object: {
          amount: 658500,
          amount_refunded: 658500, // FULL
          refunded: true,
          payment_intent: 'pi_test_rt',
          refunds: { data: [{ id: 're_1', amount: 658500, metadata: {} }] },
        },
      },
    })
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    // One update call with {status: 'cancelled'}, .eq('payment_intent_id', 'pi_test_rt')
    expect(chain.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }))
    expect(chain.updateEq).toHaveBeenCalledWith('payment_intent_id', 'pi_test_rt')
  })

  it("RT-08: partial refund with metadata.leg=return → only return row cancelled", async () => {
    const chain = mockFromChain(ROUND_TRIP_ROWS)
    stripeStub.constructEvent.mockReturnValue({
      type: 'charge.refunded',
      data: {
        object: {
          amount: 658500,
          amount_refunded: 315000,
          refunded: true,
          payment_intent: 'pi_test_rt',
          refunds: { data: [{ id: 're_1', amount: 315000, metadata: { leg: 'return' } }] },
        },
      },
    })
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(chain.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }))
    // Update scoped to the return row id
    expect(chain.updateEq).toHaveBeenCalledWith('id', 'uuid-ret')
    // Outbound row NOT touched
    expect(chain.updateEq).not.toHaveBeenCalledWith('id', 'uuid-out')
  })

  it('money CR-02: the leg refund that brings the charge to fully refunded cancels that leg only', async () => {
    const chain = mockFromChain(ROUND_TRIP_ROWS)
    stripeStub.constructEvent.mockReturnValue({
      type: 'charge.refunded',
      data: {
        object: {
          amount: 658500,
          amount_refunded: 658500, // FULL, through two leg refunds
          refunded: true,
          payment_intent: 'pi_test_rt',
          refunds: {
            data: [
              { id: 're_2', amount: 315000, status: 'succeeded', metadata: { leg: 'return' } },
              { id: 're_1', amount: 343500, status: 'succeeded', metadata: { leg: 'outbound' } },
            ],
          },
        },
      },
    })
    expect((await POST(makeRequest())).status).toBe(200)
    expect(chain.updateEq).toHaveBeenCalledWith('id', 'uuid-ret')
    expect(chain.updateEq).not.toHaveBeenCalledWith('id', 'uuid-out')
    expect(chain.updateEq).not.toHaveBeenCalledWith('payment_intent_id', 'pi_test_rt')
  })

  it('money CR-02: a live event carries no charge.refunds, the leg is read from Stripe', async () => {
    const chain = mockFromChain(ROUND_TRIP_ROWS)
    stripeStub.refundsList.mockResolvedValue({
      data: [{ id: 're_1', amount: 658500, status: 'succeeded', metadata: { leg: 'outbound' } }],
    })
    stripeStub.constructEvent.mockReturnValue({
      type: 'charge.refunded',
      data: {
        object: { id: 'ch_1', amount: 658500, amount_refunded: 658500, refunded: true, payment_intent: 'pi_test_rt' },
      },
    })
    expect((await POST(makeRequest())).status).toBe(200)
    expect(stripeStub.refundsList).toHaveBeenCalledWith({ charge: 'ch_1', limit: 100 })
    expect(chain.updateEq).toHaveBeenCalledWith('id', 'uuid-out')
    expect(chain.updateEq).not.toHaveBeenCalledWith('payment_intent_id', 'pi_test_rt')
  })

  it('money CR-02: a failed refund says nothing about the trip, the next one is read', async () => {
    const chain = mockFromChain(ROUND_TRIP_ROWS)
    stripeStub.constructEvent.mockReturnValue({
      type: 'charge.refunded',
      data: {
        object: {
          amount: 658500,
          amount_refunded: 315000,
          refunded: true,
          payment_intent: 'pi_test_rt',
          refunds: {
            data: [
              { id: 're_2', amount: 343500, status: 'failed', metadata: { leg: 'outbound' } },
              { id: 're_1', amount: 315000, status: 'succeeded', metadata: { leg: 'return' } },
            ],
          },
        },
      },
    })
    expect((await POST(makeRequest())).status).toBe(200)
    expect(chain.updateEq).toHaveBeenCalledWith('id', 'uuid-ret')
    expect(chain.updateEq).not.toHaveBeenCalledWith('id', 'uuid-out')
  })

  it("RT-09: partial refund without metadata → amount-matching identifies outbound leg", async () => {
    // outbound_amount_czk=3500, return_amount_czk=3150; pre-promo combined 6650
    // charged 6585 CZK (post-promo); ratio 6585/6650 = 0.99023
    // effective outbound = round(3500 * 0.99023) = 3466
    // Refund 3466 CZK (346600 hellers) → exact match on outbound, ±0 within ±2 CZK tolerance
    const chain = mockFromChain(ROUND_TRIP_ROWS)
    stripeStub.constructEvent.mockReturnValue({
      type: 'charge.refunded',
      data: {
        object: {
          amount: 658500,
          amount_refunded: 346600,
          refunded: true,
          payment_intent: 'pi_test_rt',
          refunds: { data: [{ id: 're_1', amount: 346600, metadata: {} }] },
        },
      },
    })
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(chain.updateEq).toHaveBeenCalledWith('id', 'uuid-out')
    expect(chain.updateEq).not.toHaveBeenCalledWith('id', 'uuid-ret')
  })

  it("RT-10: one-way charge.refunded (single row) cancels the single row — regression guard", async () => {
    const chain = mockFromChain(ONE_WAY_ROWS)
    stripeStub.constructEvent.mockReturnValue({
      type: 'charge.refunded',
      data: {
        object: {
          amount: 250000,
          amount_refunded: 250000,
          refunded: true,
          payment_intent: 'pi_test_oneway',
          refunds: { data: [{ id: 're_1', amount: 250000, metadata: {} }] },
        },
      },
    })
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(chain.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }))
    expect(chain.updateEq).toHaveBeenCalledWith('id', 'uuid-single')
    // A refund never un-does a finished trip (completed / no_show)
    expect(chain.updateNot).toHaveBeenCalledWith('status', 'in', '(completed,no_show,cancelled)')
  })

  it('refund on a completed trip: the cancel is guarded and the kept status is logged by id', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const chain = mockFromChain(ONE_WAY_ROWS.map((r) => ({ ...r, status: 'completed' })))
    stripeStub.constructEvent.mockReturnValue({
      type: 'charge.refunded',
      data: {
        object: {
          amount: 250000,
          amount_refunded: 50000,
          refunded: true,
          payment_intent: 'pi_test_oneway',
          refunds: { data: [{ id: 're_2', amount: 50000, metadata: {} }] },
        },
      },
    })
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(chain.updateNot).toHaveBeenCalledWith('status', 'in', '(completed,no_show,cancelled)')
    expect(warn).toHaveBeenCalledWith('charge.refunded: refund on a finished trip, status kept', {
      paymentIntentId: 'pi_test_oneway',
      bookings: [{ id: 'uuid-single', status: 'completed' }],
    })
    warn.mockRestore()
  })
})
