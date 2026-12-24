// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { getAdminUserMock, rpcMock, stopsState, gnetInfoMock, reservationMock, tripVehicleMock } = vi.hoisted(() => ({
  getAdminUserMock: vi.fn(),
  rpcMock: vi.fn(),
  // Phase 95 plan 11: lib/gnet-booking-info is mocked; the default passes rows through untouched.
  gnetInfoMock: vi.fn(),
  // Phase 96 plan 10: lib/reservation-content is mocked; the default passes rows through untouched.
  reservationMock: vi.fn(),
  // Phase 98 plan 16: lib/fleet-vehicle is mocked; the default adds trip_vehicle: null to every row.
  tripVehicleMock: vi.fn(),
  // The booking_stops table as the service client sees it: rows to return and an optional read error.
  stopsState: {
    rows: [] as Array<Record<string, unknown>>,
    error: null as { message: string } | null,
    queries: [] as string[][],
  },
}))

vi.mock('@/lib/supabase/server', () => ({
  getAdminUser: getAdminUserMock,
}))

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: vi.fn(() => ({
    rpc: rpcMock,
    // booking_stops read through lib/booking-stops: select().in('booking_id', ids).order('position')
    from: (table: string) => ({
      select: () => ({
        in: (_column: string, ids: string[]) => ({
          order: async () => {
            if (table !== 'booking_stops') return { data: [], error: null }
            stopsState.queries.push(ids)
            if (stopsState.error) return { data: null, error: stopsState.error }
            return { data: stopsState.rows.filter((r) => ids.includes(String(r.booking_id))), error: null }
          },
        }),
      }),
    }),
  })),
}))

vi.mock('@/lib/gnet-booking-info', () => ({
  attachGnetInfo: gnetInfoMock,
}))

vi.mock('@/lib/reservation-content', () => ({
  attachReservationContent: reservationMock,
}))

vi.mock('@/lib/fleet-vehicle', () => ({
  attachTripVehicles: tripVehicleMock,
}))

import { GET } from '@/app/api/admin/bookings/dispatch/route'

function req(qs: string) {
  return new Request(`http://localhost/api/admin/bookings/dispatch?${qs}`)
}

function page(rows: unknown[], total: number) {
  return { data: [{ rows, total_count: total }], error: null }
}

beforeEach(() => {
  vi.clearAllMocks()
  gnetInfoMock.mockImplementation(async (rows: unknown[]) => rows)
  reservationMock.mockImplementation(async (rows: unknown[]) => rows)
  tripVehicleMock.mockImplementation(async (rows: Array<Record<string, unknown>>) =>
    rows.map((row) => ({ ...row, trip_vehicle: null })),
  )
  getAdminUserMock.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
  stopsState.rows = []
  stopsState.error = null
  stopsState.queries = []
})

