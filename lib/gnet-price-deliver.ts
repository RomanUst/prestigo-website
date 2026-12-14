import type { OutboxRow } from '@/lib/outbox-store'
import { OutboxStoreError } from '@/lib/outbox-store'
import { retryLater, skip, type DispatchResult } from '@/lib/dispatch-outcomes'
import type { DispatchDeps } from '@/lib/lead-sync'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { getPricingConfig } from '@/lib/pricing-config'
import { computeOutboundLegTotal, type PricingConfig } from '@/lib/server-pricing'
import { eurToCzk } from '@/lib/currency'
import { isAirportLocation, type GnetLocationLike } from '@/lib/gnet-location'
import { googleRoutesDistanceKm, resolveWaypoint } from '@/lib/gnet-geo'
import type { VehicleClass } from '@/types/booking'

/**
 * gnet.price handler (Phase 95, plan 95-08, RECV-02, D-15, D-16). Runs ONLY inside the QStash-invoked outbox
 * dispatcher (reachable from lib/lead-sync.ts, never from a request path). The Farm In intake RPC enqueues the
 * row in the same transaction as the booking; this handler computes the Google distance and the starting price
 * AFTER the NEW answer went out, so the answer never depends on Google.
 *
 * The write goes through the gnet_apply_price RPC (compare-and-set): a price the office agreed by hand and a
 * booking that is cancelled, completed or no-show are never overwritten (D-15, D-16). No operator email is sent
 * for a failed calculation; the booking shows the unpriced marker instead (D-15).
 *
 * Logs carry the key (ids only), outcome and code; never an address, name or coordinate.
 */

/** The fifth failed attempt gives up (the global 30-attempt cap is far too patient for a price lookup). */
export const GNET_PRICE_MAX_ATTEMPTS = 5

/** One Google Routes call is cut off after this long. */
const DEFAULT_TIMEOUT_MS = 8000

export interface GnetPriceContext {
  status: string
  /** bookings.amount_eur; null while no price has been written. */
  amountEur: number | null
  /** gnet_bookings.agreed_amount_eur; set when the office agreed a price by hand. */
  agreedAmountEur: number | null
  vehicleClass: VehicleClass
  tripType: 'transfer' | 'hourly'
  hours: number | null
  pickupDate: string
  pickupTime: string
  pickup: GnetLocationLike
  dropOff: GnetLocationLike | null
}

export interface GnetPriceStore {
  /** null when the booking no longer exists. Throws OutboxStoreError('db_error') on a database error. */
  load(bookingId: string): Promise<GnetPriceContext | null>
  applyPrice(
    bookingId: string,
    price: { distanceKm: number | null; amountEur: number; amountCzk: number },
  ): Promise<'applied' | 'skipped'>
  /** Marks gnet_bookings.price_calc_state 'failed' (the calculation gave up). */
  markFailed(bookingId: string): Promise<void>
}

