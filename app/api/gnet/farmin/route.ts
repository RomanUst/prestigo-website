// Phase 49: GNet Farm In webhook endpoint.
// Pricing uses the SAME engine as /api/calculate-price:
//   distanceKm × ratePerKm (admin-configured) + airport fee + night/holiday coefficients + minFare clamp.
// Distance comes from Google Routes API.

import { timingSafeEqual } from 'crypto'
import { after } from 'next/server'
import { z } from 'zod'
import { enforceMaxBody } from '@/lib/request-guards'
import { lookupGnetVehicleType } from '@/lib/gnet-vehicle-types'
import { GNET_TYPE_RE } from '@/lib/gnet-admin-schemas'
import { generateBookingReference } from '@/lib/booking-reference'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { lookupReplay, runIntake, intakeSuccess, findBookingForCancel, isClosedBookingStatus } from '@/lib/gnet-intake'
import { dispatchAfterResponse, enqueueOutboxEvent, gnetPriceKey } from '@/lib/outbox'
import { isPickupInPast, resolvePickupTimezone } from '@/lib/gnet-pickup-timezone'
import { getPricingConfig } from '@/lib/pricing-config'
import { computeOutboundLegTotal } from '@/lib/server-pricing'
import { googleRoutesDistanceKm, resolveWaypoint, type Waypoint } from '@/lib/gnet-geo'
import { isAirportLocation } from '@/lib/gnet-location'
import type { VehicleClass } from '@/types/booking'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_BODY_BYTES = 50_000

// GNet's unpriced success reply keeps the totalAmount key with an empty string (UPDATE reply).
const UNPRICED = ''

// ── Zod schemas (actual GNet payload format) ───────────────────────────────
// WR-05: partner free text is bounded before it reaches the booking, the admin, the driver screen and Google.
// The limits mirror the CHECKs of booking_location_parts (migration 106).
const line = (max: number) => z.string().max(max).optional()
const GnetLocationSchema = z
  .object({
    address:  line(500),
    lat:      line(32),
    lon:      line(32),
    locationType: line(40),
    country:  line(100),
    city:     line(200),
    state:    line(200),
    zipCode:  line(40),
    landmark: line(500),
    time:     line(40),
    specialInstructions: line(2000),
    flightInfo: z
      .object({
        airlineCode:  z.string().optional(),
        flightNumber: z.string().optional(),
      })
      .optional(),
  })
  .passthrough()

// SEC-09: strict field validation prevents SMTP header injection via email field
// and data corruption via oversized strings. No .passthrough() — unknown keys rejected.
const NO_CRLF = /^[^\r\n]*$/
// GNet sends the passenger email blank (or not an address at all) when the partner has none, e.g. the fleet
// "Test Reservation" form. That is no reason to refuse the trip: the value is dropped and the booking gets the
// placeholder address. Anything that survives is a valid one-line address, so SEC-09 still holds.
const StrictEmail = z.string().email().max(200).regex(NO_CRLF)
const PassengerEmail = z.preprocess((value) => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return StrictEmail.safeParse(trimmed).success ? trimmed : undefined
}, z.string().optional())
const GnetPassengerSchema = z.object({
  firstName:   z.string().max(100).regex(NO_CRLF).optional(),
  lastName:    z.string().max(100).regex(NO_CRLF).optional(),
  email:       PassengerEmail,
  phoneNumber: z.string().max(30).regex(NO_CRLF).optional(),
})

export const GnetPayloadSchema = z
  .object({
    griddID:              z.string().min(1).max(200).optional(),
    transactionId:        z.string().min(1).max(200),
    preferredVehicleType: z.string().min(1).max(50),
    locations: z.object({
      pickup:  GnetLocationSchema,
      dropOff: GnetLocationSchema,
      stops:   z.array(GnetLocationSchema).max(20).optional(),
    }),
    runType:           z.string().max(50).optional(),
    totalTripDuration: z.union([z.string(), z.number()]).optional(),
    notes: z
      .array(z.object({ context: z.string().optional(), message: z.string().optional() }).passthrough())
      .max(20)
      .optional(),
    passengerCount: z.union([z.string(), z.number()]).optional(),
    passengers:     z.array(GnetPassengerSchema).optional(),
    reservationType: z.string().max(50).optional(),
    luggageCount:        z.union([z.string(), z.number()]).optional(),
    specialInstructions: z.string().optional(),
    namesignInstructions: z.string().optional(),
    account: z
      .object({
        // T-95-37: one line only and bounded, because these values reach the partner record and an operator email.
        accountName:   z.string().max(200).regex(NO_CRLF).optional(),
        accountNumber: z.string().max(100).regex(NO_CRLF).optional(),
        callerName:    z.string().max(200).regex(NO_CRLF).optional(),
      })
      .passthrough()
      .optional(),
    affiliateReservation: z
      .object({
        requesterResNo: z.string().max(200).optional(),
        providerResNo:  z.string().optional(),
        requesterId:    z.string().max(200).optional(),
        providerId:     z.string().optional(),
        status:         z.string().optional(),
        action:         z.string().optional(),
      })
      .optional(),
  })
  .passthrough()

