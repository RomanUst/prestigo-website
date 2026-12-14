// Phase 49: GNet Farm In webhook endpoint.
// Pricing uses the SAME engine as /api/calculate-price:
//   distanceKm × ratePerKm (admin-configured) + airport fee + night/holiday coefficients + minFare clamp.
// Distance comes from Google Routes API.

import { timingSafeEqual } from 'crypto'
import { z } from 'zod'
import { enforceMaxBody } from '@/lib/request-guards'
import { mapGnetVehicle, GNET_EXACT_VEHICLE_CODES } from '@/lib/gnet-vehicle-map'
import { generateBookingReference } from '@/lib/booking-reference'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { eurToCzk } from '@/lib/currency'
import { getPricingConfig } from '@/lib/pricing-config'
import { computeOutboundLegTotal } from '@/lib/server-pricing'
import { readEnv } from '@/lib/env'
import type { VehicleClass } from '@/types/booking'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_BODY_BYTES = 50_000

// GNet's unpriced success reply keeps the totalAmount key with an empty string.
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
        accountName:   z.string().optional(),
        accountNumber: z.string().optional(),
        callerName:    z.string().optional(),
      })
      .passthrough()
      .optional(),
    affiliateReservation: z
      .object({
        requesterResNo: z.string().optional(),
        providerResNo:  z.string().optional(),
        requesterId:    z.string().optional(),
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

/** Current Prague wall-clock time as 'YYYY-MM-DDTHH:MM' — GNet pickup times are local. */
function pragueNow(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Prague',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date())
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`
}

const NOTES_MAX = 1000

/**
 * Everything the partner wrote for the trip, in one text for the booking's notes:
 * the account it is billed to, trip notes, name sign, pickup and drop-off notes.
 */
function buildNotes(data: GnetPayload): string | null {
  const clean = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')
  const account = clean(data.account?.accountName) || clean(data.account?.accountNumber)
  const accountNumber = clean(data.account?.accountNumber)
  const requested = data.preferredVehicleType.toUpperCase()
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
    GNET_EXACT_VEHICLE_CODES.has(requested) ? '' : `Requested vehicle type: ${requested}`,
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
    console.error('[gnet-farmin] zod validation failed', parsed.error.flatten())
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

  // 6. Vehicle type mapping
  const vehicleClass: VehicleClass | null = mapGnetVehicle(parsed.data.preferredVehicleType)
  if (!vehicleClass) {
    return businessFailure('Unknown vehicle type')
  }

  // 7. Parse pickup date/time
  const pickupTimeRaw = parsed.data.locations.pickup.time
  if (!pickupTimeRaw) {
    return businessFailure('Missing pickup time')
  }
  const dt = parsePickupDateTime(pickupTimeRaw)
  if (!dt) {
    return businessFailure('Invalid pickup time format')
  }

  // 7b. A pickup time that has already passed is refused (GNet certification check).
  if (`${dt.date}T${dt.time}` < pragueNow()) {
    return businessFailure('Pickup time is in the past')
  }

  // 7c. Hourly hire: GNet sends runType HOURLY with the duration in minutes.
  const isHourly = parsed.data.runType?.toUpperCase() === 'HOURLY'
  const durationMin = Number(parsed.data.totalTripDuration)
  const hours = isHourly
    ? Math.min(24, Math.max(1, Math.ceil((Number.isFinite(durationMin) && durationMin > 0 ? durationMin : 60) / 60)))
    : 0
  const tripType: 'transfer' | 'hourly' = isHourly ? 'hourly' : 'transfer'

  // 8. Resolve pickup + dropoff coords
  const originCoords = resolveCoords(parsed.data.locations.pickup)
  const destCoords   = resolveCoords(parsed.data.locations.dropOff)
  if (!originCoords) return businessFailure('Cannot resolve pickup coordinates')
  if (!destCoords && !isHourly) return businessFailure('Cannot resolve dropoff coordinates')

  // 9. Distance via Google Routes API
  // Note: GNet bookings are NOT subject to coverage zone restrictions —
  // we always quote a price for any pickup/dropoff pair. Zone gating only
  // applies to public website quotes (/api/calculate-price).
  // An hourly hire is priced by time, so it needs no route.
  const distanceKm = isHourly || !destCoords ? null : await googleRoutesDistanceKm(originCoords, destCoords)
  if (distanceKm === null && !isHourly) {
    return businessFailure('Distance calculation failed')
  }
  const distanceRounded = distanceKm === null ? null : Math.round(distanceKm * 10) / 10

  // 10. Load admin-configured pricing
  let rates
  try {
    rates = await getPricingConfig()
  } catch (err) {
    console.error('[gnet-farmin] getPricingConfig failed:', err)
    return businessFailure('Pricing config unavailable')
  }

  // 11. Compute price using the same engine as /api/calculate-price
  const isAirport =
    parsed.data.locations.pickup.locationType === 'airport' ||
    parsed.data.locations.dropOff.locationType === 'airport'
  const price = computeOutboundLegTotal(
    vehicleClass,
    distanceKm,
    hours,
    0,
    tripType,
    dt.date,
    dt.time,
    isAirport,
    rates,
  )

  // 12. QUOTE branch — no DB writes
  if (parsed.data.reservationType?.toUpperCase() === 'QUOTE') {
    return Response.json(
      {
        success:       true,
        reservationId: generateBookingReference(),
        totalAmount:   price.toFixed(2),
        transactionId: parsed.data.transactionId,
      },
      { status: 200 },
    )
  }

  // 13. BOOKING / UPDATE branch
  // The computed price is stored as the office's starting figure only. It is NOT returned
  // to GNet here: the price is agreed first and goes out with the CONFIRMED status push
  // (lib/gnet-push.ts). Only an explicit QUOTE request above is answered with a price.
  const supabase = createSupabaseServiceClient()
  const amountEur = price
  const amountCzk = eurToCzk(price)

  const firstPassenger = parsed.data.passengers?.[0]
  const passengerCount =
    typeof parsed.data.passengerCount === 'string'
      ? parseInt(parsed.data.passengerCount, 10) || 1
      : (parsed.data.passengerCount ?? 1)

  const gnetResNo =
    parsed.data.affiliateReservation?.requesterResNo ??
    parsed.data.transactionId

  const originAddress =
    parsed.data.locations.pickup.address ?? parsed.data.locations.pickup.landmark ?? 'Unknown pickup'
  const destinationAddress =
    parsed.data.locations.dropOff.address ?? parsed.data.locations.dropOff.landmark ?? 'Unknown dropoff'

  const notes = buildNotes(parsed.data)
  const flightNumber = buildFlightNumber(parsed.data)
  const luggageRaw = Number(parsed.data.luggageCount)
  const luggage = Number.isFinite(luggageRaw) ? Math.min(20, Math.max(0, Math.trunc(luggageRaw))) : 0

  // 13a. UPDATE branch — affiliateReservation.action === 'UPDATE'.
  // Find existing booking by transaction_id, recompute price from the new
  // payload, and update the editable fields. If we don't have it on file,
  // fall through to insert as a new booking (treat UPDATE as upsert).
  if (action === 'UPDATE') {
    const { data: existingGnet } = await supabase
      .from('gnet_bookings')
      .select('booking_id, agreed_amount_eur')
      .eq('transaction_id', parsed.data.transactionId)
      .single()

    if (existingGnet) {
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
          distance_km:         distanceRounded,
          trip_type:           tripType,
          hours:               isHourly ? hours : null,
          ...(keepPrice ? {} : { amount_eur: amountEur, amount_czk: amountCzk }),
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
        console.error('[gnet-farmin] update failed', updateErr)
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
          transactionId: parsed.data.transactionId,
        },
        { status: 200 },
      )
    }
    // No existing record — fall through to BOOKING insert below.
  }

  const bookingReference = generateBookingReference()

  const bookingsRow = {
    booking_reference:   bookingReference,
    booking_type:        'confirmed',
    status:              'pending',
    leg:                 'outbound',
    trip_type:           tripType,
    hours:               isHourly ? hours : null,
    booking_source:      'gnet',
    passengers:          passengerCount,
    luggage,
    flight_number:       flightNumber,
    special_requests:    notes,
    pickup_date:         dt.date,
    pickup_time:         dt.time,
    vehicle_class:       vehicleClass,
    distance_km:         distanceRounded,
    amount_eur:          amountEur,
    amount_czk:          amountCzk,
    origin_address:      originAddress,
    destination_address: destinationAddress,
    client_first_name:   firstPassenger?.firstName ?? 'GNet',
    client_last_name:    firstPassenger?.lastName ?? 'Partner',
    client_email:        firstPassenger?.email || 'noreply@gnet.local',
    client_phone:        firstPassenger?.phoneNumber || 'unknown',
  }

  const { data: insertedBooking, error: bookingErr } = await supabase
    .from('bookings')
    .insert([bookingsRow])
    .select('id, booking_reference')
    .single()

  if (bookingErr || !insertedBooking) {
    console.error('[gnet-farmin] bookings insert failed', bookingErr)
    return businessFailure('Internal error (booking insert)')
  }

  const gnetRow = {
    booking_id:     insertedBooking.id,
    gnet_res_no:    gnetResNo,
    transaction_id: parsed.data.transactionId,
    raw_payload:    parsed.data,
  }

  const { data: upsertData, error: upsertErr } = await supabase
    .from('gnet_bookings')
    .upsert([gnetRow], { onConflict: 'transaction_id', ignoreDuplicates: true })
    .select('id, booking_id')

  if (upsertErr) {
    console.error('[gnet-farmin] gnet_bookings upsert failed', upsertErr)
    await supabase.from('bookings').delete().eq('id', insertedBooking.id)
    return businessFailure('Internal error (gnet upsert)')
  }

  if (!upsertData) {
    console.error('[gnet-farmin] gnet_bookings upsert returned null')
    await supabase.from('bookings').delete().eq('id', insertedBooking.id)
    return businessFailure('Internal error (upsert null response)')
  }

  if (upsertData.length > 0) {
    return Response.json(
      {
        success:       true,
        reservationId: insertedBooking.booking_reference,
        totalAmount:   UNPRICED,
        transactionId: parsed.data.transactionId,
      },
      { status: 200 },
    )
  }

  // Duplicate transaction_id — return existing reservation reference
  const { data: existingGnet, error: existingErr } = await supabase
    .from('gnet_bookings')
    .select('id, booking_id')
    .eq('transaction_id', parsed.data.transactionId)
    .single()

  if (existingErr || !existingGnet) {
    await supabase.from('bookings').delete().eq('id', insertedBooking.id)
    return businessFailure('Internal error (duplicate lookup)')
  }

  const { data: existingBooking, error: refErr } = await supabase
    .from('bookings')
    .select('booking_reference')
    .eq('id', existingGnet.booking_id)
    .single()

  if (refErr || !existingBooking) {
    await supabase.from('bookings').delete().eq('id', insertedBooking.id)
    return businessFailure('Internal error (booking reference lookup)')
  }

  await supabase.from('bookings').delete().eq('id', insertedBooking.id)

  return Response.json(
    {
      success:       true,
      reservationId: existingBooking.booking_reference,
      totalAmount:   UNPRICED,
      transactionId: parsed.data.transactionId,
    },
    { status: 200 },
  )
}