export interface GnetPriceDeps {
  store?: GnetPriceStore
  distanceKm?: typeof googleRoutesDistanceKm
  pricing?: () => Promise<PricingConfig>
  timeoutMs?: number
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asLocation(value: unknown): GnetLocationLike | null {
  return value && typeof value === 'object' ? (value as GnetLocationLike) : null
}

/** Supabase-backed store. The service client is created inside each method, never at module level. */
export function createGnetPriceStore(): GnetPriceStore {
  return {
    async load(bookingId) {
      try {
        const db = createSupabaseServiceClient()
        const { data: booking, error } = await db
          .from('bookings')
          .select('status,amount_eur,vehicle_class,trip_type,hours,pickup_date,pickup_time')
          .eq('id', bookingId)
          .maybeSingle()
        if (error) throw new Error('read')
        if (!booking) return null

        const { data: gnet, error: gnetErr } = await db
          .from('gnet_bookings')
          .select('agreed_amount_eur,raw_payload')
          .eq('booking_id', bookingId)
          .maybeSingle()
        if (gnetErr) throw new Error('read')

        const locations = (gnet?.raw_payload as { locations?: { pickup?: unknown; dropOff?: unknown } } | null)
          ?.locations
        const pickup = asLocation(locations?.pickup)
        const agreed = Number(gnet?.agreed_amount_eur)

        return {
          status: str(booking.status),
          amountEur: typeof booking.amount_eur === 'number' ? booking.amount_eur : null,
          agreedAmountEur: Number.isFinite(agreed) && gnet?.agreed_amount_eur !== null ? agreed : null,
          vehicleClass: booking.vehicle_class as VehicleClass,
          tripType: booking.trip_type === 'hourly' ? 'hourly' : 'transfer',
          hours: typeof booking.hours === 'number' ? booking.hours : null,
          pickupDate: str(booking.pickup_date),
          pickupTime: str(booking.pickup_time),
          pickup: pickup ?? {},
          dropOff: asLocation(locations?.dropOff),
        }
      } catch {
        throw new OutboxStoreError('db_error')
      }
    },

    async applyPrice(bookingId, price) {
      try {
        const db = createSupabaseServiceClient()
        const { data, error } = await db.rpc('gnet_apply_price', {
          p_booking_id: bookingId,
          p_distance_km: price.distanceKm,
          p_amount_eur: price.amountEur,
          p_amount_czk: price.amountCzk,
        })
        if (error) throw new Error('rpc')
        return data === 'applied' ? 'applied' : 'skipped'
      } catch {
        throw new OutboxStoreError('db_error')
      }
    },

    async markFailed(bookingId) {
      try {
        const db = createSupabaseServiceClient()
        const { error } = await db.from('gnet_bookings').update({ price_calc_state: 'failed' }).eq('booking_id', bookingId)
        if (error) throw new Error('write')
      } catch {
        throw new OutboxStoreError('db_error')
      }
    },
  }
}

export async function deliverGnetPrice(
  row: OutboxRow,
  d: DispatchDeps,
  deps: GnetPriceDeps = {},
): Promise<DispatchResult> {
  const result = await run(row, d, deps)
  console.log(`[gnet-price] key=${row.idempotency_key} outcome=${result.outcome} code=${result.code ?? '-'}`)
  return result
}

async function run(row: OutboxRow, d: DispatchDeps, deps: GnetPriceDeps): Promise<DispatchResult> {
  const store = deps.store ?? createGnetPriceStore()
  const distanceKmFn = deps.distanceKm ?? googleRoutesDistanceKm
  const pricing = deps.pricing ?? getPricingConfig

  const ctx = await store.load(row.aggregate_id)
  if (!ctx) return skip(row, d, 'booking_gone')

  const isHourly = ctx.tripType === 'hourly'
  const origin = resolveWaypoint(ctx.pickup)
  const destination = ctx.dropOff ? resolveWaypoint(ctx.dropOff) : null

  let distanceKm: number | null = null
  if (!isHourly && origin && destination) {
    distanceKm = await distanceKmFn(origin, destination, {
      signal: AbortSignal.timeout(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    })
  }
  if (!isHourly && distanceKm === null) return retryLater(row, 'google_failed', d)

  const rates = await pricing()
  const isAirport = isAirportLocation(ctx.pickup) || (ctx.dropOff !== null && isAirportLocation(ctx.dropOff))
  const price = computeOutboundLegTotal(
    ctx.vehicleClass,
    distanceKm,
    isHourly ? (ctx.hours ?? 0) : 0,
    0,
    ctx.tripType,
    ctx.pickupDate,
    ctx.pickupTime,
    isAirport,
    rates,
  )

  const applied = await store.applyPrice(row.aggregate_id, {
    distanceKm: distanceKm === null ? null : Math.round(distanceKm * 10) / 10,
    amountEur: Math.round(price),
    amountCzk: eurToCzk(price),
  })
  if (applied === 'skipped') return skip(row, d, 'agreed_price')

  await d.store.complete(row.idempotency_key, 'sent', null)
  return { outcome: 'sent' }
}
