// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any -- partial dispatcher doubles are intentionally loose */
/**
 * Phase 95, plan 95-08 (RECV-02, D-15, D-16): the gnet.price outbox job turns a pending GNet booking into a
 * stored distance and starting price after the Farm In answer. Everything is injected (store, Google distance,
 * pricing config); no network call, no database. The Supabase service client is mocked only for the one case that
 * checks what the real store writes.
 */
import { describe, it, expect, vi } from 'vitest'
import { dispatchOutboxKey } from '@/lib/lead-sync'
import { parseOutboxKey, gnetPriceKey, gnetPriceCheckKey } from '@/lib/outbox'
import {
  createGnetPriceStore,
  deliverGnetPrice,
  GNET_PRICE_MAX_ATTEMPTS,
  type GnetPriceContext,
  type GnetPriceStore,
} from '@/lib/gnet-price-deliver'
import { computeOutboundLegTotal } from '@/lib/server-pricing'
import { eurToCzk } from '@/lib/currency'
import type { PricingConfig } from '@/lib/server-pricing'
import type { OutboxRow } from '@/lib/outbox-store'
import { outboxEventLabel, outboxErrorHint } from '@/lib/outbox-labels'

const { serviceClientMock } = vi.hoisted(() => ({ serviceClientMock: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: serviceClientMock }))

const BOOKING_ID = '3b0f2c1e-5d3a-4e8b-9c7d-1a2b3c4d5e6f'
const KEY = `gnet.price:${BOOKING_ID}`
const ADDRESS_MARKER = 'Vinohradska 12 Praha'

const RATES: PricingConfig = {
  ratePerKm: { business: 2.1, first_class: 3.4, business_van: 2.8 },
  hourlyRate: { business: 55, first_class: 90, business_van: 70 },
  dailyRate: {},
  minFare: { business: 40, first_class: 60, business_van: 50 },
  globals: {
    airportFee: 0,
    nightCoefficient: 1,
    holidayCoefficient: 1,
    extraChildSeat: 0,
    extraLuggage: 0,
    holidayDates: [],
    returnDiscountPercent: 10,
    hourlyMinHours: 2,
    hourlyMaxHours: 8,
    notificationFlags: null,
    airportPromoActive: false,
    airportRegularPriceEur: 0,
    airportPromoPriceEur: 0,
    airportSClassPriceEur: 0,
    airportVClassPriceEur: 0,
  },
}

function row(over: Partial<OutboxRow> = {}): OutboxRow {
  return {
    idempotency_key: KEY,
    event_type: 'gnet.price',
    aggregate_type: 'booking',
    aggregate_id: BOOKING_ID,
    status: 'processing',
    attempts: 1,
    available_at: '2026-12-01T10:00:00.000Z',
    lease_until: null,
    last_error: null,
    ...over,
  }
}

function context(over: Partial<GnetPriceContext> = {}): GnetPriceContext {
  return {
    status: 'pending',
    amountEur: null,
    agreedAmountEur: null,
    vehicleClass: 'business',
    tripType: 'transfer',
    hours: null,
    pickupDate: '2026-12-20',
    pickupTime: '10:00',
    pickup: { locationType: 'AIRPORT', address: 'PRG' },
    dropOff: { lat: '50.0755', lon: '14.4378', address: ADDRESS_MARKER },
    stops: [],
    ...over,
  }
}

function storeOf(ctx: GnetPriceContext | null, applied: 'applied' | 'skipped' | 'locked' = 'applied') {
  return {
    load: vi.fn(async () => ctx),
    applyPrice: vi.fn(async () => applied),
    markFailed: vi.fn(async () => undefined),
    markDone: vi.fn(async () => undefined),
    setReference: vi.fn(async () => true),
    markReferenceFailed: vi.fn(async () => undefined),
  } satisfies GnetPriceStore
}

function outboxDeps() {
  return {
    store: {
      complete: vi.fn(async () => true),
      reschedule: vi.fn(async () => true),
    },
    publish: vi.fn(async () => true),
    now: () => new Date('2026-12-01T10:00:00.000Z'),
  } as any
}

describe('parseOutboxKey / gnetPriceKey', () => {
  it('parses the first-price key and the re-price key', () => {
    expect(parseOutboxKey(`gnet.price:${BOOKING_ID}`)).toEqual({
      eventType: 'gnet.price',
      aggregateId: BOOKING_ID,
      leadStatus: null,
      tag: null,
    })
    expect(parseOutboxKey(`gnet.price:${BOOKING_ID}:u1765700000`)).toEqual({
      eventType: 'gnet.price',
      aggregateId: BOOKING_ID,
      leadStatus: null,
      tag: 'u1765700000',
    })
  })

  it('rejects a key whose id is not a uuid', () => {
    expect(parseOutboxKey('gnet.price:not-a-uuid')).toBeNull()
  })

  it('builds both keys', () => {
    expect(gnetPriceKey(BOOKING_ID)).toBe(`gnet.price:${BOOKING_ID}`)
    expect(gnetPriceKey(BOOKING_ID, 1765700000123)).toBe(`gnet.price:${BOOKING_ID}:u1765700000`)
    expect(gnetPriceCheckKey(BOOKING_ID, 1765700000123)).toBe(REFERENCE_KEY)
  })
})

