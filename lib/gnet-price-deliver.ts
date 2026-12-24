import type { OutboxRow } from '@/lib/outbox-store'
import { OutboxStoreError } from '@/lib/outbox-store'
import { retryLater, skip, type DispatchResult } from '@/lib/dispatch-outcomes'
import type { DispatchDeps } from '@/lib/lead-sync'
import { parseOutboxKey } from '@/lib/outbox'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { getPricingConfig } from '@/lib/pricing-config'
import { computeOutboundLegTotal, type PricingConfig } from '@/lib/server-pricing'
import { eurToCzk } from '@/lib/currency'
import { isAirportLocation, type GnetLocationLike } from '@/lib/gnet-location'
import { googleRoutesDistanceKm, resolveWaypoint, type Waypoint } from '@/lib/gnet-geo'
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
 * After the office has confirmed (or CONFIRMED was delivered) the database answers locked and the job writes no
 * price (Phase 99, D-18). It only settles price_calc_state, so that no booking reads "price pending" for ever: 'done'
 * when the booking carries a price, 'failed' (the office enters the partner price) when it does not.
 *
 * Reference mode (Phase 99, plan 99-03, D-18): a c-tagged row computes the price of the trip as it now stands, for
 * the office to compare with an agreed or already delivered price. It writes only
 * gnet_bookings.reference_amount_eur and reference_calc_state: never the booking price, its distance or
 * price_calc_state. The figure belongs to the newest reference run: both writes happen only while
 * gnet_bookings.reference_job_key is still this row's key.
 *
 * Logs carry the key (ids only), outcome and code; never an address, name or coordinate.
 */

/**
 * The fifth failed attempt gives up, whatever failed: Google, the pricing config, a database call or an exception
 * (the global 30-attempt cap is far too patient for a price lookup).
 */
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
  /** raw_payload.locations.stops in the order the partner sent them; [] when there are none (Phase 96, RECV-06). */
  stops: GnetLocationLike[]
}

export interface GnetPriceStore {
  /** null when the booking no longer exists. Throws OutboxStoreError('db_error') on a database error. */
  load(bookingId: string): Promise<GnetPriceContext | null>
  applyPrice(
    bookingId: string,
    price: { distanceKm: number | null; amountEur: number; amountCzk: number },
  ): Promise<'applied' | 'skipped' | 'locked'>
  /** Marks gnet_bookings.price_calc_state 'failed' (the calculation gave up). */
  markFailed(bookingId: string): Promise<void>
  /** Marks gnet_bookings.price_calc_state 'done' (a price is on the booking; nothing left to calculate). */
  markDone(bookingId: string): Promise<void>
  /**
   * Writes gnet_bookings.reference_amount_eur, the figure next to a locked price (D-18), and reference_calc_state
   * 'done', only while reference_job_key is still jobKey. false: a newer run has taken over, nothing was written.
   */
  setReference(bookingId: string, amountEur: number, jobKey: string): Promise<boolean>
  /** Marks reference_calc_state 'failed' (the reference run gave up), under the same key filter. */
  markReferenceFailed(bookingId: string, jobKey: string): Promise<void>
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

        const locations = (
          gnet?.raw_payload as { locations?: { pickup?: unknown; dropOff?: unknown; stops?: unknown } } | null
        )?.locations
        // A missing or non-array value means no stops. Array order is kept: it is the order Google routes through.
        const stops = Array.isArray(locations?.stops)
          ? (locations.stops as unknown[]).map((s) => asLocation(s) ?? {})
          : []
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
          stops,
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
        return data === 'applied' || data === 'locked' ? data : 'skipped'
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

    async markDone(bookingId) {
      try {
        const db = createSupabaseServiceClient()
        const { error } = await db.from('gnet_bookings').update({ price_calc_state: 'done' }).eq('booking_id', bookingId)
        if (error) throw new Error('write')
      } catch {
        throw new OutboxStoreError('db_error')
      }
    },

    async setReference(bookingId, amountEur, jobKey) {
      try {
        const db = createSupabaseServiceClient()
        // One UPDATE with both filters: the check and the write cannot be separated by a newer run.
        const { data, error } = await db
          .from('gnet_bookings')
          .update({ reference_amount_eur: amountEur, reference_calc_state: 'done' })
          .eq('booking_id', bookingId)
          .eq('reference_job_key', jobKey)
          .select('booking_id')
        if (error) throw new Error('write')
        return Array.isArray(data) && data.length > 0
      } catch {
        throw new OutboxStoreError('db_error')
      }
    },

