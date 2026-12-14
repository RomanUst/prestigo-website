// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any -- partial dispatcher doubles are intentionally loose */
/**
 * Phase 95, plan 95-08 (RECV-02, D-15, D-16): the gnet.price outbox job turns a pending GNet booking into a
 * stored distance and starting price after the Farm In answer. Everything is injected (store, Google distance,
 * pricing config); no network call, no database.
 */
import { describe, it, expect, vi } from 'vitest'
import { dispatchOutboxKey } from '@/lib/lead-sync'
import { parseOutboxKey, gnetPriceKey } from '@/lib/outbox'
import {
  deliverGnetPrice,
  GNET_PRICE_MAX_ATTEMPTS,
  type GnetPriceContext,
  type GnetPriceStore,
} from '@/lib/gnet-price-deliver'
import { computeOutboundLegTotal } from '@/lib/server-pricing'
import { eurToCzk } from '@/lib/currency'
import type { PricingConfig } from '@/lib/server-pricing'
import type { OutboxRow } from '@/lib/outbox-store'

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
    ...over,
  }
}

function storeOf(ctx: GnetPriceContext | null, applied: 'applied' | 'skipped' = 'applied') {
  return {
    load: vi.fn(async () => ctx),
    applyPrice: vi.fn(async () => applied),
    markFailed: vi.fn(async () => undefined),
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
