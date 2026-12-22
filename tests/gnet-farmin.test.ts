import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const afterCallbacks: Array<() => unknown> = []
let afterShouldThrow = false

const {
  mockGetPricingConfig, mockSupabaseFrom, mockPublicFrom, mockFetch, mockRpc, mockSendPartnerAlert, mockDispatchAfterResponse,
  mockPushGnetStatus, mockAdvanceBookingStatus, mockPushGnetForTransition, mockEnqueueOutbox, mockNotifyPartnerCancel,
  mockNotifyPartnerUpdate, mockNotifyPending, mockRecordInbound,
} = vi.hoisted(() => ({
  mockRecordInbound: vi.fn(),
  mockNotifyPending: vi.fn(),
  mockEnqueueOutbox: vi.fn(),
  mockNotifyPartnerCancel: vi.fn(),
  mockNotifyPartnerUpdate: vi.fn(),
  mockRpc: vi.fn(),
  mockSendPartnerAlert: vi.fn(),
  mockDispatchAfterResponse: vi.fn(),
  mockPushGnetStatus: vi.fn(),
  mockAdvanceBookingStatus: vi.fn(),
  mockPushGnetForTransition: vi.fn(),
  mockGetPricingConfig: vi.fn(),
  mockSupabaseFrom:     vi.fn(),
  mockPublicFrom:       vi.fn(),
  mockFetch:            vi.fn(),
}))

// Phase 87-07 (Pitfall 7): the farm-in cancel is a GNet-originated write and must never be echoed back.
vi.mock('@/lib/gnet-client', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/gnet-client')>()
  return { ...actual, pushGnetStatus: mockPushGnetStatus }
})
vi.mock('@/lib/gnet-push', () => ({ pushGnetForTransition: mockPushGnetForTransition }))
vi.mock('@/lib/booking-status-service', () => ({ advanceBookingStatus: mockAdvanceBookingStatus }))

vi.mock('@/lib/pricing-config', () => ({
  getPricingConfig: mockGetPricingConfig,
}))

// RECV-02: the price job is scheduled through dispatchAfterResponse (the real gnetPriceKey builder stays).
vi.mock('@/lib/outbox', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/outbox')>()
  return { ...actual, dispatchAfterResponse: mockDispatchAfterResponse, enqueueOutboxEvent: mockEnqueueOutbox }
})

// after() callbacks are captured so a test can run them after the reply (pattern from booking-status-service.test.ts).
vi.mock('next/server', async (importActual) => {
  const actual = await importActual<typeof import('next/server')>()
  return {
    ...actual,
    after: (cb: () => unknown) => {
      if (afterShouldThrow) throw new Error('after() outside a request scope')
      afterCallbacks.push(cb)
    },
  }
})

// The operator email is imported lazily by the route; the double records what it is asked to send.
vi.mock('@/lib/email', () => ({ sendGnetNewPartnerAlert: mockSendPartnerAlert }))

// Phase 99: the driver and office notices of a partner CANCEL or UPDATE, imported lazily by the route inside after().
vi.mock('@/lib/gnet-partner-notify', () => ({
  notifyPartnerCancel: mockNotifyPartnerCancel,
  notifyPartnerUpdate: mockNotifyPartnerUpdate,
}))
// Phase 99 (CR-01): the catch-up of notices a lost answer never sent, imported lazily the same way.
vi.mock('@/lib/gnet-partner-notice-catchup', () => ({ notifyPendingPartnerEvents: mockNotifyPending }))
// Phase 100 (D-19, D-21): the exchange log is written by its own module, which owns its after(); the double records
// what the route hands over, so the after() counts below stay the route's own.
vi.mock('@/lib/gnet-exchange-writer', () => ({ recordInboundExchange: mockRecordInbound }))

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient:    () => ({ from: mockSupabaseFrom, rpc: mockRpc }),
  createSupabasePublicReadClient: () => ({ from: mockPublicFrom }),
}))

// Default zone-check mock: empty zones (no active coverage configured) → check is skipped.
// Tests that want to assert zone rejection override this with mockPublicFrom.mockImplementation(...).
function stubNoZones(): void {
  mockPublicFrom.mockImplementation((_table: string) => ({
    select: () => ({
      eq: async () => ({ data: [], error: null }),
    }),
  }))
}

vi.stubGlobal('fetch', mockFetch)

process.env.GNET_WEBHOOK_KEY    = 'test-key'
process.env.GNET_WEBHOOK_SECRET = 'test-secret'
process.env.GNET_GRIDDID        = 'PRESTIGO-PROVIDER-ID'
process.env.GOOGLE_MAPS_API_KEY = 'test-google-key'

const validAuth = 'Basic ' + Buffer.from('test-key:test-secret').toString('base64')

import { GET, POST } from '@/app/api/gnet/farmin/route'
import { reservationPayload, payloadWith } from './helpers/gnet-reservation-payload'

function makeReq(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/api/gnet/farmin', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const validBookingPayload = {
  griddID:              'PRESTIGO-PROVIDER-ID',
  transactionId:        'tx-001',
  preferredVehicleType: 'SEDAN',
  reservationType:      'REGULAR',
  locations: {
    pickup: {
      address:      'PRG',
      locationType: 'airport',
      time:         '2099-05-10T14:30:00',
      country:      'Czech Republic',
    },
    dropOff: {
      address:      'Dresden, Germany',
      lat:          '51.0500',
      lon:          '13.7400',
      locationType: 'address',
      city:         'Dresden',
      country:      'DE',
    },
  },
  passengerCount: '1',
  passengers: [{ firstName: 'Test', lastName: 'Passenger', email: 'test@test.com', phoneNumber: '+49123' }],
  affiliateReservation: {
    requesterResNo: 'GR-001',
    providerId:     'gnettest',
    requesterId:    'PRESTIGO-PROVIDER-ID',
  },
}

const validQuotePayload = {
  griddID:              'PRESTIGO-PROVIDER-ID',
  transactionId:        'tx-quote-001',
  preferredVehicleType: 'SEDAN',
  reservationType:      'QUOTE',
  locations: {
    pickup: {
      address:      'PRG',
      locationType: 'airport',
      time:         '2099-05-10T14:30:00',
    },
    dropOff: {
      address: 'Dresden, Germany',
      lat:     '51.0500',
      lon:     '13.7400',
      city:    'Dresden',
      country: 'DE',
    },
  },
}

// Mock pricing config matching admin defaults (per the user's screenshot)
const fakeRates = {
  ratePerKm:  { business: 1.55, first_class: 2.55, business_van: 1.71 },
  hourlyRate: { business: 49,   first_class: 120,  business_van: 76 },
  dailyRate:  { business: 320,  first_class: 480,  business_van: 400 },
  minFare:    { business: 65,   first_class: 120,  business_van: 76 },
  globals: {
    airportFee:             40,
    nightCoefficient:       1.15,
    holidayCoefficient:     1.30,
    extraChildSeat:         0,
    extraLuggage:           0,
    holidayDates:           [],
    returnDiscountPercent:  10,
    hourlyMinHours:         2,
    hourlyMaxHours:         24,
    notificationFlags:      null,
    airportPromoActive:     false,
    airportRegularPriceEur: 80,
    airportPromoPriceEur:   59,
  },
}

// Helper: stub Google Routes API to return a fixed distance
function stubGoogleDistance(km: number): void {
  mockFetch.mockImplementation(async (url: string) => {
    if (typeof url === 'string' && url.includes('routes.googleapis.com')) {
      return {
        ok:   true,
        json: async () => ({ routes: [{ distanceMeters: km * 1000 }] }),
      } as Response
    }
    throw new Error('Unexpected fetch URL: ' + url)
  })
}

beforeEach(() => {
  afterCallbacks.length = 0
  afterShouldThrow = false
  mockSendPartnerAlert.mockReset()
  mockNotifyPartnerCancel.mockReset()
  mockNotifyPartnerUpdate.mockReset()
  mockNotifyPending.mockReset()
  mockRecordInbound.mockReset()
  mockRpc.mockReset()
  mockDispatchAfterResponse.mockReset()
  mockEnqueueOutbox.mockReset()
  mockEnqueueOutbox.mockResolvedValue(true)
  mockGetPricingConfig.mockReset()
  mockGetPricingConfig.mockResolvedValue(fakeRates)
  mockSupabaseFrom.mockReset()
  mockPublicFrom.mockReset()
  mockFetch.mockReset()
  stubNoZones()
  stubGoogleDistance(150) // PRG → Dresden ~150 km
  serveReplay()
})

describe('GET /api/gnet/farmin (FARMIN-02)', () => {
  it('returns 200 with { success: true } for a valid Basic-Auth health check (SEC-19)', async () => {
    const req = new Request('http://localhost/api/gnet/farmin', { headers: { authorization: validAuth } })
    const res = await GET(req)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ success: true })
  })

  it('returns 401 for the health check without Basic Auth (SEC-19)', async () => {
    const req = new Request('http://localhost/api/gnet/farmin')
    const res = await GET(req)
    expect(res.status).toBe(401)
  })
})

describe('POST /api/gnet/farmin auth (FARMIN-03)', () => {
  it('returns 401 when Authorization header is missing', async () => {
    const res = await POST(makeReq(validBookingPayload))
    expect(res.status).toBe(401)
  })

  it('returns 401 when Basic Auth credentials are wrong', async () => {
    const wrong = 'Basic ' + Buffer.from('wrong:wrong').toString('base64')
    const res = await POST(makeReq(validBookingPayload, { authorization: wrong }))
    expect(res.status).toBe(401)
  })

  it('returns 401 when Authorization scheme is not Basic', async () => {
    const res = await POST(makeReq(validBookingPayload, { authorization: 'Bearer xyz' }))
    expect(res.status).toBe(401)
  })

  it('does not short-circuit on length-matching wrong credentials', async () => {
    const sameLen = 'Basic ' + Buffer.from('test-key:test-secreu').toString('base64')
    const res = await POST(makeReq(validBookingPayload, { authorization: sameLen }))
    expect(res.status).toBe(401)
  })

  it('valid Basic Auth + valid Zod payload → not 401', async () => {
    const res = await POST(makeReq(validQuotePayload, { authorization: validAuth }))
    expect(res.status).not.toBe(401)
  })
})

