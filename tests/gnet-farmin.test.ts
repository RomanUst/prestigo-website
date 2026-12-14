import { describe, it, expect, beforeEach, vi } from 'vitest'

const {
  mockGetPricingConfig, mockSupabaseFrom, mockPublicFrom, mockFetch,
  mockPushGnetStatus, mockAdvanceBookingStatus, mockPushGnetForTransition,
} = vi.hoisted(() => ({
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

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient:    () => ({ from: mockSupabaseFrom }),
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
  mockGetPricingConfig.mockReset()
  mockGetPricingConfig.mockResolvedValue(fakeRates)
  mockSupabaseFrom.mockReset()
  mockPublicFrom.mockReset()
  mockFetch.mockReset()
  stubNoZones()
  stubGoogleDistance(150) // PRG → Dresden ~150 km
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

  it('QUOTE does not write to DB', async () => {
    await POST(makeReq(validQuotePayload, { authorization: validAuth }))
    expect(mockSupabaseFrom).not.toHaveBeenCalled()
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
 * Helper to build a chainable Supabase mock that mimics:
 *   .from(table).insert(rows).select(...).single()
 *   .from(table).upsert(rows, opts).select(...)
 *   .from(table).select(...).eq(...).single()
 *   .from(table).delete().eq(...)
 */
function buildSupabaseMock(opts: {
  bookingsInsertResult?: { data: { id: string; booking_reference: string } | null; error: unknown };
  gnetUpsertResult?:    { data: { id: string; booking_id: string }[] | null; error: unknown };
  gnetSelectExisting?:  { data: { id: string; booking_id: string } | null; error: unknown };
  bookingsSelectByPk?:  { data: { booking_reference: string } | null; error: unknown };
}) {
  const calls: { table: string; op: string; args: unknown[] }[] = []
  const fromImpl = (table: string) => {
    const chain: any = {
      insert: (rows: unknown) => {
        calls.push({ table, op: 'insert', args: [rows] })
        return {
          select: () => ({
            single: async () => opts.bookingsInsertResult ?? { data: null, error: 'not configured' },
          }),
        }
      },
      upsert: (rows: unknown, upsertOpts: unknown) => {
        calls.push({ table, op: 'upsert', args: [rows, upsertOpts] })
        return {
          select: async () => opts.gnetUpsertResult ?? { data: null, error: 'not configured' },
        }
      },
      select: (_cols: string) => {
        calls.push({ table, op: 'select', args: [_cols] })
        return {
          eq: (_col: string, _val: unknown) => ({
            single: async () => {
              if (table === 'gnet_bookings') return opts.gnetSelectExisting ?? { data: null, error: 'not configured' }
              if (table === 'bookings')      return opts.bookingsSelectByPk ?? { data: null, error: 'not configured' }
              return { data: null, error: 'unknown table' }
            },
          }),
        }
      },
      delete: () => {
        calls.push({ table, op: 'delete', args: [] })
        return {
          eq: async () => ({ error: null }),
        }
      },
    }
    return chain
  }
  mockSupabaseFrom.mockImplementation(fromImpl)
  return { calls }
}

describe('POST /api/gnet/farmin BOOKING + idempotency (FARMIN-01, FARMIN-06)', () => {
  it('valid BOOKING creates bookings row + gnet_bookings row (FARMIN-01)', async () => {
    stubGoogleDistance(150)
    const { calls } = buildSupabaseMock({
      bookingsInsertResult: { data: { id: 'booking-uuid-1', booking_reference: 'PRG-20260510-ABC123' }, error: null },
      gnetUpsertResult:     { data: [{ id: 'gnet-uuid-1', booking_id: 'booking-uuid-1' }], error: null },
    })

    const res = await POST(makeReq(validBookingPayload, { authorization: validAuth }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.reservationId).toBe('PRG-20260510-ABC123')
    expect(body.transactionId).toBe('tx-001')
    // The price is agreed first and goes out with the CONFIRMED push, never in this reply.
    expect(body.totalAmount).toBe('')

    const bookingsInsert = calls.find(c => c.table === 'bookings' && c.op === 'insert')
    expect(bookingsInsert).toBeDefined()
    const row = (bookingsInsert!.args[0] as any[])[0]
    expect(row.booking_source).toBe('gnet')
    expect(row.status).toBe('pending')
    expect(row.leg).toBe('outbound')
    expect(row.vehicle_class).toBe('business')
    expect(row.trip_type).toBe('transfer')
    expect(row.distance_km).toBe(150)

    const gnetUpsert = calls.find(c => c.table === 'gnet_bookings' && c.op === 'upsert')
    expect(gnetUpsert).toBeDefined()
    const gnetRow = (gnetUpsert!.args[0] as any[])[0]
    expect(gnetRow.transaction_id).toBe('tx-001')
    expect(gnetRow.gnet_res_no).toBe('GR-001')
    expect(gnetRow.booking_id).toBe('booking-uuid-1')
    expect(gnetRow.raw_payload).toMatchObject({ griddID: 'PRESTIGO-PROVIDER-ID', transactionId: 'tx-001' })
    expect(gnetUpsert!.args[1]).toMatchObject({ onConflict: 'transaction_id', ignoreDuplicates: true })
  })

  it('duplicate transaction_id returns existing reservationId, no new rows (FARMIN-06)', async () => {
    stubGoogleDistance(150)
    const { calls } = buildSupabaseMock({
      bookingsInsertResult: { data: { id: 'orphan-booking-uuid', booking_reference: 'PRG-ORPHAN-REF' }, error: null },
      gnetUpsertResult:     { data: [], error: null },
      gnetSelectExisting:   { data: { id: 'gnet-uuid-existing', booking_id: 'booking-uuid-existing' }, error: null },
      bookingsSelectByPk:   { data: { booking_reference: 'PRG-20260101-EXIST1' }, error: null },
    })

    const res = await POST(makeReq(validBookingPayload, { authorization: validAuth }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.reservationId).toBe('PRG-20260101-EXIST1')

    const deleteCalls = calls.filter(c => c.table === 'bookings' && c.op === 'delete')
    expect(deleteCalls.length).toBeGreaterThanOrEqual(1)

    const gnetUpsert = calls.find(c => c.table === 'gnet_bookings' && c.op === 'upsert')
    expect(gnetUpsert).toBeDefined()
    expect(gnetUpsert!.args[1]).toMatchObject({ onConflict: 'transaction_id', ignoreDuplicates: true })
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
    const res = await POST(makeReq({
      ...validBookingPayload,
      locations: {
        ...validBookingPayload.locations,
        pickup: { ...validBookingPayload.locations.pickup, time: '2020-01-01T10:00:00' },
      },
    }, { authorization: validAuth }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.message).toBe('Pickup time is in the past')
    expect(mockSupabaseFrom).not.toHaveBeenCalled()
  })

  it('CANCEL for an unknown transaction → success:false with a reason', async () => {
    mockSupabaseFrom.mockImplementation(() => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: null, error: null }) }) }),
    }))
    const res = await POST(makeReq({ ...validBookingPayload, affiliateReservation: { action: 'CANCEL' } }, { authorization: validAuth }))
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.message).toBe('No matching reservation')
  })

  it('partner notes, account, flight and luggage land on the booking', async () => {
    stubGoogleDistance(150)
    const { calls } = buildSupabaseMock({
      bookingsInsertResult: { data: { id: 'booking-uuid-1', booking_reference: 'PRG-NOTES-1' }, error: null },
      gnetUpsertResult:     { data: [{ id: 'gnet-uuid-1', booking_id: 'booking-uuid-1' }], error: null },
    })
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
    }, { authorization: validAuth }))
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body).not.toHaveProperty('message')
    const insert = calls.find(c => c.table === 'bookings' && c.op === 'insert')
    const row = (insert!.args[0] as Record<string, unknown>[])[0]
    expect(row.luggage).toBe(3)
    expect(row.flight_number).toBe('LH1392')
    expect(row.special_requests).toBe(
      'GNet account: gnettest (ACC-7)\nTrip notes: Child seat\nName sign: Mr Test\nPickup notes: Meet at arrivals\nDrop-off notes: Ring the bell',
    )
  })
})

describe('POST /api/gnet/farmin certification scenarios', () => {
  it('hourly hire with a substituted vehicle, a stop and partner notes', async () => {
    const { calls } = buildSupabaseMock({
      bookingsInsertResult: { data: { id: 'booking-uuid-h', booking_reference: 'PRG-HOURLY-1' }, error: null },
      gnetUpsertResult:     { data: [{ id: 'gnet-uuid-h', booking_id: 'booking-uuid-h' }], error: null },
    })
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
    }, { authorization: validAuth }))
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.reservationId).toBe('PRG-HOURLY-1')
    // Priced by time: no route lookup.
    expect(mockFetch).not.toHaveBeenCalled()
    const row = (calls.find(c => c.table === 'bookings' && c.op === 'insert')!.args[0] as Record<string, unknown>[])[0]
    expect(row.trip_type).toBe('hourly')
    expect(row.hours).toBe(3)
    expect(row.vehicle_class).toBe('business_van')
    expect(row.distance_km).toBeNull()
    expect(row.special_requests).toBe(
      'Requested vehicle type: VAN_MINI\nStop 1: Old Town Square (Wait 10 min)\nDriver note: Call on arrival',
    )
  })
})
