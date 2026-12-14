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
import { eurToCzk } from '@/lib/currency'
import { lookupReplay, runIntake, intakeSuccess } from '@/lib/gnet-intake'
import { dispatchAfterResponse, gnetPriceKey } from '@/lib/outbox'
import { isPickupInPast, resolvePickupTimezone } from '@/lib/gnet-pickup-timezone'
import { getPricingConfig } from '@/lib/pricing-config'
import { computeOutboundLegTotal } from '@/lib/server-pricing'
import { readEnv } from '@/lib/env'
import type { VehicleClass } from '@/types/booking'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_BODY_BYTES = 50_000

// GNet's unpriced success reply keeps the totalAmount key with an empty string (UPDATE reply).
const UNPRICED = ''

// Prague Václav Havel Airport (PRG) — used when pickup or dropoff is an airport
// without lat/lon in the GNet payload (typical for IATA-only entries).
const PRG_LAT = 50.1008
const PRG_LNG = 14.26

// ── Zod schemas (actual GNet payload format) ───────────────────────────────
const GnetLocationSchema = z
  .object({
    address:  z.string().optional(),
    lat:      z.string().optional(),
    lon:      z.string().optional(),
    locationType: z.string().optional(),
    country:  z.string().optional(),
    city:     z.string().optional(),
    state:    z.string().optional(),
    zipCode:  z.string().optional(),
    landmark: z.string().optional(),
    time:     z.string().optional(),
    specialInstructions: z.string().optional(),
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
const GnetPassengerSchema = z.object({
  firstName:   z.string().max(100).regex(NO_CRLF).optional(),
  lastName:    z.string().max(100).regex(NO_CRLF).optional(),
  email:       z.string().email().max(200).regex(NO_CRLF).optional(),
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
    runType:           z.string().optional(),
    totalTripDuration: z.union([z.string(), z.number()]).optional(),
    notes: z
      .array(z.object({ context: z.string().optional(), message: z.string().optional() }).passthrough())
      .max(20)
      .optional(),
    passengerCount: z.union([z.string(), z.number()]).optional(),
    passengers:     z.array(GnetPassengerSchema).optional(),
    reservationType: z.string().optional(),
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
  // GNet retries on non-2xx — business failures are 200 with success:false.
  return Response.json({ success: false, message }, { status: 200 })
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

type Waypoint = { lat: number; lng: number } | { address: string }

/**
 * Where a location is, for the distance lookup: its coordinates when the payload has them,
 * otherwise its address (GNet does not require lat/lon), which Google resolves itself.
 */
function resolveCoords(
  loc: { lat?: string; lon?: string; locationType?: string; address?: string; city?: string; country?: string },
): Waypoint | null {
  if (loc.lat && loc.lon) {
    const lat = parseFloat(loc.lat)
    const lng = parseFloat(loc.lon)
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng }
  }
  const address = (loc.address ?? '').trim()
  if (loc.locationType?.toLowerCase() === 'airport') {
    // Airports arrive as an IATA code. PRG (or nothing) is our own airport; any other
    // code is looked up by name.
    if (!address || address.toUpperCase() === 'PRG') return { lat: PRG_LAT, lng: PRG_LNG }
    return { address: /^[A-Za-z]{3}$/.test(address) ? `${address.toUpperCase()} airport` : address }
  }
  if (address) return { address }
  return null
}

function toRoutesWaypoint(w: Waypoint): Record<string, unknown> {
  return 'address' in w
    ? { address: w.address }
    : { location: { latLng: { latitude: w.lat, longitude: w.lng } } }
}

async function googleRoutesDistanceKm(
  origin: Waypoint,
  destination: Waypoint,
): Promise<number | null> {
  const apiKey = readEnv('GOOGLE_MAPS_API_KEY')
  if (!apiKey) {
    console.error('[gnet-farmin] GOOGLE_MAPS_API_KEY not configured')
    return null
  }
  try {
    const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'routes.distanceMeters',
        'Referer': 'https://rideprestigo.com',
      },
      body: JSON.stringify({
        origin:      toRoutesWaypoint(origin),
        destination: toRoutesWaypoint(destination),
        travelMode:  'DRIVE',
      }),
    })
    if (!res.ok) {
      const errBody = await res.text()
      console.error('[gnet-farmin] Google Routes error:', res.status, errBody)
      return null
    }
    const data = await res.json()
    const meters = data?.routes?.[0]?.distanceMeters
    if (!Number.isFinite(meters) || meters <= 0) {
      console.error('[gnet-farmin] No distanceMeters in Google Routes response')
      return null
    }
    return meters / 1000
  } catch (err) {
    console.error('[gnet-farmin] Google Routes fetch failed:', err)
    return null
  }
}

type PriceResult =
  | { ok: true; price: number; distanceRounded: number | null }
  | { ok: false; message: string }

/**
 * Distance via Google Routes plus the admin pricing engine (same as /api/calculate-price). Used by QUOTE and by
 * UPDATE of a stored booking only: a NEW never calls this (RECV-02). Note: GNet bookings are NOT subject to
 * coverage zone restrictions; zone gating only applies to public website quotes. An hourly hire is priced
 * by time, so it needs no route.
 */