describe('POST /api/gnet/farmin Zod (FARMIN-10)', () => {
  it('invalid JSON body → 200 { success:false }', async () => {
    const res = await POST(makeReq('{not json', { authorization: validAuth }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(false)
  })

  it('missing required fields → 200 { success:false }', async () => {
    const res = await POST(makeReq({ transactionId: 'tx-only' }, { authorization: validAuth }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(false)
  })
})

describe('POST /api/gnet/farmin body-size guard', () => {
  it('payload over 50KB → 413', async () => {
    const big = 'x'.repeat(50_001)
    const req = new Request('http://localhost/api/gnet/farmin', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': '50001',
        authorization: validAuth,
      },
      body: big,
    })
    const res = await POST(req)
    expect(res.status).toBe(413)
  })
})

describe('POST /api/gnet/farmin griddID check (FARMIN-04)', () => {
  it('wrong griddID → 200 { success:false }', async () => {
    const res = await POST(makeReq({ ...validQuotePayload, griddID: 'WRONG' }, { authorization: validAuth }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.message).toBeTruthy()
    expect(mockFetch).not.toHaveBeenCalled()
  })
})

describe('POST /api/gnet/farmin QUOTE pricing', () => {
  it('QUOTE happy path: distance × ratePerKm + airport fee, clamped by minFare', async () => {
    // 150 km × 1.55 €/km = 232.5 → 233 base + 40 airport fee = 273
    stubGoogleDistance(150)
    const res = await POST(makeReq(validQuotePayload, { authorization: validAuth }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.totalAmount).toBe('273.00')
    expect(body.transactionId).toBe('tx-quote-001')
    expect(body.reservationId).toMatch(/^PRG-\d{8}-[A-F0-9]{6}$/)
  })

  it('SEDAN_LUX uses first_class rate (2.55 €/km)', async () => {
    // 150 km × 2.55 = 382.5 → 383 base + 40 airport = 423
    stubGoogleDistance(150)
    const res = await POST(makeReq(
      { ...validQuotePayload, preferredVehicleType: 'SEDAN_LUX' },
      { authorization: validAuth },
    ))
    const body = await res.json()
    expect(body.totalAmount).toBe('423.00')
  })

  it('VAN_MINI_LUXURY uses business_van rate (1.71 €/km)', async () => {
    // 150 km × 1.71 = 256.5 → 257 base + 40 airport = 297
    stubGoogleDistance(150)
    const res = await POST(makeReq(
      { ...validQuotePayload, preferredVehicleType: 'VAN_MINI_LUXURY' },
      { authorization: validAuth },
    ))
    const body = await res.json()
    expect(body.totalAmount).toBe('297.00')
  })

  it('short trip clamped to minFare', async () => {
    // 5 km × 1.55 = 7.75 → 8 base + 40 airport = 48; min business = 65 → clamped
    stubGoogleDistance(5)
    const res = await POST(makeReq(validQuotePayload, { authorization: validAuth }))
    const body = await res.json()
    expect(body.totalAmount).toBe('65.00')
  })

  it('night pickup applies 1.15× coefficient', async () => {
    // round(150 × 1.55) = 233 → round(233 × 1.15) = 268 → + 40 airport = 308
    stubGoogleDistance(150)
    const nightPayload = {
      ...validQuotePayload,
      locations: {
        ...validQuotePayload.locations,
        pickup: { ...validQuotePayload.locations.pickup, time: '2099-05-10T23:30:00' },
      },
    }
    const res = await POST(makeReq(nightPayload, { authorization: validAuth }))
    const body = await res.json()
    expect(body.totalAmount).toBe('308.00')
  })

  it('QUOTE returns exactly { success, reservationId, totalAmount, transactionId }', async () => {
    const res = await POST(makeReq(validQuotePayload, { authorization: validAuth }))
    const body = await res.json()
    expect(Object.keys(body).sort()).toEqual(['reservationId', 'success', 'totalAmount', 'transactionId'])
  })

  it('QUOTE does not write to DB (it only reads the vehicle map)', async () => {
    await POST(makeReq(validQuotePayload, { authorization: validAuth }))
    const tables = mockSupabaseFrom.mock.calls.map((c) => c[0])
    expect(tables.every((t) => t === 'gnet_vehicle_types')).toBe(true)
  })
})

describe('POST /api/gnet/farmin QUOTE through stops (RECV-06, Phase 95 D-17)', () => {
  const withStops = (stops: unknown[], extra: Record<string, unknown> = {}) => ({
    ...validQuotePayload,
    ...extra,
    locations: { ...validQuotePayload.locations, stops },
  })
  const googleBody = () => JSON.parse((mockFetch.mock.calls[0][1] as { body: string }).body) as {
    intermediates?: Array<Record<string, unknown>>
  }

  it('quote stops: two resolvable stops reach the one Google call as intermediates, in payload order', async () => {
    stubGoogleDistance(150)
    const body = await (await POST(makeReq(withStops([
      { address: 'Karlovy Vary, Czechia' },
      { address: 'Marianske Lazne, Czechia', lat: '49.9646', lon: '12.7012' },
    ]), authed))).json()
    expect(body.success).toBe(true)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const sent = googleBody()
    expect(sent.intermediates).toHaveLength(2)
    expect(sent.intermediates![0]).toEqual({ address: 'Karlovy Vary, Czechia' })
    expect(sent.intermediates![1]).toEqual({ location: { latLng: { latitude: 49.9646, longitude: 12.7012 } } })
  })

  it('quote stops: a QUOTE without stops sends no intermediates key', async () => {
    stubGoogleDistance(150)
    await POST(makeReq(validQuotePayload, authed))
    expect(googleBody()).not.toHaveProperty('intermediates')
  })

  it('quote stops (WR-09, D-12): a stop with a landmark and a city is priced through "landmark, city, country"', async () => {
    stubGoogleDistance(150)
    const body = await (await POST(makeReq(withStops([{ landmark: 'Old Town Square', city: 'Prague', country: 'CZ' }]), authed))).json()
    expect(body.success).toBe(true)
    expect(Number(body.totalAmount)).toBeGreaterThan(0)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(googleBody().intermediates).toEqual([{ address: 'Old Town Square, Prague, CZ' }])
  })

  it('quote stops (WR-09): a landmark without a city is refused and Google is not asked', async () => {
    stubGoogleDistance(150)
    const res = await POST(makeReq(withStops([{ landmark: 'Old Town Square' }]), authed))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: false, message: 'Price not available right now' })
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('quote stops: a stop with no address, landmark or coordinates refuses the quote and Google is not asked', async () => {
    stubGoogleDistance(150)
    const res = await POST(makeReq(withStops([{ address: 'Karlovy Vary, Czechia' }, { specialInstructions: 'Wait here' }]), authed))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: false, message: 'Price not available right now' })
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('quote stops: 21 stops are an invalid payload, 20 are priced', async () => {
    stubGoogleDistance(150)
    const stop = (i: number) => ({ address: `Stop ${i}, Prague` })
    const twenty = await (await POST(makeReq(withStops(Array.from({ length: 20 }, (_, i) => stop(i))), authed))).json()
    expect(twenty.success).toBe(true)
    expect(googleBody().intermediates).toHaveLength(20)
    mockFetch.mockClear()
    const twentyOne = await (await POST(makeReq(withStops(Array.from({ length: 21 }, (_, i) => stop(i))), authed))).json()
    expect(twentyOne).toEqual({ success: false, message: 'Invalid payload schema' })
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('quote stops: an hourly QUOTE ignores its stops, even one that cannot be placed', async () => {
    mockFetch.mockImplementation(() => { throw new Error('Google must not be called for an hourly QUOTE') })
    const body = await (await POST(makeReq(withStops([{ specialInstructions: 'nowhere' }], {
      runType: 'HOURLY',
      totalTripDuration: 120,
    }), authed))).json()
    expect(mockFetch).not.toHaveBeenCalled()
    expect(body.success).toBe(true)
  })

  it('quote stops: the quote still writes nothing', async () => {
    stubGoogleDistance(150)
    await POST(makeReq(withStops([{ address: 'Karlovy Vary, Czechia' }]), authed))
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockSupabaseFrom.mock.calls.every((c) => c[0] === 'gnet_vehicle_types')).toBe(true)
  })

  it('quote stops: the route passes intermediates to the shared Google client', () => {
    const source = readFileSync(join(process.cwd(), 'app/api/gnet/farmin/route.ts'), 'utf8')
    expect(source).toMatch(/googleRoutesDistanceKm\([^\n]*intermediates/)
  })
})

describe('POST /api/gnet/farmin business failures (FARMIN-08)', () => {
  it('Google Routes failure → 200 { success:false, message }', async () => {
    mockFetch.mockResolvedValue({ ok: false, text: async () => 'API error' } as unknown as Response)
    const res = await POST(makeReq(validQuotePayload, { authorization: validAuth }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.message).toBeTruthy()
  })

  it('unknown vehicle type → 200 { success:false, message }', async () => {
    const res = await POST(makeReq(
      { ...validQuotePayload, preferredVehicleType: 'HELICOPTER' },
      { authorization: validAuth },
    ))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.message).toBe('Vehicle type HELICOPTER is not offered')
  })

  it('dropoff without lat/lon is looked up by its address (GNet does not require coordinates)', async () => {
    stubGoogleDistance(12)
    const noCoords = {
      ...validQuotePayload,
      locations: {
        ...validQuotePayload.locations,
        dropOff: { address: 'Somewhere 1, Anywhere', city: 'Anywhere' },
      },
    }
    const res = await POST(makeReq(noCoords, { authorization: validAuth }))
    const body = await res.json()
    expect(body.success).toBe(true)
    const sent = JSON.parse((mockFetch.mock.calls[0][1] as { body: string }).body)
    expect(sent.destination).toEqual({ address: 'Somewhere 1, Anywhere' })
  })

  it('dropoff with neither coordinates nor address → 200 { success:false }', async () => {
    const res = await POST(makeReq({
      ...validQuotePayload,
      locations: { ...validQuotePayload.locations, dropOff: { city: 'Anywhere' } },
    }, { authorization: validAuth }))
    const body = await res.json()
    expect(body.success).toBe(false)
  })
})

/**
 * The rows of gnet_vehicle_types the way migration 104 seeds them (day-one behaviour).
 * Tests that need a different table pass `types`.
 */
const SEED_TYPES = [
  { gnet_type: 'SEDAN', vehicle_class: 'business', is_exact: true },
  { gnet_type: 'SEDAN_LUX', vehicle_class: 'first_class', is_exact: true },
  { gnet_type: 'VAN_MINI_LUXURY', vehicle_class: 'business_van', is_exact: true },
  { gnet_type: 'SEDAN_CORP', vehicle_class: 'business', is_exact: false },
  { gnet_type: 'SEDAN_HYBRID', vehicle_class: 'business', is_exact: false },
  { gnet_type: 'SEDAN_ECONOMY', vehicle_class: 'business', is_exact: false },
  { gnet_type: 'VAN_MINI', vehicle_class: 'business_van', is_exact: false },
  { gnet_type: 'VAN_MINI_ECONOMY', vehicle_class: 'business_van', is_exact: false },
  { gnet_type: 'VAN_CORP', vehicle_class: 'business_van', is_exact: false },
  { gnet_type: 'SUV', vehicle_class: 'business_van', is_exact: false },
  { gnet_type: 'SUV_LUX', vehicle_class: 'business_van', is_exact: false },
  { gnet_type: 'SUV_CORP', vehicle_class: 'business_van', is_exact: false },
]

/**
 * Supabase table doubles for the webhook:
 *   gnet_bookings      .select(...).eq('transaction_id', tx).maybeSingle()   the replay lookup
 *   gnet_vehicle_types .select(...).eq('gnet_type', key).maybeSingle()       the admin-managed vehicle map
 * A replay hit carries the embedded booking reference the way PostgREST returns it.
 */
function serveReplay(opts: {
  hit?: { bookingId: string; reference: string; status?: string } | null
  error?: boolean
  types?: Array<{ gnet_type: string; vehicle_class: string; is_exact: boolean }>
  typesError?: boolean
} = {}) {
  const types = opts.types ?? SEED_TYPES
  mockSupabaseFrom.mockImplementation((table: string) => {
    if (table === 'gnet_bookings') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => {
              if (opts.error) return { data: null, error: { code: 'XX000' } }
              return {
                data: opts.hit
                  ? { booking_id: opts.hit.bookingId, bookings: { booking_reference: opts.hit.reference, status: opts.hit.status ?? 'pending' } }
                  : null,
                error: null,
              }
            },
          }),
        }),
      }
    }
    if (table === 'gnet_vehicle_types') {
      return {
        select: () => ({
          eq: (_col: string, value: string) => ({
            maybeSingle: async () => {
              if (opts.typesError) return { data: null, error: { code: 'XX000' } }
              return { data: types.find((t) => t.gnet_type === value) ?? null, error: null }
            },
          }),
        }),
      }
    }
    return {}
  })
}

function rpcCreated(over: Record<string, unknown> = {}) {
  mockRpc.mockResolvedValue({
    data: { status: 'created', booking_id: 'b1', booking_reference: 'PRG-20990510-AAAAAA', partner_id: 'p1', partner_created: false, ...over },
    error: null,
  })
}

const authed = { authorization: validAuth }

describe('POST /api/gnet/farmin NEW intake: replay (RECV-01)', () => {
  it('first NEW goes through one gnet_intake_new call and is answered with the reservation number', async () => {
    serveReplay()
    rpcCreated()
    const res = await POST(makeReq(validBookingPayload, authed))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({
      success: true,
      reservationId: 'PRG-20990510-AAAAAA',
      totalAmount: '',
      transactionId: 'tx-001',
    })
    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(mockRpc.mock.calls[0][0]).toBe('gnet_intake_new')
  })

  it.each([
    ['blank', ''],
    ['spaces only', '   '],
    ['null', null],
    ['not an address', 'n/a'],
    ['a header injection attempt', 'a@b.com\r\nBcc: x@y.com'],
  ])('passenger email (%s) is dropped, the reservation is still accepted with the placeholder address', async (_name, email) => {
    serveReplay()
    rpcCreated()
    const passengers = [{ ...validBookingPayload.passengers[0], email }]
    const res = await POST(makeReq({ ...validBookingPayload, passengers }, authed))
    expect((await res.json()).success).toBe(true)
    const booking = (mockRpc.mock.calls[0][1] as Record<string, unknown>).p_booking as Record<string, unknown>
    expect(booking.client_email).toBe('noreply@gnet.local')
  })

  it('passenger email: a valid address is kept, trimmed', async () => {
    serveReplay()
    rpcCreated()
    const passengers = [{ ...validBookingPayload.passengers[0], email: ' guest@example.com ' }]
    await POST(makeReq({ ...validBookingPayload, passengers }, authed))
    const booking = (mockRpc.mock.calls[0][1] as Record<string, unknown>).p_booking as Record<string, unknown>
    expect(booking.client_email).toBe('guest@example.com')
  })

  it('rpc args: pickup stored as sent, no price or distance keys, transaction id byte for byte', async () => {
    serveReplay()
    rpcCreated()
    const tx = 'TX-a /é 1'
    await POST(makeReq({ ...validBookingPayload, transactionId: tx }, authed))
    const args = mockRpc.mock.calls[0][1] as Record<string, unknown>
    expect(args.p_transaction_id).toBe(tx)
    expect(args.p_gnet_res_no).toBe('GR-001')
    expect(args.p_booking_reference).toMatch(/^PRG-\d{8}-[A-F0-9]{6}$/)
    const booking = args.p_booking as Record<string, unknown>
    expect(booking).toMatchObject({
      trip_type: 'transfer',
      hours: null,
      passengers: 1,
      luggage: 0,
      pickup_date: '2099-05-10',
      pickup_time: '14:30',
      origin_address: 'PRG',
      destination_address: 'Dresden, Germany',
      client_first_name: 'Test',
      client_last_name: 'Passenger',
    })
    for (const key of ['amount_eur', 'amount_czk', 'distance_km', 'vehicle_class', 'status', 'booking_reference', 'booking_type', 'leg', 'booking_source']) {
      expect(booking).not.toHaveProperty(key)
    }
    expect(args.p_raw_payload).toMatchObject({ transactionId: tx, locations: { pickup: { address: 'PRG' }, dropOff: { address: 'Dresden, Germany' } } })
    expect(args.p_requester_id).toBe('PRESTIGO-PROVIDER-ID')
  })

  it('replay: second identical NEW is answered from the lookup with the same reservationId, no rpc, nothing scheduled', async () => {
    serveReplay()
    rpcCreated({ booking_reference: 'PRG-20260101-EXIST1' })
    const first = await (await POST(makeReq(validBookingPayload, authed))).json()
    mockRpc.mockClear()
    mockDispatchAfterResponse.mockClear()

    serveReplay({ hit: { bookingId: 'b1', reference: 'PRG-20260101-EXIST1' } })
    const second = await (await POST(makeReq(validBookingPayload, authed))).json()
    expect(second.reservationId).toBe(first.reservationId)
    expect(second.success).toBe(true)
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockDispatchAfterResponse).not.toHaveBeenCalled()
  })

  it('replay: an rpc answering duplicate (race) gives the same reply and schedules nothing', async () => {
    serveReplay()
    mockRpc.mockResolvedValue({ data: { status: 'duplicate', booking_id: 'b1', booking_reference: 'PRG-20260101-EXIST1' }, error: null })
    const res = await POST(makeReq(validBookingPayload, authed))
    const body = await res.json()
    expect(body).toEqual({ success: true, reservationId: 'PRG-20260101-EXIST1', totalAmount: '', transactionId: 'tx-001' })
    expect(mockDispatchAfterResponse).not.toHaveBeenCalled()
  })

  it('replay: the lookup runs before the past-pickup check, so a late replay still gets its reservation number', async () => {
    serveReplay({ hit: { bookingId: 'b1', reference: 'PRG-20260101-EXIST1' } })
    const res = await POST(makeReq({
      ...validBookingPayload,
      locations: {
        ...validBookingPayload.locations,
        pickup: { ...validBookingPayload.locations.pickup, time: '2020-01-01T10:00:00' },
      },
    }, authed))
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.reservationId).toBe('PRG-20260101-EXIST1')
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('replay: a failing lookup is a retryable 503 (WR-04), not a booking and not a final refusal', async () => {
    serveReplay({ error: true })
    const res = await POST(makeReq(validBookingPayload, authed))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ success: false, message: 'Internal error (lookup)' })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  for (const status of ['cancelled', 'completed', 'no_show']) {
    it(`replay (WR-03): a NEW repeated onto a ${status} booking is refused, never answered success`, async () => {
      serveReplay({ hit: { bookingId: 'b1', reference: 'PRG-20260101-EXIST1', status } })
      const res = await POST(makeReq(validBookingPayload, authed))
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ success: false, message: 'Reservation is cancelled or already finished' })
      expect(mockRpc).not.toHaveBeenCalled()
    })
  }

  it('replay (WR-03): a confirmed booking is still answered with its reservation number', async () => {
    serveReplay({ hit: { bookingId: 'b1', reference: 'PRG-20260101-EXIST1', status: 'confirmed' } })
    const body = await (await POST(makeReq(validBookingPayload, authed))).json()
    expect(body.success).toBe(true)
    expect(body.reservationId).toBe('PRG-20260101-EXIST1')
  })

  it('replay (WR-03): a duplicate from the intake function for a closed booking is refused too', async () => {
    serveReplay()
    mockRpc.mockResolvedValue({
      data: { status: 'duplicate', booking_id: 'b1', booking_reference: 'PRG-20260101-EXIST1', booking_status: 'cancelled' },
      error: null,
    })
    const body = await (await POST(makeReq(validBookingPayload, authed))).json()
    expect(body).toEqual({ success: false, message: 'Reservation is cancelled or already finished' })
  })

  it('schema (WR-05): an over-long address, landmark or run type is refused as an invalid payload', async () => {
    serveReplay()
    rpcCreated()
    const withPickup = (extra: Record<string, unknown>) => ({
      ...validBookingPayload,
      locations: { ...validBookingPayload.locations, pickup: { ...validBookingPayload.locations.pickup, ...extra } },
    })
    for (const payload of [
      withPickup({ address: 'a'.repeat(501) }),
      withPickup({ landmark: 'l'.repeat(501) }),
      withPickup({ city: 'c'.repeat(201) }),
      { ...validBookingPayload, runType: 'r'.repeat(51) },
      { ...validBookingPayload, reservationType: 'q'.repeat(51) },
    ]) {
      const body = await (await POST(makeReq(payload, authed))).json()
      expect(body).toEqual({ success: false, message: 'Invalid payload schema' })
    }
    expect(mockRpc).not.toHaveBeenCalled()
    const ok = await (await POST(makeReq(withPickup({ address: 'a'.repeat(500) }), authed))).json()
    expect(ok.success).toBe(true)
  })

  it('addresses (WR-05): a blank address falls back to the landmark, then to the placeholder, and is trimmed', async () => {
    serveReplay()
    rpcCreated()
    await POST(makeReq({
      ...validBookingPayload,
      locations: {
        ...validBookingPayload.locations,
        pickup: { ...validBookingPayload.locations.pickup, address: '   ', landmark: '  Terminal 2  ' },
        dropOff: { ...validBookingPayload.locations.dropOff, address: '' , landmark: undefined },
      },
    }, authed))
    const args = mockRpc.mock.calls[0][1] as { p_booking: Record<string, unknown> }
    expect(args.p_booking.origin_address).toBe('Terminal 2')
    expect(args.p_booking.destination_address).toBe('Unknown dropoff')
  })

  it('replay: the route never removes a booking and never inserts into bookings or gnet_bookings itself', () => {
    const source = readFileSync(join(process.cwd(), 'app/api/gnet/farmin/route.ts'), 'utf8')
    expect(source).not.toMatch(/\.delete\(/)
    expect(source).not.toMatch(/from\('bookings'\)\s*\.insert/)
    expect(source).not.toMatch(/from\('gnet_bookings'\)\s*\.(insert|upsert)/)
    expect(source).toContain('runIntake(')
    expect(source).toContain('lookupReplay(')
  })

  it('replay: rpc error → retryable 503 success:false Internal error (intake) (WR-04)', async () => {
    serveReplay()
    mockRpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'boom with a passenger name' } })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(makeReq(validBookingPayload, authed))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ success: false, message: 'Internal error (intake)' })
    expect(mockDispatchAfterResponse).not.toHaveBeenCalled()
    const logged = spy.mock.calls.map((c) => c.join(' ')).join('\n')
    expect(logged).not.toContain('passenger name')
    expect(logged).not.toContain('Passenger')
    spy.mockRestore()
  })

  it('replay: res_no_conflict → 200 success:false This reservation number is already in use', async () => {
    serveReplay()
    mockRpc.mockResolvedValue({ data: { status: 'res_no_conflict' }, error: null })
    const res = await POST(makeReq(validBookingPayload, authed))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: false, message: 'This reservation number is already in use' })
    expect(mockDispatchAfterResponse).not.toHaveBeenCalled()
  })

  it('replay: a created intake schedules the price job exactly once, keyed by the booking id', async () => {
    serveReplay()
    rpcCreated()
    await POST(makeReq(validBookingPayload, authed))
    expect(mockDispatchAfterResponse).toHaveBeenCalledTimes(1)
    expect(mockDispatchAfterResponse).toHaveBeenCalledWith('gnet.price:b1')
  })

  it('replay: a rpc answer without a booking id is not accepted as created', async () => {
    serveReplay()
    mockRpc.mockResolvedValue({ data: { status: 'created' }, error: null })
    const body = await (await POST(makeReq(validBookingPayload, authed))).json()
    expect(body).toEqual({ success: false, message: 'Internal error (intake)' })
  })

  it('replay: transactionId of 200 characters is accepted, 201 is refused and writes nothing', async () => {
    serveReplay()
    rpcCreated()
    const ok = await (await POST(makeReq({ ...validBookingPayload, transactionId: 'x'.repeat(200) }, authed))).json()
    expect(ok.success).toBe(true)
    expect((mockRpc.mock.calls[0][1] as { p_transaction_id: string }).p_transaction_id).toHaveLength(200)

    mockRpc.mockClear()
    mockSupabaseFrom.mockClear()
    const bad = await (await POST(makeReq({ ...validBookingPayload, transactionId: 'x'.repeat(201) }, authed))).json()
    expect(bad).toEqual({ success: false, message: 'Invalid payload schema' })
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockSupabaseFrom).not.toHaveBeenCalled()
  })

  it('replay: account fields with a line break or too long are refused as an invalid payload', async () => {
    serveReplay()
    rpcCreated()
    const bodies = [
      { account: { accountNumber: 'ACC\nX' } },
      { account: { accountNumber: 'A'.repeat(101) } },
      { account: { accountName: 'Name\r\nBcc: x@y.z' } },
      { account: { accountName: 'N'.repeat(201) } },
      { account: { callerName: 'C'.repeat(201) } },
      { affiliateReservation: { requesterId: 'R'.repeat(201) } },
      { affiliateReservation: { requesterResNo: 'R'.repeat(201) } },
    ]
    for (const extra of bodies) {
      const res = await (await POST(makeReq({ ...validBookingPayload, ...extra }, authed))).json()
      expect(res).toEqual({ success: false, message: 'Invalid payload schema' })
    }
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('replay: the zod failure log carries issue paths only, never payload values', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await POST(makeReq({ ...validBookingPayload, account: { accountNumber: 'SECRET-ACCOUNT\nX' } }, authed))
    const logged = spy.mock.calls.map((c) => JSON.stringify(c)).join('\n')
    expect(logged).not.toContain('SECRET-ACCOUNT')
    spy.mockRestore()
  })

  it('NEW with a transfer drop-off that has no location is refused before any write', async () => {
    serveReplay()
    const res = await POST(makeReq({
      ...validBookingPayload,
      locations: { ...validBookingPayload.locations, dropOff: { city: 'Nowhere' } },
    }, authed))
    expect(await res.json()).toEqual({ success: false, message: 'Cannot resolve dropoff coordinates' })
    expect(mockRpc).not.toHaveBeenCalled()
  })
})