    async markReferenceFailed(bookingId, jobKey) {
      try {
        const db = createSupabaseServiceClient()
        const { error } = await db
          .from('gnet_bookings')
          .update({ reference_calc_state: 'failed' })
          .eq('booking_id', bookingId)
          .eq('reference_job_key', jobKey)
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

const CLOSED_STATUSES = new Set(['cancelled', 'completed', 'no_show'])

/** A c-tagged row computes the reference figure (D-18) instead of the booking price. */
function isReferenceRun(row: OutboxRow): boolean {
  return parseOutboxKey(row.idempotency_key)?.tag?.startsWith('c') ?? false
}

/**
 * Retrying cannot help: end the row visibly and mark the booking's price as failed. No email (D-15).
 * A reference run marks its reference figure failed instead: the booking's own price did not fail (D-18).
 */
async function giveUp(
  row: OutboxRow,
  d: DispatchDeps,
  store: GnetPriceStore,
  code: string,
): Promise<DispatchResult> {
  // The booking is marked first: once the outbox row is terminal nothing runs again, so a failed mark after it
  // would leave the state "pending" for good. If the mark throws, the row is still open and the job is retried.
  if (isReferenceRun(row)) await store.markReferenceFailed(row.aggregate_id, row.idempotency_key)
  else await store.markFailed(row.aggregate_id)
  await d.store.complete(row.idempotency_key, 'failed', code)
  return { outcome: 'failed', code }
}

/**
 * gnet_apply_price answered locked: the office confirmed while the job was on its way, so no price is written. The
 * UPDATE that queued the job may have left the state 'pending' with the amount cleared, and nothing else would ever end
 * it. The booking is read again (the office may have entered a price since the job started) and the state says what is
 * true, marked before the row is completed, as in giveUp.
 */
async function settleLocked(row: OutboxRow, d: DispatchDeps, store: GnetPriceStore): Promise<DispatchResult> {
  const ctx = await store.load(row.aggregate_id)
  if (ctx) {
    const priced = (ctx.agreedAmountEur ?? 0) > 0 || (ctx.amountEur ?? 0) > 0
    if (priced) await store.markDone(row.aggregate_id)
    else await store.markFailed(row.aggregate_id)
  }
  return skip(row, d, 'price_locked')
}

/** A transient failure: retry with the outbox backoff until the fifth attempt, then give up. */
async function retryOrGiveUp(
  row: OutboxRow,
  d: DispatchDeps,
  store: GnetPriceStore,
  code: string,
): Promise<DispatchResult> {
  if (row.attempts >= GNET_PRICE_MAX_ATTEMPTS) return giveUp(row, d, store, 'price_unavailable')
  return retryLater(row, code, d)
}

/**
 * Every failure of this job respects the five-attempt cap, not only the ones the body handles itself: anything
 * thrown (a database call, the pricing engine) on the last attempt gives up (see giveUp), instead of falling to
 * the generic retry with its 30 attempts.
 */
async function run(row: OutboxRow, d: DispatchDeps, deps: GnetPriceDeps): Promise<DispatchResult> {
  const store = deps.store ?? createGnetPriceStore()
  try {
    return await price(row, d, deps, store)
  } catch (err) {
    if (row.attempts >= GNET_PRICE_MAX_ATTEMPTS) return giveUp(row, d, store, 'price_unavailable')
    throw err
  }
}

async function price(
  row: OutboxRow,
  d: DispatchDeps,
  deps: GnetPriceDeps,
  store: GnetPriceStore,
): Promise<DispatchResult> {
  const distanceKmFn = deps.distanceKm ?? googleRoutesDistanceKm
  const pricing = deps.pricing ?? getPricingConfig

  const ctx = await store.load(row.aggregate_id)
  if (!ctx) return skip(row, d, 'booking_gone')
  if (CLOSED_STATUSES.has(ctx.status)) return skip(row, d, 'booking_closed')
  const tag = parseOutboxKey(row.idempotency_key)?.tag ?? null
  const isReference = isReferenceRun(row)
  // A booking that already carries its price has nothing left to calculate: the state says so, not "pending".
  // A reference run computes next to it: its figure is for the office to compare, not a price (D-18).
  if (!isReference && ctx.agreedAmountEur !== null && ctx.agreedAmountEur > 0) {
    await store.markDone(row.aggregate_id)
    return skip(row, d, 'agreed_price')
  }
  // The first job (no tag) prices once; a tagged row is an explicit request to compute again.
  if (tag === null && ctx.amountEur !== null) {
    await store.markDone(row.aggregate_id)
    return skip(row, d, 'already_priced')
  }

  const isHourly = ctx.tripType === 'hourly'
  const origin = resolveWaypoint(ctx.pickup)
  const destination = ctx.dropOff ? resolveWaypoint(ctx.dropOff) : null
  if (!origin || (!isHourly && !destination)) return giveUp(row, d, store, 'no_waypoint')

  // Stops matter only for a distance-priced trip (an hourly trip is priced by hours). A stop with nothing to
  // route to means the price would skip it, so give up and let the office enter the partner price (D-12).
  const intermediates: Waypoint[] = []
  if (!isHourly) {
    for (const stop of ctx.stops) {
      const waypoint = resolveWaypoint(stop)
      if (!waypoint) return giveUp(row, d, store, 'no_waypoint')
      intermediates.push(waypoint)
    }
  }

  let distanceKm: number | null = null
  if (!isHourly && destination) {
    distanceKm = await distanceKmFn(origin, destination, {
      signal: AbortSignal.timeout(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      intermediates,
    })
    if (distanceKm === null) return retryOrGiveUp(row, d, store, 'google_failed')
  }

  let rates: PricingConfig
  try {
    rates = await pricing()
  } catch {
    return retryOrGiveUp(row, d, store, 'pricing_config')
  }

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
  const amountEur = Math.round(price)
  const amountCzk = eurToCzk(price)
  // gnet_apply_price refuses a zero or negative amount; never call it with one.
  if (!Number.isFinite(amountEur) || amountEur <= 0 || amountCzk <= 0) return giveUp(row, d, store, 'price_unavailable')

  if (isReference) {
    const written = await store.setReference(row.aggregate_id, amountEur, row.idempotency_key)
    if (!written) return skip(row, d, 'reference_superseded')
  } else {
    const applied = await store.applyPrice(row.aggregate_id, {
      distanceKm: distanceKm === null ? null : Math.round(distanceKm * 10) / 10,
      amountEur,
      amountCzk,
    })
    if (applied === 'locked') return settleLocked(row, d, store)
    if (applied === 'skipped') return skip(row, d, 'agreed_price')
  }

  await d.store.complete(row.idempotency_key, 'sent', null)
  return { outcome: 'sent' }
}
