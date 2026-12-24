// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockPricing } = vi.hoisted(() => ({ mockPricing: vi.fn() }))
vi.mock('@/lib/pricing-config', () => ({ getPricingConfig: mockPricing }))

import {
  closeBodyErrorCode,
  closeBodySchema,
  closeLinesFromBody,
  loadCloseContext,
  versionChip,
  type CloseContext,
} from '@/lib/gnet-close-data'

type Result = { data: unknown; error: { message: string } | null }

/** A chainable stand-in for one query: every builder method returns itself, awaiting it gives the result. */
function chain(result: Result) {
  const c: Record<string, unknown> = {}
  for (const method of ['select', 'eq', 'in', 'order', 'limit', 'maybeSingle', 'single']) c[method] = vi.fn(() => c)
  c.then = (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(result).then(resolve, reject)
  return c
}

const ID = '11111111-1111-4111-8111-111111111111'
const ok = (data: unknown): Result => ({ data, error: null })

const BOOKING = {
  id: ID,
  booking_source: 'gnet',
  status: 'completed',
  vehicle_class: 'business',
  pickup_utc: '2026-12-20T09:00:00Z', // 10:00 in Prague
  pickup_date: '2026-12-20',
  pickup_time: '10:00',
  origin_lat: 50.0755,
  origin_lng: 14.4378,
  origin_address: 'Wenceslas Square 1, Prague',
  amount_eur: 70,
}

type Tables = Partial<Record<string, Result>>

function client(overrides: Tables = {}) {
  const tables: Record<string, Result> = {
    bookings: ok(BOOKING),
    gnet_bookings: ok({ agreed_amount_eur: 90, closed_total_eur: null, exchange_closed_at: null, exchange_closed_code: null }),
    pricing_globals: ok({ pickup_free_wait_city_min: 15, pickup_free_wait_airport_min: 60 }),
    booking_location_parts: ok([]),
    booking_status_log: ok([{ created_at: '2026-12-20T09:40:00Z' }]),
    booking_stops: ok([{ position: 1, address: 'Hotel Pariz' }]),
    booking_stop_marks: ok([
      {
        stop_position: 1,
        arrived_at: '2026-12-20T09:50:00Z',
        arrived_lat: 50.08,
        arrived_lng: 14.43,
        arrived_accuracy_m: 12,
        left_at: '2026-12-20T10:10:30Z',
        left_lat: 50.081,
        left_lng: 14.431,
        left_accuracy_m: 9,
      },
    ]),
    gnet_close_versions: ok([]),
    gnet_status_pushes: ok([]),
    ...overrides,
  }
  const queries: Record<string, ReturnType<typeof chain>> = {}
  const from = vi.fn((table: string) => {
    const q = chain(tables[table] ?? ok(null))
    queries[table] = q
    return q
  })
  return { svc: { from }, from, queries }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockPricing.mockResolvedValue({ waitingRate: { business: 12.5, first_class: 20 } })
})