describe('GET /api/admin/bookings/dispatch - tracer', () => {
  it('reads one Prague date range through admin_search_bookings (pickup_asc, 100 rows)', async () => {
    const rows = [{ id: 'b1' }, { id: 'b2' }]
    rpcMock.mockResolvedValueOnce(page(rows, 2))

    const res = await GET(req('startDate=2027-10-31&endDate=2027-10-31'))

    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toContain('no-store')
    // Phase 91: every row carries its stops; a booking without stops gets [].
    expect(await res.json()).toEqual({
      bookings: rows.map((row) => ({ ...row, stops: [], trip_vehicle: null })),
      truncated: false,
    })
    expect(rpcMock).toHaveBeenCalledTimes(1)
    expect(rpcMock).toHaveBeenCalledWith('admin_search_bookings', {
      p_query: null,
      p_start_date: '2027-10-31',
      p_end_date: '2027-10-31',
      p_trip_type: null,
      p_status: null,
      p_sort: 'pickup_asc',
      p_offset: 0,
      p_limit: 100,
    })
  })

  it('answers 401 for an unauthenticated request and never calls the RPC', async () => {
    getAdminUserMock.mockResolvedValue({ user: null, error: '401' })
    const res = await GET(req('startDate=2027-10-31&endDate=2027-10-31'))
    expect(res.status).toBe(401)
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('answers 403 for a non-admin and never calls the RPC', async () => {
    getAdminUserMock.mockResolvedValue({ user: null, error: '403' })
    const res = await GET(req('startDate=2027-10-31&endDate=2027-10-31'))
    expect(res.status).toBe(403)
    expect(rpcMock).not.toHaveBeenCalled()
  })
})

describe('GET /api/admin/bookings/dispatch - reservation content (Phase 96, RECV-04)', () => {
  it('attaches the office reservation content to GNet rows after attachGnetInfo(attachStops(...)) and leaves site rows alone', async () => {
    const rows = [
      { id: 'g1', booking_source: 'gnet' },
      { id: 's1', booking_source: 'online' },
    ]
    rpcMock.mockResolvedValueOnce(page(rows, 2))
    gnetInfoMock.mockImplementation(async (input: Array<Record<string, unknown>>) =>
      input.map((row) => (row.booking_source === 'gnet' ? { ...row, gnet: { partner: null } } : row)),
    )
    const reservation = { passengers: [], nameSign: 'MR SMITH', locationParts: { pickup: null, dropoff: null }, notes: [] }
    reservationMock.mockImplementation(async (input: Array<Record<string, unknown>>) =>
      input.map((row) => (row.booking_source === 'gnet' ? { ...row, reservation } : row)),
    )

    const res = await GET(req('startDate=2027-10-31&endDate=2027-10-31'))
    const json = await res.json()

    expect(res.status).toBe(200)
    // the attach receives the output of the two earlier enrichments (stops, then the GNet snapshot)
    expect(reservationMock).toHaveBeenCalledTimes(1)
    expect(reservationMock.mock.calls[0][0]).toEqual([
      { id: 'g1', booking_source: 'gnet', stops: [], gnet: { partner: null } },
      { id: 's1', booking_source: 'online', stops: [] },
    ])
    expect(json.bookings[0].reservation).toEqual(reservation)
    expect(json.bookings[1]).not.toHaveProperty('reservation')
  })

  it('does not attach anything for a non-admin caller', async () => {
    getAdminUserMock.mockResolvedValue({ user: null, error: '403' })
    const res = await GET(req('startDate=2027-10-31&endDate=2027-10-31'))
    expect(res.status).toBe(403)
    expect(reservationMock).not.toHaveBeenCalled()
  })
})

describe('GET /api/admin/bookings/dispatch - range validation', () => {
  const bad: Array<[string, string]> = [
    ['missing startDate', 'endDate=2027-10-31'],
    ['missing endDate', 'startDate=2027-10-31'],
    ['non-padded date', 'startDate=2027-1-01&endDate=2027-10-31'],
    ['impossible calendar date', 'startDate=2027-02-30&endDate=2027-03-05'],
    ['start after end', 'startDate=2027-11-02&endDate=2027-11-01'],
    ['63 days inclusive', 'startDate=2027-10-01&endDate=2027-12-02'],
  ]

  it.each(bad)('answers 400 invalid_range for %s and skips the RPC', async (_name, qs) => {
    const res = await GET(req(qs))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_range' })
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('accepts a 62-day inclusive range', async () => {
    rpcMock.mockResolvedValueOnce(page([], 0))
    const res = await GET(req('startDate=2027-10-01&endDate=2027-12-01'))
    expect(res.status).toBe(200)
    expect(rpcMock).toHaveBeenCalledTimes(1)
  })
})

describe('GET /api/admin/bookings/dispatch - tripType and search', () => {
  it.each(['evil', 'transfer;drop'])('answers 400 invalid_trip_type for %s', async (value) => {
    const res = await GET(req(`startDate=2027-10-31&endDate=2027-10-31&tripType=${encodeURIComponent(value)}`))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_trip_type' })
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('passes a known tripType through and treats an empty one as null', async () => {
    rpcMock.mockResolvedValue(page([], 0))
    await GET(req('startDate=2027-10-31&endDate=2027-10-31&tripType=daily'))
    expect(rpcMock.mock.calls[0][1].p_trip_type).toBe('daily')
    await GET(req('startDate=2027-10-31&endDate=2027-10-31&tripType='))
    expect(rpcMock.mock.calls[1][1].p_trip_type).toBeNull()
  })

  it('accepts tripType=tour (Phase 93) and passes it to the dispatch RPC', async () => {
    rpcMock.mockResolvedValue(page([], 0))
    const res = await GET(req('startDate=2027-10-31&endDate=2027-10-31&tripType=tour'))
    expect(res.status).toBe(200)
    expect(rpcMock.mock.calls[0][1].p_trip_type).toBe('tour')
  })

  it('trims and cuts a 150-character search to its first 100 characters', async () => {
    rpcMock.mockResolvedValue(page([], 0))
    const long = 'a'.repeat(150)
    await GET(req(`startDate=2027-10-31&endDate=2027-10-31&search=${encodeURIComponent('  ' + long)}`))
    expect(rpcMock.mock.calls[0][1].p_query).toBe('a'.repeat(100))
  })

  it('treats a whitespace-only search as null', async () => {
    rpcMock.mockResolvedValue(page([], 0))
    await GET(req('startDate=2027-10-31&endDate=2027-10-31&search=%20%20%20'))
    expect(rpcMock.mock.calls[0][1].p_query).toBeNull()
  })
})

describe('GET /api/admin/bookings/dispatch - paging and truncation', () => {
  const rowsOf = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `b${from + i}` }))

  it('pages through total_count 250 in three calls (offsets 0, 100, 200), truncated false', async () => {
    rpcMock
      .mockResolvedValueOnce(page(rowsOf(100, 0), 250))
      .mockResolvedValueOnce(page(rowsOf(100, 100), 250))
      .mockResolvedValueOnce(page(rowsOf(50, 200), 250))
    const res = await GET(req('startDate=2027-10-01&endDate=2027-10-31'))
    const body = await res.json()
    expect(rpcMock).toHaveBeenCalledTimes(3)
    expect(rpcMock.mock.calls.map((c) => c[1].p_offset)).toEqual([0, 100, 200])
    expect(body.bookings).toHaveLength(250)
    expect(body.truncated).toBe(false)
  })

  it('stops after five RPC calls for total_count 900 and reports truncated true', async () => {
    rpcMock.mockImplementation(async (_fn: string, args: { p_offset: number }) =>
      page(rowsOf(100, args.p_offset), 900),
    )
    const res = await GET(req('startDate=2027-10-01&endDate=2027-10-31'))
    const body = await res.json()
    expect(rpcMock).toHaveBeenCalledTimes(5)
    expect(rpcMock.mock.calls.map((c) => c[1].p_offset)).toEqual([0, 100, 200, 300, 400])
    expect(body.bookings).toHaveLength(500)
    expect(body.truncated).toBe(true)
  })

  it('answers an empty range after one RPC call', async () => {
    rpcMock.mockResolvedValueOnce(page([], 0))
    const res = await GET(req('startDate=2027-10-31&endDate=2027-10-31'))
    expect(rpcMock).toHaveBeenCalledTimes(1)
    expect(await res.json()).toEqual({ bookings: [], truncated: false })
  })
})

describe('GET /api/admin/bookings/dispatch - failure and log hygiene', () => {
  it('answers 500 DB read failed and never logs the search term', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'boom' } })
    const res = await GET(req('startDate=2027-10-31&endDate=2027-10-31&search=SecretClientName'))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB read failed' })
    expect(res.headers.get('Cache-Control')).toContain('no-store')
    expect(spy).toHaveBeenCalled()
    expect(JSON.stringify(spy.mock.calls)).not.toContain('SecretClientName')
    spy.mockRestore()
  })
})