describe('POST /api/gnet/farmin vehicle type from the admin table (MAP-01)', () => {
  const withType = (preferredVehicleType: string) => ({ ...validBookingPayload, preferredVehicleType })

  it('vehicle: a type without a row is refused "Vehicle type {TYPE} is not offered" and nothing is stored', async () => {
    rpcCreated()
    const res = await POST(makeReq(withType('LIMO'), authed))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: false, message: 'Vehicle type LIMO is not offered' })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('vehicle: the refusal names the upper-cased type; a malformed type gets the generic reason', async () => {
    rpcCreated()
    expect((await (await POST(makeReq(withType('limo'), authed))).json()).message).toBe('Vehicle type LIMO is not offered')
    expect((await (await POST(makeReq(withType('SUV LUX'), authed))).json()).message).toBe('Vehicle type is not offered')
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('vehicle: a database error is answered Internal error (vehicle type)', async () => {
    serveReplay({ typesError: true })
    rpcCreated()
    const res = await POST(makeReq(validBookingPayload, authed))
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body).toEqual({ success: false, message: 'Internal error (vehicle type)' })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('vehicle: the replay lookup and the type lookup start together', async () => {
    rpcCreated()
    let releaseReplay: (v: unknown) => void = () => {}
    let releaseType: (v: unknown) => void = () => {}
    const replayGate = new Promise((r) => { releaseReplay = r })
    const typeGate = new Promise((r) => { releaseType = r })
    mockSupabaseFrom.mockImplementation((table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () =>
            table === 'gnet_bookings'
              ? replayGate.then(() => ({ data: null, error: null }))
              : typeGate.then(() => ({ data: { gnet_type: 'SEDAN', vehicle_class: 'business', is_exact: true }, error: null })),
        }),
      }),
    }))
    const pending = POST(makeReq(validBookingPayload, authed))
    await vi.waitFor(() => {
      const tables = mockSupabaseFrom.mock.calls.map((c) => c[0])
      expect(tables).toContain('gnet_bookings')
      expect(tables).toContain('gnet_vehicle_types')
    })
    releaseReplay(null)
    releaseType(null)
    expect((await (await pending).json()).success).toBe(true)
  })

  it('vehicle: a replay hit wins even when the type has no mapping any more', async () => {
    serveReplay({ hit: { bookingId: 'b1', reference: 'PRG-20260101-EXIST1' }, types: [] })
    const body = await (await POST(makeReq(validBookingPayload, authed))).json()
    expect(body).toMatchObject({ success: true, reservationId: 'PRG-20260101-EXIST1' })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('vehicle: a substitution passes its snapshot to the rpc and writes no combined text (the type lives in the snapshot)', async () => {
    rpcCreated()
    await POST(makeReq(withType('SUV'), authed))
    const args = mockRpc.mock.calls[0][1] as { p_requested_type: string; p_mapped_class: string; p_mapping_exact: boolean; p_booking: { special_requests: string | null; content: { notes: Array<{ body: string }> } } }
    expect(args.p_requested_type).toBe('SUV')
    expect(args.p_mapped_class).toBe('business_van')
    expect(args.p_mapping_exact).toBe(false)
    // T-96-19: the requested type is office-only data and no longer travels as a text line.
    expect(args.p_booking.special_requests).toBeNull()
    expect(JSON.stringify(args.p_booking.content)).not.toContain('Requested vehicle type')
  })

  it('vehicle: an exact type has no substitution line, case and spaces in the request are normalised', async () => {
    rpcCreated()
    await POST(makeReq(withType(' sedan_lux '), authed))
    const args = mockRpc.mock.calls[0][1] as { p_requested_type: string; p_mapped_class: string; p_mapping_exact: boolean; p_booking: { special_requests: string | null } }
    expect(args.p_requested_type).toBe('SEDAN_LUX')
    expect(args.p_mapped_class).toBe('first_class')
    expect(args.p_mapping_exact).toBe(true)
    expect(args.p_booking.special_requests).toBeNull()
  })

  it('vehicle: a mapping the office changes applies to the very next request (no cache)', async () => {
    rpcCreated()
    serveReplay({ types: [{ gnet_type: 'LIMO', vehicle_class: 'first_class', is_exact: false }] })
    expect((await (await POST(makeReq({ ...validBookingPayload, transactionId: 'tx-a', affiliateReservation: { requesterResNo: 'GR-A' }, preferredVehicleType: 'LIMO' }, authed))).json()).success).toBe(true)
    serveReplay({ types: [] })
    expect((await (await POST(makeReq({ ...validBookingPayload, transactionId: 'tx-b', affiliateReservation: { requesterResNo: 'GR-B' }, preferredVehicleType: 'LIMO' }, authed))).json()).message).toBe('Vehicle type LIMO is not offered')
  })

  it('vehicle: the route no longer imports the constant map', () => {
    const source = readFileSync(join(process.cwd(), 'app/api/gnet/farmin/route.ts'), 'utf8')
    expect(source).not.toContain('gnet-vehicle-map')
    expect(source).toContain('lookupGnetVehicleType(')
    expect(source).toContain('is not offered')
  })

  it('vehicle: QUOTE prices from the table row (SEDAN_LUX is first_class, 2.55 per km)', async () => {
    stubGoogleDistance(150)
    const body = await (await POST(makeReq({ ...validQuotePayload, preferredVehicleType: 'SEDAN_LUX' }, authed))).json()
    expect(body.totalAmount).toBe('423.00')
  })
})

async function flushAfter(): Promise<void> {
  const callbacks = afterCallbacks.splice(0)
  await Promise.all(callbacks.map((cb) => cb()))
}

const NEW_YORK_PICKUP = {
  address: '350 5th Ave, New York',
  lat: '40.7128',
  lon: '-74.0060',
  locationType: 'address',
  country: 'US',
}

function withPickup(pickup: Record<string, unknown>, over: Record<string, unknown> = {}) {
  return {
    ...validBookingPayload,
    ...over,
    locations: { ...validBookingPayload.locations, pickup },
  }
}