describe('loadCloseContext: pickup waiting and stop marks', () => {
  it('returns the evidence of a business partner trip', async () => {
    const { svc } = client()
    const ctx = await loadCloseContext(svc, ID)
    expect(ctx).not.toBeNull()
    expect(ctx!.bookedClass).toBe('business')
    expect(ctx!.classLabel).toBe('Business')
    expect(ctx!.rateEur).toBe(12.5)
    expect(ctx!.baseEur).toBe(90)
    expect(ctx!.pickup).toEqual({
      scheduledAt: '2026-12-20T09:00:00.000Z',
      onBoardAt: '2026-12-20T09:40:00Z',
      freeMinutes: 15,
      airportMeet: false,
      waitedMinutes: 40,
    })
    expect(ctx!.stops).toEqual([
      {
        position: 1,
        address: 'Hotel Pariz',
        arrived: { at: '2026-12-20T09:50:00Z', lat: 50.08, lng: 14.43, accuracy: 12 },
        left: { at: '2026-12-20T10:10:30Z', lat: 50.081, lng: 14.431, accuracy: 9 },
        markedMinutes: 20,
      },
    ])
    expect(ctx!.versions).toEqual([])
    expect(ctx!.inForceVersion).toBeNull()
    expect(ctx!.correctableUntil).toBeNull()
    expect(ctx!.exchangeClosedCode).toBeNull()
  })

  it('reads the first on_board change only, never the driver arrival (D-24)', async () => {
    const { svc, queries } = client()
    await loadCloseContext(svc, ID)
    const log = queries.booking_status_log
    expect(log.select).toHaveBeenCalledWith('created_at')
    expect(log.eq).toHaveBeenCalledWith('to_status', 'on_board')
    expect(log.eq).toHaveBeenCalledWith('event', 'status_change')
    expect(log.order).toHaveBeenCalledWith('created_at', { ascending: true })
    for (const call of (log.eq as ReturnType<typeof vi.fn>).mock.calls) expect(call[1]).not.toBe('on_location')
  })

  it('an on_location row at 10:20 never changes the waited minutes; with no on_board row they are null', async () => {
    const early = client({ booking_status_log: ok([{ created_at: '2026-12-20T09:40:00Z' }]) })
    expect((await loadCloseContext(early.svc, ID))!.pickup.waitedMinutes).toBe(40)
    // the query asks for on_board only, so the log of an arrival at 10:20 returns nothing here
    const none = client({ booking_status_log: ok([]) })
    const ctx = await loadCloseContext(none.svc, ID)
    expect(ctx!.pickup.waitedMinutes).toBeNull()
    expect(ctx!.pickup.onBoardAt).toBeNull()
  })

  it('a boarding before the scheduled pickup waits 0 minutes, not a negative number', async () => {
    const { svc } = client({ booking_status_log: ok([{ created_at: '2026-12-20T08:50:00Z' }]) })
    expect((await loadCloseContext(svc, ID))!.pickup.waitedMinutes).toBe(0)
  })

  it('an airport location part gives airportMeet and the airport free minutes', async () => {
    const { svc } = client({ booking_location_parts: ok([{ role: 'pickup', airport_iata: 'PRG' }]) })
    const ctx = await loadCloseContext(svc, ID)
    expect(ctx!.pickup.airportMeet).toBe(true)
    expect(ctx!.pickup.freeMinutes).toBe(60)
  })

  it('an address at the airport counts as an airport meet when there is no location part', async () => {
    const { svc } = client({
      bookings: ok({ ...BOOKING, origin_lat: null, origin_lng: null, origin_address: 'Letiště Václava Havla, Praha' }),
    })
    const ctx = await loadCloseContext(svc, ID)
    expect(ctx!.pickup.airportMeet).toBe(true)
    expect(ctx!.pickup.freeMinutes).toBe(60)
  })

  it('free minutes come from the pickup pair of the settings, with defaults 15 / 60 when unreadable', async () => {
    const custom = client({ pricing_globals: ok({ pickup_free_wait_city_min: 5, pickup_free_wait_airport_min: 90 }) })
    expect((await loadCloseContext(custom.svc, ID))!.pickup.freeMinutes).toBe(5)
    const broken = client({ pricing_globals: { data: null, error: { message: 'x' } } })
    expect((await loadCloseContext(broken.svc, ID))!.pickup.freeMinutes).toBe(15)
    const select = custom.queries.pricing_globals.select as ReturnType<typeof vi.fn>
    expect(select).toHaveBeenCalledWith('pickup_free_wait_city_min, pickup_free_wait_airport_min')
  })

  it('the rate is the booked class even when the trip runs on an upgraded vehicle (D-25)', async () => {
    // The loader never reads the assignment: it uses bookings.vehicle_class only.
    const { svc, from } = client()
    const ctx = await loadCloseContext(svc, ID)
    expect(ctx!.rateEur).toBe(12.5)
    expect(from).not.toHaveBeenCalledWith('driver_assignments')
    expect(from).not.toHaveBeenCalledWith('fleet_vehicles')
  })

  it('a class without a positive rate gives rateEur null', async () => {
    mockPricing.mockResolvedValue({ waitingRate: { first_class: 20 } })
    const { svc } = client()
    expect((await loadCloseContext(svc, ID))!.rateEur).toBeNull()
  })

  it('a stop with no leave mark, or no mark at all, has no marked minutes', async () => {
    const { svc } = client({
      booking_stops: ok([
        { position: 1, address: 'A' },
        { position: 2, address: 'B' },
      ]),
      booking_stop_marks: ok([
        {
          stop_position: 1,
          arrived_at: '2026-12-20T09:50:00Z',
          arrived_lat: null,
          arrived_lng: null,
          arrived_accuracy_m: null,
          left_at: null,
          left_lat: null,
          left_lng: null,
          left_accuracy_m: null,
        },
      ]),
    })
    const stops = (await loadCloseContext(svc, ID))!.stops
    expect(stops[0].markedMinutes).toBeNull()
    expect(stops[0].arrived).toEqual({ at: '2026-12-20T09:50:00Z', lat: null, lng: null, accuracy: null })
    expect(stops[0].left).toBeNull()
    expect(stops[1]).toEqual({ position: 2, address: 'B', arrived: null, left: null, markedMinutes: null })
  })

  it('is null for a missing booking and for a site booking; a read error throws a fixed message', async () => {
    expect(await loadCloseContext(client({ bookings: ok(null) }).svc, ID)).toBeNull()
    expect(await loadCloseContext(client({ bookings: ok({ ...BOOKING, booking_source: 'online' }) }).svc, ID)).toBeNull()
    const failing = client({ booking_stops: { data: null, error: { message: 'secret detail' } } })
    await expect(loadCloseContext(failing.svc, ID)).rejects.toThrow('close context read failed')
  })

  it('the base prefill falls back from the version in force to the agreed price to the booking amount', async () => {
    const agreed = client({ gnet_bookings: ok({ agreed_amount_eur: null, closed_total_eur: null, exchange_closed_at: null, exchange_closed_code: null }) })
    expect((await loadCloseContext(agreed.svc, ID))!.baseEur).toBe(70)
    const none = client({
      bookings: ok({ ...BOOKING, amount_eur: null }),
      gnet_bookings: ok({ agreed_amount_eur: null, closed_total_eur: null, exchange_closed_at: null, exchange_closed_code: null }),
    })
    expect((await loadCloseContext(none.svc, ID))!.baseEur).toBeNull()
  })
})