describe('deliverGnetPrice - happy path', () => {
  it('computes the distance and the starting price and writes them through applyPrice', async () => {
    const store = storeOf(context())
    const distanceKm = vi.fn(async () => 32.44)
    const pricing = vi.fn(async () => RATES)
    const d = outboxDeps()

    const result = await deliverGnetPrice(row(), d, { store, distanceKm, pricing })

    const expected = computeOutboundLegTotal('business', 32.44, 0, 0, 'transfer', '2026-12-20', '10:00', true, RATES)
    expect(expected).toBeGreaterThan(0)
    expect(distanceKm).toHaveBeenCalledTimes(1)
    expect(store.applyPrice).toHaveBeenCalledWith(BOOKING_ID, {
      distanceKm: 32.4,
      amountEur: Math.round(expected),
      amountCzk: eurToCzk(expected),
    })
    expect(d.store.complete).toHaveBeenCalledWith(KEY, 'sent', null)
    expect(result).toEqual({ outcome: 'sent' })
  })

  it('passes an abort signal to the distance call', async () => {
    const store = storeOf(context())
    const distanceKm = vi.fn(async () => 20)
    await deliverGnetPrice(row(), outboxDeps(), { store, distanceKm, pricing: async () => RATES })
    const opts = (distanceKm.mock.calls as any[][])[0][2]
    expect(opts.signal).toBeInstanceOf(AbortSignal)
  })

  it('completes skipped agreed_price when applyPrice leaves the row alone', async () => {
    const store = storeOf(context(), 'skipped')
    const d = outboxDeps()
    const result = await deliverGnetPrice(row(), d, {
      store,
      distanceKm: async () => 20,
      pricing: async () => RATES,
    })
    expect(d.store.complete).toHaveBeenCalledWith(KEY, 'skipped', 'agreed_price')
    expect(result).toEqual({ outcome: 'skipped', code: 'agreed_price' })
  })

  it('skips booking_gone when the booking no longer exists', async () => {
    const d = outboxDeps()
    const result = await deliverGnetPrice(row(), d, { store: storeOf(null) })
    expect(d.store.complete).toHaveBeenCalledWith(KEY, 'skipped', 'booking_gone')
    expect(result).toEqual({ outcome: 'skipped', code: 'booking_gone' })
  })

  it('logs one payload-free line with key, outcome and code only', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      await deliverGnetPrice(row(), outboxDeps(), {
        store: storeOf(context()),
        distanceKm: async () => 20,
        pricing: async () => RATES,
      })
      const lines = spy.mock.calls.map((c) => c.join(' '))
      expect(lines).toHaveLength(1)
      expect(lines[0]).toBe(`[gnet-price] key=${KEY} outcome=sent code=-`)
      expect(lines.join('\n')).not.toContain(ADDRESS_MARKER)
    } finally {
      spy.mockRestore()
      errSpy.mockRestore()
    }
  })

  it('exposes a five-attempt cap', () => {
    expect(GNET_PRICE_MAX_ATTEMPTS).toBe(5)
  })
})

describe('dispatcher branch', () => {
  it('delivers a gnet.price row even when the CRM and Chatwoot are not configured', async () => {
    const store = storeOf(context())
    const outbox = {
      claim: vi.fn(async () => row()),
      getByKey: vi.fn(),
      complete: vi.fn(async () => true),
      reschedule: vi.fn(async () => true),
    }
    const result = await dispatchOutboxKey(KEY, {
      store: outbox as any,
      crm: null,
      config: null,
      chatwoot: null,
      chatwootAdmin: null,
      chatwootConfig: null,
      identity: {} as any,
      publish: vi.fn(async () => true),
      gnetPrice: { store, distanceKm: async () => 25, pricing: async () => RATES },
    })
    expect(result).toEqual({ outcome: 'sent' })
    expect(store.applyPrice).toHaveBeenCalledTimes(1)
    expect(outbox.complete).toHaveBeenCalledWith(KEY, 'sent', null)
  })
})

describe('deliverGnetPrice - retries and give-up (D-15)', () => {
  for (const attempts of [1, 2, 3, 4]) {
    it(`reschedules a Google failure on attempt ${attempts}`, async () => {
      const store = storeOf(context())
      const d = outboxDeps()
      const result = await deliverGnetPrice(row({ attempts }), d, {
        store,
        distanceKm: async () => null,
        pricing: async () => RATES,
      })
      expect(result).toEqual({ outcome: 'rescheduled', code: 'google_failed' })
      expect(d.store.reschedule).toHaveBeenCalledTimes(1)
      expect(d.publish).toHaveBeenCalledTimes(1)
      expect(store.markFailed).not.toHaveBeenCalled()
      expect(store.applyPrice).not.toHaveBeenCalled()
    })
  }

  it('gives up on the fifth failure: row failed price_unavailable and price_calc_state failed', async () => {
    const store = storeOf(context())
    const d = outboxDeps()
    const result = await deliverGnetPrice(row({ attempts: GNET_PRICE_MAX_ATTEMPTS }), d, {
      store,
      distanceKm: async () => null,
      pricing: async () => RATES,
    })
    expect(d.store.complete).toHaveBeenCalledWith(KEY, 'failed', 'price_unavailable')
    expect(store.markFailed).toHaveBeenCalledWith(BOOKING_ID)
    expect(d.store.reschedule).not.toHaveBeenCalled()
    expect(result).toEqual({ outcome: 'failed', code: 'price_unavailable' })
  })

  it('reschedules a pricing-config failure and gives up on the fifth', async () => {
    const pricing = async () => {
      throw new Error('db down')
    }
    const first = outboxDeps()
    const r1 = await deliverGnetPrice(row({ attempts: 2 }), first, {
      store: storeOf(context()),
      distanceKm: async () => 20,
      pricing,
    })
    expect(r1).toEqual({ outcome: 'rescheduled', code: 'pricing_config' })

    const last = outboxDeps()
    const store = storeOf(context())
    const r5 = await deliverGnetPrice(row({ attempts: 5 }), last, { store, distanceKm: async () => 20, pricing })
    expect(r5).toEqual({ outcome: 'failed', code: 'price_unavailable' })
    expect(store.markFailed).toHaveBeenCalledWith(BOOKING_ID)
  })

  it('gives up at once when the pickup cannot be resolved', async () => {
    const store = storeOf(context({ pickup: {} }))
    const d = outboxDeps()
    const distanceKm = vi.fn(async () => 20)
    const result = await deliverGnetPrice(row(), d, { store, distanceKm, pricing: async () => RATES })
    expect(distanceKm).not.toHaveBeenCalled()
    expect(d.store.complete).toHaveBeenCalledWith(KEY, 'failed', 'no_waypoint')
    expect(store.markFailed).toHaveBeenCalledWith(BOOKING_ID)
    expect(result).toEqual({ outcome: 'failed', code: 'no_waypoint' })
  })

  it('gives up at once when a transfer has no resolvable drop-off', async () => {
    const store = storeOf(context({ dropOff: null }))
    const d = outboxDeps()
    const result = await deliverGnetPrice(row(), d, { store, distanceKm: async () => 20, pricing: async () => RATES })
    expect(d.store.complete).toHaveBeenCalledWith(KEY, 'failed', 'no_waypoint')
    expect(store.markFailed).toHaveBeenCalledWith(BOOKING_ID)
    expect(result.code).toBe('no_waypoint')
  })

  it('never imports an email module', async () => {
    const { readFileSync } = await import('node:fs')
    const source = readFileSync('lib/gnet-price-deliver.ts', 'utf8')
    const imports = source.split('\n').filter((l) => /^import\b/.test(l)).join('\n')
    expect(imports).not.toMatch(/resend|email|mailer/i)
  })
})