describe('POST /api/gnet/farmin pickup in the location\'s own zone (RECV-03)', () => {
  afterEach(() => { vi.useRealTimers() })

  function freezeClock() {
    // 2026-12-14 23:30 UTC = 18:30 in New York, 00:30 on the 15th in Prague.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-14T23:30:00Z'))
  }

  it('pickup: a New York pickup that is still ahead in New York is accepted although it is behind in Prague', async () => {
    freezeClock()
    rpcCreated()
    const res = await POST(makeReq(withPickup({ ...NEW_YORK_PICKUP, time: '2026-12-14T19:00:00' }), authed))
    expect((await res.json()).success).toBe(true)
    const args = mockRpc.mock.calls[0][1] as { p_pickup_tz: string; p_pickup_tz_source: string; p_booking: Record<string, unknown> }
    expect(args.p_pickup_tz).toBe('America/New_York')
    expect(args.p_pickup_tz_source).toBe('coordinates')
    // D-11: stored exactly as sent, no conversion.
    expect(args.p_booking.pickup_date).toBe('2026-12-14')
    expect(args.p_booking.pickup_time).toBe('19:00')
  })

  it('pickup: a New York pickup already past in New York is refused "Pickup time is in the past"', async () => {
    freezeClock()
    rpcCreated()
    const body = await (await POST(makeReq(withPickup({ ...NEW_YORK_PICKUP, time: '2026-12-14T18:00:00' }), authed))).json()
    expect(body).toEqual({ success: false, message: 'Pickup time is in the past' })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('pickup: free text with no coordinates, airport or country is judged in Europe/Prague', async () => {
    freezeClock()
    rpcCreated()
    const ahead = await (await POST(makeReq(withPickup({ address: 'Somewhere 1, Anywhere', time: '2026-12-15T09:00:00' }), authed))).json()
    expect(ahead.success).toBe(true)
    const args = mockRpc.mock.calls[0][1] as { p_pickup_tz: string; p_pickup_tz_source: string }
    expect(args.p_pickup_tz).toBe('Europe/Prague')
    expect(args.p_pickup_tz_source).toBe('default')

    const behind = await (await POST(makeReq(withPickup({ address: 'Somewhere 1, Anywhere', time: '2026-12-14T23:45:00' }, { transactionId: 'tx-late' }), authed))).json()
    expect(behind).toEqual({ success: false, message: 'Pickup time is in the past' })
  })

  it('pickup: an upper-case AIRPORT code resolves its airport zone', async () => {
    freezeClock()
    rpcCreated()
    await POST(makeReq(withPickup({ address: 'LHR', locationType: 'AIRPORT', time: '2026-12-15T09:00:00' }), authed))
    const args = mockRpc.mock.calls[0][1] as { p_pickup_tz: string; p_pickup_tz_source: string }
    expect(args.p_pickup_tz).toBe('Europe/London')
    expect(args.p_pickup_tz_source).toBe('airport')
  })

  it('pickup: the check also guards QUOTE in the location zone', async () => {
    freezeClock()
    const quote = (time: string) => ({
      ...validQuotePayload,
      locations: { ...validQuotePayload.locations, pickup: { ...NEW_YORK_PICKUP, time } },
    })
    expect((await (await POST(makeReq(quote('2026-12-14T18:00:00'), authed))).json()).message).toBe('Pickup time is in the past')
    expect((await (await POST(makeReq(quote('2026-12-14T19:00:00'), authed))).json()).success).toBe(true)
  })

  it('pickup: no timezone text reaches the rpc booking, the notes or the reply', async () => {
    freezeClock()
    rpcCreated()
    const res = await POST(makeReq(withPickup({ ...NEW_YORK_PICKUP, time: '2026-12-14T19:00:00' }), authed))
    const reply = JSON.stringify(await res.json())
    const booking = JSON.stringify((mockRpc.mock.calls[0][1] as { p_booking: unknown }).p_booking)
    for (const text of [reply, booking]) {
      expect(text).not.toMatch(/New_York|America\/|Europe\/Prague|pickup_tz|UTC|GMT/)
    }
  })

  it('pickup: the route no longer defines pragueNow and judges with isPickupInPast', () => {
    const source = readFileSync(join(process.cwd(), 'app/api/gnet/farmin/route.ts'), 'utf8')
    expect(source).not.toContain('pragueNow')
    expect(source).toContain('isPickupInPast(')
  })
})

describe('POST /api/gnet/farmin partner accounts (MAP-02, D-01..D-05)', () => {
  const withAccount = (account: unknown, over: Record<string, unknown> = {}) => ({
    ...validBookingPayload,
    ...(account === undefined ? {} : { account }),
    ...over,
  })

  it('partner: a newly created partner sends exactly one plain operator email, from inside after()', async () => {
    serveReplay()
    rpcCreated({ partner_created: true })
    const res = await POST(makeReq(withAccount({ accountNumber: ' ACC-9 ', accountName: ' Acme Travel ' }), authed))
    expect((await res.json()).success).toBe(true)
    expect(mockSendPartnerAlert).not.toHaveBeenCalled()
    expect(afterCallbacks).toHaveLength(1)
    await flushAfter()
    expect(mockSendPartnerAlert).toHaveBeenCalledTimes(1)
    expect(mockSendPartnerAlert).toHaveBeenCalledWith({
      accountNumber: 'ACC-9',
      accountName: 'Acme Travel',
      bookingReference: 'PRG-20990510-AAAAAA',
    })
  })

  it('partner: a blank account name is passed as null', async () => {
    serveReplay()
    rpcCreated({ partner_created: true })
    await POST(makeReq(withAccount({ accountNumber: 'ACC-9' }), authed))
    await flushAfter()
    expect(mockSendPartnerAlert).toHaveBeenCalledWith(expect.objectContaining({ accountName: null }))
  })

  it('partner: a known partner, a duplicate and a replay send no email', async () => {
    serveReplay()
    rpcCreated({ partner_created: false })
    await POST(makeReq(withAccount({ accountNumber: 'ACC-9' }), authed))

    mockRpc.mockResolvedValue({ data: { status: 'duplicate', booking_id: 'b1', booking_reference: 'PRG-1', partner_created: true }, error: null })
    await POST(makeReq(withAccount({ accountNumber: 'ACC-9' }), authed))

    serveReplay({ hit: { bookingId: 'b1', reference: 'PRG-1' } })
    await POST(makeReq(withAccount({ accountNumber: 'ACC-9' }), authed))

    expect(afterCallbacks).toHaveLength(0)
    await flushAfter()
    expect(mockSendPartnerAlert).not.toHaveBeenCalled()
  })

  it('partner: a failing email or a missing request scope never reaches the reply', async () => {
    serveReplay()
    rpcCreated({ partner_created: true })
    mockSendPartnerAlert.mockRejectedValue(new Error('resend down'))
    const first = await (await POST(makeReq(withAccount({ accountNumber: 'ACC-9' }), authed))).json()
    expect(first.success).toBe(true)
    await expect(flushAfter()).resolves.toBeUndefined()

    afterShouldThrow = true
    const second = await (await POST(makeReq(withAccount({ accountNumber: 'ACC-9' }, { transactionId: 'tx-2', affiliateReservation: { requesterResNo: 'GR-2' } }), authed))).json()
    expect(second.success).toBe(true)
  })

  it('partner: the email module is imported lazily, never at the top of the route', () => {
    const source = readFileSync(join(process.cwd(), 'app/api/gnet/farmin/route.ts'), 'utf8')
    expect(source).toContain("import('@/lib/email')")
    expect(source).not.toMatch(/^import .* from '@\/lib\/email'/m)
  })

  it('partner: every NEW variant reaches the rpc with one account value and is answered success (invariant)', async () => {
    serveReplay()
    rpcCreated()
    const variants: Array<{ account: unknown; expected: string }> = [
      { account: { accountNumber: 'ACC-1' }, expected: 'ACC-1' },
      { account: { accountNumber: ' ACC-2 ' }, expected: 'ACC-2' },
      { account: undefined, expected: '' },
      { account: { accountNumber: '' }, expected: '' },
    ]
    let i = 0
    for (const v of variants) {
      i += 1
      const res = await POST(makeReq(
        withAccount(v.account, { transactionId: `tx-v${i}`, affiliateReservation: { requesterResNo: `GR-V${i}` } }),
        authed,
      ))
      expect((await res.json()).success).toBe(true)
      expect((mockRpc.mock.calls[i - 1][1] as { p_account_number: string }).p_account_number).toBe(v.expected)
    }
    expect(mockRpc).toHaveBeenCalledTimes(4)
  })

  it('partner: two account numbers reach the rpc as two different values', async () => {
    serveReplay()
    rpcCreated()
    await POST(makeReq(withAccount({ accountNumber: 'ACC-1' }), authed))
    await POST(makeReq(withAccount({ accountNumber: 'ACC-2' }, { transactionId: 'tx-2', affiliateReservation: { requesterResNo: 'GR-2' } }), authed))
    const values = mockRpc.mock.calls.map((c) => (c[1] as { p_account_number: string }).p_account_number)
    expect(values).toEqual(['ACC-1', 'ACC-2'])
  })

  it('partner: an unknown account is never refused, and the logs carry no account values', async () => {
    serveReplay()
    rpcCreated({ partner_created: true })
    const logs = [vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'log')]
    logs.forEach((l) => l.mockImplementation(() => {}))
    const res = await POST(makeReq(withAccount({ accountNumber: 'SECRET-ACC-5', accountName: 'Secret Name Ltd' }), authed))
    expect((await res.json()).success).toBe(true)
    await flushAfter()
    const all = logs.flatMap((l) => l.mock.calls).map((c) => JSON.stringify(c)).join('\n')
    expect(all).not.toContain('SECRET-ACC-5')
    expect(all).not.toContain('Secret Name')
    expect(all).not.toContain('Passenger')
    logs.forEach((l) => l.mockRestore())
  })
})

describe('POST /api/gnet/farmin NEW intake: no Google (RECV-02, D-15)', () => {
  it('no Google: a NEW makes no fetch and no pricing call even when fetch would reject', async () => {
    serveReplay()
    rpcCreated()
    mockFetch.mockRejectedValue(new Error('network down'))
    const body = await (await POST(makeReq(validBookingPayload, authed))).json()
    expect(body.success).toBe(true)
    expect(mockFetch).not.toHaveBeenCalled()
    expect(mockGetPricingConfig).not.toHaveBeenCalled()
  })

  it('no Google: a NEW is answered although fetch never resolves', async () => {
    serveReplay()
    rpcCreated()
    mockFetch.mockImplementation(() => new Promise(() => {}))
    const body = await (await POST(makeReq(validBookingPayload, authed))).json()
    expect(body.success).toBe(true)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('no Google: a pricing configuration failure cannot refuse a NEW', async () => {
    serveReplay()
    rpcCreated()
    mockGetPricingConfig.mockRejectedValue(new Error('pricing down'))
    const body = await (await POST(makeReq(validBookingPayload, authed))).json()
    expect(body.success).toBe(true)
    expect(mockGetPricingConfig).not.toHaveBeenCalled()
  })

  it('no Google: the reply is exactly { success, reservationId, totalAmount, transactionId } with an empty total', async () => {
    serveReplay()
    rpcCreated()
    const body = await (await POST(makeReq(validBookingPayload, authed))).json()
    expect(Object.keys(body).sort()).toEqual(['reservationId', 'success', 'totalAmount', 'transactionId'])
    expect(body.totalAmount).toBe('')
  })
})

describe('POST /api/gnet/farmin NEW content (RECV-04..07, NOTE-01, D-03)', () => {
  type SentBooking = Record<string, unknown> & {
    hours: number | null
    special_requests: string | null
    content: {
      passengers: Array<{ first_name: string | null; phone: string | null }>
      parts: Array<{ role: string; airport_iata: string | null }>
      stops: unknown[]
      notes: Array<{ scope: string; stop_position: number | null }>
      booked_minutes: number | null
    }
  }
  const sentBooking = () => (mockRpc.mock.calls[0][1] as { p_booking: SentBooking }).p_booking
  /** The fixture is an hourly SUV-XL; the seeded map knows SEDAN, so the type is swapped. */
  const fixture = (edit: (p: Record<string, any>) => void = () => {}) => // eslint-disable-line @typescript-eslint/no-explicit-any
    payloadWith((p) => { p.preferredVehicleType = 'SEDAN'; edit(p) })

  it('content: one intake call carries passengers, parts, stops, notes and the exact minutes', async () => {
    serveReplay()
    rpcCreated()
    const res = await POST(makeReq(fixture(), authed))
    expect((await res.json()).success).toBe(true)
    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(mockRpc.mock.calls[0][0]).toBe('gnet_intake_new')
    const booking = sentBooking()
    expect(booking.content.passengers).toHaveLength(3)
    const scopes = booking.content.notes.map((n) => n.scope)
    for (const scope of ['trip', 'pickup', 'dropoff', 'stop', 'driver', 'affiliate', 'other', 'name_sign']) {
      expect(scopes).toContain(scope)
    }
    expect(booking.content.parts.find((p) => p.role === 'pickup')?.airport_iata).toBe('PRG')
    expect(booking.content.parts.some((p) => p.role === 'dropoff')).toBe(true)
    expect(booking.content.stops).toHaveLength(2)
    expect(booking.content.booked_minutes).toBe(150)
    // the price rule is unchanged: hours are rounded up, the exact minutes travel inside the content
    expect(booking.hours).toBe(3)
  })

  it('content: special_requests is null for an exact and for a substituted vehicle mapping alike', async () => {
    serveReplay()
    rpcCreated()
    await POST(makeReq(fixture(), authed))
    expect(sentBooking().special_requests).toBeNull()
    mockRpc.mockClear()
    await POST(makeReq(fixture((p) => { p.preferredVehicleType = 'SUV'; p.transactionId = 'tx-content-002' }), authed))
    expect(sentBooking().special_requests).toBeNull()
  })

  it('content: the client columns carry the lead passenger and its first phone', async () => {
    serveReplay()
    rpcCreated()
    await POST(makeReq(fixture(), authed))
    expect(sentBooking()).toMatchObject({
      client_first_name: 'Anna',
      client_last_name: 'Novak',
      client_email: 'anna.novak@example.com',
      client_phone: '+420 111 111 111',
    })
  })

  it('content: a NEW without passengers keeps the storage placeholders', async () => {
    serveReplay()
    rpcCreated()
    await POST(makeReq(fixture((p) => { p.passengers = [] }), authed))
    const booking = sentBooking()
    expect(booking).toMatchObject({
      client_first_name: 'GNet',
      client_last_name: 'Partner',
      client_email: 'noreply@gnet.local',
      client_phone: 'unknown',
    })
    expect(booking.content.passengers).toEqual([])
  })

  it('content: a NEW makes no fetch call and answers with an empty total', async () => {
    serveReplay()
    rpcCreated()
    mockFetch.mockRejectedValue(new Error('network down'))
    const body = await (await POST(makeReq(fixture(), authed))).json()
    expect(mockFetch).not.toHaveBeenCalled()
    expect(mockGetPricingConfig).not.toHaveBeenCalled()
    expect(body).toEqual({ success: true, reservationId: 'PRG-20990510-AAAAAA', totalAmount: '', transactionId: 'tx-content-001' })
  })

  it('content (T-96-18): a NUL character or a lone surrogate in a passenger name is cleaned, not answered with 503', async () => {
    serveReplay()
    rpcCreated()
    const res = await POST(makeReq(fixture((p) => {
      p.passengers[0].firstName = 'An\u0000na\ud800'
      p.notes[0].message = 'Call\u0000 on arrival'
    }), authed))
    expect(res.status).toBe(200)
    expect((await res.json()).success).toBe(true)
    const sent = JSON.stringify(mockRpc.mock.calls[0][1])
    expect(sent).not.toContain('\\u0000')
    expect(sent).not.toMatch(/\\ud800/i)
    expect(sentBooking().content.passengers[0].first_name).toBe('Anna')
    expect(sentBooking().client_first_name).toBe('Anna')
  })

  it('content (D-03): 9 passengers on a business-class NEW are accepted and stored as 9', async () => {
    serveReplay()
    rpcCreated()
    const res = await POST(makeReq(fixture((p) => { p.passengerCount = '9' }), authed))
    expect((await res.json()).success).toBe(true)
    expect(sentBooking().passengers).toBe(9)
    expect(sentBooking().content.passengers).toHaveLength(3)
  })

  it('content (RECV-06): 20 stops are accepted, 21 are refused as an invalid payload', async () => {
    const stop = (i: number) => ({ address: `Stop street ${i}, Prague`, stopNumber: String(i), lat: '50.08', lon: '14.42' })
    serveReplay()
    rpcCreated()
    const ok = await (await POST(makeReq(fixture((p) => { p.locations.stops = Array.from({ length: 20 }, (_, i) => stop(i + 1)) }), authed))).json()
    expect(ok.success).toBe(true)
    expect(sentBooking().content.stops).toHaveLength(20)

    mockRpc.mockClear()
    const res = await POST(makeReq(fixture((p) => { p.locations.stops = Array.from({ length: 21 }, (_, i) => stop(i + 1)) }), authed))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: false, message: 'Invalid payload schema' })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('content (T-96-21): a stored NEW logs no passenger name, phone, address or note text', async () => {
    serveReplay()
    rpcCreated()
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')]
    await POST(makeReq(fixture(), authed))
    const all = JSON.stringify(logs.flatMap((l) => l.mock.calls))
    for (const secret of ['Anna', 'Novak', '+420', 'Na Prikope', 'Call on arrival', 'Office only remark']) expect(all).not.toContain(secret)
    logs.forEach((l) => l.mockRestore())
  })
})

// ── Phase 99, plan 99-05: the partner CANCEL is one decision of the database (gnet_apply_cancel) ─────────────────
const cancelRequest = { ...validBookingPayload, affiliateReservation: { action: 'CANCEL' } }

const CANCEL_ANSWER = {
  status: 'cancelled',
  booking_reference: 'PRG-C-1',
  previous_status: 'confirmed',
  event_id: 'ev-1',
  pickup_date: '2099-05-10',
  pickup_time: '14:30',
  assignment: { assignment_id: 'as-1', driver_id: 'd-1', assignment_status: 'accepted' },
}

const refusedAnswer = (reason: 'too_close' | 'in_progress') => ({
  status: 'refused',
  reason,
  booking_reference: 'PRG-C-1',
  booking_status: reason === 'too_close' ? 'confirmed' : 'en_route',
  event_id: 'ev-2',
  pickup_date: '2099-05-10',
  pickup_time: '14:30',
})

/** The lookup finds booking b-c-1; gnet_apply_cancel answers `apply`. Every table the route touches is recorded. */
function wireCancel(apply: () => unknown = () => ({ data: CANCEL_ANSWER, error: null })) {
  const touched: string[] = []
  mockRpc.mockImplementation(async (name: string) => {
    if (name === 'gnet_find_booking') return { data: { booking_id: 'b-c-1', booking_reference: 'PRG-C-1' }, error: null }
    if (name === 'gnet_apply_cancel') return apply()
    return { data: null, error: null }
  })
  mockSupabaseFrom.mockImplementation((table: string) => {
    touched.push(table)
    return {}
  })
  return { touched }
}

const applyCancelCalls = () => mockRpc.mock.calls.filter((c) => c[0] === 'gnet_apply_cancel')
const answerOf = async (body: unknown = cancelRequest) => {
  const res = await POST(makeReq(body, authed))
  return { status: res.status, body: await res.json() }
}
const runAfter = async () => {
  for (const cb of afterCallbacks.splice(0)) await cb()
}

describe('POST /api/gnet/farmin partner CANCEL through gnet_apply_cancel (99-05: CHG-02, D-01..D-05)', () => {
  it('an accepted cancel: one rpc with the booking id, success, and one after() notice with the parsed outcome', async () => {
    const { touched } = wireCancel()
    const { status, body } = await answerOf()
    expect(status).toBe(200)
    expect(body).toEqual({ success: true, reservationId: 'PRG-C-1', transactionId: 'tx-001' })
    expect(applyCancelCalls()).toEqual([['gnet_apply_cancel', { p_booking_id: 'b-c-1' }]])
    expect(mockRpc.mock.calls.map((c) => c[0])).toEqual(['gnet_find_booking', 'gnet_apply_cancel'])
    expect(touched).toEqual([])
    // Not in the answer's path: the notice waits for the reply.
    expect(mockNotifyPartnerCancel).not.toHaveBeenCalled()
    expect(afterCallbacks).toHaveLength(1)
    await runAfter()
    expect(mockNotifyPartnerCancel).toHaveBeenCalledTimes(1)
    expect(mockNotifyPartnerCancel).toHaveBeenCalledWith({
      bookingId: 'b-c-1',
      outcome: {
        status: 'cancelled',
        reference: 'PRG-C-1',
        previousStatus: 'confirmed',
        eventId: 'ev-1',
        pickupDate: '2099-05-10',
        pickupTime: '14:30',
        assignment: { assignmentId: 'as-1', driverId: 'd-1', assignmentStatus: 'accepted' },
      },
    })
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
    expect(mockPushGnetForTransition).not.toHaveBeenCalled()
    expect(mockAdvanceBookingStatus).not.toHaveBeenCalled()
    // A first answer sends its own notice: no catch-up next to it.
    expect(mockNotifyPending).not.toHaveBeenCalled()
  })

  for (const [reason, message] of [
    ['too_close', 'Cancellation refused: pickup is less than 1 hour away. Please contact Prestigo dispatch.'],
    ['in_progress', 'Cancellation refused: the driver is on the way or the trip is in progress. Please contact Prestigo dispatch.'],
  ] as const) {
    it(`a refused cancel (${reason}) answers success:false with the fixed sentence and schedules the office notice`, async () => {
      wireCancel(() => ({ data: refusedAnswer(reason), error: null }))
      const { status, body } = await answerOf()
      expect(status).toBe(200)
      expect(body).toEqual({ success: false, message })
      expect(afterCallbacks).toHaveLength(1)
      await runAfter()
      expect(mockNotifyPartnerCancel).toHaveBeenCalledWith({
        bookingId: 'b-c-1',
        outcome: expect.objectContaining({ status: 'refused', reason, reference: 'PRG-C-1' }),
      })
      expect(mockPushGnetForTransition).not.toHaveBeenCalled()
      expect(mockNotifyPending).not.toHaveBeenCalled()
    })
  }

  it('a replay is the same success and catches up, after the answer, what the first request never sent (CR-01)', async () => {
    wireCancel(() => ({ data: { status: 'replay', booking_reference: 'PRG-C-1' }, error: null }))
    expect(await answerOf()).toEqual({ status: 200, body: { success: true, reservationId: 'PRG-C-1', transactionId: 'tx-001' } })
    expect(mockNotifyPending).not.toHaveBeenCalled()
    expect(afterCallbacks).toHaveLength(1)
    await runAfter()
    expect(mockNotifyPending.mock.calls).toEqual([['b-c-1']])
    expect(mockNotifyPartnerCancel).not.toHaveBeenCalled()
  })

  it('a replay answers the same when after() throws, and a failing catch-up is logged by code only', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const success = { status: 200, body: { success: true, reservationId: 'PRG-C-1', transactionId: 'tx-001' } }
    wireCancel(() => ({ data: { status: 'replay', booking_reference: 'PRG-C-1' }, error: null }))
    afterShouldThrow = true
    expect(await answerOf()).toEqual(success)
    afterShouldThrow = false
    mockNotifyPending.mockRejectedValue(new Error('secret detail'))
    expect(await answerOf()).toEqual(success)
    await expect(runAfter()).resolves.toBeUndefined()
    expect(errSpy.mock.calls).toEqual([['[gnet-farmin] partner notice catch-up failed code=exception']])
    expect(warnSpy.mock.calls).toEqual([['[gnet-farmin] after() unavailable, partner notice catch-up skipped']])
    warnSpy.mockRestore()
    errSpy.mockRestore()
  })

  it('WR-05: a finished trip is refused "Reservation already finished" and schedules no notice (D-04)', async () => {
    wireCancel(() => ({ data: { status: 'finished', booking_reference: 'PRG-C-1' }, error: null }))
    expect(await answerOf()).toEqual({ status: 200, body: { success: false, message: 'Reservation already finished' } })
    expect(afterCallbacks).toHaveLength(0)
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
  })

  it('not_gnet is "No matching reservation" and schedules no notice', async () => {
    wireCancel(() => ({ data: { status: 'not_gnet' }, error: null }))
    expect(await answerOf()).toEqual({ status: 200, body: { success: false, message: 'No matching reservation' } })
    expect(afterCallbacks).toHaveLength(0)
  })

  it('no matching reservation never calls gnet_apply_cancel', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null })
    expect(await answerOf()).toEqual({ status: 200, body: { success: false, message: 'No matching reservation' } })
    expect(applyCancelCalls()).toHaveLength(0)
    expect(afterCallbacks).toHaveLength(0)
  })

  const failures: Array<[string, () => unknown, string]> = [
    ['a database error', () => ({ data: null, error: { code: 'XX000', message: 'secret detail tx-001' } }), 'XX000'],
    ['a rejected call', () => { throw new Error('secret detail tx-001') }, 'thrown'],
    ['an unknown status', () => ({ data: { status: 'weird', booking_reference: 'PRG-C-1' }, error: null }), 'bad_answer'],
    ['a partial cancelled answer', () => ({ data: { status: 'cancelled', booking_reference: 'PRG-C-1' }, error: null }), 'bad_answer'],
    ['an empty answer', () => ({ data: null, error: null }), 'bad_answer'],
  ]
  for (const [name, apply, code] of failures) {
    it(`${name} is a retryable 503, never a success, and only the code is logged`, async () => {
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      wireCancel(apply)
      expect(await answerOf()).toEqual({ status: 503, body: { success: false, message: 'Internal error (cancel)' } })
      expect(afterCallbacks).toHaveLength(0)
      expect(errSpy.mock.calls).toEqual([[`[gnet-farmin] cancel failed code=${code}`]])
      errSpy.mockRestore()
    })
  }

  it('the answer is unchanged when after() throws (no request scope)', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    wireCancel()
    afterShouldThrow = true
    expect(await answerOf()).toEqual({ status: 200, body: { success: true, reservationId: 'PRG-C-1', transactionId: 'tx-001' } })
    wireCancel(() => ({ data: refusedAnswer('too_close'), error: null }))
    expect((await answerOf()).body.success).toBe(false)
    expect(mockNotifyPartnerCancel).not.toHaveBeenCalled()
    warnSpy.mockRestore()
  })

  it('a failing notice is caught inside after() and logged by code only', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    wireCancel()
    mockNotifyPartnerCancel.mockRejectedValue(new Error('secret detail'))
    expect((await answerOf()).body.success).toBe(true)
    await expect(runAfter()).resolves.toBeUndefined()
    expect(errSpy.mock.calls).toEqual([['[gnet-farmin] partner cancel notice failed code=exception']])
    errSpy.mockRestore()
  })

  it('no log line of a CANCEL carries passenger or partner text (Pitfall 12)', async () => {
    const logs = [vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'log')]
    logs.forEach((l) => l.mockImplementation(() => {}))
    wireCancel(() => ({ data: null, error: { code: 'XX000', message: 'Passenger test@test.com +49123' } }))
    await answerOf()
    afterShouldThrow = true
    wireCancel()
    await answerOf()
    const all = JSON.stringify(logs.flatMap((l) => l.mock.calls))
    for (const secret of ['Passenger', 'test@test.com', '+49123', 'GR-001', 'Dresden']) expect(all).not.toContain(secret)
    logs.forEach((l) => l.mockRestore())
  })

  it('source: the CANCEL branch writes nothing itself and the route imports no push or calendar module', () => {
    const source = readFileSync(join(process.cwd(), 'app/api/gnet/farmin/route.ts'), 'utf8')
    const start = source.indexOf("if (action === 'CANCEL')")
    const end = source.indexOf('// 5c.', start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const branch = source.slice(start, end)
    expect(branch).toContain("rpc('gnet_apply_cancel'")
    expect(branch).toContain('parseCancelAnswer(')
    expect(branch).not.toContain('.from(')
    expect(branch).not.toContain('update(')
    expect(source).not.toContain('@/lib/gnet-push\'')
    expect(source).not.toContain('@/lib/google-calendar')
    expect(source).not.toContain('gnet_mark_partner_cancel')
    // The notice module is loaded only inside after().
    expect(source).not.toMatch(/^import[^\n]*gnet-partner-notify/m)
    expect(source).toContain("await import('@/lib/gnet-partner-notify')")
    expect(source).not.toMatch(/^import[^\n]*gnet-partner-notice-catchup/m)
    expect(source).toContain("await import('@/lib/gnet-partner-notice-catchup')")
  })
})