describe('GET /api/admin/bookings/dispatch - stops (Phase 91, STOP-04)', () => {
  const stopRow = (bookingId: string, position: number, address: string | null, wait: number, blocks: number, fee: number) => ({
    booking_id: bookingId,
    position,
    address,
    lat: 50.2,
    lng: 12.9,
    wait_minutes: wait,
    free_minutes: 15,
    blocks,
    fee_per_block_eur: blocks > 0 ? '12.00' : null,
    fee_eur: String(fee),
  })

  it('attaches the stops of each booking ordered by position, [] for a booking without stops', async () => {
    rpcMock.mockResolvedValueOnce(
      page(
        [
          { id: 'b1', landing_date: '2027-06-10', landing_time: '14:00', pickup_offset_min: 30 },
          { id: 'b2', landing_date: null, landing_time: null, pickup_offset_min: null },
        ],
        2,
      ),
    )
    // Stored out of order on purpose: the loader orders by position.
    stopsState.rows = [stopRow('b1', 2, 'Pilsen', 15, 0, 0), stopRow('b1', 1, 'Karlovy Vary', 45, 2, 24)]

    const res = await GET(req('startDate=2027-06-10&endDate=2027-06-10'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.bookings[0]).toMatchObject({ id: 'b1', landing_time: '14:00', pickup_offset_min: 30 })
    expect(body.bookings[0].stops.map((s: { position: number }) => s.position)).toEqual([1, 2])
    expect(body.bookings[0].stops[0]).toEqual({
      position: 1,
      address: 'Karlovy Vary',
      lat: 50.2,
      lng: 12.9,
      waitMinutes: 45,
      freeMinutes: 15,
      blocks: 2,
      feePerBlockEur: 12,
      feeEur: 24,
      parts: null,
    })
    expect(body.bookings[1].stops).toEqual([])
    expect(res.headers.get('Cache-Control')).toContain('no-store')
  })

  it('reads the stops of all pages with the same loader and never before the admin guard', async () => {
    getAdminUserMock.mockResolvedValue({ user: null, error: '403' })
    const res = await GET(req('startDate=2027-06-10&endDate=2027-06-10'))
    expect(res.status).toBe(403)
    expect(stopsState.queries).toHaveLength(0)
  })

  it('does not query stops for an empty range', async () => {
    rpcMock.mockResolvedValueOnce(page([], 0))
    await GET(req('startDate=2027-06-10&endDate=2027-06-10'))
    expect(stopsState.queries).toHaveLength(0)
  })

  it('answers 500 DB read failed with no-store and logs no address when the stops read fails', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    rpcMock.mockResolvedValueOnce(page([{ id: 'b1' }], 1))
    stopsState.error = { message: 'boom Karlovy Vary' }
    const res = await GET(req('startDate=2027-06-10&endDate=2027-06-10'))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB read failed' })
    expect(res.headers.get('Cache-Control')).toContain('no-store')
    expect(JSON.stringify(spy.mock.calls)).not.toContain('Karlovy Vary')
    spy.mockRestore()
  })
})

