import { describe, it, expect, beforeEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const afterCallbacks: Array<() => unknown> = []

const {
  mockGetPricingConfig, mockSupabaseFrom, mockPublicFrom, mockFetch, mockRpc, mockDispatchAfterResponse,
  mockPushGnetStatus, mockAdvanceBookingStatus, mockPushGnetForTransition,
} = vi.hoisted(() => ({
  mockRpc: vi.fn(),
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
  return { ...actual, dispatchAfterResponse: mockDispatchAfterResponse }
})

// after() callbacks are captured so a test can run them after the reply (pattern from booking-status-service.test.ts).
vi.mock('next/server', async (importActual) => {
  const actual = await importActual<typeof import('next/server')>()
  return {
    ...actual,
    after: (cb: () => unknown) => { afterCallbacks.push(cb) },
  }
})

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
  mockRpc.mockReset()
  mockDispatchAfterResponse.mockReset()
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
  hit?: { bookingId: string; reference: string } | null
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
                data: opts.hit ? { booking_id: opts.hit.bookingId, bookings: { booking_reference: opts.hit.reference } } : null,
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

  it('replay: a failing lookup is a business failure, not a booking', async () => {
    serveReplay({ error: true })
    const body = await (await POST(makeReq(validBookingPayload, authed))).json()
    expect(body).toEqual({ success: false, message: 'Internal error (lookup)' })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('replay: the route never removes a booking and never inserts into bookings or gnet_bookings itself', () => {
    const source = readFileSync(join(process.cwd(), 'app/api/gnet/farmin/route.ts'), 'utf8')
    expect(source).not.toMatch(/\.delete\(/)
    expect(source).not.toMatch(/from\('bookings'\)\s*\.insert/)
    expect(source).not.toMatch(/from\('gnet_bookings'\)\s*\.(insert|upsert)/)
    expect(source).toContain('runIntake(')
    expect(source).toContain('lookupReplay(')
  })

  it('replay: rpc error → 200 success:false Internal error (intake)', async () => {
    serveReplay()
    mockRpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'boom with a passenger name' } })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(makeReq(validBookingPayload, authed))
    expect(res.status).toBe(200)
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
    const body = await (await POST(makeReq(validBookingPayload, authed))).json()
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

  it('vehicle: a substitution passes its snapshot to the rpc and keeps the notes line', async () => {
    rpcCreated()
    await POST(makeReq(withType('SUV'), authed))
    const args = mockRpc.mock.calls[0][1] as { p_requested_type: string; p_mapped_class: string; p_mapping_exact: boolean; p_booking: { special_requests: string } }
    expect(args.p_requested_type).toBe('SUV')
    expect(args.p_mapped_class).toBe('business_van')
    expect(args.p_mapping_exact).toBe(false)
    expect(args.p_booking.special_requests).toContain('Requested vehicle type: SUV')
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

describe('POST /api/gnet/farmin cancellation (Pitfall 7, D-22 no echo)', () => {
  it('CANCEL flips the booking to cancelled and never pushes CANCEL back or calls the status service', async () => {
    const updates: unknown[] = []
    mockSupabaseFrom.mockImplementation((table: string) => {
      if (table === 'gnet_bookings') {
        return { select: () => ({ eq: () => ({ single: async () => ({ data: { booking_id: 'booking-uuid-1' }, error: null }) }) }) }
      }
      if (table === 'bookings') {
        return {
          update: (payload: unknown) => {
            updates.push(payload)
            return { eq: () => ({ not: () => ({ select: () => ({ maybeSingle: async () => ({ data: { booking_reference: 'PRG-CANCEL-1' }, error: null }) }) }) }) }
          },
        }
      }
      return {}
    })

    const cancelPayload = {
      ...validBookingPayload,
      affiliateReservation: { action: 'CANCEL' },
    }
    const res = await POST(makeReq(cancelPayload, { authorization: validAuth }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.reservationId).toBe('PRG-CANCEL-1')

    expect(updates).toEqual([{ status: 'cancelled' }])
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
    expect(mockPushGnetForTransition).not.toHaveBeenCalled()
    expect(mockAdvanceBookingStatus).not.toHaveBeenCalled()
  })

  it('WR-05: CANCEL never rewrites a completed or no_show booking and refuses explicitly', async () => {
    const notFilters: unknown[][] = []
    mockSupabaseFrom.mockImplementation((table: string) => {
      if (table === 'gnet_bookings') {
        return { select: () => ({ eq: () => ({ single: async () => ({ data: { booking_id: 'booking-uuid-1' }, error: null }) }) }) }
      }
      if (table === 'bookings') {
        return {
          update: () => ({
            eq: () => ({
              not: (...args: unknown[]) => {
                notFilters.push(args)
                return { select: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }
              },
            }),
          }),
          select: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: { booking_reference: 'PRG-DONE-1', status: 'completed' }, error: null }) }),
          }),
        }
      }
      return {}
    })

    const res = await POST(makeReq({ ...validBookingPayload, affiliateReservation: { action: 'CANCEL' } }, { authorization: validAuth }))
    expect(res.status).toBe(200)
    const body = await res.json()
    // GNet certification: a refused cancellation is success:false with the reason.
    expect(body.success).toBe(false)
    expect(body.message).toBe('Reservation already finished')
    expect(notFilters).toEqual([['status', 'in', '(completed,no_show)']])
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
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
    mockSupabaseFrom.mockImplementation(() => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: null, error: null }) }) }),
    }))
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
    expect(booking.special_requests).toBe(
      'GNet account: gnettest (ACC-7)\nTrip notes: Child seat\nName sign: Mr Test\nPickup notes: Meet at arrivals\nDrop-off notes: Ring the bell',
    )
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
    expect(args.p_booking.special_requests).toBe(
      'Requested vehicle type: VAN_MINI\nStop 1: Old Town Square (Wait 10 min)\nDriver note: Call on arrival',
    )
  })
})