describe('POST /api/gnet/farmin certification checks', () => {
  it('past pickup time → 200 { success:false } and nothing is stored', async () => {
    serveReplay()
    const res = await POST(makeReq({
      ...validBookingPayload,
      locations: {
        ...validBookingPayload.locations,
        pickup: { ...validBookingPayload.locations.pickup, time: '2020-01-01T10:00:00' },
      },
    }, authed))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.message).toBe('Pickup time is in the past')
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('CANCEL for an unknown transaction → success:false with a reason', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null })
    const res = await POST(makeReq({ ...validBookingPayload, affiliateReservation: { action: 'CANCEL' } }, authed))
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.message).toBe('No matching reservation')
  })

  it('partner notes, account, flight and luggage reach the rpc as the booking notes', async () => {
    serveReplay()
    rpcCreated()
    const res = await POST(makeReq({
      ...validBookingPayload,
      luggageCount: '3',
      specialInstructions: 'Child seat',
      namesignInstructions: 'Mr Test',
      account: { accountName: 'gnettest', accountNumber: 'ACC-7' },
      locations: {
        pickup:  { ...validBookingPayload.locations.pickup, specialInstructions: 'Meet at arrivals', flightInfo: { airlineCode: 'LH', flightNumber: '1392' } },
        dropOff: { ...validBookingPayload.locations.dropOff, specialInstructions: 'Ring the bell' },
      },
    }, authed))
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body).not.toHaveProperty('message')
    const booking = (mockRpc.mock.calls[0][1] as { p_booking: Record<string, unknown> }).p_booking
    expect(booking.luggage).toBe(3)
    expect(booking.flight_number).toBe('LH1392')
    // Phase 96: no combined text; every note travels in content.notes under its own scope (NOTE-01).
    expect(booking.special_requests).toBeNull()
    const content = booking.content as { notes: Array<{ scope: string; body: string; visible_to_driver: boolean }> }
    const byScope = Object.fromEntries(content.notes.map((n) => [n.scope, n.body]))
    expect(byScope).toEqual({
      trip: 'Child seat',
      pickup: 'Meet at arrivals',
      dropoff: 'Ring the bell',
      name_sign: 'Mr Test',
    })
    // The billing account is office data and appears in no note body (D-09).
    expect(JSON.stringify(content)).not.toContain('ACC-7')
    expect(JSON.stringify(content)).not.toContain('gnettest')
  })
})

describe('POST /api/gnet/farmin certification scenarios', () => {
  it('hourly hire with a substituted vehicle, a stop and partner notes', async () => {
    serveReplay()
    rpcCreated({ booking_reference: 'PRG-HOURLY-1' })
    const res = await POST(makeReq({
      ...validBookingPayload,
      preferredVehicleType: 'VAN_MINI',
      runType: 'Hourly',
      totalTripDuration: '180',
      notes: [{ context: 'DRIVER', message: 'Call on arrival' }],
      locations: {
        pickup:  validBookingPayload.locations.pickup,
        dropOff: { address: 'Prague, Czechia', locationType: 'address' },
        stops:   [{ address: 'Old Town Square', stopNumber: '1', specialInstructions: 'Wait 10 min' }],
      },
    }, authed))
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.reservationId).toBe('PRG-HOURLY-1')
    // Priced by time after the reply: no route lookup in the answer.
    expect(mockFetch).not.toHaveBeenCalled()
    const args = mockRpc.mock.calls[0][1] as { p_booking: Record<string, unknown>; p_mapped_class: string }
    expect(args.p_booking.trip_type).toBe('hourly')
    expect(args.p_booking.hours).toBe(3)
    expect(args.p_mapped_class).toBe('business_van')
    expect(args.p_booking).not.toHaveProperty('distance_km')
    expect(args.p_booking.special_requests).toBeNull()
    const content = args.p_booking.content as {
      stops: Array<{ address: string | null }>
      notes: Array<{ scope: string; stop_position: number | null; body: string; visible_to_driver: boolean }>
      booked_minutes: number | null
    }
    expect(content.stops).toHaveLength(1)
    expect(content.stops[0].address).toBe('Old Town Square')
    expect(content.notes).toContainEqual(expect.objectContaining({ scope: 'stop', stop_position: 1, body: 'Wait 10 min' }))
    expect(content.notes).toContainEqual(expect.objectContaining({ scope: 'driver', body: 'Call on arrival', visible_to_driver: true }))
    expect(content.booked_minutes).toBe(180)
  })
})

// ── Plan 95-13: QUOTE under a fixed time budget (D-17, T-95-41) ──────────────────────────────────────────────
describe('POST /api/gnet/farmin quote budget (RECV-02, D-17)', () => {
  afterEach(() => { vi.restoreAllMocks() })

  /** AbortSignal.timeout replaced by a signal the test fires itself; records the budget it was asked for. */
  function controlTimeout() {
    const controller = new AbortController()
    const budgets: number[] = []
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
      budgets.push(ms)
      return controller.signal
    })
    return { controller, budgets }
  }

  /** A fetch that never answers on its own but honours the abort signal, like the real one. */
  function hangingFetch() {
    mockFetch.mockImplementation((_url: string, init?: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      }),
    )
  }

  it('quote budget: a Google call that never answers ends in "Price not available right now" and does not hang', async () => {
    const { controller, budgets } = controlTimeout()
    hangingFetch()
    const pending = POST(makeReq(validQuotePayload, authed))
    // Give the route time to reach Google, then let the budget run out.
    await new Promise((r) => setTimeout(r, 50))
    controller.abort()
    const outcome = await Promise.race([pending, new Promise<'hang'>((r) => setTimeout(() => r('hang'), 1500))])
    expect(outcome).not.toBe('hang')
    const res = outcome as Response
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: false, message: 'Price not available right now' })
    expect(budgets).toHaveLength(1)
  })

  it('quote budget: the wait is 2200 ms minus the time already spent, never more than 2200 ms', async () => {
    const { budgets } = controlTimeout()
    stubGoogleDistance(150)
    await POST(makeReq(validQuotePayload, authed))
    expect(budgets).toHaveLength(1)
    expect(budgets[0]).toBeGreaterThan(400)
    expect(budgets[0]).toBeLessThanOrEqual(2200)
  })

  it('quote budget: with less than 400 ms of the window left Google is not asked and the refusal is immediate (WR-02)', async () => {
    const { budgets } = controlTimeout()
    stubGoogleDistance(150)
    const realNow = Date.now()
    let calls = 0
    vi.spyOn(Date, 'now').mockImplementation(() => (calls++ === 0 ? realNow : realNow + 1900))
    const res = await POST(makeReq(validQuotePayload, authed))
    expect(await res.json()).toEqual({ success: false, message: 'Price not available right now' })
    expect(budgets).toEqual([])
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('quote budget: a request that has overrun the whole window is refused at once, never given extra time (WR-02)', async () => {
    const { budgets } = controlTimeout()
    stubGoogleDistance(150)
    const realNow = Date.now()
    let calls = 0
    vi.spyOn(Date, 'now').mockImplementation(() => (calls++ === 0 ? realNow : realNow + 2700))
    const res = await POST(makeReq(validQuotePayload, authed))
    expect(await res.json()).toEqual({ success: false, message: 'Price not available right now' })
    expect(budgets).toEqual([])
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('quote budget: exactly 400 ms left is still enough to ask Google', async () => {
    const { budgets } = controlTimeout()
    stubGoogleDistance(150)
    const realNow = Date.now()
    let calls = 0
    vi.spyOn(Date, 'now').mockImplementation(() => (calls++ === 0 ? realNow : realNow + 1800))
    await POST(makeReq(validQuotePayload, authed))
    expect(budgets).toEqual([400])
  })

  it('quote budget: a Google error status is the same honest refusal, never a zero or empty price', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500, text: async () => 'boom' } as unknown as Response)
    const body = await (await POST(makeReq(validQuotePayload, authed))).json()
    expect(body).toEqual({ success: false, message: 'Price not available right now' })
    expect(body.totalAmount).toBeUndefined()
  })

  it('quote budget: a Google answer without a distance is refused, not priced as zero', async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ routes: [{}] }) } as unknown as Response)
    const body = await (await POST(makeReq(validQuotePayload, authed))).json()
    expect(body).toEqual({ success: false, message: 'Price not available right now' })
  })

  it('quote budget: a pricing config failure keeps its own refusal', async () => {
    mockGetPricingConfig.mockRejectedValue(new Error('pricing down'))
    const body = await (await POST(makeReq(validQuotePayload, authed))).json()
    expect(body).toEqual({ success: false, message: 'Pricing config unavailable' })
  })

  it('quote budget: an upper-case AIRPORT pickup carries the airport fee exactly like "airport"', async () => {
    stubGoogleDistance(150)
    const upper = {
      ...validQuotePayload,
      locations: {
        ...validQuotePayload.locations,
        pickup: { ...validQuotePayload.locations.pickup, locationType: 'AIRPORT' },
      },
    }
    const body = await (await POST(makeReq(upper, authed))).json()
    // 233 base + 40 airport fee
    expect(body.totalAmount).toBe('273.00')
  })

  it('quote budget: an upper-case AIRPORT drop-off carries the airport fee too', async () => {
    stubGoogleDistance(150)
    const payload = {
      ...validQuotePayload,
      locations: {
        pickup: { address: 'Hotel Imperial, Prague', lat: '50.0880', lon: '14.4300', time: '2099-05-10T14:30:00' },
        dropOff: { address: 'PRG', locationType: 'AIRPORT' },
      },
    }
    const body = await (await POST(makeReq(payload, authed))).json()
    expect(body.totalAmount).toBe('273.00')
  })

  it('quote budget: an hourly QUOTE needs no Google call and answers with a real hourly price', async () => {
    mockFetch.mockImplementation(() => { throw new Error('Google must not be called for an hourly QUOTE') })
    const hourly = {
      ...validQuotePayload,
      runType: 'HOURLY',
      totalTripDuration: 180,
      locations: {
        pickup: { ...validQuotePayload.locations.pickup, locationType: 'address', address: 'Hotel Imperial, Prague' },
        dropOff: { address: 'Hotel Imperial, Prague' },
      },
    }
    const body = await (await POST(makeReq(hourly, authed))).json()
    expect(mockFetch).not.toHaveBeenCalled()
    expect(body.success).toBe(true)
    expect(Number(body.totalAmount)).toBeGreaterThan(0)
    expect(body.totalAmount).toMatch(/^\d+\.\d{2}$/)
  })

  it('quote budget: the route defines no Google helper of its own and uses the shared bounded client', () => {
    const source = readFileSync(join(process.cwd(), 'app/api/gnet/farmin/route.ts'), 'utf8')
    expect(source).toContain('Price not available right now')
    expect(source).toContain('AbortSignal.timeout(')
    expect(source).toContain("from '@/lib/gnet-geo'")
  })
})