describe('GET /api/admin/bookings/dispatch - GNet enrichment (Phase 95 plan 11)', () => {
  it('passes the stops-attached rows through attachGnetInfo and returns its result', async () => {
    const rows = [{ id: 'g1', booking_source: 'gnet' }, { id: 's1', booking_source: 'online' }]
    rpcMock.mockResolvedValueOnce(page(rows, 2))
    const enriched = [
      { id: 'g1', booking_source: 'gnet', stops: [], gnet: { requested_vehicle_type: 'SUV' } },
      { id: 's1', booking_source: 'online', stops: [] },
    ]
    gnetInfoMock.mockResolvedValueOnce(enriched)

    const res = await GET(req('startDate=2027-10-31&endDate=2027-10-31'))

    expect(res.status).toBe(200)
    expect(gnetInfoMock).toHaveBeenCalledTimes(1)
    // attachStops ran first: every row handed to attachGnetInfo already carries stops.
    expect(gnetInfoMock.mock.calls[0][0]).toEqual([
      { id: 'g1', booking_source: 'gnet', stops: [] },
      { id: 's1', booking_source: 'online', stops: [] },
    ])
    expect(await res.json()).toEqual({
      bookings: enriched.map((row) => ({ ...row, trip_vehicle: null })),
      truncated: false,
    })
  })

  it('still answers 401 without enriching for an unauthenticated request', async () => {
    getAdminUserMock.mockResolvedValue({ user: null, error: '401' })
    const res = await GET(req('startDate=2027-10-31&endDate=2027-10-31'))
    expect(res.status).toBe(401)
    expect(gnetInfoMock).not.toHaveBeenCalled()
  })
})

describe('GET /api/admin/bookings/dispatch - assigned vehicle (Phase 98 plan 16, D-02)', () => {
  const eClass = {
    id: 'v1',
    make: 'Mercedes-Benz',
    model: 'E-Class',
    color: 'Black',
    plate: '1AB 2345',
    year: 2024,
    vehicle_class: 'business',
    active: true,
  }

  it('hands the fully enriched rows to attachTripVehicles last and returns its trip_vehicle', async () => {
    rpcMock.mockResolvedValueOnce(page([{ id: 'b1', driver_id: 'd1' }, { id: 'b2', driver_id: null }], 2))
    tripVehicleMock.mockImplementationOnce(async (rows: Array<Record<string, unknown>>) =>
      rows.map((row) => ({ ...row, trip_vehicle: row.id === 'b1' ? eClass : null })),
    )

    const res = await GET(req('startDate=2027-10-31&endDate=2027-10-31'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(tripVehicleMock).toHaveBeenCalledTimes(1)
    // the earlier enrichments ran first: every row already carries its stops
    expect(tripVehicleMock.mock.calls[0][0]).toEqual([
      { id: 'b1', driver_id: 'd1', stops: [] },
      { id: 'b2', driver_id: null, stops: [] },
    ])
    expect(body.bookings[0].trip_vehicle).toEqual(eClass)
    expect(body.bookings[1].trip_vehicle).toBeNull()
  })

  it('never attaches vehicles for a non-admin caller', async () => {
    getAdminUserMock.mockResolvedValue({ user: null, error: '403' })
    const res = await GET(req('startDate=2027-10-31&endDate=2027-10-31'))
    expect(res.status).toBe(403)
    expect(tripVehicleMock).not.toHaveBeenCalled()
  })
})