describe('deliverGnetPrice - skips', () => {
  for (const status of ['cancelled', 'completed', 'no_show']) {
    it(`skips booking_closed for a ${status} booking`, async () => {
      const store = storeOf(context({ status }))
      const d = outboxDeps()
      const distanceKm = vi.fn(async () => 20)
      const result = await deliverGnetPrice(row(), d, { store, distanceKm, pricing: async () => RATES })
      expect(result).toEqual({ outcome: 'skipped', code: 'booking_closed' })
      expect(distanceKm).not.toHaveBeenCalled()
      expect(store.applyPrice).not.toHaveBeenCalled()
    })
  }

  it('skips agreed_price when the office agreed a price', async () => {
    const store = storeOf(context({ agreedAmountEur: 120 }))
    const distanceKm = vi.fn(async () => 20)
    const result = await deliverGnetPrice(row(), outboxDeps(), { store, distanceKm, pricing: async () => RATES })
    expect(result).toEqual({ outcome: 'skipped', code: 'agreed_price' })
    expect(distanceKm).not.toHaveBeenCalled()
    expect(store.applyPrice).not.toHaveBeenCalled()
    expect(store.markDone).toHaveBeenCalledWith(BOOKING_ID)
  })

  it('skips already_priced for the first job when amount_eur is set', async () => {
    const store = storeOf(context({ amountEur: 80 }))
    const result = await deliverGnetPrice(row(), outboxDeps(), {
      store,
      distanceKm: async () => 20,
      pricing: async () => RATES,
    })
    expect(result).toEqual({ outcome: 'skipped', code: 'already_priced' })
    expect(store.applyPrice).not.toHaveBeenCalled()
    expect(store.markDone).toHaveBeenCalledWith(BOOKING_ID)
  })

  it('a closed booking is skipped without touching the price state', async () => {
    const store = storeOf(context({ status: 'cancelled' }))
    await deliverGnetPrice(row(), outboxDeps(), { store, distanceKm: async () => 20, pricing: async () => RATES })
    expect(store.markDone).not.toHaveBeenCalled()
    expect(store.markFailed).not.toHaveBeenCalled()
  })
})

describe('deliverGnetPrice - every failure respects the five-attempt cap (WR-07)', () => {
  it('a thrown database error before the last attempt is rethrown for the normal retry', async () => {
    const store = storeOf(context())
    store.load.mockRejectedValue(new Error('db down'))
    const d = outboxDeps()
    await expect(
      deliverGnetPrice(row({ attempts: 2 }), d, { store, distanceKm: async () => 20, pricing: async () => RATES }),
    ).rejects.toThrow('db down')
    expect(store.markFailed).not.toHaveBeenCalled()
    expect(d.store.complete).not.toHaveBeenCalled()
  })

  it('a thrown error on the fifth attempt gives up and marks the booking failed', async () => {
    const store = storeOf(context())
    store.applyPrice.mockRejectedValue(new Error('rpc failed'))
    const d = outboxDeps()
    const result = await deliverGnetPrice(row({ attempts: GNET_PRICE_MAX_ATTEMPTS }), d, {
      store,
      distanceKm: async () => 20,
      pricing: async () => RATES,
    })
    expect(result).toEqual({ outcome: 'failed', code: 'price_unavailable' })
    expect(store.markFailed).toHaveBeenCalledWith(BOOKING_ID)
    expect(d.store.complete).toHaveBeenCalledWith(KEY, 'failed', 'price_unavailable')
  })

  it('giving up marks the booking before the outbox row becomes terminal', async () => {
    const store = storeOf(context({ pickup: {} }))
    const d = outboxDeps()
    const order: string[] = []
    store.markFailed.mockImplementation(async () => { order.push('mark') })
    d.store.complete.mockImplementation(async () => { order.push('complete'); return true })
    await deliverGnetPrice(row(), d, { store, distanceKm: async () => 20, pricing: async () => RATES })
    expect(order).toEqual(['mark', 'complete'])
  })

  it('a failed mark leaves the outbox row open, so the job runs again', async () => {
    const store = storeOf(context({ pickup: {} }))
    store.markFailed.mockRejectedValue(new Error('write failed'))
    const d = outboxDeps()
    await expect(
      deliverGnetPrice(row({ attempts: 1 }), d, { store, distanceKm: async () => 20, pricing: async () => RATES }),
    ).rejects.toThrow('write failed')
    expect(d.store.complete).not.toHaveBeenCalled()
  })

  it('a u-tag re-price proceeds even when amount_eur is set', async () => {
    const store = storeOf(context({ amountEur: 80 }))
    const repriceKey = gnetPriceKey(BOOKING_ID, 1765700000123)
    const d = outboxDeps()
    const result = await deliverGnetPrice(row({ idempotency_key: repriceKey }), d, {
      store,
      distanceKm: async () => 20,
      pricing: async () => RATES,
    })
    expect(result).toEqual({ outcome: 'sent' })
    expect(store.applyPrice).toHaveBeenCalledTimes(1)
    expect(d.store.complete).toHaveBeenCalledWith(repriceKey, 'sent', null)
  })
})