// ── Plan 95-13 + Plan 96-22: UPDATE without Google, one transactional call (WR-06), CANCEL through the intake lock ─────
type UpdateWorld = {
  gnetRow?: { booking_id: string } | null
  /** Answers of successive gnet_bookings lookups; overrides gnetRow. 'error' is a failed read. */
  lookups?: Array<{ booking_id: string } | null | 'error'>
  /** The gnet_apply_update call: the normal answer, 'closed', a database 'error', a rejected call or an unknown answer. */
  apply?: 'updated' | 'closed' | 'error' | 'throw' | 'bad_answer'
  /** A whole answer of gnet_apply_update, instead of the normal one (unchanged, refused, a price job of its own). */
  answer?: Record<string, unknown>
  /** Status the function reports for the updated booking (default 'pending'). */
  bookingStatus?: string
  /** Answer of gnet_intake_new when an UPDATE falls through to the intake. */
  intake?: { data: unknown; error: unknown }
}

const PICKUP_CHANGE = { field: 'pickup_time', old: '14:00', new: '14:30', driver_visible: true }

/** Price keys as the database answers them (migration 117): the job it queued, or the one still open. */
const UPD_UUID = '3b0f2c1e-5d3a-4e8b-9c7d-1a2b3c4d5e6f'
const NEW_KEY = `gnet.price:${UPD_UUID}`
const REPRICE_KEY = `gnet.price:${UPD_UUID}:u1766361600`
const REFERENCE_KEY = `gnet.price:${UPD_UUID}:c1766361600`

/** The 'updated' answer of gnet_apply_update (migration 117), every key present. */
function updatedAnswer(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    status: 'updated',
    booking_reference: 'PRG-UPD-1',
    booking_status: 'pending',
    event_id: 'ev-u-1',
    changes: [PICKUP_CHANGE],
    assignment: null,
    driver_notice: false,
    release: null,
    price_job: 'reprice',
    price_key: REPRICE_KEY,
    price_check: false,
    pickup_moved_inside_hour: false,
    ...over,
  }
}

const refusedUpdate = (reason: 'too_close' | 'in_progress') => ({
  status: 'refused',
  reason,
  booking_reference: 'PRG-UPD-1',
  booking_status: 'assigned',
  event_id: 'ev-u-2',
  changes: [PICKUP_CHANGE],
})

/** Doubles for an UPDATE: stored gnet row lookup, the gnet_apply_update call, the vehicle map. `bookings` is not served. */
function serveUpdate(world: UpdateWorld = {}) {
  const row = world.gnetRow === undefined ? { booking_id: 'b-upd-1' } : world.gnetRow
  const applyCalls: Array<Record<string, unknown>> = []
  const gnetUpdates: Array<Record<string, unknown>> = []
  const tables: string[] = []
  const order: string[] = []
  const selects: string[] = []
  mockEnqueueOutbox.mockImplementation(async () => { order.push('enqueue'); return true })
  mockDispatchAfterResponse.mockImplementation(() => { order.push('dispatch') })
  mockRpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
    if (fn === 'gnet_intake_new') {
      order.push('intake')
      return world.intake ?? { data: { status: 'created', booking_id: 'b1', booking_reference: 'PRG-20990510-AAAAAA', partner_id: 'p1', partner_created: false }, error: null }
    }
    if (fn !== 'gnet_apply_update') return { data: null, error: null }
    order.push('apply')
    applyCalls.push(args)
    if (world.apply === 'throw') throw new Error('connection reset')
    if (world.apply === 'error') return { data: null, error: { code: 'XX000', message: 'boom with a passenger name' } }
    if (world.apply === 'closed') return { data: { status: 'closed' }, error: null }
    if (world.apply === 'bad_answer') return { data: { status: 'something-else' }, error: null }
    if (world.answer) return { data: world.answer, error: null }
    return { data: updatedAnswer({ booking_status: world.bookingStatus ?? 'pending' }), error: null }
  })
  let lookupNo = 0
  mockSupabaseFrom.mockImplementation((table: string) => {
    tables.push(table)
    if (table === 'gnet_bookings') {
      const lookup = async () => {
        const answer = world.lookups ? world.lookups[Math.min(lookupNo++, world.lookups.length - 1)] : row
        if (answer === 'error') return { data: null, error: { code: 'XX000' } }
        return { data: answer, error: null }
      }
      return {
        select: (columns: string) => {
          selects.push(columns)
          return { eq: () => ({ single: lookup, maybeSingle: lookup }) }
        },
        update: (payload: Record<string, unknown>) => {
          gnetUpdates.push(payload)
          order.push('mark')
          return { eq: async () => ({ error: null }) }
        },
      }
    }
    if (table === 'gnet_vehicle_types') {
      return {
        select: () => ({
          eq: (_c: string, value: string) => ({
            maybeSingle: async () => ({ data: SEED_TYPES.find((t) => t.gnet_type === value) ?? null, error: null }),
          }),
        }),
      }
    }
    return {}
  })
  const apply = () => applyCalls[0] as {
    p_booking_id: string
    p_booking: Record<string, unknown>
    p_content: { passengers: unknown[]; stops: unknown[]; booked_minutes: number | null }
    p_snapshot: Record<string, unknown>
    p_needs_price: boolean
  }
  return { applyCalls, apply, gnetUpdates, tables, order, selects }
}

const updatePayload = {
  ...validBookingPayload,
  transactionId: 'tx-upd-1',
  affiliateReservation: { ...validBookingPayload.affiliateReservation, action: 'UPDATE' },
  luggageCount: '3',
  specialInstructions: 'Please wait at arrivals',
}

