// Phase 49: GNet Farm In webhook endpoint.
// Pricing uses the SAME engine as /api/calculate-price:
//   distanceKm × ratePerKm (admin-configured) + airport fee + night/holiday coefficients + minFare clamp.
// Distance comes from Google Routes API.

import { timingSafeEqual } from 'crypto'
import { after } from 'next/server'
import { enforceMaxBody } from '@/lib/request-guards'
import { lookupGnetVehicleType } from '@/lib/gnet-vehicle-types'
import { GNET_TYPE_RE } from '@/lib/gnet-admin-schemas'
import { generateBookingReference } from '@/lib/booking-reference'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { lookupReplay, runIntake, intakeSuccess, findBookingForCancel, isClosedBookingStatus } from '@/lib/gnet-intake'
import { dispatchAfterResponse, gnetPriceKey } from '@/lib/outbox'
import { isPickupInPast, resolvePickupTimezone } from '@/lib/gnet-pickup-timezone'
import { getPricingConfig } from '@/lib/pricing-config'
import { computeOutboundLegTotal } from '@/lib/server-pricing'
import { googleRoutesDistanceKm, resolveWaypoint, type Waypoint } from '@/lib/gnet-geo'
import { isAirportLocation } from '@/lib/gnet-location'
import { GnetPayloadSchema, stripUnsafeText, type GnetPayload } from '@/lib/gnet-farmin-schema'
import { buildReservationContent, leadPassengerColumns } from '@/lib/gnet-reservation-content'
import {
  parseCancelAnswer,
  parseUpdateAnswer,
  CANCEL_REFUSED_TEXT,
  UPDATE_REFUSED_TEXT,
  type PartnerCancelOutcome,
  type PartnerUpdateOutcome,
} from '@/lib/gnet-partner-change'
import { newFarmInTrace, safeExchangeId, type FarmInTrace } from '@/lib/gnet-exchange-log'
import { recordInboundExchange } from '@/lib/gnet-exchange-writer'
import type { VehicleClass } from '@/types/booking'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_BODY_BYTES = 50_000

// GNet's unpriced success reply keeps the totalAmount key with an empty string (UPDATE reply).
const UNPRICED = ''

// The Farm In payload schemas live in lib/gnet-farmin-schema.ts (Phase 96); re-exported so importers keep working.
export { GnetPayloadSchema }
export type { GnetPayload }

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
 * An hourly hire is priced by time, so it needs no route (its stops do not matter). Never answers with a guessed price.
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
    // The trip is priced through its stops, in the order sent (RECV-06). A stop that cannot be placed is never
    // skipped or guessed around: the price would be for a different trip, so the answer is the honest refusal.
    const intermediates: Waypoint[] = []
    for (const stop of data.locations.stops ?? []) {
      const point = resolveWaypoint(stop)
      if (!point) return { ok: false, message: 'Price not available right now' }
      intermediates.push(point)
    }
    // D-17: when the window is (nearly) spent, answer the refusal at once instead of waiting on Google (WR-02).
    const remainingMs = QUOTE_WINDOW_MS - (Date.now() - startedAt)
    if (remainingMs < QUOTE_MIN_WAIT_MS) return { ok: false, message: 'Price not available right now' }
    distanceKm = await googleRoutesDistanceKm(originCoords, destCoords, { signal: AbortSignal.timeout(remainingMs), intermediates })
    if (distanceKm === null) return { ok: false, message: 'Price not available right now' }
  }

  const isAirport = isAirportLocation(data.locations.pickup) || isAirportLocation(data.locations.dropOff)
  const price = computeOutboundLegTotal(
    vehicleClass, distanceKm, hours, 0, tripType, dt.date, dt.time, isAirport, rates,
  )
  if (!Number.isFinite(price) || price <= 0) return { ok: false, message: 'Price not available right now' }
  return { ok: true, price }
}

/**
 * Phase 99 (D-05, D-11, D-17): tells the driver and the office about a partner CANCEL, after the answer. The notice
 * module (push and email) is imported only then, so it stays off the answer's path (RECV-02). A failed notice or a
 * missing request scope never changes the answer; the log carries fixed codes only.
 */
function schedulePartnerCancelNotice(bookingId: string, outcome: PartnerCancelOutcome): void {
  try {
    after(async () => {
      try {
        const { notifyPartnerCancel } = await import('@/lib/gnet-partner-notify')
        await notifyPartnerCancel({ bookingId, outcome })
      } catch {
        console.error('[gnet-farmin] partner cancel notice failed code=exception')
      }
    })
  } catch {
    console.warn('[gnet-farmin] after() unavailable, partner cancel notice skipped')
  }
}