describe('deliverGnetPrice - hourly', () => {
  it('prices an hourly booking from its hours with no Google call', async () => {
    const store = storeOf(context({ tripType: 'hourly', hours: 3, dropOff: null }))
    const distanceKm = vi.fn(async () => 20)
    const result = await deliverGnetPrice(row(), outboxDeps(), { store, distanceKm, pricing: async () => RATES })
    const expected = computeOutboundLegTotal('business', null, 3, 0, 'hourly', '2026-12-20', '10:00', true, RATES)
    expect(expected).toBeGreaterThan(0)
    expect(distanceKm).not.toHaveBeenCalled()
    expect(store.applyPrice).toHaveBeenCalledWith(BOOKING_ID, {
      distanceKm: null,
      amountEur: Math.round(expected),
      amountCzk: eurToCzk(expected),
    })
    expect(result).toEqual({ outcome: 'sent' })
  })

  it('gives up with no_waypoint only when the hourly pickup is unresolvable', async () => {
    const store = storeOf(context({ tripType: 'hourly', hours: 3, pickup: {}, dropOff: null }))
    const result = await deliverGnetPrice(row(), outboxDeps(), { store, pricing: async () => RATES })
    expect(result).toEqual({ outcome: 'failed', code: 'no_waypoint' })
  })
})

describe('deliverGnetPrice - stops (Phase 96, RECV-06, D-12, D-13)', () => {
  const STOP_1 = { lat: '50.2', lon: '14.3', address: 'Stop one' }
  const STOP_2 = { address: 'Stop two Praha' }

  it('sends the stops as intermediates in payload order and prices the returned distance', async () => {
    const store = storeOf(context({ stops: [STOP_1, STOP_2] }))
    const distanceKm = vi.fn(async () => 61.26)
    await deliverGnetPrice(row(), outboxDeps(), { store, distanceKm, pricing: async () => RATES })
    const opts = (distanceKm.mock.calls as any[][])[0][2]
    expect(opts.intermediates).toEqual([{ lat: 50.2, lng: 14.3 }, { address: 'Stop two Praha' }])
    const expected = computeOutboundLegTotal('business', 61.26, 0, 0, 'transfer', '2026-12-20', '10:00', true, RATES)
    expect(store.applyPrice).toHaveBeenCalledWith(BOOKING_ID, {
      distanceKm: 61.3,
      amountEur: Math.round(expected),
      amountCzk: eurToCzk(expected),
    })
  })

  it('keeps the order when the partner sends the stops the other way round', async () => {
    const store = storeOf(context({ stops: [STOP_2, STOP_1] }))
    const distanceKm = vi.fn(async () => 40)
    await deliverGnetPrice(row(), outboxDeps(), { store, distanceKm, pricing: async () => RATES })
    expect((distanceKm.mock.calls as any[][])[0][2].intermediates).toEqual([
      { address: 'Stop two Praha' },
      { lat: 50.2, lng: 14.3 },
    ])
  })

  it('passes an empty intermediates list for a trip without stops', async () => {
    const distanceKm = vi.fn(async () => 20)
    await deliverGnetPrice(row(), outboxDeps(), { store: storeOf(context()), distanceKm, pricing: async () => RATES })
    expect((distanceKm.mock.calls as any[][])[0][2].intermediates).toEqual([])
  })

  it('gives up with no_waypoint when a stop has no address, landmark or coordinates; no Google call', async () => {
    const store = storeOf(context({ stops: [STOP_1, {}] }))
    const d = outboxDeps()
    const distanceKm = vi.fn(async () => 20)
    const result = await deliverGnetPrice(row(), d, { store, distanceKm, pricing: async () => RATES })
    expect(distanceKm).not.toHaveBeenCalled()
    expect(store.applyPrice).not.toHaveBeenCalled()
    expect(store.markFailed).toHaveBeenCalledWith(BOOKING_ID)
    expect(d.store.complete).toHaveBeenCalledWith(KEY, 'failed', 'no_waypoint')
    expect(result).toEqual({ outcome: 'failed', code: 'no_waypoint' })
  })

  it('prices through a stop given only by landmark and city (WR-09)', async () => {
    const landmarkStop = { landmark: 'Old Town Square', city: 'Prague', country: 'CZ' }
    const store = storeOf(context({ stops: [landmarkStop] }))
    const distanceKm = vi.fn(async () => 33)
    const result = await deliverGnetPrice(row(), outboxDeps(), { store, distanceKm, pricing: async () => RATES })
    expect(distanceKm).toHaveBeenCalledTimes(1)
    expect((distanceKm.mock.calls as any[][])[0][2].intermediates).toEqual([{ address: 'Old Town Square, Prague, CZ' }])
    expect(store.applyPrice).toHaveBeenCalled()
    expect(result).not.toEqual({ outcome: 'failed', code: 'no_waypoint' })
  })

  it('still gives up with no_waypoint for a stop that has only a landmark (no city); no Google call (WR-09)', async () => {
    const store = storeOf(context({ stops: [STOP_1, { landmark: 'Old Town Square' }] }))
    const distanceKm = vi.fn(async () => 20)
    const result = await deliverGnetPrice(row(), outboxDeps(), { store, distanceKm, pricing: async () => RATES })
    expect(distanceKm).not.toHaveBeenCalled()
    expect(store.applyPrice).not.toHaveBeenCalled()
    expect(result).toEqual({ outcome: 'failed', code: 'no_waypoint' })
  })

  it('ignores stops for an hourly trip: no Google call, price from hours as without stops', async () => {
    const base = { tripType: 'hourly' as const, hours: 3, dropOff: null }
    const withStops = storeOf(context({ ...base, stops: [STOP_1, {}] }))
    const without = storeOf(context(base))
    const distanceKm = vi.fn(async () => 20)
    await deliverGnetPrice(row(), outboxDeps(), { store: withStops, distanceKm, pricing: async () => RATES })
    await deliverGnetPrice(row(), outboxDeps(), { store: without, distanceKm, pricing: async () => RATES })
    expect(distanceKm).not.toHaveBeenCalled()
    expect((withStops.applyPrice.mock.calls as any[][])[0]).toEqual((without.applyPrice.mock.calls as any[][])[0])
  })

  it('carries 20 stops in one request', async () => {
    const stops = Array.from({ length: 20 }, (_, i) => ({ address: `Stop ${i + 1}` }))
    const distanceKm = vi.fn(async () => 120)
    await deliverGnetPrice(row(), outboxDeps(), {
      store: storeOf(context({ stops })),
      distanceKm,
      pricing: async () => RATES,
    })
    expect(distanceKm).toHaveBeenCalledTimes(1)
    expect((distanceKm.mock.calls as any[][])[0][2].intermediates).toHaveLength(20)
  })

  it('adds no waiting fee: the price of a trip with stops equals the price of the same distance without them', async () => {
    const distanceKm = async () => 55
    const withStops = storeOf(context({ stops: [STOP_1, STOP_2] }))
    const without = storeOf(context())
    await deliverGnetPrice(row(), outboxDeps(), { store: withStops, distanceKm, pricing: async () => RATES })
    await deliverGnetPrice(row(), outboxDeps(), { store: without, distanceKm, pricing: async () => RATES })
    expect((withStops.applyPrice.mock.calls as any[][])[0]).toEqual((without.applyPrice.mock.calls as any[][])[0])
  })

  it('logs no stop address or coordinate', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      await deliverGnetPrice(row(), outboxDeps(), {
        store: storeOf(context({ stops: [STOP_1, STOP_2] })),
        distanceKm: async () => 30,
        pricing: async () => RATES,
      })
      const output = [...spy.mock.calls, ...errSpy.mock.calls].map((c) => c.join(' ')).join('\n')
      expect(output).not.toContain('Stop one')
      expect(output).not.toContain('Stop two')
      expect(output).not.toContain('50.2')
    } finally {
      spy.mockRestore()
      errSpy.mockRestore()
    }
  })
})