describe('POST /api/gnet/farmin update (RECV-02, D-15, WR-06)', () => {
  it('update (WR-06): one call to gnet_apply_update carries the flat columns, the content, the snapshot and the price flag', async () => {
    const world = serveUpdate()
    mockFetch.mockImplementation(() => { throw new Error('Google must not be called for an UPDATE') })
    mockGetPricingConfig.mockRejectedValue(new Error('pricing must not be read for an UPDATE'))
    const res = await POST(makeReq({ ...updatePayload, preferredVehicleType: 'SEDAN_LUX' }, authed))
    expect(res.status).toBe(200)
    expect(mockFetch).not.toHaveBeenCalled()
    expect(mockGetPricingConfig).not.toHaveBeenCalled()

    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(mockRpc.mock.calls[0][0]).toBe('gnet_apply_update')
    expect(Object.keys(world.apply()).sort()).toEqual(['p_booking', 'p_booking_id', 'p_content', 'p_needs_price', 'p_snapshot'])
    expect(world.apply().p_booking_id).toBe('b-upd-1')
    expect(world.apply().p_booking).toMatchObject({
      pickup_date: '2099-05-10',
      pickup_time: '14:30',
      vehicle_class: 'first_class',
      trip_type: 'transfer',
      hours: null,
      luggage: 3,
      flight_number: null,
      passengers: 1,
      client_first_name: 'Test',
      client_last_name: 'Passenger',
      client_email: 'test@test.com',
      client_phone: '+49123',
    })
    expect(world.apply().p_booking).toHaveProperty('origin_address')
    expect(world.apply().p_booking).toHaveProperty('destination_address')
    expect(world.apply().p_booking).not.toHaveProperty('special_requests')
    for (const key of ['amount_eur', 'amount_czk', 'distance_km']) expect(world.apply().p_booking).not.toHaveProperty(key)
    expect(world.apply().p_snapshot).toMatchObject({
      requested_vehicle_type: 'SEDAN_LUX',
      mapped_vehicle_class: 'first_class',
      mapping_exact: true,
      pickup_tz_source: 'airport',
    })
    expect(typeof world.apply().p_snapshot.pickup_tz).toBe('string')
    expect(world.apply().p_snapshot.raw_payload).toMatchObject({ transactionId: 'tx-upd-1' })
    expect(world.apply().p_needs_price).toBe(true)
  })

  it('update (WR-06): the route writes nothing to bookings and no snapshot to gnet_bookings itself', async () => {
    const world = serveUpdate()
    const body = await (await POST(makeReq(updatePayload, authed))).json()
    expect(body.success).toBe(true)
    expect(world.tables).not.toContain('bookings')
    expect(world.gnetUpdates).toEqual([])
  })

  it('update (CR-01): the answer is HTTP 200 with the stored reference, no amount, and the route publishes the key the database returned', async () => {
    const world = serveUpdate()
    const res = await POST(makeReq(updatePayload, authed))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, reservationId: 'PRG-UPD-1', totalAmount: '', transactionId: 'tx-upd-1' })
    expect(world.order).toEqual(['apply', 'dispatch'])
    expect(mockEnqueueOutbox).not.toHaveBeenCalled()
    expect(mockDispatchAfterResponse).toHaveBeenCalledTimes(1)
    expect(mockDispatchAfterResponse).toHaveBeenCalledWith(REPRICE_KEY)
  })

  it('update (WR-06, T-96-68): a database error from the call is HTTP 503, queues nothing, and the log holds the code only (T-96-69)', async () => {
    const world = serveUpdate({ apply: 'error' })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(makeReq(updatePayload, authed))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ success: false, message: 'Internal error (update)' })
    expect(world.applyCalls).toHaveLength(1)
    expect(mockEnqueueOutbox).not.toHaveBeenCalled()
    expect(mockDispatchAfterResponse).not.toHaveBeenCalled()
    const logged = JSON.stringify(errors.mock.calls)
    expect(logged).toContain('update failed code=XX000')
    expect(logged).not.toContain('passenger name')
    errors.mockRestore()
  })

  it('update (WR-06, T-96-68): a rejected call is the same 503 and nothing is queued', async () => {
    serveUpdate({ apply: 'throw' })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(makeReq(updatePayload, authed))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ success: false, message: 'Internal error (update)' })
    expect(JSON.stringify(errors.mock.calls)).toContain('update failed code=thrown')
    expect(mockEnqueueOutbox).not.toHaveBeenCalled()
    expect(mockDispatchAfterResponse).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('update (WR-06): an answer with an unknown status is the same 503, never a success', async () => {
    serveUpdate({ apply: 'bad_answer' })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(makeReq(updatePayload, authed))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ success: false, message: 'Internal error (update)' })
    expect(JSON.stringify(errors.mock.calls)).toContain('update failed code=bad_answer')
    expect(mockEnqueueOutbox).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('update: a closed answer (cancelled, finished, missing) is a business failure and queues nothing', async () => {
    const world = serveUpdate({ apply: 'closed' })
    const res = await POST(makeReq(updatePayload, authed))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: false, message: 'Reservation is cancelled or already finished' })
    expect(world.applyCalls).toHaveLength(1)
    expect(world.gnetUpdates).toEqual([])
    expect(mockEnqueueOutbox).not.toHaveBeenCalled()
    expect(mockDispatchAfterResponse).not.toHaveBeenCalled()
  })

  it('update (IN-04): the route does not decide about the price: the fifth argument is true and the lookup reads booking_id only', async () => {
    const world = serveUpdate({ answer: updatedAnswer({ price_job: null, price_key: null }) })
    const body = await (await POST(makeReq(updatePayload, authed))).json()
    expect(body.success).toBe(true)
    expect(world.apply().p_needs_price).toBe(true)
    expect(world.selects).toEqual(['booking_id'])
    expect(world.apply().p_booking).not.toHaveProperty('amount_eur')
    expect(world.apply().p_snapshot).not.toHaveProperty('price_calc_state')
    expect(world.gnetUpdates).toEqual([])
    expect(mockDispatchAfterResponse).not.toHaveBeenCalled()
  })

  it('update: a substituted type is recorded as such (mapping_exact false)', async () => {
    const world = serveUpdate()
    await POST(makeReq({ ...updatePayload, preferredVehicleType: 'SUV' }, authed))
    expect(world.apply().p_snapshot).toMatchObject({
      requested_vehicle_type: 'SUV',
      mapped_vehicle_class: 'business_van',
      mapping_exact: false,
    })
    expect(world.apply().p_booking).toMatchObject({ vehicle_class: 'business_van' })
  })

  it('update (CR-01, IN-02): the route never enqueues for an UPDATE and never writes the price state', async () => {
    for (const answer of [
      updatedAnswer(),
      updatedAnswer({ price_job: 'reference', price_key: REFERENCE_KEY, price_check: true }),
      updatedAnswer({ price_job: null, price_key: null }),
      { status: 'unchanged', booking_reference: 'PRG-UPD-1', booking_status: 'pending', price_key: NEW_KEY },
    ]) {
      mockRpc.mockReset()
      mockEnqueueOutbox.mockClear()
      const world = serveUpdate({ answer })
      const body = await (await POST(makeReq(updatePayload, authed))).json()
      expect(body.success).toBe(true)
      expect(mockEnqueueOutbox).not.toHaveBeenCalled()
      expect(world.gnetUpdates).toEqual([])
    }
  })

  it('update: a confirmed booking publishes whatever key the database queued (the database decides about the price)', async () => {
    serveUpdate({ answer: updatedAnswer({ booking_status: 'confirmed', price_job: 'reference', price_key: REFERENCE_KEY }) })
    const body = await (await POST(makeReq(updatePayload, authed))).json()
    expect(body.success).toBe(true)
    expect(mockDispatchAfterResponse.mock.calls).toEqual([[REFERENCE_KEY]])
  })

  it('update (CR-01): a failed lookup of the stored booking is refused, never taken as "no booking"', async () => {
    const world = serveUpdate({ lookups: ['error'] })
    const res = await POST(makeReq(updatePayload, authed))
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body).toEqual({ success: false, message: 'Internal error (update)' })
    expect(mockRpc).not.toHaveBeenCalled()
    expect(world.applyCalls).toHaveLength(0)
  })

  it('update (CR-01): an UPDATE that meets its own NEW under the intake lock is applied through gnet_apply_update, not just answered', async () => {
    const world = serveUpdate({
      lookups: [null, { booking_id: 'b-upd-1' }],
      intake: { data: { status: 'duplicate', booking_id: 'b-upd-1', booking_reference: 'PRG-UPD-1' }, error: null },
    })
    const body = await (await POST(makeReq(updatePayload, authed))).json()
    expect(body).toEqual({ success: true, reservationId: 'PRG-UPD-1', totalAmount: '', transactionId: 'tx-upd-1' })
    expect(world.order).toEqual(['intake', 'apply', 'dispatch'])
    expect(world.apply().p_booking).toMatchObject({ pickup_date: '2099-05-10', pickup_time: '14:30', luggage: 3 })
    expect(world.apply().p_snapshot).toHaveProperty('raw_payload')
    expect(mockDispatchAfterResponse).toHaveBeenCalledWith(REPRICE_KEY)
    await runAfter()
    expect(mockNotifyPartnerUpdate).toHaveBeenCalledTimes(1)
  })

  it('update (CR-01): a duplicate whose stored row cannot be read is refused, never answered success', async () => {
    const world = serveUpdate({
      lookups: [null, 'error'],
      intake: { data: { status: 'duplicate', booking_id: 'b-upd-1', booking_reference: 'PRG-UPD-1' }, error: null },
    })
    const body = await (await POST(makeReq(updatePayload, authed))).json()
    expect(body).toEqual({ success: false, message: 'Internal error (update)' })
    expect(world.applyCalls).toHaveLength(0)
  })

  it('new: a duplicate answer for a NEW is still the plain replay success', async () => {
    serveUpdate({ gnetRow: null })
    mockRpc.mockResolvedValue({
      data: { status: 'duplicate', booking_id: 'b-new-1', booking_reference: 'PRG-NEW-1' },
      error: null,
    })
    const body = await (await POST(makeReq({ ...validBookingPayload, transactionId: 'tx-dup-new' }, authed))).json()
    expect(body).toEqual({ success: true, reservationId: 'PRG-NEW-1', totalAmount: '', transactionId: 'tx-dup-new' })
  })

  it('update: no stored booking falls through to the NEW intake, still without Google', async () => {
    const world = serveUpdate({ gnetRow: null })
    mockFetch.mockImplementation(() => { throw new Error('Google must not be called') })
    const body = await (await POST(makeReq(updatePayload, authed))).json()
    expect(body.success).toBe(true)
    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(mockRpc.mock.calls[0][0]).toBe('gnet_intake_new')
    expect(world.applyCalls).toHaveLength(0)
    expect(mockFetch).not.toHaveBeenCalled()
    await runAfter()
    expect(mockNotifyPartnerUpdate).not.toHaveBeenCalled()
  })

  it('update content: p_content is the mapped content (passengers, stops, booked minutes) and equals what a NEW stores', async () => {
    const newPayload = { ...reservationPayload(), preferredVehicleType: 'SEDAN' }
    rpcCreated()
    await POST(makeReq(newPayload, authed))
    const stored = (mockRpc.mock.calls[0][1] as { p_booking: { content: unknown } }).p_booking.content

    mockRpc.mockReset()
    const world = serveUpdate()
    const body = await (await POST(makeReq({ ...newPayload, affiliateReservation: { action: 'UPDATE' } }, authed))).json()
    expect(body.success).toBe(true)
    expect(world.apply().p_booking_id).toBe('b-upd-1')
    expect(world.apply().p_content.passengers).toHaveLength(3)
    expect(world.apply().p_content.stops).toHaveLength(2)
    expect(world.apply().p_content.booked_minutes).toBe(150)
    expect(world.apply().p_content).toEqual(stored)
  })

  it('update content: the flat object has no special_requests and carries the lead passenger columns (phone = first phone)', async () => {
    const world = serveUpdate()
    await POST(makeReq({ ...reservationPayload(), preferredVehicleType: 'SEDAN', affiliateReservation: { action: 'UPDATE' } }, authed))
    expect(world.apply().p_booking).not.toHaveProperty('special_requests')
    expect(world.apply().p_booking).toMatchObject({
      client_first_name: 'Anna',
      client_last_name: 'Novak',
      client_email: 'anna.novak@example.com',
      client_phone: '+420 111 111 111',
    })
  })

  it('update content (D-08, D-10): the route adds no note visibility of its own to the call', async () => {
    const world = serveUpdate()
    await POST(makeReq(updatePayload, authed))
    // The notes follow the text inside the function (migration 110 through gnet_write_content with partner-update semantics).
    expect(JSON.stringify(world.apply().p_booking)).not.toContain('visible_to_driver')
    expect(Object.keys(world.apply())).not.toContain('p_partner_update')
    expect(world.applyCalls).toHaveLength(1)
  })

  it('update content: the route no longer builds a combined notes text', () => {
    const source = readFileSync(join(process.cwd(), 'app/api/gnet/farmin/route.ts'), 'utf8')
    expect(source).not.toContain('buildNotes')
    expect(source).not.toContain('NOTES_MAX')
    expect(source).toContain("rpc('gnet_apply_update'")
    expect(source).not.toContain("rpc('gnet_write_content'")
  })

  it('update (WR-06): applyUpdate holds the one rpc call and none of the four separate UPDATE writes', () => {
    const source = readFileSync(join(process.cwd(), 'app/api/gnet/farmin/route.ts'), 'utf8')
    const start = source.indexOf('const applyUpdate = async')
    const end = source.indexOf('if (isUpdate) {', start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const fn = source.slice(start, end)
    expect(fn).toContain("rpc('gnet_apply_update'")
    expect(fn).not.toContain("from('bookings')")
    // No table write at all: the price job and the price state belong to the database (CR-01, IN-02).
    expect(fn.match(/\.update\(/g)).toBeNull()
    expect(fn.match(/\.from\('/g)).toBeNull()
    expect(source).not.toContain('price_calc_state')
  })

  it('update: the route holds no Google or pricing code for UPDATE and no own Google helper', () => {
    const source = readFileSync(join(process.cwd(), 'app/api/gnet/farmin/route.ts'), 'utf8')
    expect(source).not.toMatch(/routes\.googleapis\.com|function googleRoutesDistanceKm|PRG_LAT/)
    expect(source).not.toContain('priceTrip')
    expect(source).toContain('gnetPriceKey(')
  })
})

describe('POST /api/gnet/farmin partner UPDATE answered from gnet_apply_update (99-09: CHG-01, D-06, D-18)', () => {
  const answerUpdate = async () => {
    const res = await POST(makeReq(updatePayload, authed))
    return { status: res.status, body: await res.json() }
  }
  const success = { success: true, reservationId: 'PRG-UPD-1', totalAmount: '', transactionId: 'tx-upd-1' }

  it("price_job 'reference' publishes the c-tagged key the database returned", async () => {
    const world = serveUpdate({ answer: updatedAnswer({ price_job: 'reference', price_key: REFERENCE_KEY, price_check: true }) })
    expect(await answerUpdate()).toEqual({ status: 200, body: success })
    expect(mockDispatchAfterResponse.mock.calls).toEqual([[REFERENCE_KEY]])
    expect(mockEnqueueOutbox).not.toHaveBeenCalled()
    expect(world.gnetUpdates).toEqual([])
  })

  it('price_job null publishes nothing: the database holds the lock (D-18)', async () => {
    const world = serveUpdate({ answer: updatedAnswer({ price_job: null, price_key: null }) })
    expect(await answerUpdate()).toEqual({ status: 200, body: success })
    expect(mockDispatchAfterResponse).not.toHaveBeenCalled()
    expect(world.gnetUpdates).toEqual([])
  })

  it.each([
    ['the job of the NEW', NEW_KEY],
    ['a re-price job', REPRICE_KEY],
    ['a reference job', REFERENCE_KEY],
  ])('unchanged publishes the open price key (%s), with the same success and no new notice (CR-01)', async (_label, key) => {
    serveUpdate({ answer: { status: 'unchanged', booking_reference: 'PRG-UPD-1', booking_status: 'confirmed', price_key: key } })
    expect(await answerUpdate()).toEqual({ status: 200, body: success })
    expect(mockDispatchAfterResponse.mock.calls).toEqual([[key]])
    expect(mockEnqueueOutbox).not.toHaveBeenCalled()
    await runAfter()
    expect(mockNotifyPartnerUpdate).not.toHaveBeenCalled()
  })

  it('unchanged with no open job publishes nothing', async () => {
    serveUpdate({ answer: { status: 'unchanged', booking_reference: 'PRG-UPD-1', booking_status: 'confirmed', price_key: null } })
    expect(await answerUpdate()).toEqual({ status: 200, body: success })
    expect(mockDispatchAfterResponse).not.toHaveBeenCalled()
  })

  it('unchanged catches up, after the answer, the notices a lost answer never sent (CR-01)', async () => {
    serveUpdate({ answer: { status: 'unchanged', booking_reference: 'PRG-UPD-1', booking_status: 'confirmed', price_key: null } })
    expect(await answerUpdate()).toEqual({ status: 200, body: success })
    expect(mockNotifyPending).not.toHaveBeenCalled()
    expect(afterCallbacks).toHaveLength(1)
    await runAfter()
    expect(mockNotifyPending.mock.calls).toEqual([['b-upd-1']])
    expect(mockNotifyPartnerUpdate).not.toHaveBeenCalled()
  })

  for (const [reason, message] of [
    ['too_close', 'Change refused: pickup is less than 1 hour away. Please contact Prestigo dispatch.'],
    ['in_progress', 'Change refused: the driver is on the way or the trip is in progress. Please contact Prestigo dispatch.'],
  ] as const) {
    it(`refused (${reason}): success:false with the fixed sentence, no job, one office notice after the answer`, async () => {
      serveUpdate({ answer: refusedUpdate(reason) })
      expect(await answerUpdate()).toEqual({ status: 200, body: { success: false, message } })
      expect(mockEnqueueOutbox).not.toHaveBeenCalled()
      expect(mockNotifyPartnerUpdate).not.toHaveBeenCalled()
      expect(afterCallbacks).toHaveLength(1)
      await runAfter()
      expect(mockNotifyPartnerUpdate).toHaveBeenCalledTimes(1)
      expect(mockNotifyPartnerUpdate).toHaveBeenCalledWith({
        bookingId: 'b-upd-1',
        outcome: expect.objectContaining({ status: 'refused', reason, reference: 'PRG-UPD-1', eventId: 'ev-u-2' }),
      })
      expect(mockNotifyPending).not.toHaveBeenCalled()
    })
  }

  it('closed schedules no notice', async () => {
    serveUpdate({ apply: 'closed' })
    expect((await answerUpdate()).body.success).toBe(false)
    expect(afterCallbacks).toHaveLength(0)
  })

  it("an 'updated' answer without the version 2 keys is a retryable 503, never a success", async () => {
    serveUpdate({ answer: { status: 'updated', booking_reference: 'PRG-UPD-1', booking_status: 'pending' } })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await answerUpdate()).toEqual({ status: 503, body: { success: false, message: 'Internal error (update)' } })
    expect(errors.mock.calls).toEqual([['[gnet-farmin] update failed code=bad_answer']])
    expect(mockEnqueueOutbox).not.toHaveBeenCalled()
    expect(afterCallbacks).toHaveLength(0)
    errors.mockRestore()
  })

  it('updated: one after() notice with the booking id and the parsed outcome, nothing before the answer', async () => {
    serveUpdate({
      answer: updatedAnswer({
        booking_status: 'assigned',
        assignment: { assignment_id: 'as-1', driver_id: 'd-1', assignment_status: 'accepted' },
        driver_notice: true,
      }),
    })
    expect(await answerUpdate()).toEqual({ status: 200, body: success })
    expect(mockNotifyPartnerUpdate).not.toHaveBeenCalled()
    expect(afterCallbacks).toHaveLength(1)
    await runAfter()
    expect(mockNotifyPartnerUpdate).toHaveBeenCalledTimes(1)
    expect(mockNotifyPartnerUpdate).toHaveBeenCalledWith({
      bookingId: 'b-upd-1',
      outcome: {
        status: 'updated',
        reference: 'PRG-UPD-1',
        bookingStatus: 'assigned',
        eventId: 'ev-u-1',
        changes: [{ field: 'pickup_time', old: '14:00', new: '14:30', driverVisible: true }],
        assignment: { assignmentId: 'as-1', driverId: 'd-1', assignmentStatus: 'accepted' },
        driverNotice: true,
        release: null,
        priceJob: 'reprice',
        priceKey: REPRICE_KEY,
        priceCheck: false,
        pickupMovedInsideHour: false,
      },
    })
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
    expect(mockPushGnetForTransition).not.toHaveBeenCalled()
    expect(mockAdvanceBookingStatus).not.toHaveBeenCalled()
    expect(mockNotifyPending).not.toHaveBeenCalled()
  })

  it('the answer is unchanged when after() throws, and a failing notice is logged by code only', async () => {
    serveUpdate()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    afterShouldThrow = true
    expect(await answerUpdate()).toEqual({ status: 200, body: success })
    afterShouldThrow = false
    mockNotifyPartnerUpdate.mockRejectedValue(new Error('secret detail'))
    expect(await answerUpdate()).toEqual({ status: 200, body: success })
    await expect(runAfter()).resolves.toBeUndefined()
    expect(errors.mock.calls).toEqual([['[gnet-farmin] partner update notice failed code=exception']])
    expect(JSON.stringify(warn.mock.calls)).not.toContain('PRG-UPD-1')
    warn.mockRestore()
    errors.mockRestore()
  })

  it('source: the UPDATE answer is read only through parseUpdateAnswer and the notice stays off the import path', () => {
    const source = readFileSync(join(process.cwd(), 'app/api/gnet/farmin/route.ts'), 'utf8')
    expect(source).toContain('parseUpdateAnswer(')
    expect(source).toContain('UPDATE_REFUSED_TEXT[')
    expect(source).toContain('dispatchAfterResponse(outcome.priceKey)')
    expect(source).toContain('schedulePartnerNoticeCatchup(stored.booking_id)')
    expect(source).not.toContain('enqueueOutboxEvent')
    expect(source).not.toMatch(/^import[^\n]*gnet-partner-notify/m)
  })
})

describe('POST /api/gnet/farmin UPDATE with a pickup in the past: the database judges first (WR-01, D-06, D-07)', () => {
  const PAST_TIME = '2020-01-01T10:00:00'
  const pastPickup = { ...updatePayload.locations.pickup, time: PAST_TIME }
  const pastUpdate = { ...updatePayload, locations: { ...updatePayload.locations, pickup: pastPickup } }
  const pastRefusal = { success: false, message: 'Pickup time is in the past' }
  const answer = async (body: unknown = pastUpdate) => {
    const res = await POST(makeReq(body, authed))
    return { status: res.status, body: await res.json() }
  }

  it.each([
    ['too_close', 'Change refused: pickup is less than 1 hour away. Please contact Prestigo dispatch.'],
    ['in_progress', 'Change refused: the driver is on the way or the trip is in progress. Please contact Prestigo dispatch.'],
  ] as const)(
    'a stored booking answered refused (%s) gets the real reason from the database and the office notice',
    async (reason, message) => {
      const world = serveUpdate({ answer: refusedUpdate(reason) })
      expect(await answer()).toEqual({ status: 200, body: { success: false, message } })
      expect(world.apply().p_snapshot.pickup_in_past).toBe(true)
      expect(world.apply().p_booking).toMatchObject({ pickup_date: '2020-01-01', pickup_time: '10:00' })
      expect(afterCallbacks).toHaveLength(1)
      await runAfter()
      expect(mockNotifyPartnerUpdate).toHaveBeenCalledWith({
        bookingId: 'b-upd-1',
        outcome: expect.objectContaining({ status: 'refused', reason }),
      })
    },
  )

  // Declared (plan 99-20): this is also what an identical resend gets on a pending booking whose pickup has passed.
  it('the past answer is told to the partner as "Pickup time is in the past", with no notice and nothing published', async () => {
    const world = serveUpdate({ answer: { status: 'past', booking_reference: 'PRG-UPD-1', booking_status: 'pending' } })
    expect(await answer()).toEqual({ status: 200, body: pastRefusal })
    expect(world.apply().p_snapshot.pickup_in_past).toBe(true)
    expect(afterCallbacks).toHaveLength(0)
    expect(mockDispatchAfterResponse).not.toHaveBeenCalled()
    expect(world.gnetUpdates).toEqual([])
  })

  it('an unchanged answer for a past pickup is the success it is for any other', async () => {
    serveUpdate({ answer: { status: 'unchanged', booking_reference: 'PRG-UPD-1', booking_status: 'assigned', price_key: null } })
    expect(await answer()).toEqual({
      status: 200,
      body: { success: true, reservationId: 'PRG-UPD-1', totalAmount: '', transactionId: 'tx-upd-1' },
    })
    await runAfter()
    expect(mockNotifyPending.mock.calls).toEqual([['b-upd-1']])
  })

  it('a pickup still ahead is sent as pickup_in_past false', async () => {
    const world = serveUpdate()
    await answer(updatePayload)
    expect(world.apply().p_snapshot.pickup_in_past).toBe(false)
    expect(world.apply().p_booking).not.toHaveProperty('pickup_in_past')
  })

  it('an UPDATE without a stored booking is refused before the intake: nothing is written', async () => {
    serveUpdate({ gnetRow: null })
    expect(await answer()).toEqual({ status: 200, body: pastRefusal })
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockDispatchAfterResponse).not.toHaveBeenCalled()
    expect(afterCallbacks).toHaveLength(0)
  })

  it('a failed read of the stored booking is 503 and never falls through to the intake', async () => {
    serveUpdate({ lookups: ['error'] })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await answer()).toEqual({ status: 503, body: { success: false, message: 'Internal error (update)' } })
    expect(mockRpc).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })

  it.each([
    ['a vehicle type that is not offered', { ...pastUpdate, preferredVehicleType: 'HELICOPTER' }, 'Vehicle type HELICOPTER is not offered'],
    ['no pickup time', { ...pastUpdate, locations: { ...pastUpdate.locations, pickup: { ...pastPickup, time: undefined } } }, 'Missing pickup time'],
    ['an unreadable pickup time', { ...pastUpdate, locations: { ...pastUpdate.locations, pickup: { ...pastPickup, time: 'tomorrow' } } }, 'Invalid pickup time format'],
    ['no drop-off coordinates or address', { ...pastUpdate, locations: { ...pastUpdate.locations, dropOff: { city: 'Anywhere' } } }, 'Cannot resolve dropoff coordinates'],
  ])('an UPDATE that is invalid in itself keeps its own refusal text: %s', async (_label, body, message) => {
    serveUpdate()
    expect(await answer(body)).toEqual({ status: 200, body: { success: false, message } })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('a QUOTE with a past pickup is refused as before, even when it also says UPDATE', async () => {
    serveUpdate()
    const quote = {
      ...validQuotePayload,
      affiliateReservation: { action: 'UPDATE' },
      locations: { ...validQuotePayload.locations, pickup: { ...validQuotePayload.locations.pickup, time: PAST_TIME } },
    }
    expect(await answer(quote)).toEqual({ status: 200, body: pastRefusal })
    expect(mockRpc).not.toHaveBeenCalled()
  })
})

describe('POST /api/gnet/farmin cancel through the intake lock (RECV-01, Pitfall 7)', () => {
  const cancelPayload = { ...validBookingPayload, affiliateReservation: { action: 'CANCEL' } }

  it('cancel: the booking is found through rpc gnet_find_booking with the exact transaction id, not a table select', async () => {
    const { touched } = wireCancel()
    const body = await (await POST(makeReq({ ...cancelPayload, transactionId: 'TX-Mixed-Case' }, authed))).json()
    expect(body).toEqual({ success: true, reservationId: 'PRG-C-1', transactionId: 'TX-Mixed-Case' })
    expect(mockRpc).toHaveBeenCalledWith('gnet_find_booking', { p_transaction_id: 'TX-Mixed-Case' })
    expect(touched).toEqual([])
  })

  it('cancel: a booking the lock-protected lookup does not know is "No matching reservation"', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null })
    const body = await (await POST(makeReq(cancelPayload, authed))).json()
    expect(body).toEqual({ success: false, message: 'No matching reservation' })
  })

  it('cancel: a failing lookup is "Internal error (cancel)", never "No matching reservation"', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: 'XX000' } })
    const res = await POST(makeReq(cancelPayload, authed))
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body).toEqual({ success: false, message: 'Internal error (cancel)' })
  })

  it('cancel: findBookingForCancel reports found, absent and failed lookups apart', async () => {
    const { findBookingForCancel } = await import('@/lib/gnet-intake')
    const client = (result: unknown) => ({ rpc: vi.fn().mockResolvedValue(result) }) as never
    expect(await findBookingForCancel(client({ data: { booking_id: 'b1', booking_reference: 'R1' }, error: null }), 'tx'))
      .toEqual({ ok: true, bookingId: 'b1' })
    expect(await findBookingForCancel(client({ data: null, error: null }), 'tx')).toEqual({ ok: true, bookingId: null })
    expect(await findBookingForCancel(client({ data: null, error: { code: '57014' } }), 'tx')).toEqual({ ok: false })
    expect(await findBookingForCancel(client({ data: { booking_reference: 'R1' }, error: null }), 'tx')).toEqual({ ok: false })
    expect(await findBookingForCancel(({ rpc: vi.fn().mockRejectedValue(new Error('x')) }) as never, 'tx')).toEqual({ ok: false })
  })
})
// == Phase 100 (100-13): the inbound exchange record around the handler (D-19, D-21) ==================================