export type GnetPayload = z.infer<typeof GnetPayloadSchema>

// ── Auth ───────────────────────────────────────────────────────────────────
function verifyBasicAuth(authHeader: string | null): boolean {
  const key    = process.env.GNET_WEBHOOK_KEY?.trim()
  const secret = process.env.GNET_WEBHOOK_SECRET?.trim()
  if (!key || !secret || !authHeader) return false
  if (!authHeader.startsWith('Basic ')) return false
  const expected = `Basic ${Buffer.from(`${key}:${secret}`).toString('base64')}`
  if (authHeader.length !== expected.length) return false
  try {
    return timingSafeEqual(Buffer.from(authHeader), Buffer.from(expected))
  } catch {
    return false
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────
function businessFailure(message: string): Response {
  // GNet retries on non-2xx — business failures are 200 with success:false (infrastructure failures: infraFailure).
  return Response.json({ success: false, message }, { status: 200 })
}

/**
 * WR-04: our own infrastructure failed (a read or write did not go through). That is not a business decision,
 * so it is not a final refusal: 503 lets GNet retry, and NEW, UPDATE and CANCEL are all safe to repeat.
 */
function infraFailure(message: string): Response {
  return Response.json({ success: false, message }, { status: 503 })
}

function parsePickupDateTime(isoStr: string): { date: string; time: string } | null {
  const match = isoStr.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/)
  if (!match) return null
  return { date: match[1], time: match[2] }
}

const NOTES_MAX = 1000

/**
 * Everything the partner wrote for the trip, in one text for the booking's notes:
 * the account it is billed to, trip notes, name sign, pickup and drop-off notes.
 */
function buildNotes(data: GnetPayload, isExact: boolean): string | null {
  const clean = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')
  const account = clean(data.account?.accountName) || clean(data.account?.accountNumber)
  const accountNumber = clean(data.account?.accountNumber)
  const requested = data.preferredVehicleType.trim().toUpperCase()
  const stops = (data.locations.stops ?? []).map((stop, i) => {
    const where = clean(stop.address) || clean(stop.landmark)
    const note = clean(stop.specialInstructions)
    return where || note ? `Stop ${i + 1}: ${where}${note ? ` (${note})` : ''}` : ''
  })
  const partnerNotes = (data.notes ?? []).map((n) => {
    const message = clean(n.message)
    const context = clean(n.context).toLowerCase()
    return message ? `${context ? context.charAt(0).toUpperCase() + context.slice(1) : 'Partner'} note: ${message}` : ''
  })
  const lines = [
    account ? `GNet account: ${account}${accountNumber && accountNumber !== account ? ` (${accountNumber})` : ''}` : '',
    isExact ? '' : `Requested vehicle type: ${requested}`,
    clean(data.specialInstructions) ? `Trip notes: ${clean(data.specialInstructions)}` : '',
    clean(data.namesignInstructions) ? `Name sign: ${clean(data.namesignInstructions)}` : '',
    clean(data.locations.pickup.specialInstructions) ? `Pickup notes: ${clean(data.locations.pickup.specialInstructions)}` : '',
    ...stops,
    clean(data.locations.dropOff.specialInstructions) ? `Drop-off notes: ${clean(data.locations.dropOff.specialInstructions)}` : '',
    ...partnerNotes,
  ].filter(Boolean)
  if (lines.length === 0) return null
  return lines.join('\n').slice(0, NOTES_MAX)
}

function buildFlightNumber(data: GnetPayload): string | null {
  const f = data.locations.pickup.flightInfo ?? data.locations.dropOff.flightInfo
  const flight = `${f?.airlineCode ?? ''}${f?.flightNumber ?? ''}`.replace(/[^A-Za-z0-9]/g, '')
  return flight ? flight.slice(0, 20) : null
}

// QUOTE is the one action that waits for Google, and only inside a fixed window (D-17): GNet gives a Farm In
// request 3 seconds, so Google gets whatever is left of 2.2 s; with less than 0.4 s left it is not asked at all.
const QUOTE_WINDOW_MS = 2200
const QUOTE_MIN_WAIT_MS = 400

type PriceResult =
  | { ok: true; price: number }
  | { ok: false; message: string }

/**
 * Distance via Google Routes (bounded by the time budget) plus the admin pricing engine, same as
 * /api/calculate-price. Used by QUOTE only: a NEW and an UPDATE never call this (RECV-02). GNet bookings
 * are NOT subject to coverage zone restrictions; zone gating only applies to public website quotes.
 * An hourly hire is priced by time, so it needs no route. Never answers with a guessed price.
 */
async function quoteTrip(args: {
  data: GnetPayload
  vehicleClass: VehicleClass
  dt: { date: string; time: string }
  hours: number
  tripType: 'transfer' | 'hourly'
  isHourly: boolean
  originCoords: Waypoint
  destCoords: Waypoint | null
  startedAt: number
}): Promise<PriceResult> {
  const { data, vehicleClass, dt, hours, tripType, isHourly, originCoords, destCoords, startedAt } = args

  let rates
  try {
    rates = await getPricingConfig()
  } catch {
    console.error('[gnet-farmin] getPricingConfig failed')
    return { ok: false, message: 'Pricing config unavailable' }
  }

  let distanceKm: number | null = null
  if (!isHourly) {
    if (!destCoords) return { ok: false, message: 'Price not available right now' }
    // D-17: when the window is (nearly) spent, answer the refusal at once instead of waiting on Google (WR-02).
    const remainingMs = QUOTE_WINDOW_MS - (Date.now() - startedAt)
    if (remainingMs < QUOTE_MIN_WAIT_MS) return { ok: false, message: 'Price not available right now' }
    distanceKm = await googleRoutesDistanceKm(originCoords, destCoords, { signal: AbortSignal.timeout(remainingMs) })
    if (distanceKm === null) return { ok: false, message: 'Price not available right now' }
  }

  const isAirport = isAirportLocation(data.locations.pickup) || isAirportLocation(data.locations.dropOff)
  const price = computeOutboundLegTotal(
    vehicleClass, distanceKm, hours, 0, tripType, dt.date, dt.time, isAirport, rates,
  )
  if (!Number.isFinite(price) || price <= 0) return { ok: false, message: 'Price not available right now' }
  return { ok: true, price }
}

// ── Handlers ───────────────────────────────────────────────────────────────
export function GET(req: Request): Response {
  // SEC-19: require Basic Auth even for health-check to avoid confirming endpoint existence.
  if (!verifyBasicAuth(req.headers.get('authorization'))) {
    return new Response('Unauthorized', { status: 401 })
  }
  return Response.json({ success: true }, { status: 200 })
}

export async function POST(req: Request): Promise<Response> {
  const startedAt = Date.now()

  // 1. Body-size guard
  const tooBig = enforceMaxBody(req, MAX_BODY_BYTES)
  if (tooBig) return tooBig

  // 2. Basic Auth
  if (!verifyBasicAuth(req.headers.get('authorization'))) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // 3. Parse JSON
  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return businessFailure('Invalid JSON payload')
  }

  // 4. Zod validation
  const parsed = GnetPayloadSchema.safeParse(raw)
  if (!parsed.success) {
    // Issue paths only: the rejected values are partner data and never reach the log.
    console.error('[gnet-farmin] zod validation failed', parsed.error.issues.map((i) => i.path.join('.')))
    return businessFailure('Invalid payload schema')
  }

  // 5. griddID verification — only when present in payload.
  // GRDD's verifyFleet flow omits griddID; Basic Auth already proves the
  // request comes from GNet, so a missing griddID is acceptable.
  const expectedGriddID = process.env.GNET_GRIDDID?.replace(/\\n$/, '').trim()
  if (parsed.data.griddID && expectedGriddID && parsed.data.griddID !== expectedGriddID) {
    return businessFailure('Unknown griddID')
  }

  // 5b. Cancellation branch — affiliateReservation.action === 'CANCEL'.
  // Find existing booking by transaction_id and flip status to 'cancelled'.
  const action = parsed.data.affiliateReservation?.action?.toUpperCase()
  if (action === 'CANCEL') {
    const supabase = createSupabaseServiceClient()
    // The lookup waits on the intake's advisory lock, so a CANCEL racing the NEW that is still committing
    // finds that booking (RECV-01).
    const found = await findBookingForCancel(supabase, parsed.data.transactionId)
    if (!found.ok) return infraFailure('Internal error (cancel)')
    if (!found.bookingId) {
      // Nothing to cancel on our side — say so explicitly (GNet: success:false + reason).
      return businessFailure('No matching reservation')
    }
    const existingGnet = { booking_id: found.bookingId }

    // A partner CANCEL never rewrites a finished trip: completed and no_show are terminal (D-09).
    const { data: cancelled, error: cancelErr } = await supabase
      .from('bookings')
      .update({ status: 'cancelled' })
      .eq('id', existingGnet.booking_id)
      .not('status', 'in', '(completed,no_show)')
      .select('booking_reference')
      .maybeSingle()

    if (!cancelErr && !cancelled) {
      const { data: finished } = await supabase
        .from('bookings')
        .select('booking_reference, status')
        .eq('id', existingGnet.booking_id)
        .maybeSingle()
      if (finished && (finished.status === 'completed' || finished.status === 'no_show')) {
        console.warn('[gnet-farmin] cancel ignored, booking already final', {
          bookingId: existingGnet.booking_id,
          status: finished.status,
        })
        // The trip is over, so the cancellation is refused: success:false with the reason.
        return businessFailure('Reservation already finished')
      }
    }

    if (cancelErr) {
      console.error(`[gnet-farmin] cancel failed code=${cancelErr.code ?? 'unknown'}`)
      return infraFailure('Internal error (cancel)')
    }
    if (!cancelled) {
      console.error('[gnet-farmin] cancel matched no row')
      return businessFailure('Internal error (cancel)')
    }

    return Response.json(
      {
        success:       true,
        reservationId: cancelled.booking_reference,
        transactionId: parsed.data.transactionId,
      },
      { status: 200 },
    )
  }

  // 5c. What kind of request is this? A QUOTE is priced and never stored, an UPDATE changes a stored
  // reservation, everything else is a NEW. Only QUOTE talks to Google, and only inside its time budget (RECV-02).
  const isQuote  = parsed.data.reservationType?.toUpperCase() === 'QUOTE'
  const isUpdate = !isQuote && action === 'UPDATE'
  const isNew    = !isQuote && !isUpdate
  const transactionId = parsed.data.transactionId
  const supabase = createSupabaseServiceClient()

  // 5d. Replay first (RECV-01): a NEW that was already accepted gets its original reservation number back,
  // even when its pickup has passed in the meantime or its vehicle mapping has been removed. The replay
  // lookup and the vehicle type lookup start together (two reads, one wait); the replay result is judged first.
  const requestedType = parsed.data.preferredVehicleType.trim().toUpperCase()
  let typeLookup: Awaited<ReturnType<typeof lookupGnetVehicleType>>
  if (isNew) {
    const [replay, lookup] = await Promise.all([
      lookupReplay(supabase, transactionId),
      lookupGnetVehicleType(supabase, requestedType),
    ])
    if (!replay.ok) return infraFailure('Internal error (lookup)')
    if (replay.hit) {
      // WR-03: a reservation we hold as cancelled or finished is not "booked"; say so instead of success.
      if (isClosedBookingStatus(replay.hit.status)) return businessFailure('Reservation is cancelled or already finished')
      return intakeSuccess(replay.hit.bookingReference, transactionId)
    }
    typeLookup = lookup
  } else {
    typeLookup = await lookupGnetVehicleType(supabase, requestedType)
  }

  // 6. Vehicle type mapping: the admin-managed table decides what is offered (MAP-01, D-07).
  if (!typeLookup.ok) {
    if (typeLookup.reason === 'db_error') return infraFailure('Internal error (vehicle type)')
    return businessFailure(
      GNET_TYPE_RE.test(requestedType) ? `Vehicle type ${requestedType} is not offered` : 'Vehicle type is not offered',
    )
  }
  const vehicleClass: VehicleClass = typeLookup.vehicleClass
  const mappingExact = typeLookup.isExact

  // 7. Parse pickup date/time
  const pickupTimeRaw = parsed.data.locations.pickup.time
  if (!pickupTimeRaw) {
    return businessFailure('Missing pickup time')
  }
  const dt = parsePickupDateTime(pickupTimeRaw)
  if (!dt) {
    return businessFailure('Invalid pickup time format')
  }

  // 7b. A pickup time that has already passed is refused (GNet certification check). "Passed" is judged on
  // the wall clock at the pickup location (D-12); a location whose zone cannot be told is judged in Prague
  // (D-13). The partner's date and time are stored exactly as sent, never converted (D-11).
  const pickupTz = resolvePickupTimezone(parsed.data.locations.pickup)
  if (isPickupInPast(dt.date, dt.time, pickupTz.tz)) {
    return businessFailure('Pickup time is in the past')
  }

  // 7c. Hourly hire: GNet sends runType HOURLY with the duration in minutes.
  const isHourly = parsed.data.runType?.toUpperCase() === 'HOURLY'
  const durationMin = Number(parsed.data.totalTripDuration)
  const hours = isHourly
    ? Math.min(24, Math.max(1, Math.ceil((Number.isFinite(durationMin) && durationMin > 0 ? durationMin : 60) / 60)))
    : 0
  const tripType: 'transfer' | 'hourly' = isHourly ? 'hourly' : 'transfer'

  // 8. The location must at least say where it is. Pure checks: no Google here.
  const originCoords = resolveWaypoint(parsed.data.locations.pickup)
  const destCoords   = resolveWaypoint(parsed.data.locations.dropOff)
  if (!originCoords) return businessFailure('Cannot resolve pickup coordinates')
  if (!destCoords && !isHourly) return businessFailure('Cannot resolve dropoff coordinates')

  // 9. QUOTE branch — priced with Google (inside the time budget) and the admin pricing, no DB writes.
  if (isQuote) {
    const priced = await quoteTrip({
      data: parsed.data, vehicleClass, dt, hours, tripType, isHourly, originCoords, destCoords, startedAt,
    })
    if (!priced.ok) return businessFailure(priced.message)
    return Response.json(
      {
        success:       true,
        reservationId: generateBookingReference(),
        totalAmount:   priced.price.toFixed(2),
        transactionId,
      },
      { status: 200 },
    )
  }

  // 10. BOOKING / UPDATE branch
  // The price is NOT part of the NEW answer: gnet_intake_new stores the booking unpriced and the
  // gnet.price job computes the starting figure after the reply. It goes out to GNet only with the
  // CONFIRMED status push (lib/gnet-push.ts). Only an explicit QUOTE request is answered with a price.
  const firstPassenger = parsed.data.passengers?.[0]
  const passengerRaw =
    typeof parsed.data.passengerCount === 'string'
      ? parseInt(parsed.data.passengerCount, 10)
      : parsed.data.passengerCount
  // The database column is an integer: a fraction, a negative or a huge figure must not reach it.
  const passengerCount = Number.isFinite(passengerRaw) ? Math.min(99, Math.max(1, Math.trunc(passengerRaw as number))) : 1

  const gnetResNo = parsed.data.affiliateReservation?.requesterResNo || transactionId

  // An empty or blank address falls back to the landmark, then to the placeholder (WR-05).
  const text = (v: string | undefined) => (v ?? '').trim()
  const originAddress =
    text(parsed.data.locations.pickup.address) || text(parsed.data.locations.pickup.landmark) || 'Unknown pickup'
  const destinationAddress =
    text(parsed.data.locations.dropOff.address) || text(parsed.data.locations.dropOff.landmark) || 'Unknown dropoff'

  const notes = buildNotes(parsed.data, mappingExact)
  const flightNumber = buildFlightNumber(parsed.data)
  const luggageRaw = Number(parsed.data.luggageCount)
  const luggage = Number.isFinite(luggageRaw) ? Math.min(20, Math.max(0, Math.trunc(luggageRaw))) : 0

  // 10a. UPDATE branch — affiliateReservation.action === 'UPDATE'. Never waits on Google (RECV-02, D-15): the flat
  // fields change as sent and a booking without an agreed price is re-priced in the background by the gnet.price
  // job. With no stored booking the UPDATE is taken as a NEW. The full UPDATE rework (time, vehicle and route
  // changes with the office) belongs to Phase 99.
  type StoredGnet = { booking_id: string; agreed_amount_eur?: unknown }

  // A failed read is NOT "no stored booking": the caller must refuse, never fall through to the intake (CR-01).
  const readStored = async (): Promise<{ ok: true; row: StoredGnet | null } | { ok: false }> => {
    const { data, error } = await supabase
      .from('gnet_bookings')
      .select('booking_id, agreed_amount_eur')
      .eq('transaction_id', transactionId)
      .maybeSingle()
    if (error) {
      console.error(`[gnet-farmin] update lookup failed code=${error.code ?? 'unknown'}`)
      return { ok: false }
    }
    return { ok: true, row: (data as StoredGnet | null) ?? null }
  }

  const applyUpdate = async (stored: StoredGnet): Promise<Response> => {
    const { data: updatedBooking, error: updateErr } = await supabase
      .from('bookings')
      .update({
        pickup_date:         dt.date,
        pickup_time:         dt.time,
        vehicle_class:       vehicleClass,
        trip_type:           tripType,
        hours:               isHourly ? hours : null,
        luggage,
        flight_number:       flightNumber,
        special_requests:    notes,
        origin_address:      originAddress,
        destination_address: destinationAddress,
        passengers:          passengerCount,
        client_first_name:   firstPassenger?.firstName ?? 'GNet',
        client_last_name:    firstPassenger?.lastName ?? 'Partner',
        client_email:        firstPassenger?.email || 'noreply@gnet.local',
        client_phone:        firstPassenger?.phoneNumber || 'unknown',
      })
      .eq('id', stored.booking_id)
      .not('status', 'in', '(cancelled,completed,no_show)')
      .select('booking_reference, status')
      .maybeSingle()

    if (updateErr) {
      console.error(`[gnet-farmin] update failed code=${updateErr.code ?? 'unknown'}`)
      return infraFailure('Internal error (update)')
    }
    if (!updatedBooking) {
      // Cancelled or finished trips are not reopened by a partner update.
      return businessFailure('Reservation is cancelled or already finished')
    }

    // A price already agreed with the partner survives the update untouched; only an un-agreed booking is
    // re-priced, after the reply.
    const agreed = Number(stored.agreed_amount_eur)
    const needsPrice = !(Number.isFinite(agreed) && agreed > 0)

    // The stored figure belongs to the trip as it was before this update. While the booking is still waiting
    // for the office it is cleared, so the admin shows "no price" and the D-16 gate refuses CONFIRMED until the
    // new figure (or an agreed price) is there (WR-01). A booking the office already confirmed keeps its amount.
    if (needsPrice && (updatedBooking as { status?: unknown }).status === 'pending') {
      const { error: clearErr } = await supabase
        .from('bookings')
        .update({ amount_eur: null, amount_czk: 0, distance_km: null })
        .eq('id', stored.booking_id)
        .eq('status', 'pending')
      if (clearErr) {
        console.error(`[gnet-farmin] update price reset failed code=${clearErr.code ?? 'unknown'}`)
        return infraFailure('Internal error (update)')
      }
    }

    // Refresh the audit payload and the snapshot (what the partner asked for, how it was mapped, the pickup zone)
    // BEFORE the job is queued: the job reads its locations from raw_payload, so a failed snapshot write must
    // refuse the update instead of letting the job price the old route (WR-01).
    const { error: snapshotErr } = await supabase
      .from('gnet_bookings')
      .update({
        raw_payload:            parsed.data,
        requested_vehicle_type: requestedType,
        mapped_vehicle_class:   vehicleClass,
        mapping_exact:          mappingExact,
        pickup_tz:              pickupTz.tz,
        pickup_tz_source:       pickupTz.source,
        ...(needsPrice ? { price_calc_state: 'pending' } : {}),
      })
      .eq('booking_id', stored.booking_id)
    if (snapshotErr) {
      console.error(`[gnet-farmin] update snapshot failed code=${snapshotErr.code ?? 'unknown'}`)
      return infraFailure('Internal error (update)')
    }

    if (needsPrice) {
      const key = gnetPriceKey(stored.booking_id, Date.now())
      const queued = await enqueueOutboxEvent({
        eventType: 'gnet.price',
        aggregateType: 'booking',
        aggregateId: stored.booking_id,
        idempotencyKey: key,
      })
      if (queued) {
        dispatchAfterResponse(key)
      } else {
        // No job will price this booking: say so instead of leaving it "pending" for ever. The update stands.
        console.warn('[gnet-farmin] re-price job not queued')
        const { error: markErr } = await supabase
          .from('gnet_bookings')
          .update({ price_calc_state: 'failed' })
          .eq('booking_id', stored.booking_id)
        if (markErr) console.error(`[gnet-farmin] price state not marked code=${markErr.code ?? 'unknown'}`)
      }
    }

    return Response.json(
      {
        success:       true,
        reservationId: updatedBooking.booking_reference,
        totalAmount:   UNPRICED,
        transactionId,
      },
      { status: 200 },
    )
  }

  if (isUpdate) {
    const stored = await readStored()
    if (!stored.ok) return infraFailure('Internal error (update)')
    if (stored.row) return applyUpdate(stored.row)
    // No stored booking: fall through to the intake below.
  }

  // 11. NEW (and an UPDATE for a reservation we do not have): one transaction through gnet_intake_new.
  // Nothing is written by the route itself, so nothing needs to be rolled back by hand (RECV-01).
  const accountNumber = (parsed.data.account?.accountNumber ?? '').trim()
  const accountName   = (parsed.data.account?.accountName ?? '').trim()

  const intake = await runIntake(supabase, {
    transactionId,
    gnetResNo,
    bookingReference: generateBookingReference(),
    booking: {
      trip_type:           tripType,
      hours:               isHourly ? hours : null,
      passengers:          passengerCount,
      luggage,
      flight_number:       flightNumber,
      special_requests:    notes,
      pickup_date:         dt.date,
      pickup_time:         dt.time,
      origin_address:      originAddress,
      destination_address: destinationAddress,
      client_first_name:   firstPassenger?.firstName ?? 'GNet',
      client_last_name:    firstPassenger?.lastName ?? 'Partner',
      client_email:        firstPassenger?.email || 'noreply@gnet.local',
      client_phone:        firstPassenger?.phoneNumber || 'unknown',
    },
    rawPayload:     parsed.data,
    accountNumber,
    accountName,
    requesterId:    parsed.data.affiliateReservation?.requesterId ?? null,
    requestedType,
    mappedClass:    vehicleClass,
    mappingExact,
    pickupTz:       pickupTz.tz,
    pickupTzSource: pickupTz.source,
  })

  if (intake.status === 'res_no_conflict') return businessFailure('This reservation number is already in use')
  if (intake.status === 'error') return infraFailure('Internal error (intake)')
  if (intake.status === 'duplicate') {
    if (!isUpdate) {
      if (isClosedBookingStatus(intake.bookingStatus)) return businessFailure('Reservation is cancelled or already finished')
      return intakeSuccess(intake.bookingReference, transactionId)
    }
    // An UPDATE that met its own NEW under the intake lock has not been applied yet: apply it now, never answer
    // success for a change that was not written (CR-01).
    const stored = await readStored()
    if (!stored.ok || !stored.row) return infraFailure('Internal error (update)')
    return applyUpdate(stored.row)
  }

  // The price is calculated after the answer; the row is already stored as pending (RECV-02).
  dispatchAfterResponse(gnetPriceKey(intake.bookingId))

  // A first reservation from a new account tells the office once (D-03). It runs after the reply; the email
  // module is imported only then, so Resend and the large email module stay off the answer's path.
  if (intake.partnerCreated && accountNumber) {
    const alert = { accountNumber, accountName: accountName || null, bookingReference: intake.bookingReference }
    try {
      after(async () => {
        try {
          const { sendGnetNewPartnerAlert } = await import('@/lib/email')
          await sendGnetNewPartnerAlert(alert)
        } catch {
          console.error('[gnet-farmin] new partner alert failed')
        }
      })
    } catch {
      // No request scope: the partner is flagged "New partner" in the admin anyway.
      console.warn('[gnet-farmin] after() unavailable, new partner alert skipped')
    }
  }
  return intakeSuccess(intake.bookingReference, transactionId)
}