describe('loadCloseContext: versions, chips and the correction window (D-21, D-22)', () => {
  const v = (version: number, ledger: string | null, total = 100 + version) => ({
    version,
    base_eur: '100.00',
    lines: [
      { kind: 'pickup', position: null, minutes: 40, free_minutes: 15, charged_minutes: 25, blocks: 2, rate_eur: 12.5, amount_eur: 25 },
    ],
    total_eur: String(total),
    created_at: `2026-12-2${version}T10:00:00Z`,
    created_by: 'office@example.com',
    ledger_row_id: ledger,
  })
  const closedGnet = ok({
    agreed_amount_eur: 90,
    closed_total_eur: 103,
    exchange_closed_at: '2026-12-21T10:00:00Z',
    exchange_closed_code: 'CLOSE',
  })

  it('v1 delivered + v2 delivered: v2 in force, v1 replaced; v3 pending is not delivered and v2 stays in force', async () => {
    const { svc } = client({
      gnet_bookings: closedGnet,
      gnet_close_versions: ok([v(1, 'l1'), v(2, 'l2'), v(3, 'l3')]),
      gnet_status_pushes: ok([
        { id: 'l1', state: 'delivered' },
        { id: 'l2', state: 'delivered' },
        { id: 'l3', state: 'pending' },
      ]),
    })
    const ctx = await loadCloseContext(svc, ID)
    expect(ctx!.versions.map((x) => [x.version, x.chip])).toEqual([
      [1, 'replaced'],
      [2, 'in_force'],
      [3, 'not_delivered'],
    ])
    expect(ctx!.inForceVersion).toBe(2)
    expect(ctx!.baseEur).toBe(100)
    expect(ctx!.versions[0]).toMatchObject({
      createdAt: '2026-12-21T10:00:00Z',
      createdBy: 'office@example.com',
      baseEur: 100,
      totalEur: 101,
      lines: [{ kind: 'pickup', position: null, minutes: 40, chargedMinutes: 25, amountEur: 25 }],
    })
  })

  it('a superseded version shows replaced_before_sending; failed, exhausted, refused and sending are not delivered', async () => {
    const { svc } = client({
      gnet_bookings: closedGnet,
      gnet_close_versions: ok([v(1, 'l1'), v(2, 'l2'), v(3, 'l3'), v(4, 'l4'), v(5, 'l5')]),
      gnet_status_pushes: ok([
        { id: 'l1', state: 'delivered' },
        { id: 'l2', state: 'superseded' },
        { id: 'l3', state: 'failed' },
        { id: 'l4', state: 'exhausted' },
        { id: 'l5', state: 'refused' },
      ]),
    })
    const chips = (await loadCloseContext(svc, ID))!.versions.map((x) => x.chip)
    expect(chips).toEqual(['in_force', 'replaced_before_sending', 'not_delivered', 'not_delivered', 'not_delivered'])
  })

  it('the version table is read with its ledger states in one extra query', async () => {
    const { svc, queries } = client({
      gnet_bookings: closedGnet,
      gnet_close_versions: ok([v(1, 'l1')]),
      gnet_status_pushes: ok([{ id: 'l1', state: 'delivered' }]),
    })
    await loadCloseContext(svc, ID)
    expect(queries.gnet_status_pushes.in).toHaveBeenCalledWith('id', ['l1'])
  })

  it('a legacy close with no version row shows one Version 1 from closed_total_eur', async () => {
    const { svc } = client({ gnet_bookings: closedGnet })
    const ctx = await loadCloseContext(svc, ID)
    expect(ctx!.versions).toEqual([
      {
        version: 1,
        createdAt: '2026-12-21T10:00:00Z',
        createdBy: 'legacy',
        baseEur: 103,
        lines: [],
        totalEur: 103,
        chip: 'in_force',
      },
    ])
    expect(ctx!.inForceVersion).toBe(1)
    expect(ctx!.baseEur).toBe(103)
  })

  it('correctableUntil is the close instant plus 30 days when CLOSE closed the exchange, else null', async () => {
    const closed = await loadCloseContext(client({ gnet_bookings: closedGnet }).svc, ID)
    expect(closed!.correctableUntil).toBe('2027-01-20T10:00:00.000Z')
    expect(closed!.exchangeClosedCode).toBe('CLOSE')
    const cancelled = await loadCloseContext(
      client({
        gnet_bookings: ok({ agreed_amount_eur: 90, closed_total_eur: null, exchange_closed_at: '2026-12-21T10:00:00Z', exchange_closed_code: 'CANCEL' }),
      }).svc,
      ID,
    )
    expect(cancelled!.correctableUntil).toBeNull()
    expect(cancelled!.exchangeClosedCode).toBe('CANCEL')
  })
})