const REFERENCE_KEY = `gnet.price:${BOOKING_ID}:c1765700000`

/** The gnet_bookings double of the two reference writes: update().eq().eq() and, for the figure, .select(). */
function referenceDb(answer: { data: unknown; error: unknown }) {
  const select = vi.fn(async () => answer)
  const query = {
    eq: vi.fn((_column: string, _value: string) => query),
    select,
    then: (resolve: (value: unknown) => unknown) => resolve(answer),
  }
  const update = vi.fn(() => query)
  const from = vi.fn(() => ({ update }))
  serviceClientMock.mockReturnValueOnce({ from })
  return { from, update, eq: query.eq, select }
}

function referenceRow(over: Partial<OutboxRow> = {}): OutboxRow {
  return row({ idempotency_key: REFERENCE_KEY, ...over })
}

describe('deliverGnetPrice - reference run (Phase 99, D-18)', () => {
  it('computes next to an agreed price and writes only the reference figure', async () => {
    const store = storeOf(context({ status: 'confirmed', agreedAmountEur: 500, amountEur: 500 }))
    const d = outboxDeps()
    const result = await deliverGnetPrice(referenceRow(), d, {
      store,
      distanceKm: async () => 32.44,
      pricing: async () => RATES,
    })
    const expected = computeOutboundLegTotal('business', 32.44, 0, 0, 'transfer', '2026-12-20', '10:00', true, RATES)
    expect(store.setReference).toHaveBeenCalledTimes(1)
    expect(store.setReference).toHaveBeenCalledWith(BOOKING_ID, Math.round(expected), REFERENCE_KEY)
    expect(store.markReferenceFailed).not.toHaveBeenCalled()
    expect(store.applyPrice).not.toHaveBeenCalled()
    expect(store.markDone).not.toHaveBeenCalled()
    expect(store.markFailed).not.toHaveBeenCalled()
    expect(d.store.complete).toHaveBeenCalledWith(REFERENCE_KEY, 'sent', null)
    expect(result).toEqual({ outcome: 'sent' })
  })

  it('computes for a booking that already has an amount and no agreed price', async () => {
    const store = storeOf(context({ amountEur: 80 }))
    const result = await deliverGnetPrice(referenceRow(), outboxDeps(), {
      store,
      distanceKm: async () => 20,
      pricing: async () => RATES,
    })
    expect(result).toEqual({ outcome: 'sent' })
    expect(store.setReference).toHaveBeenCalledTimes(1)
    expect(store.applyPrice).not.toHaveBeenCalled()
    expect(store.markDone).not.toHaveBeenCalled()
  })

  it('gives the same figure and the same Google request as a re-price of the same trip', async () => {
    const trip = { amountEur: 80, stops: [{ lat: '50.2', lon: '14.3' }] }
    const reference = storeOf(context(trip))
    const reprice = storeOf(context(trip))
    const referenceDistance = vi.fn(async () => 61.26)
    const repriceDistance = vi.fn(async () => 61.26)
    await deliverGnetPrice(referenceRow(), outboxDeps(), {
      store: reference,
      distanceKm: referenceDistance,
      pricing: async () => RATES,
    })
    await deliverGnetPrice(row({ idempotency_key: gnetPriceKey(BOOKING_ID, 1765700000123) }), outboxDeps(), {
      store: reprice,
      distanceKm: repriceDistance,
      pricing: async () => RATES,
    })
    const applied = (reprice.applyPrice.mock.calls as any[][])[0][1]
    expect(reference.setReference).toHaveBeenCalledWith(BOOKING_ID, applied.amountEur, REFERENCE_KEY)
    expect((referenceDistance.mock.calls as any[][])[0][2].intermediates).toEqual(
      (repriceDistance.mock.calls as any[][])[0][2].intermediates,
    )
  })

  it('the real store writes the figure and its state under the key filter, and no other column (T-99-09)', async () => {
    const { from, update, eq, select } = referenceDb({ data: [{ booking_id: BOOKING_ID }], error: null })
    await expect(createGnetPriceStore().setReference(BOOKING_ID, 240, REFERENCE_KEY)).resolves.toBe(true)
    expect(from).toHaveBeenCalledWith('gnet_bookings')
    expect(update).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith({ reference_amount_eur: 240, reference_calc_state: 'done' })
    expect(eq.mock.calls).toEqual([
      ['booking_id', BOOKING_ID],
      ['reference_job_key', REFERENCE_KEY],
    ])
    expect(select).toHaveBeenCalledWith('booking_id')
  })

  it('the real store answers false when another run has taken over (no row under this key)', async () => {
    referenceDb({ data: [], error: null })
    await expect(createGnetPriceStore().setReference(BOOKING_ID, 240, REFERENCE_KEY)).resolves.toBe(false)
  })

  it('the real store marks a given-up run failed under the same key filter', async () => {
    const { from, update, eq } = referenceDb({ data: null, error: null })
    await createGnetPriceStore().markReferenceFailed(BOOKING_ID, REFERENCE_KEY)
    expect(from).toHaveBeenCalledWith('gnet_bookings')
    expect(update).toHaveBeenCalledWith({ reference_calc_state: 'failed' })
    expect(eq.mock.calls).toEqual([
      ['booking_id', BOOKING_ID],
      ['reference_job_key', REFERENCE_KEY],
    ])
  })

  it('the real store reports a database error of either reference write as db_error', async () => {
    referenceDb({ data: null, error: { code: '23514' } })
    await expect(createGnetPriceStore().setReference(BOOKING_ID, 240, REFERENCE_KEY)).rejects.toMatchObject({
      code: 'db_error',
    })
    referenceDb({ data: null, error: { code: '23514' } })
    await expect(createGnetPriceStore().markReferenceFailed(BOOKING_ID, REFERENCE_KEY)).rejects.toMatchObject({
      code: 'db_error',
    })
  })

  it('a run that another run has overtaken writes nothing and ends skipped reference_superseded', async () => {
    const store = storeOf(context({ status: 'confirmed', agreedAmountEur: 500, amountEur: 500 }))
    store.setReference.mockResolvedValue(false)
    const d = outboxDeps()
    const result = await deliverGnetPrice(referenceRow(), d, {
      store,
      distanceKm: async () => 20,
      pricing: async () => RATES,
    })
    expect(result).toEqual({ outcome: 'skipped', code: 'reference_superseded' })
    expect(d.store.complete.mock.calls).toEqual([[REFERENCE_KEY, 'skipped', 'reference_superseded']])
    expect(store.markReferenceFailed).not.toHaveBeenCalled()
    expect(store.markFailed).not.toHaveBeenCalled()
  })

  it.each([
    ['no waypoint', { pickup: {} }, RATES, 1],
    ['a zero price', {}, { ...RATES, ratePerKm: { business: 0 }, minFare: { business: 0 } }, 1],
    ['five failed attempts', {}, null, GNET_PRICE_MAX_ATTEMPTS],
  ] as const)('a run that gives up (%s) marks its reference state failed before the row ends', async (_label, over, rates, attempts) => {
    const store = storeOf(context({ status: 'confirmed', agreedAmountEur: 500, amountEur: 500, ...over }))
    const d = outboxDeps()
    const result = await deliverGnetPrice(referenceRow({ attempts }), d, {
      store,
      distanceKm: async () => (rates === null ? null : 20),
      pricing: async () => rates ?? RATES,
    })
    expect(result.outcome).toBe('failed')
    expect(store.markReferenceFailed.mock.calls).toEqual([[BOOKING_ID, REFERENCE_KEY]])
    expect(store.markReferenceFailed.mock.invocationCallOrder[0]).toBeLessThan(d.store.complete.mock.invocationCallOrder[0])
    expect(store.markFailed).not.toHaveBeenCalled()
  })

  it('a failed reference mark leaves the outbox row open, so the job runs again', async () => {
    const store = storeOf(context({ pickup: {} }))
    store.markReferenceFailed.mockRejectedValue(new Error('write failed'))
    const d = outboxDeps()
    await expect(deliverGnetPrice(referenceRow(), d, { store, pricing: async () => RATES })).rejects.toThrow(
      'write failed',
    )
    expect(d.store.complete).not.toHaveBeenCalled()
  })
})