/**
 * Phase 99 (D-07, D-09, D-11, D-16): the same for a partner UPDATE that was applied or refused. The driver and the office
 * hear about it after the answer.
 */
function schedulePartnerUpdateNotice(bookingId: string, outcome: PartnerUpdateOutcome): void {
  try {
    after(async () => {
      try {
        const { notifyPartnerUpdate } = await import('@/lib/gnet-partner-notify')
        await notifyPartnerUpdate({ bookingId, outcome })
      } catch {
        console.error('[gnet-farmin] partner update notice failed code=exception')
      }
    })
  } catch {
    console.warn('[gnet-farmin] after() unavailable, partner update notice skipped')
  }
}

/**
 * Phase 99 (CR-01): a request that committed but whose answer was lost is repeated by GNet and answered as nothing new.
 * That repeat is the moment to send what the first request never sent: the events of the booking without notified_at.
 * After the answer, like the notices.
 */
function schedulePartnerNoticeCatchup(bookingId: string): void {
  try {
    after(async () => {
      try {
        const { notifyPendingPartnerEvents } = await import('@/lib/gnet-partner-notice-catchup')
        await notifyPendingPartnerEvents(bookingId)
      } catch {
        console.error('[gnet-farmin] partner notice catch-up failed code=exception')
      }
    })
  } catch {
    console.warn('[gnet-farmin] after() unavailable, partner notice catch-up skipped')
  }
}

// ── Handlers ───────────────────────────────────────────────────────────────
export function GET(req: Request): Response {
  // SEC-19: require Basic Auth even for health-check to avoid confirming endpoint existence.
  if (!verifyBasicAuth(req.headers.get('authorization'))) {
    return new Response('Unauthorized', { status: 401 })
  }
  return Response.json({ success: true }, { status: 200 })
}

/**
 * Phase 100 (D-19, D-21): every authenticated request is recorded once, with the answer it got. The writer module does
 * the write after the answer; nothing from it reaches GNet. A request refused by the size guard or by Basic Auth is
 * never recorded.
 */
function recordExchange(trace: FarmInTrace, res: Response | null): void {
  if (!trace.authenticated) return
  try {
    recordInboundExchange(trace, res)
  } catch {
    console.error('[gnet-farmin] exchange record failed code=exception')
  }
}

export async function POST(req: Request): Promise<Response> {
  const trace = newFarmInTrace()
  let res: Response
  try {
    res = await handleFarmIn(req, trace)
  } catch (err) {
    recordExchange(trace, null)
    throw err
  }
  recordExchange(trace, res)
  return res
}