describe('versionChip', () => {
  it.each([
    ['delivered', true, 'in_force'],
    ['delivered', false, 'replaced'],
    ['superseded', false, 'replaced_before_sending'],
    ['pending', false, 'not_delivered'],
    ['sending', false, 'not_delivered'],
    ['failed', false, 'not_delivered'],
    ['exhausted', false, 'not_delivered'],
    ['refused', false, 'not_delivered'],
    [null, false, 'not_delivered'],
  ] as const)('%s (newest delivered %s) -> %s', (state, newest, chip) => {
    expect(versionChip(state, newest)).toBe(chip)
  })
})

describe('the body of the close routes (D-19)', () => {
  const ctx = (overrides: Partial<CloseContext> = {}): CloseContext => ({
    bookedClass: 'business',
    classLabel: 'Business',
    rateEur: 12.5,
    baseEur: 100,
    pickup: { scheduledAt: null, onBoardAt: null, freeMinutes: 15, airportMeet: false, waitedMinutes: null },
    stops: [{ position: 1, address: 'A', arrived: null, left: null, markedMinutes: null }],
    versions: [],
    inForceVersion: null,
    correctableUntil: null,
    exchangeClosedCode: null,
    ...overrides,
  })

  it('rebuilds the lines with the stored rate and free minutes: 40 min at pickup and 20 at stop 1 are 25 + 25', () => {
    const out = closeLinesFromBody(
      ctx(),
      closeBodySchema.parse({ base_eur: 100, minutes: [{ kind: 'pickup', minutes: 40 }, { kind: 'stop', position: 1, minutes: 20 }] }),
    )
    expect(out.ok).toBe(true)
    if (out.ok) {
      expect(out.lines.map((l) => l.amountCents)).toEqual([2500, 2500])
      expect(out.totalCents).toBe(15000)
    }
  })

  it('a stop the booking does not have is unknown_stop', () => {
    const out = closeLinesFromBody(ctx(), closeBodySchema.parse({ base_eur: 100, minutes: [{ kind: 'stop', position: 2, minutes: 5 }] }))
    expect(out).toEqual({ ok: false, error: 'unknown_stop' })
  })

  it('charged minutes with no rate are waiting_rate_missing; minutes inside the free minutes need no rate', () => {
    const noRate = ctx({ rateEur: null })
    expect(closeLinesFromBody(noRate, closeBodySchema.parse({ base_eur: 100, minutes: [{ kind: 'pickup', minutes: 40 }] }))).toEqual({
      ok: false,
      error: 'waiting_rate_missing',
    })
    expect(closeLinesFromBody(noRate, closeBodySchema.parse({ base_eur: 100, minutes: [{ kind: 'pickup', minutes: 10 }] })).ok).toBe(true)
  })

  it('two pickup lines are duplicate_line, an all-in total over the cap is total_too_high', () => {
    expect(
      closeLinesFromBody(ctx(), closeBodySchema.parse({ base_eur: 100, minutes: [{ kind: 'pickup', minutes: 1 }, { kind: 'pickup', minutes: 2 }] })),
    ).toEqual({ ok: false, error: 'duplicate_line' })
    expect(
      closeLinesFromBody(
        ctx({ rateEur: 5000 }),
        closeBodySchema.parse({ base_eur: 99999, minutes: [{ kind: 'stop', position: 1, minutes: 30 }] }),
      ),
    ).toEqual({ ok: false, error: 'total_too_high' })
  })

  it.each([
    [{ base_eur: 100, minutes: [], total_eur: 5 }],
    [{ base_eur: 100, minutes: [], amount: 5 }],
    [{ base_eur: 100, minutes: [], fee: 5 }],
    [{ base_eur: 100, minutes: [{ kind: 'pickup', minutes: 5, amount_eur: 9 }] }],
    [{ base_eur: 100, minutes: [{ kind: 'stop', position: 1, minutes: 5, fee: 9 }] }],
    [{ base_eur: 100 }],
    [{ minutes: [] }],
    [{ base_eur: 0, minutes: [] }],
    [{ base_eur: 100.001, minutes: [] }],
    [{ base_eur: 100001, minutes: [] }],
    [{ base_eur: '100', minutes: [] }],
    [{ base_eur: 100, minutes: [{ kind: 'pickup', minutes: 481 }] }],
    [{ base_eur: 100, minutes: [{ kind: 'pickup', minutes: -1 }] }],
    [{ base_eur: 100, minutes: [{ kind: 'pickup', minutes: 1.5 }] }],
    [{ base_eur: 100, minutes: [{ kind: 'stop', position: 0, minutes: 5 }] }],
    [{ base_eur: 100, minutes: [{ kind: 'stop', position: 21, minutes: 5 }] }],
    [{ base_eur: 100, minutes: [{ kind: 'other', minutes: 5 }] }],
    [{ base_eur: 100, minutes: new Array(22).fill({ kind: 'pickup', minutes: 1 }) }],
  ])('the schema refuses %j', (body) => {
    expect(closeBodySchema.safeParse(body).success).toBe(false)
  })

  it('has no amount, fee or total key in its shape', () => {
    const shape = closeBodySchema.shape
    expect(Object.keys(shape)).toEqual(['base_eur', 'minutes'])
  })

  it('names the 422 code of a refused body after the broken field', () => {
    const code = (body: unknown) => {
      const r = closeBodySchema.safeParse(body)
      return r.success ? null : closeBodyErrorCode(r.error)
    }
    expect(code({ base_eur: 0, minutes: [] })).toBe('bad_base')
    expect(code({ base_eur: 100, minutes: [{ kind: 'pickup', minutes: 481 }] })).toBe('bad_minutes')
    expect(code({ base_eur: 100, minutes: [], total_eur: 1 })).toBe('invalid_payload')
  })
})