/** An UPDATE world in which the stored-booking read throws, so the handler itself throws after Basic Auth. */
function wireThrowingUpdate(failure: Error) {
  serveUpdate()
  const served = mockSupabaseFrom.getMockImplementation() as (table: string) => unknown
  mockSupabaseFrom.mockImplementation((table: string) => {
    if (table === 'gnet_bookings') throw failure
    return served(table)
  })
}

const recordedTrace = () => mockRecordInbound.mock.calls[0][0] as Record<string, unknown>

describe('POST /api/gnet/farmin exchange record: the wrapper (100-13, D-19, D-21)', () => {
  it('records an authenticated request once, with the Response the caller gets', async () => {
    rpcCreated()
    const res = await POST(makeReq(validBookingPayload, authed))

    expect(mockRecordInbound).toHaveBeenCalledTimes(1)
    expect(mockRecordInbound.mock.calls[0]).toHaveLength(2)
    expect(mockRecordInbound.mock.calls[0][1]).toBe(res)
    expect(recordedTrace()).toEqual({
      authenticated: true,
      kind: 'new',
      transactionId: 'tx-001',
      bookingId: 'b1',
      requestBody: validBookingPayload,
      receivedAt: expect.any(Date),
    })
  })

  it('when the handler throws, records the request without an answer and rethrows the same error', async () => {
    const failure = new Error('boom')
    wireThrowingUpdate(failure)

    await expect(POST(makeReq(updatePayload, authed))).rejects.toBe(failure)
    expect(mockRecordInbound).toHaveBeenCalledTimes(1)
    expect(mockRecordInbound.mock.calls[0][1]).toBeNull()
    expect(recordedTrace()).toMatchObject({ authenticated: true, kind: 'update', transactionId: 'tx-upd-1' })
  })

  it('a throw before Basic Auth is rethrown and records nothing', async () => {
    const failure = new Error('no headers')
    const req = { headers: { get: () => { throw failure } } } as unknown as Request

    await expect(POST(req)).rejects.toBe(failure)
    expect(mockRecordInbound).not.toHaveBeenCalled()
  })

  it('a recorder that throws changes nothing of the answer and logs a code only', async () => {
    rpcCreated()
    const plain = await POST(makeReq(validBookingPayload, authed))
    const expected = { status: plain.status, headers: [...plain.headers], body: await plain.text() }

    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRecordInbound.mockImplementation(() => { throw new Error('boom about Test Passenger') })
    const res = await POST(makeReq(validBookingPayload, authed))

    expect({ status: res.status, headers: [...res.headers], body: await res.text() }).toEqual(expected)
    expect(error.mock.calls).toEqual([['[gnet-farmin] exchange record failed code=exception']])
    error.mockRestore()
  })

  it('a recorder that throws does not replace the error of a handler that threw', async () => {
    const failure = new Error('boom')
    wireThrowingUpdate(failure)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRecordInbound.mockImplementation(() => { throw new Error('recorder') })

    await expect(POST(makeReq(updatePayload, authed))).rejects.toBe(failure)
    error.mockRestore()
  })

  it('the route schedules no after() for the log: the writer module owns it', () => {
    const source = readFileSync(join(process.cwd(), 'app/api/gnet/farmin/route.ts'), 'utf8')
    const scheduled = source.match(/after\(async \(\) => \{[\s\S]*?\n\s*\}\)\n/g) ?? []
    expect(scheduled).toHaveLength(source.split('after(async').length - 1)
    for (const block of scheduled) expect(block).not.toMatch(/exchange/i)
    expect(source).not.toContain('gnet_exchange_log')
    expect(source).toContain('recordInboundExchange(')
    expect(source).toContain('handleFarmIn(')
  })
})

/** Sends one authenticated request and returns what the recorder was given, checked to be the caller's Response. */
async function recorded(body: unknown) {
  const res = await POST(makeReq(body, authed))
  expect(mockRecordInbound).toHaveBeenCalledTimes(1)
  expect(mockRecordInbound.mock.calls[0][1]).toBe(res)
  return { trace: recordedTrace(), answer: await res.json() }
}

describe('POST /api/gnet/farmin exchange record: what each request leaves (100-13, D-19, D-22)', () => {
  it('401 (missing or wrong Basic Auth) and 413 (size guard) are not recorded', async () => {
    expect((await POST(makeReq(validBookingPayload))).status).toBe(401)
    const wrong = 'Basic ' + Buffer.from('wrong:wrong').toString('base64')
    expect((await POST(makeReq(validBookingPayload, { authorization: wrong }))).status).toBe(401)
    const oversize = await POST(makeReq(validBookingPayload, { ...authed, 'content-length': '50001' }))
    expect(oversize.status).toBe(413)
    expect(mockRecordInbound).not.toHaveBeenCalled()
  })

  it('the GET health check is not recorded', () => {
    const url = 'http://localhost/api/gnet/farmin'
    expect(GET(new Request(url, { headers: authed })).status).toBe(200)
    expect(GET(new Request(url)).status).toBe(401)
    expect(mockRecordInbound).not.toHaveBeenCalled()
  })

  it('a body that is not JSON: kind invalid, no request body, no transaction id', async () => {
    const { trace, answer } = await recorded('{not json')
    expect(answer.message).toBe('Invalid JSON payload')
    expect(trace).toMatchObject({ kind: 'invalid', transactionId: null, bookingId: null })
    expect(trace.requestBody).toBeUndefined()
  })

  it('a payload that fails validation: kind invalid with the parsed body', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    const { trace, answer } = await recorded({ transactionId: 'tx-only' })
    expect(answer.message).toBe('Invalid payload schema')
    // Plan 100-36 (SIN-05): the id-shaped transaction id of a refused payload is kept, so its row can be found.
    expect(trace).toMatchObject({
      kind: 'invalid', transactionId: 'tx-only', bookingId: null, requestBody: { transactionId: 'tx-only' },
    })
  })

  it('an invalid UPDATE of a known reservation is handed over with its transaction id, which no log line carries', async () => {
    const lines: unknown[][] = []
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { lines.push(args) }),
    )
    const { trace, answer } = await recorded({ transactionId: 'tx-upd-1', affiliateReservation: { action: 'UPDATE' } })

    expect(answer).toEqual({ success: false, message: 'Invalid payload schema' })
    expect(trace).toMatchObject({ kind: 'invalid', transactionId: 'tx-upd-1', bookingId: null })
    expect(lines).toHaveLength(1)
    expect(JSON.stringify(lines)).not.toContain('tx-upd-1')
    spies.forEach((spy) => spy.mockRestore())
  })

  it.each([
    ['exactly 200 characters', 'x'.repeat(200), 'x'.repeat(200)],
    ['longer than 200 characters', 'x'.repeat(201), null],
    ['a number', 12345, null],
    ['an object', { id: 'tx-001' }, null],
    ['a text with a space', 'Jane Passenger', null],
    ['an e-mail address', 'jane@example.com', null],
    ['an empty text', '', null],
    ['missing', undefined, null],
  ])('a refused payload whose transaction id is %s', async (_name, transactionId, stored) => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    const { trace, answer } = await recorded({ transactionId, preferredVehicleType: 'SEDAN' })
    expect(answer).toEqual({ success: false, message: 'Invalid payload schema' })
    expect(trace).toMatchObject({ kind: 'invalid', transactionId: stored, bookingId: null })
  })

  it.each([
    ['null', 'null'],
    ['a text', '"tx-001"'],
    ['a list', '[{"transactionId":"tx-001"}]'],
  ])('a JSON body that is %s has no transaction id', async (_name, body) => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    const { trace, answer } = await recorded(body)
    expect(answer).toEqual({ success: false, message: 'Invalid payload schema' })
    expect(trace).toMatchObject({ kind: 'invalid', transactionId: null })
  })

  it('a payload that passes validation carries the parsed transaction id, in id shape or not', async () => {
    rpcCreated()
    const { trace } = await recorded({ ...validBookingPayload, transactionId: 'tx 001 of partner' })
    expect(trace).toMatchObject({ kind: 'new', transactionId: 'tx 001 of partner' })
  })

  it('an unknown griddID keeps the kind and the transaction id of the valid payload', async () => {
    const { trace, answer } = await recorded({ ...validQuotePayload, griddID: 'WRONG' })
    expect(answer.message).toBe('Unknown griddID')
    expect(trace).toMatchObject({ kind: 'quote', transactionId: 'tx-quote-001', bookingId: null })
  })

  it('QUOTE: kind quote with the transaction id and no booking id', async () => {
    const { trace, answer } = await recorded(validQuotePayload)
    expect(answer.success).toBe(true)
    expect(trace).toMatchObject({ kind: 'quote', transactionId: 'tx-quote-001', bookingId: null })
    expect(trace.requestBody).toEqual(validQuotePayload)
  })

  it('NEW accepted: kind new with the transaction id and the new booking id', async () => {
    rpcCreated()
    const { trace, answer } = await recorded(validBookingPayload)
    expect(answer.success).toBe(true)
    expect(trace).toMatchObject({ kind: 'new', transactionId: 'tx-001', bookingId: 'b1' })
  })

  it('a replay of a NEW: kind new with the booking id of the first intake', async () => {
    serveReplay({ hit: { bookingId: 'b-first', reference: 'PRG-FIRST' } })
    const { trace, answer } = await recorded(validBookingPayload)
    expect(answer.reservationId).toBe('PRG-FIRST')
    expect(trace).toMatchObject({ kind: 'new', bookingId: 'b-first' })
  })

  it('a replay of a NEW whose reservation is cancelled is still linked to it', async () => {
    serveReplay({ hit: { bookingId: 'b-first', reference: 'PRG-FIRST', status: 'cancelled' } })
    const { trace, answer } = await recorded(validBookingPayload)
    expect(answer.success).toBe(false)
    expect(trace).toMatchObject({ kind: 'new', bookingId: 'b-first' })
  })

  it('a NEW that meets its own intake under the lock is linked to that booking', async () => {
    mockRpc.mockResolvedValue({
      data: { status: 'duplicate', booking_id: 'b-dup', booking_reference: 'PRG-DUP', booking_status: 'pending' },
      error: null,
    })
    const { trace, answer } = await recorded(validBookingPayload)
    expect(answer.reservationId).toBe('PRG-DUP')
    expect(trace).toMatchObject({ kind: 'new', bookingId: 'b-dup' })
  })

  it('a NEW refused before a booking exists: kind new, the transaction id, no booking id', async () => {
    const { trace, answer } = await recorded({ ...validBookingPayload, preferredVehicleType: 'HELICOPTER' })
    expect(answer.message).toBe('Vehicle type HELICOPTER is not offered')
    expect(trace).toMatchObject({ kind: 'new', transactionId: 'tx-001', bookingId: null })
  })

  it('UPDATE applied: kind update with the booking id', async () => {
    serveUpdate()
    const { trace, answer } = await recorded(updatePayload)
    expect(answer.success).toBe(true)
    expect(trace).toMatchObject({ kind: 'update', transactionId: 'tx-upd-1', bookingId: 'b-upd-1' })
  })

  it('UPDATE refused: kind update with the booking id', async () => {
    serveUpdate({ answer: refusedUpdate('too_close') })
    const { trace, answer } = await recorded(updatePayload)
    expect(answer.success).toBe(false)
    expect(trace).toMatchObject({ kind: 'update', transactionId: 'tx-upd-1', bookingId: 'b-upd-1' })
  })

  it('UPDATE for a reservation we do not have: kind update with the booking the intake created', async () => {
    serveUpdate({ gnetRow: null })
    const { trace, answer } = await recorded(updatePayload)
    expect(answer.success).toBe(true)
    expect(trace).toMatchObject({ kind: 'update', bookingId: 'b1' })
  })

  it('CANCEL accepted: kind cancel with the booking id', async () => {
    wireCancel()
    const { trace, answer } = await recorded(cancelRequest)
    expect(answer.success).toBe(true)
    expect(trace).toMatchObject({ kind: 'cancel', transactionId: 'tx-001', bookingId: 'b-c-1' })
  })

  it('CANCEL refused: kind cancel with the booking id', async () => {
    wireCancel(() => ({ data: refusedAnswer('too_close'), error: null }))
    const { trace, answer } = await recorded(cancelRequest)
    expect(answer.success).toBe(false)
    expect(trace).toMatchObject({ kind: 'cancel', bookingId: 'b-c-1' })
  })

  it('CANCEL of a reservation we do not have: kind cancel without a booking id', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null })
    const { trace, answer } = await recorded(cancelRequest)
    expect(answer.message).toBe('No matching reservation')
    expect(trace).toMatchObject({ kind: 'cancel', transactionId: 'tx-001', bookingId: null })
  })

  it('the trace has no field for a header or a credential', async () => {
    rpcCreated()
    const { trace } = await recorded(validBookingPayload)
    expect(Object.keys(trace).sort()).toEqual(
      ['authenticated', 'bookingId', 'kind', 'receivedAt', 'requestBody', 'transactionId'],
    )
    const text = JSON.stringify(trace)
    for (const secret of [validAuth.slice('Basic '.length), 'test-secret', 'test-key', 'authorization']) {
      expect(text).not.toContain(secret)
    }
  })
})