/** The webhook itself. `trace` only collects facts for the exchange record; no answer depends on it. */
async function handleFarmIn(req: Request, trace: FarmInTrace): Promise<Response> {
  const startedAt = Date.now()

  // 1. Body-size guard
  const tooBig = enforceMaxBody(req, MAX_BODY_BYTES)
  if (tooBig) return tooBig

  // 2. Basic Auth
  if (!verifyBasicAuth(req.headers.get('authorization'))) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }
  trace.authenticated = true

  // 3. Parse JSON
  let raw: unknown
  try {
    // NUL characters and lone surrogates cannot be stored by Postgres: they are removed before anything is
    // validated or written, so one such character never makes GNet retry the same payload for ever (T-96-18).
    raw = stripUnsafeText(await req.json())
  } catch {
    return businessFailure('Invalid JSON payload')
  }
  trace.requestBody = raw
  // An invalid UPDATE of a known reservation must be findable by its transaction id (D-22, D-30).
  // Nobody has validated this payload yet, so only an id-shaped value is taken from it.
  if (raw !== null && typeof raw === 'object') trace.transactionId = safeExchangeId((raw as Record<string, unknown>).transactionId)

  // 4. Zod validation
  const parsed = GnetPayloadSchema.safeParse(raw)
  if (!parsed.success) {
    // Issue paths only: the rejected values are partner data and never reach the log.
    console.error('[gnet-farmin] zod validation failed', parsed.error.issues.map((i) => i.path.join('.')))
    return businessFailure('Invalid payload schema')
  }
  // The exchange record names the request the way the branches below read it: CANCEL first, then QUOTE, then UPDATE.
  const action = parsed.data.affiliateReservation?.action?.toUpperCase()
  const isQuote = parsed.data.reservationType?.toUpperCase() === 'QUOTE'
  trace.kind = action === 'CANCEL' ? 'cancel' : isQuote ? 'quote' : action === 'UPDATE' ? 'update' : 'new'
  trace.transactionId = parsed.data.transactionId

  // 5. griddID verification — only when present in payload.
  // GRDD's verifyFleet flow omits griddID; Basic Auth already proves the
  // request comes from GNet, so a missing griddID is acceptable.
  const expectedGriddID = process.env.GNET_GRIDDID?.replace(/\\n$/, '').trim()
  if (parsed.data.griddID && expectedGriddID && parsed.data.griddID !== expectedGriddID) {
    return businessFailure('Unknown griddID')
  }

  // 5b. Cancellation branch — affiliateReservation.action === 'CANCEL' (CHG-02, D-01..D-05, D-17).
  // The database decides, writes and answers in one locked call (gnet_apply_cancel): refused from 1 hour before pickup
  // or once the driver has left, so a trip in progress is never cancelled by the partner. The answer is built from what
  // the database did; an error or an unknown answer is 503, so GNet retries. The same call writes the status through the
  // one status writer and closes the exchange, so nothing more is sent to GNet. The office calendar event is removed by
  // the DB trigger that follows the status change (D-14).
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
    const bookingId = found.bookingId
    trace.bookingId = bookingId

    // The log carries a code only, never database or partner text.
    const failed = (code: string): Response => {
      console.error(`[gnet-farmin] cancel failed code=${code}`)
      return infraFailure('Internal error (cancel)')
    }
    let outcome: PartnerCancelOutcome
    try {
      const { data, error } = await supabase.rpc('gnet_apply_cancel', { p_booking_id: bookingId })
      if (error) return failed(error.code ?? 'unknown')
      const answer = parseCancelAnswer(data)
      if (!answer) return failed('bad_answer')
      outcome = answer
    } catch {
      return failed('thrown')
    }

    if (outcome.status === 'not_gnet') return businessFailure('No matching reservation')
    // Completed and no_show are terminal: the trip is over, so the cancellation is refused (D-04).
    if (outcome.status === 'finished') return businessFailure('Reservation already finished')
    if (outcome.status === 'refused') {
      schedulePartnerCancelNotice(bookingId, outcome)
      return businessFailure(CANCEL_REFUSED_TEXT[outcome.reason])
    }
    // 'cancelled', or 'replay' of a cancel already made: the same success. A replay is also what GNet's retry of a lost
    // answer gets, so it sends whatever the first request did not (CR-01).
    if (outcome.status === 'cancelled') schedulePartnerCancelNotice(bookingId, outcome)
    else schedulePartnerNoticeCatchup(bookingId)
    return Response.json(
      {
        success:       true,
        reservationId: outcome.reference,
        transactionId: parsed.data.transactionId,
      },
      { status: 200 },
    )
  }

  // 5c. What kind of request is this? A QUOTE is priced and never stored, an UPDATE changes a stored
  // reservation, everything else is a NEW. Only QUOTE talks to Google, and only inside its time budget (RECV-02).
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
      trace.bookingId = replay.hit.bookingId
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
  // An UPDATE is not answered here (WR-01): for a reservation we hold, the database judges first, because a trip that
  // is closed to the partner must be refused with its real reason and recorded for the office (D-06, D-07). The other
  // refusals of an UPDATE that is invalid in itself (vehicle type, unreadable time, coordinates) stay where they are.
  const pickupTz = resolvePickupTimezone(parsed.data.locations.pickup)
  const pickupInPast = isPickupInPast(dt.date, dt.time, pickupTz.tz)
  if (pickupInPast && !isUpdate) return businessFailure('Pickup time is in the past')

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

  // Everything the partner sent about the people, places and notes goes into the content object (RECV-04..07,
  // NOTE-01). The combined special_requests text is retired: no office-only line can reach a reader through it (T-96-19).
  const content = buildReservationContent(parsed.data)
  const lead = leadPassengerColumns(content)
  const flightNumber = buildFlightNumber(parsed.data)
  const luggageRaw = Number(parsed.data.luggageCount)
  const luggage = Number.isFinite(luggageRaw) ? Math.min(20, Math.max(0, Math.trunc(luggageRaw))) : 0

  // 10a. UPDATE branch — affiliateReservation.action === 'UPDATE' (Phase 99, D-06..D-10, D-18). Never waits on Google
  // (RECV-02, D-15). The database decides in one locked call: applied, unchanged, refused (from 1 hour before pickup or
  // once the driver has left, D-06), past (the pickup has passed on a trip that is still open to the partner) or
  // closed, and the answer is built from what the database did. The database also
  // queues the price job in the transaction of the UPDATE (a locked price only ever gets a reference figure, D-18);
  // the route only publishes the key it is given. With no stored booking the UPDATE is taken as a NEW.
  type StoredGnet = { booking_id: string }

  // A failed read is NOT "no stored booking": the caller must refuse, never fall through to the intake (CR-01).
  const readStored = async (): Promise<{ ok: true; row: StoredGnet | null } | { ok: false }> => {
    const { data, error } = await supabase
      .from('gnet_bookings')
      .select('booking_id')
      .eq('transaction_id', transactionId)
      .maybeSingle()
    if (error) {
      console.error(`[gnet-farmin] update lookup failed code=${error.code ?? 'unknown'}`)
      return { ok: false }
    }
    return { ok: true, row: (data as StoredGnet | null) ?? null }
  }

  // A partner UPDATE is ONE database call (WR-06): public.gnet_apply_update changes the flat columns, replaces the content
  // (passengers, address parts, stops, notes, booked minutes, with partner-update semantics for the note decisions: D-08,
  // D-10, CR-01), writes the history, releases a driver whose vehicle no longer fits (D-09) and decides about the price,
  // all in one transaction. Any failure inside rolls the whole call back, so new date, time or route can never sit next
  // to the old passengers, notes or price. The route writes nothing to bookings or gnet_bookings before it. An error, a
  // rejected call or an answer parseUpdateAnswer does not know is refused with 503 so GNet retries the whole UPDATE
  // (T-96-20, T-96-68). The log carries the error code only, never database or partner text (T-96-21, T-96-69).
  const applyUpdate = async (stored: StoredGnet): Promise<Response> => {
    trace.bookingId = stored.booking_id
    const failed = (code: string): Response => {
      console.error(`[gnet-farmin] update failed code=${code}`)
      return infraFailure('Internal error (update)')
    }
    let outcome: PartnerUpdateOutcome
    try {
      const { data, error } = await supabase.rpc('gnet_apply_update', {
        p_booking_id: stored.booking_id,
        p_booking: {
          pickup_date:         dt.date,
          pickup_time:         dt.time,
          vehicle_class:       vehicleClass,
          trip_type:           tripType,
          hours:               isHourly ? hours : null,
          luggage,
          flight_number:       flightNumber,
          origin_address:      originAddress,
          destination_address: destinationAddress,
          passengers:          passengerCount,
          ...lead,
        },
        p_content: content,
        // What the partner asked for, how it was mapped and the pickup zone: the job reads its locations from raw_payload.
        p_snapshot: {
          raw_payload:            parsed.data,
          requested_vehicle_type: requestedType,
          mapped_vehicle_class:   vehicleClass,
          mapping_exact:          mappingExact,
          pickup_tz:              pickupTz.tz,
          pickup_tz_source:       pickupTz.source,
          // Not part of the stored trip: the function reads it after the refusal rule and answers 'past' (WR-01).
          pickup_in_past:         pickupInPast,
        },
        // The signature needs it; the database decides about the price under its own lock (IN-04, D-18).
        p_needs_price: true,
      })
      if (error) return failed(error.code ?? 'unknown')
      const answer = parseUpdateAnswer(data)
      if (!answer) return failed('bad_answer')
      outcome = answer
    } catch {
      return failed('thrown')
    }

    // Cancelled or finished trips are not reopened by a partner update.
    if (outcome.status === 'closed') return businessFailure('Reservation is cancelled or already finished')
    if (outcome.status === 'refused') {
      // Nothing was applied; the office gets what was asked for (D-07).
      schedulePartnerUpdateNotice(stored.booking_id, outcome)
      return businessFailure(UPDATE_REFUSED_TEXT[outcome.reason])
    }
    // Nothing was written, nothing is told to anybody.
    if (outcome.status === 'past') return businessFailure('Pickup time is in the past')

    // The job is already queued, in the transaction of the write (CR-01): publishing it is all that is left. A repeated
    // UPDATE is answered 'unchanged' with the key of the job that is still open, so a lost answer or a lost publish is
    // made good by GNet's retry. Publishing a key twice is harmless to the dispatcher.
    if (outcome.priceKey) dispatchAfterResponse(outcome.priceKey)
    // 'unchanged' is the same success with nothing new to tell. It is also what GNet's retry of a lost answer gets, so it
    // sends whatever the first request did not (CR-01).
    if (outcome.status === 'updated') schedulePartnerUpdateNotice(stored.booking_id, outcome)
    else schedulePartnerNoticeCatchup(stored.booking_id)

    return Response.json(
      {
        success:       true,
        reservationId: outcome.reference,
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
    // No stored booking: fall through to the intake below, which never takes a pickup in the past.
    if (pickupInPast) return businessFailure('Pickup time is in the past')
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
      special_requests:    null,
      pickup_date:         dt.date,
      pickup_time:         dt.time,
      origin_address:      originAddress,
      destination_address: destinationAddress,
      ...lead,
      content,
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
  trace.bookingId = intake.bookingId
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