async function priceTrip(args: {
  data: GnetPayload
  vehicleClass: VehicleClass
  dt: { date: string; time: string }
  hours: number
  tripType: 'transfer' | 'hourly'
  isHourly: boolean
  originCoords: Waypoint
  destCoords: Waypoint | null
}): Promise<PriceResult> {
  const { data, vehicleClass, dt, hours, tripType, isHourly, originCoords, destCoords } = args
  const distanceKm = isHourly || !destCoords ? null : await googleRoutesDistanceKm(originCoords, destCoords)
  if (distanceKm === null && !isHourly) {
    return { ok: false, message: 'Distance calculation failed' }
  }

  let rates
  try {
    rates = await getPricingConfig()
  } catch {
    console.error('[gnet-farmin] getPricingConfig failed')
    return { ok: false, message: 'Pricing config unavailable' }
  }

  const isAirport =
    data.locations.pickup.locationType === 'airport' ||
    data.locations.dropOff.locationType === 'airport'
  const price = computeOutboundLegTotal(
    vehicleClass, distanceKm, hours, 0, tripType, dt.date, dt.time, isAirport, rates,
  )
  return { ok: true, price, distanceRounded: distanceKm === null ? null : Math.round(distanceKm * 10) / 10 }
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
    const { data: existingGnet } = await supabase
      .from('gnet_bookings')
      .select('booking_id')
      .eq('transaction_id', parsed.data.transactionId)
      .single()

    if (!existingGnet) {
      // Nothing to cancel on our side — say so explicitly (GNet: success:false + reason).
      return businessFailure('No matching reservation')
    }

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

    if (cancelErr || !cancelled) {
      console.error('[gnet-farmin] cancel failed', cancelErr)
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
  // reservation, everything else is a NEW. Only QUOTE and UPDATE ever talk to Google (RECV-02).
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
    if (!replay.ok) return businessFailure('Internal error (lookup)')
    if (replay.hit) return intakeSuccess(replay.hit.bookingReference, transactionId)
    typeLookup = lookup
  } else {
    typeLookup = await lookupGnetVehicleType(supabase, requestedType)
  }

  // 6. Vehicle type mapping: the admin-managed table decides what is offered (MAP-01, D-07).
  if (!typeLookup.ok) {
    if (typeLookup.reason === 'db_error') return businessFailure('Internal error (vehicle type)')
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
  const originCoords = resolveCoords(parsed.data.locations.pickup)
  const destCoords   = resolveCoords(parsed.data.locations.dropOff)
  if (!originCoords) return businessFailure('Cannot resolve pickup coordinates')
  if (!destCoords && !isHourly) return businessFailure('Cannot resolve dropoff coordinates')

  // 9. QUOTE branch — priced with Google and the admin pricing, no DB writes. (Reworked in plan 95-13.)
  if (isQuote) {
    const priced = await priceTrip({
      data: parsed.data, vehicleClass, dt, hours, tripType, isHourly, originCoords, destCoords,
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

  const originAddress =
    parsed.data.locations.pickup.address ?? parsed.data.locations.pickup.landmark ?? 'Unknown pickup'
  const destinationAddress =
    parsed.data.locations.dropOff.address ?? parsed.data.locations.dropOff.landmark ?? 'Unknown dropoff'

  const notes = buildNotes(parsed.data, mappingExact)
  const flightNumber = buildFlightNumber(parsed.data)
  const luggageRaw = Number(parsed.data.luggageCount)
  const luggage = Number.isFinite(luggageRaw) ? Math.min(20, Math.max(0, Math.trunc(luggageRaw))) : 0

  // 10a. UPDATE branch — affiliateReservation.action === 'UPDATE'.
  // Find the stored booking by transaction_id, recompute its price from the new payload and update
  // the editable fields. With no stored booking the UPDATE is taken as a NEW (no Google involved).
  if (isUpdate) {
    const { data: existingGnet } = await supabase
      .from('gnet_bookings')
      .select('booking_id, agreed_amount_eur')
      .eq('transaction_id', transactionId)
      .single()

    if (existingGnet) {
      const priced = await priceTrip({
        data: parsed.data, vehicleClass, dt, hours, tripType, isHourly, originCoords, destCoords,
      })
      if (!priced.ok) return businessFailure(priced.message)

      // A price already agreed with the partner survives the update; only an
      // un-agreed booking gets the freshly computed starting figure.
      const agreed = Number((existingGnet as { agreed_amount_eur?: unknown }).agreed_amount_eur)
      const keepPrice = Number.isFinite(agreed) && agreed > 0
      const { data: updatedBooking, error: updateErr } = await supabase
        .from('bookings')
        .update({
          pickup_date:         dt.date,
          pickup_time:         dt.time,
          vehicle_class:       vehicleClass,
          distance_km:         priced.distanceRounded,
          trip_type:           tripType,
          hours:               isHourly ? hours : null,
          ...(keepPrice ? {} : { amount_eur: priced.price, amount_czk: eurToCzk(priced.price) }),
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
        .eq('id', existingGnet.booking_id)
        .not('status', 'in', '(cancelled,completed,no_show)')
        .select('booking_reference')
        .maybeSingle()

      if (updateErr) {
        console.error(`[gnet-farmin] update failed code=${updateErr.code ?? 'unknown'}`)
        return businessFailure('Internal error (update)')
      }
      if (!updatedBooking) {
        // Cancelled or finished trips are not reopened by a partner update.
        return businessFailure('Reservation is cancelled or already finished')
      }

      // Refresh raw_payload audit on gnet_bookings.
      await supabase
        .from('gnet_bookings')
        .update({ raw_payload: parsed.data })
        .eq('booking_id', existingGnet.booking_id)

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
  if (intake.status === 'error') return businessFailure('Internal error (intake)')
  if (intake.status === 'duplicate') return intakeSuccess(intake.bookingReference, transactionId)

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