describe('deliverGnetPrice - the database has locked the price (WR-03)', () => {
  const run = (store: ReturnType<typeof storeOf>, d = outboxDeps(), over: Partial<OutboxRow> = {}) =>
    deliverGnetPrice(row({ idempotency_key: gnetPriceKey(BOOKING_ID, 1765700000123), ...over }), d, {
      store,
      distanceKm: async () => 20,
      pricing: async () => RATES,
    })

  /** The first read is the one the job prices from; the second is what the office has done since. */
  const lockedStore = (after: GnetPriceContext | null) => {
    const store = storeOf(context(), 'locked')
    store.load.mockResolvedValueOnce(context())
    store.load.mockResolvedValue(after as GnetPriceContext)
    return store
  }

  const expectLocked = (result: unknown, d: ReturnType<typeof outboxDeps>) => {
    expect(result).toEqual({ outcome: 'skipped', code: 'price_locked' })
    expect(d.store.complete.mock.calls).toEqual([[`gnet.price:${BOOKING_ID}:u1765700000`, 'skipped', 'price_locked']])
  }

  it.each([
    ['an agreed price', context({ status: 'confirmed', agreedAmountEur: 240.5, amountEur: null })],
    ['an amount on the booking', context({ status: 'confirmed', amountEur: 241 })],
  ])('with %s the state is settled as done, and no price is written', async (_label, after) => {
    const store = lockedStore(after)
    const d = outboxDeps()
    expectLocked(await run(store, d), d)
    expect(store.load).toHaveBeenCalledTimes(2)
    expect(store.markDone.mock.calls).toEqual([[BOOKING_ID]])
    expect(store.markFailed).not.toHaveBeenCalled()
    expect(store.applyPrice).toHaveBeenCalledTimes(1)
    expect(store.setReference).not.toHaveBeenCalled()
    expect(store.markDone.mock.invocationCallOrder[0]).toBeLessThan(d.store.complete.mock.invocationCallOrder[0])
  })

  it('with no amount at all the office is asked for the partner price, as after a failed price run', async () => {
    const store = lockedStore(context({ status: 'confirmed', amountEur: null }))
    const d = outboxDeps()
    expectLocked(await run(store, d), d)
    expect(store.markFailed.mock.calls).toEqual([[BOOKING_ID]])
    expect(store.markDone).not.toHaveBeenCalled()
    expect(store.setReference).not.toHaveBeenCalled()
    expect(store.markFailed.mock.invocationCallOrder[0]).toBeLessThan(d.store.complete.mock.invocationCallOrder[0])
  })

  it('a booking that is gone by then gets no state write', async () => {
    const store = lockedStore(null)
    const d = outboxDeps()
    expectLocked(await run(store, d), d)
    expect(store.markDone).not.toHaveBeenCalled()
    expect(store.markFailed).not.toHaveBeenCalled()
  })

  it('a failed state write leaves the outbox row open, so the job runs again', async () => {
    const store = lockedStore(context({ status: 'confirmed', amountEur: 241 }))
    store.markDone.mockRejectedValue(new Error('write failed'))
    const d = outboxDeps()
    await expect(run(store, d, { attempts: 1 })).rejects.toThrow('write failed')
    expect(d.store.complete).not.toHaveBeenCalled()
  })

  it.each([
    ['applied', 'applied'],
    ['locked', 'locked'],
    ['skipped', 'skipped'],
    ['something else', 'skipped'],
    [null, 'skipped'],
  ])('the real store reads the answer %s of gnet_apply_price as %s', async (data, expected) => {
    serviceClientMock.mockReturnValueOnce({ rpc: vi.fn(async () => ({ data, error: null })) })
    await expect(
      createGnetPriceStore().applyPrice(BOOKING_ID, { distanceKm: 1, amountEur: 2, amountCzk: 3 }),
    ).resolves.toBe(expected)
  })
})

describe('deliverGnetPrice - a failed reference run leaves the price state alone (Phase 99, D-18, T-99-10)', () => {
  /** A locked trip: the agreed price is on the booking and must stay as it is whatever happens. */
  const locked = (over: Partial<GnetPriceContext> = {}) =>
    storeOf(context({ status: 'confirmed', agreedAmountEur: 500, amountEur: 500, ...over }))

  function expectPriceStateUntouched(store: ReturnType<typeof storeOf>) {
    expect(store.markFailed).not.toHaveBeenCalled()
    expect(store.markDone).not.toHaveBeenCalled()
    expect(store.applyPrice).not.toHaveBeenCalled()
  }

  it('no waypoint: the row fails with no_waypoint and no Google call', async () => {
    const store = locked({ pickup: {} })
    const d = outboxDeps()
    const distanceKm = vi.fn(async () => 20)
    const result = await deliverGnetPrice(referenceRow(), d, { store, distanceKm, pricing: async () => RATES })
    expect(result).toEqual({ outcome: 'failed', code: 'no_waypoint' })
    expect(d.store.complete).toHaveBeenCalledWith(REFERENCE_KEY, 'failed', 'no_waypoint')
    expect(distanceKm).not.toHaveBeenCalled()
    expect(store.setReference).not.toHaveBeenCalled()
    expectPriceStateUntouched(store)
  })

  it('an unroutable stop: the row fails with no_waypoint', async () => {
    const store = locked({ stops: [{}] })
    const result = await deliverGnetPrice(referenceRow(), outboxDeps(), {
      store,
      distanceKm: async () => 20,
      pricing: async () => RATES,
    })
    expect(result).toEqual({ outcome: 'failed', code: 'no_waypoint' })
    expectPriceStateUntouched(store)
  })

  it('a Google failure on the first attempt is retried', async () => {
    const store = locked()
    const d = outboxDeps()
    const result = await deliverGnetPrice(referenceRow(), d, {
      store,
      distanceKm: async () => null,
      pricing: async () => RATES,
    })
    expect(result).toEqual({ outcome: 'rescheduled', code: 'google_failed' })
    expect(d.store.reschedule).toHaveBeenCalledTimes(1)
    expect(d.store.complete).not.toHaveBeenCalled()
    expectPriceStateUntouched(store)
  })

  it('a Google failure on the fifth attempt fails the row only', async () => {
    const store = locked()
    const d = outboxDeps()
    const result = await deliverGnetPrice(referenceRow({ attempts: GNET_PRICE_MAX_ATTEMPTS }), d, {
      store,
      distanceKm: async () => null,
      pricing: async () => RATES,
    })
    expect(result).toEqual({ outcome: 'failed', code: 'price_unavailable' })
    expect(d.store.complete).toHaveBeenCalledWith(REFERENCE_KEY, 'failed', 'price_unavailable')
    expect(d.store.reschedule).not.toHaveBeenCalled()
    expectPriceStateUntouched(store)
  })

  it('a pricing-config failure on the fifth attempt fails the row only', async () => {
    const store = locked()
    const d = outboxDeps()
    const result = await deliverGnetPrice(referenceRow({ attempts: GNET_PRICE_MAX_ATTEMPTS }), d, {
      store,
      distanceKm: async () => 20,
      pricing: async () => {
        throw new Error('db down')
      },
    })
    expect(result).toEqual({ outcome: 'failed', code: 'price_unavailable' })
    expect(d.store.complete).toHaveBeenCalledWith(REFERENCE_KEY, 'failed', 'price_unavailable')
    expectPriceStateUntouched(store)
  })

  it('a zero computed price fails the row and writes no figure', async () => {
    const zeroRates: PricingConfig = { ...RATES, ratePerKm: { business: 0 }, minFare: { business: 0 } }
    const store = locked()
    const result = await deliverGnetPrice(referenceRow(), outboxDeps(), {
      store,
      distanceKm: async () => 20,
      pricing: async () => zeroRates,
    })
    expect(result).toEqual({ outcome: 'failed', code: 'price_unavailable' })
    expect(store.setReference).not.toHaveBeenCalled()
    expectPriceStateUntouched(store)
  })

  it('a failed figure write before the last attempt is rethrown for the normal retry', async () => {
    const store = locked()
    store.setReference.mockRejectedValue(new Error('write failed'))
    const d = outboxDeps()
    await expect(
      deliverGnetPrice(referenceRow({ attempts: 2 }), d, {
        store,
        distanceKm: async () => 20,
        pricing: async () => RATES,
      }),
    ).rejects.toThrow('write failed')
    expect(d.store.complete).not.toHaveBeenCalled()
    expectPriceStateUntouched(store)
  })

  it('a failed figure write on the fifth attempt fails the row only', async () => {
    const store = locked()
    store.setReference.mockRejectedValue(new Error('write failed'))
    const d = outboxDeps()
    const result = await deliverGnetPrice(referenceRow({ attempts: GNET_PRICE_MAX_ATTEMPTS }), d, {
      store,
      distanceKm: async () => 20,
      pricing: async () => RATES,
    })
    expect(result).toEqual({ outcome: 'failed', code: 'price_unavailable' })
    expect(d.store.complete).toHaveBeenCalledWith(REFERENCE_KEY, 'failed', 'price_unavailable')
    expectPriceStateUntouched(store)
  })

  for (const status of ['cancelled', 'completed', 'no_show']) {
    it(`skips booking_closed for a ${status} booking`, async () => {
      const store = locked({ status })
      const distanceKm = vi.fn(async () => 20)
      const result = await deliverGnetPrice(referenceRow(), outboxDeps(), {
        store,
        distanceKm,
        pricing: async () => RATES,
      })
      expect(result).toEqual({ outcome: 'skipped', code: 'booking_closed' })
      expect(distanceKm).not.toHaveBeenCalled()
      expect(store.setReference).not.toHaveBeenCalled()
      expectPriceStateUntouched(store)
    })
  }

  it('skips booking_gone when the booking no longer exists', async () => {
    const store = storeOf(null)
    const result = await deliverGnetPrice(referenceRow(), outboxDeps(), { store })
    expect(result).toEqual({ outcome: 'skipped', code: 'booking_gone' })
    expect(store.setReference).not.toHaveBeenCalled()
    expectPriceStateUntouched(store)
  })

  it('logs the failure with key, outcome and code only', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    try {
      await deliverGnetPrice(referenceRow(), outboxDeps(), { store: locked({ pickup: {} }) })
      expect(spy.mock.calls.map((c) => c.join(' '))).toEqual([
        `[gnet-price] key=${REFERENCE_KEY} outcome=failed code=no_waypoint`,
      ])
    } finally {
      spy.mockRestore()
    }
  })
})

describe('outbox label and hints', () => {
  it('labels the event and explains the give-up codes', () => {
    expect(outboxEventLabel('gnet.price')).toBe('GNet price')
    expect(outboxErrorHint('price_unavailable')).toEqual(expect.any(String))
    expect(outboxErrorHint('no_waypoint')).toEqual(expect.any(String))
  })
})

describe('deliverGnetPrice - a zero price is never written', () => {
  it('gives up with price_unavailable instead of calling applyPrice with a zero', async () => {
    const zeroRates: PricingConfig = { ...RATES, ratePerKm: { business: 0 }, minFare: { business: 0 } }
    const store = storeOf(context())
    const d = outboxDeps()
    const result = await deliverGnetPrice(row(), d, {
      store,
      distanceKm: async () => 20,
      pricing: async () => zeroRates,
    })
    expect(store.applyPrice).not.toHaveBeenCalled()
    expect(store.markFailed).toHaveBeenCalledWith(BOOKING_ID)
    expect(result).toEqual({ outcome: 'failed', code: 'price_unavailable' })
  })
})
