// Shared, server-authoritative checkout validation + pricing (Phase 88, plan 88-02).
//
// Extracted verbatim from app/api/create-payment-intent/route.ts so the pay-now
// flow and the card-on-file flow (/api/card-checkout/init, /intent) recompute
// the amount with exactly the same code. No client amount is ever an input of
// priceCheckout: the price is derived from pricing_config + the promo table only.
//
// This module is free of Stripe and of any write. The legacy 12-hour lead-time
// check (month-based Prague offset) deliberately stays inside the
// create-payment-intent route and is NOT exported here, so the card flow cannot
// inherit it.

import { z } from 'zod'
import { normalizeSiteLocale } from '@/i18n/locales'
import { dateDiffDays, VEHICLE_CLASSES } from '@/lib/pricing'
import { getPricingConfig } from '@/lib/pricing-config'
import { computeExtrasTotal } from '@/lib/extras'
import { eurToCzk } from '@/lib/currency'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { NO_LINE_BREAKS } from '@/lib/request-guards'
import {
  computeOutboundLegTotal,
  computeReturnLegTotal,
  computeCombinedTotalMinor,
} from '@/lib/server-pricing'
import type { TripType, VehicleClass } from '@/types/booking'
import { VEHICLE_CONFIG } from '@/types/booking'
import { normalizePhone } from '@/lib/phone'
import { computeRouteDistance, type RoutePoint } from '@/lib/route-distance'
import { isAirportTrip } from '@/lib/airport'
import { isAirportPickup } from '@/lib/no-show-wait'
import { isLandingOffset, pickupFromLanding } from '@/lib/airport-pickup'
import { getPublishedTourBySlug } from '@/lib/tours/store'
import { tourFare, TourPriceError } from '@/lib/tours/pricing'
import { checkTourPickup } from '@/lib/tours/pickup-area'
import { isInSeason } from '@/lib/tours/season'
import { MAX_EXTRA_HOURS, TOUR_SLUG_PATTERN } from '@/lib/tours/types'
import {
  MAX_STOPS,
  MAX_STOP_WAIT_MIN,
  isValidStopWait,
  priceStops,
  totalWaitingBlocks,
  waitingFeeEur,
  type PricedStop,
  type StopInput,
} from '@/lib/stops'

/** Phase 93 (TRIP-04, D-11): a tour books through the same card checkout; it is not a TripType of the transfer wizard. */
export type CheckoutTripType = TripType | 'tour'

const TRIP_TYPES: CheckoutTripType[] = ['transfer', 'hourly', 'daily', 'round_trip', 'tour']

// Defense-in-depth zod schema — validates primitives BEFORE any RPC or pricing call.
// Uses .catchall() with a bounded string to allow PII + extras fields without
// enumerating each one, while still enforcing a hard per-field length cap so a
// client can't blow up memory with a single 10 MB field that passes .passthrough().
// Amount-shaped fields (combinedTotal, amountEur, etc.) are tolerated but never
// read — the server always recomputes.
//
// NO_LINE_BREAKS is enforced on email/name/phone/flight/terminal below to block
// SMTP header injection downstream. Address fields and specialRequests allow
// newlines (they're only embedded in HTML-escaped email bodies, not headers).
const BOUNDED_STRING = z.string().max(2000)

export const checkoutBookingSchema = z.object({
  bookingData: z.object({
    tripType: z.enum(['transfer', 'hourly', 'daily', 'round_trip', 'tour']),
    vehicleClass: z.enum(['business', 'first_class', 'business_van']),
    currency: z.string().max(10).optional(),
    // Legacy field: still accepted so old clients validate, never read (STOP-02, Phase 91). The distance
    // and the airport flag are recomputed on the server from the coordinates.
    distanceKm: z.string().max(20).optional(),
    hours: z.string().max(5).optional(),
    pickupDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
    pickupTime: z.string().regex(/^\d{2}:\d{2}$/).optional().or(z.literal('')),
    returnDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
    returnTime: z.string().regex(/^\d{2}:\d{2}$/).optional().or(z.literal('')),
    quoteMode: z.string().max(10).optional(),
    // PII fields — strict length + anti header injection on single-line fields
    firstName:   z.string().max(100).regex(NO_LINE_BREAKS).optional(),
    lastName:    z.string().max(100).regex(NO_LINE_BREAKS).optional(),
    email:       z.string().email().max(200).regex(NO_LINE_BREAKS).optional(),
    phone:       z.string().max(30).regex(NO_LINE_BREAKS).optional(),
    flightNumber: z.string().max(20).regex(NO_LINE_BREAKS).optional(),
    terminal:     z.string().max(50).regex(NO_LINE_BREAKS).optional(),
    passengers:   z.string().regex(/^\d{1,2}$/).optional().or(z.literal('')),
    // Phase 62 D-06/ASVS-V5: client-generated per-attempt dedup key — must be
    // a well-formed UUID before it is ever used as a DB query key.
    attemptId: z.string().uuid().optional(),
    // Phase 91 (STOP-01): intermediate stops of a transfer, in driving order. Strict objects, at most
    // MAX_STOPS, a wait of 0-120 minutes in 15-minute steps. The price follows the coordinates.
    stops: z
      .array(
        z.strictObject({
          // IN-03: a stop pinned on the map may have no typed address. Storage keeps NULL for '' (the column forbids an empty
          // string) and the emails and the calendar print "Pinned on the map", so the schema accepts a missing or empty one.
          address: z.string().trim().max(500).regex(NO_LINE_BREAKS).optional(),
          lat: z.number().finite().min(-90).max(90),
          lng: z.number().finite().min(-180).max(180),
          waitMinutes: z.number().int().min(0).max(MAX_STOP_WAIT_MIN).refine(isValidStopWait),
        }),
      )
      .max(MAX_STOPS)
      .optional(),
    // Phase 91 (STOP-05, D-07): an airport pickup is timed after the flight lands. All three together or none; the
    // server derives the pickup as landing + offset in Prague time (D-18) and refuses a pickup that differs.
    landingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
    landingTime: z.string().regex(/^\d{2}:\d{2}$/).optional().or(z.literal('')),
    pickupOffsetMin: z.string().regex(/^\d{1,2}$/).optional().or(z.literal('')),
    // Phase 93 (TRIP-04): the tour being booked and its extra hours. Both are only identifiers / counts; the price is
    // recomputed from the tours and tour_settings rows (D-01, D-02).
    tourSlug: z.string().regex(TOUR_SLUG_PATTERN).max(80).optional(),
    extraHours: z.string().regex(/^\d{1,2}$/).optional(),
  }).catchall(BOUNDED_STRING), // anything else must be string ≤ 2000 chars
})

/** The parsed `bookingData` object (SEC-16: inferred Zod type, no cast). */
export type CheckoutBookingData = z.infer<typeof checkoutBookingSchema>['bookingData']

export type CheckoutError = {
  ok: false
  status: 400 | 422 | 503
  code: string
  error: string
}

export type ValidatedCheckout = {
  ok: true
  tripType: CheckoutTripType
  vehicleClass: VehicleClass
  hours: number
  days: number
  phone: string
  /** Server-parsed coordinates; set for transfer and round_trip, best effort for hourly and daily. */
  origin: RoutePoint | null
  destination: RoutePoint | null
  stops: StopInput[]
  /** STOP-05: the validated landing of an airport pickup (the pickup in bookingData is already the derived one); null otherwise. */
  landing: { date: string; time: string; offsetMin: number } | null
  /** Phase 93: the requested tour and extra hours (shape only; existence and price are checked in priceCheckout); null for every other trip. */
  tour: { slug: string; extraHours: number } | null
}

export type PricedCheckout = {
  ok: true
  combined: ReturnType<typeof computeCombinedTotalMinor>
  outboundLegEur: number
  returnLegEur: number
  extrasTotalEur: number
  appliedPromoPct: number
  promoCode: string
  returnDiscountPercent: number
  /** Route distance from Google through the stops; null for hourly and daily. Never a client value. */
  distanceKm: number | null
  durationMin: number | null
  /** Paid waiting at the stops in EUR (already inside combined); 0 without stops. */
  waitingFeeEur: number
  stops: PricedStop[]
  /** Phase 93: the tour behind the amount, for the booking row and the policy snapshot; null for every non-tour trip. */
  tour: {
    id: string
    slug: string
    title: string
    destinationLabel: string
    hoursIncluded: number
    extraHours: number
    freeCancelHours: number
  } | null
}

/** A coordinate pair from the string fields of the booking body; null unless both are finite and in range. */
function parsePoint(lat: string | undefined, lng: string | undefined): RoutePoint | null {
  if (!lat || !lng) return null
  const la = Number(lat)
  const ln = Number(lng)
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return null
  if (la < -90 || la > 90 || ln < -180 || ln > 180) return null
  return { lat: la, lng: ln }
}

function fail(status: CheckoutError['status'], code: string, error: string): CheckoutError {
  return { ok: false, status, code, error }
}

/**
 * Every check that runs before the (legacy) lead-time check: phone, trip type,
 * vehicle class, seat limit, distance, round-trip dates / ordering / custom
 * quote. Same order, same codes and strings as the original route.
 *
 * Side effect (kept from the original route): on success `bookingData.phone`
 * is replaced by its normalised E.164 form, because that normalised value is
 * what gets stored, sent to drivers and put in the booking meta.
 */
export function validateCheckoutBooking(
  bookingData: CheckoutBookingData
): ValidatedCheckout | CheckoutError {
  // Business rule: every booking needs a contact phone with a country code
  // (E.164). The wizard always collects one (step 5 requires it), so a missing,
  // empty or whitespace-only value is a crafted request and is refused like any
  // other invalid number. The normalised form is what gets stored and sent to drivers.
  const phoneE164 = normalizePhone(bookingData.phone)
  if (!phoneE164) {
    return fail(422, 'INVALID_PHONE', 'Phone must include the country code')
  }
  bookingData.phone = phoneE164

  const tripType = bookingData.tripType as CheckoutTripType
  const vehicleClass = bookingData.vehicleClass as VehicleClass

  if (!TRIP_TYPES.includes(tripType)) {
    return fail(400, 'INVALID_REQUEST', 'Invalid tripType')
  }
  if (!VEHICLE_CLASSES.includes(vehicleClass)) {
    return fail(400, 'INVALID_REQUEST', 'Invalid vehicleClass')
  }
  // Seat limit per class (E/S-Class 3, V-Class 6) — the step-5 stepper caps
  // this client-side; enforce it here so a crafted request can't exceed it.
  if (bookingData.passengers) {
    const pax = parseInt(bookingData.passengers, 10)
    const maxPax = VEHICLE_CONFIG.find((v) => v.key === vehicleClass)?.maxPassengers ?? 0
    if (!(pax >= 1 && pax <= maxPax)) {
      return fail(400, 'TOO_MANY_PASSENGERS', 'Too many passengers for the selected vehicle')
    }
  }

  // Phase 93 (TRIP-04, D-05, D-13, D-20): a tour is one fixed-price day out of Prague. Every refusal here is synchronous, so a
  // crafted body never spends a database read. The pickup area and the price are checked in priceCheckout.
  let tour: ValidatedCheckout['tour'] = null
  let tourOrigin: RoutePoint | null = null
  if (tripType === 'tour') {
    if (!bookingData.tourSlug || !TOUR_SLUG_PATTERN.test(bookingData.tourSlug)) {
      return fail(400, 'INVALID_REQUEST', 'Invalid tour')
    }
    const extraHours = bookingData.extraHours === undefined || bookingData.extraHours === '' ? 0 : Number(bookingData.extraHours)
    if (!Number.isInteger(extraHours) || extraHours < 0 || extraHours > MAX_EXTRA_HOURS) {
      return fail(400, 'INVALID_EXTRA_HOURS', 'Extra hours must be a whole number from 0 to 12')
    }
    if ((bookingData.stops ?? []).length > 0) {
      return fail(400, 'STOPS_NOT_ALLOWED', 'Stops are only available on a transfer')
    }
    if (bookingData.landingDate || bookingData.landingTime || bookingData.pickupOffsetMin) {
      return fail(400, 'LANDING_NOT_ALLOWED', 'Landing time is only available on a transfer')
    }
    if (bookingData.returnDate || bookingData.returnTime) {
      return fail(400, 'INVALID_REQUEST', 'A tour has no return date')
    }
    tourOrigin = parsePoint(bookingData.originLat, bookingData.originLng)
    if (!tourOrigin) {
      return fail(400, 'INVALID_REQUEST', 'Invalid coordinates')
    }
    if (!bookingData.pickupDate || !bookingData.pickupTime) {
      return fail(400, 'INVALID_REQUEST', 'A tour requires pickupDate and pickupTime')
    }
    // D-22: an airport pickup is never a tour pickup (the radius check follows in priceCheckout).
    if (
      isAirportPickup({
        origin_lat: tourOrigin.lat,
        origin_lng: tourOrigin.lng,
        origin_address: bookingData.originAddress ?? null,
      })
    ) {
      return fail(422, 'AIRPORT_PICKUP', 'A tour cannot start at the airport')
    }
    tour = { slug: bookingData.tourSlug, extraHours }
  }

  const hours = bookingData.hours ? parseInt(bookingData.hours) : 2
  const days =
    bookingData.pickupDate && bookingData.returnDate
      ? dateDiffDays(bookingData.pickupDate, bookingData.returnDate)
      : 1

  // Stops only exist on a one-way transfer (D-01); every other trip type refuses them.
  const stops: StopInput[] = bookingData.stops ?? []
  if (tripType !== 'transfer' && stops.length > 0) {
    return fail(400, 'STOPS_NOT_ALLOWED', 'Stops are only available on a transfer')
  }

  // STOP-02: the distance is recomputed on the server from these coordinates; the browser distance is never read.
  const origin = parsePoint(bookingData.originLat, bookingData.originLng)
  const destination = parsePoint(bookingData.destinationLat, bookingData.destinationLng)
  if ((tripType === 'transfer' || tripType === 'round_trip') && (!origin || !destination)) {
    return fail(400, 'INVALID_REQUEST', 'Invalid coordinates')
  }

  // STOP-05 / D-07, D-18: landing + offset -> the pickup, derived on the server. Runs before the round-trip checks so
  // they read the derived pickup. The browser never decides the pickup (T-91-22).
  let landing: ValidatedCheckout['landing'] = null
  const landingGiven = [bookingData.landingDate, bookingData.landingTime, bookingData.pickupOffsetMin].filter(Boolean).length
  if (landingGiven > 0) {
    if (landingGiven < 3) {
      return fail(400, 'INVALID_REQUEST', 'Incomplete landing')
    }
    if (tripType !== 'transfer' && tripType !== 'round_trip') {
      return fail(400, 'LANDING_NOT_ALLOWED', 'Landing time is only available on a transfer')
    }
    const landingDate = bookingData.landingDate as string
    const landingTime = bookingData.landingTime as string
    const offsetMin = parseInt(bookingData.pickupOffsetMin as string, 10)
    if (!isLandingOffset(offsetMin)) {
      return fail(400, 'INVALID_REQUEST', 'Invalid landing offset')
    }
    // T-91-23: the landing UI only exists for an airport pickup; the same rule gates it here (coordinates or airport address).
    if (
      !isAirportPickup({
        origin_lat: origin ? origin.lat : null,
        origin_lng: origin ? origin.lng : null,
        origin_address: bookingData.originAddress ?? null,
      })
    ) {
      return fail(422, 'LANDING_NOT_AIRPORT', 'Landing time is only for an airport pickup')
    }
    const derived = pickupFromLanding(landingDate, landingTime, offsetMin)
    if (!derived) {
      return fail(400, 'INVALID_REQUEST', 'Invalid landing time')
    }
    if (
      (bookingData.pickupDate && bookingData.pickupDate !== derived.pickupDate) ||
      (bookingData.pickupTime && bookingData.pickupTime !== derived.pickupTime)
    ) {
      return fail(422, 'PICKUP_MISMATCH', 'The pickup does not match the landing time')
    }
    // Same style as the phone: the derived values are what gets validated further, priced and stored.
    bookingData.pickupDate = derived.pickupDate
    bookingData.pickupTime = derived.pickupTime
    landing = { date: landingDate, time: landingTime, offsetMin }
  }

  // Round-trip specific validation (T-26-01, T-26-06, T-26-09)
  if (tripType === 'round_trip') {
    if (!bookingData.returnDate || !bookingData.returnTime) {
      return fail(400, 'ROUND_TRIP_DATES', 'Round trip requires returnDate and returnTime')
    }
    if (!bookingData.pickupDate || !bookingData.pickupTime) {
      return fail(400, 'ROUND_TRIP_DATES', 'Round trip requires pickupDate and pickupTime')
    }
    // Strict ordering: return datetime must be AFTER pickup datetime (ISO string compare)
    const pickupDT = `${bookingData.pickupDate}T${bookingData.pickupTime}`
    const returnDT = `${bookingData.returnDate}T${bookingData.returnTime}`
    if (returnDT <= pickupDT) {
      return fail(400, 'RETURN_BEFORE_PICKUP', 'Return datetime must be after pickup datetime')
    }
    // T-26-06: quoteMode bypass defense — require client to explicitly set quoteMode='false'
    if (bookingData.quoteMode === 'true') {
      return fail(400, 'CUSTOM_QUOTE_REQUIRED', 'This route requires a custom quote.')
    }
  }

  return {
    ok: true,
    tripType,
    vehicleClass,
    hours,
    days,
    phone: phoneE164,
    origin: tripType === 'tour' ? tourOrigin : origin,
    destination,
    stops,
    landing,
    tour,
  }
}

/**
 * Promo code lookup shared by transfers and tours (tours accept codes since the 2026 holiday gift; was D-13).
 * SEC-01: validates without incrementing current_uses — the counter is claimed in the webhook after the payment
 * is confirmed, so an attacker cannot exhaust a limited-use code by creating intents without paying.
 */
async function lookupPromo(
  raw: string | undefined | null,
): Promise<{ ok: true; code: string | null; pct: number } | CheckoutError> {
  const code = raw?.trim().toUpperCase() || null
  if (!code) return { ok: true, code: null, pct: 0 }
  const today = new Date().toISOString().split('T')[0]
  const { data: promoRow, error: promoError } = await createSupabaseServiceClient()
    .from('promo_codes')
    .select('discount_value, max_uses, current_uses, is_active, expiry_date')
    .eq('code', code)
    .eq('is_active', true)
    .maybeSingle()
  if (promoError || !promoRow) {
    return fail(400, 'PROMO_INVALID', 'Promo code is invalid, expired, or has reached its usage limit.')
  }
  if (promoRow.expiry_date && promoRow.expiry_date < today) {
    return fail(400, 'PROMO_INVALID', 'Promo code is invalid, expired, or has reached its usage limit.')
  }
  if (promoRow.max_uses !== null && promoRow.current_uses >= promoRow.max_uses) {
    return fail(400, 'PROMO_INVALID', 'Promo code is invalid, expired, or has reached its usage limit.')
  }
  return { ok: true, code, pct: Number(promoRow.discount_value) }
}

/** The tour branch of priceCheckout: published tour + settings -> pickup area -> tourFare -> combined total. */
async function priceTour(input: {
  validated: ValidatedCheckout
  bookingData: CheckoutBookingData
  currency: 'eur' | 'czk'
}): Promise<PricedCheckout | CheckoutError> {
  const { validated, bookingData, currency } = input
  if (!validated.tour || !validated.origin) return fail(400, 'INVALID_REQUEST', 'Invalid tour')

  const found = await getPublishedTourBySlug(validated.tour.slug)
  if (!found) return fail(422, 'TOUR_UNAVAILABLE', 'This tour is not available')
  const { tour, enTitle, settings } = found
  // Migration 094: a seasonal tour books only for a pickup date inside its window.
  if (!bookingData.pickupDate || !isInSeason(bookingData.pickupDate, { from: tour.bookable_from, until: tour.bookable_until })) {
    return fail(422, 'TOUR_UNAVAILABLE', 'This tour is not available on this date')
  }

  const area = checkTourPickup(
    { lat: validated.origin.lat, lng: validated.origin.lng, address: bookingData.originAddress ?? null },
    settings.pickup_radius_km,
  )
  if (area === 'airport') return fail(422, 'AIRPORT_PICKUP', 'A tour cannot start at the airport')
  if (area === 'out_of_area') return fail(422, 'PICKUP_OUT_OF_AREA', 'The pickup is outside the tour pickup area')

  let fare: number
  try {
    fare = tourFare(tour, settings, validated.vehicleClass, validated.tour.extraHours)
  } catch (err) {
    if (err instanceof TourPriceError) return fail(422, 'TOUR_UNAVAILABLE', 'This tour is not available')
    throw err
  }

  const promo = await lookupPromo(bookingData.promoCode)
  if (!promo.ok) return promo

  const combined = computeCombinedTotalMinor({
    outboundLegEur: fare,
    extrasEur: 0,
    returnLegEur: 0,
    promoPct: promo.pct,
    currency,
  })

  return {
    ok: true,
    combined,
    outboundLegEur: fare,
    returnLegEur: 0,
    extrasTotalEur: 0,
    appliedPromoPct: promo.pct,
    promoCode: promo.code || '',
    returnDiscountPercent: 0,
    distanceKm: null,
    durationMin: null,
    waitingFeeEur: 0,
    stops: [],
    tour: {
      id: tour.id,
      slug: tour.slug,
      title: enTitle,
      destinationLabel: tour.destination_label,
      hoursIncluded: tour.hours_included,
      extraHours: validated.tour.extraHours,
      freeCancelHours: settings.free_cancel_hours,
    },
  }
}

/**
 * Server-side price: pricing config -> extras -> legs -> promo lookup ->
 * computeCombinedTotalMinor. The client never supplies an amount.
 */
export async function priceCheckout(input: {
  bookingData: CheckoutBookingData
  validated: ValidatedCheckout
  currency: 'eur' | 'czk'
}): Promise<PricedCheckout | CheckoutError> {
  const { bookingData, validated, currency } = input
  const { tripType, vehicleClass, hours, days, origin, destination, stops } = validated

  // Phase 93 (TRIP-04, D-01, D-02): a tour is priced from the tours and tour_settings rows only. It never reads the
  // transfer pricing config, the routing API or extras, and no client amount is an input. A promo code applies
  // (lookupPromo, same rules as a transfer).
  if (tripType === 'tour') {
    return priceTour({ validated, bookingData, currency })
  }

  let rates
  try {
    rates = await getPricingConfig()
  } catch (err) {
    console.error('Failed to load pricing config:', err)
    return fail(503, 'PRICING_UNAVAILABLE', 'Pricing configuration unavailable')
  }

  const extrasTotalEur = computeExtrasTotal(
    {
      infantSeat: false,
      childSeat: bookingData.extraChildSeat === 'true',
      boosterSeat: false,
      meetAndGreet: bookingData.extraMeetGreet === 'true',
      extraLuggage: bookingData.extraLuggage === 'true',
    },
    {
      infantSeat: 0,
      childSeat: rates.globals.extraChildSeat,
      boosterSeat: 0,
      meetAndGreet: 0,
      extraLuggage: rates.globals.extraLuggage,
    }
  )

  // STOP-03 / D-05: a stop that waits beyond the free 15 minutes needs a waiting rate for this class. Checked
  // before the Google call so a request that can not be priced never spends routing quota.
  const waitingRatePerBlock = rates.waitingRate?.[vehicleClass]
  const waitingRate = typeof waitingRatePerBlock === 'number' && waitingRatePerBlock > 0 ? waitingRatePerBlock : null
  const waitingBlocks = totalWaitingBlocks(stops)
  if (waitingBlocks > 0 && waitingRate === null) {
    return fail(422, 'WAITING_NOT_AVAILABLE', 'Waiting at stops is not available for this vehicle class')
  }
  const pricedStops = priceStops(stops, waitingRate)
  const waitingFee = waitingBlocks > 0 && waitingRate !== null ? waitingFeeEur(waitingBlocks, waitingRate) : 0

  // STOP-02 / T-91-12: the airport flag comes from the coordinates only, never from the browser.
  const isAirport = isAirportTrip(origin, destination)

  // STOP-02 / D-17: the distance is the server's Google Routes distance through origin, stops and destination.
  // When routing fails the checkout fails closed: there is no fallback to a client distance (T-91-13).
  let distanceKm: number | null = null
  let durationMin: number | null = null
  if (tripType === 'transfer' || tripType === 'round_trip') {
    if (!origin || !destination) return fail(400, 'INVALID_REQUEST', 'Invalid coordinates') // guarded in validateCheckoutBooking
    const route = await computeRouteDistance({
      origin,
      destination,
      intermediates: stops.map((stop) => ({ lat: stop.lat, lng: stop.lng })),
    })
    if (!route.ok) {
      console.error('checkout route distance failed:', route.reason)
      return fail(503, 'ROUTING_UNAVAILABLE', 'Route distance unavailable')
    }
    distanceKm = route.distanceKm
    durationMin = route.durationMin
  }
  const pickupTimeOrNull = bookingData.pickupTime || null
  const pickupDateOrNull = bookingData.pickupDate || null

  let returnLegEur: number = 0

  const outboundLegEur = computeOutboundLegTotal(
    vehicleClass,
    distanceKm,
    hours,
    days,
    tripType === 'round_trip' ? 'transfer' : tripType,
    pickupDateOrNull,
    pickupTimeOrNull,
    isAirport,
    rates,
  )
  if (tripType === 'round_trip') {
    returnLegEur = computeReturnLegTotal(
      vehicleClass,
      distanceKm as number, // set above for round_trip
      bookingData.returnDate ?? '',
      bookingData.returnTime ?? '',
      isAirport,
      rates,
    )
  }

  const totalEur = outboundLegEur + extrasTotalEur + waitingFee + returnLegEur

  if (totalEur <= 0) {
    return fail(400, 'INVALID_REQUEST', 'Computed amount must be positive')
  }

  // Promo code validation (PROMO-04 / T-26-09: after input validation and combined-total computation)
  const promo = await lookupPromo(bookingData.promoCode)
  if (!promo.ok) return promo
  const promoCode = promo.code
  const appliedPromoPct = promo.pct

  // Single call site for combined-total computation + promo rounding + Stripe amount minor unit (T-26-03)
  const combined = computeCombinedTotalMinor({
    outboundLegEur,
    // D-14: the waiting joins the extras sum, so a promo reduces the whole total including waiting, once.
    extrasEur: extrasTotalEur + waitingFee,
    returnLegEur,
    promoPct: appliedPromoPct,
    currency,
  })

  return {
    ok: true,
    combined,
    outboundLegEur,
    returnLegEur,
    extrasTotalEur,
    appliedPromoPct,
    promoCode: promoCode || '',
    returnDiscountPercent: rates.globals.returnDiscountPercent,
    distanceKm,
    durationMin,
    waitingFeeEur: waitingFee,
    stops: pricedStops,
    tour: null,
  }
}

// Defense-in-depth: truncate every metadata string to 500 chars (T-26-04)
const clamp500 = (s: string) => (s.length > 500 ? s.slice(0, 500) : s)

/**
 * The allow-listed booking-row key map. In the pay-now flow it is sent to
 * Stripe AND reused as the `meta` input of buildBookingRow for the unpaid
 * capture, so the capture row and the PaymentIntent metadata never drift apart.
 * The card flow uses it ONLY as the buildBookingRow input — never as Stripe
 * metadata.
 *
 * Enumerate only the keys the webhook handler and email builder consume.
 * Never spread the full client payload — Stripe has a 50-key / 500-char limit
 * and arbitrary client keys should not reach Stripe.
 * `locale` (D-11): consumed by the webhook's three sendGa4Purchase call
 * sites (siteLocale) — always the normalizeSiteLocale allow-list output,
 * never the raw client value.
 */
export function buildCheckoutMeta(input: {
  bookingData: CheckoutBookingData
  priced: PricedCheckout
  bookingReference: string
  returnBookingReference: string
  authenticatedUserId: string | null
  /**
   * Phase 89 (D-18): the cancellation terms the client is shown, built server-side (buildPolicySnapshot) and only
   * when the policy is public for this client. Becomes meta.cancelPolicy, which buildBookingRow stores on the row.
   * Absent while the policy is closed, so the metadata key set is unchanged for clients then.
   */
  cancelPolicy?: { version: string; snapshot: Record<string, string | number> } | null
}): Record<string, string> {
  const { bookingData, priced, bookingReference, returnBookingReference, authenticatedUserId, cancelPolicy } = input

  // Per-leg amounts PRE-promo (for Phase 23 outbound_amount_czk / return_amount_czk columns).
  // Phase 28 refund math: refundRatio = finalTotalCzk / combinedBeforePromoCzk;
  //                       actualRefund = leg_amount_czk * refundRatio.
  const outboundAmountCzk = eurToCzk(priced.outboundLegEur + priced.extrasTotalEur + priced.waitingFeeEur) // extras and waiting attributed to outbound
  const returnAmountCzk = eurToCzk(priced.returnLegEur)

  return {
    bookingReference,
    locale: normalizeSiteLocale(bookingData.locale),
    returnBookingReference, // empty string for one-way
    tripType: bookingData.tripType ?? '',
    originAddress: clamp500(bookingData.originAddress ?? ''),
    originLat: bookingData.originLat ?? '',
    originLng: bookingData.originLng ?? '',
    destinationAddress: clamp500(bookingData.destinationAddress ?? ''),
    destinationLat: bookingData.destinationLat ?? '',
    destinationLng: bookingData.destinationLng ?? '',
    pickupDate: bookingData.pickupDate ?? '',
    pickupTime: bookingData.pickupTime ?? '',
    returnDate: bookingData.returnDate ?? '',
    returnTime: bookingData.returnTime ?? '',
    vehicleClass: bookingData.vehicleClass ?? '',
    passengers: bookingData.passengers ?? '',
    luggage: bookingData.luggage ?? '',
    hours: bookingData.hours ?? '',
    // The server's route distance, never the browser's (STOP-02).
    distanceKm: priced.distanceKm === null ? '' : String(priced.distanceKm),
    extraChildSeat: bookingData.extraChildSeat ?? 'false',
    extraMeetGreet: bookingData.extraMeetGreet ?? 'false',
    extraLuggage: bookingData.extraLuggage ?? 'false',
    firstName: clamp500(bookingData.firstName ?? ''),
    lastName: clamp500(bookingData.lastName ?? ''),
    email: clamp500(bookingData.email ?? ''),
    phone: clamp500(bookingData.phone ?? ''),
    flightNumber: clamp500(bookingData.flightNumber ?? ''),
    terminal: clamp500(bookingData.terminal ?? ''),
    specialRequests: clamp500((bookingData.specialRequests ?? '').slice(0, 490)),
    amountEur: String(priced.combined.finalTotalEur),
    amountCzk: String(priced.combined.finalTotalCzk),
    outboundAmountCzk: String(outboundAmountCzk),
    returnAmountCzk: String(returnAmountCzk),
    returnDiscountPct: String(priced.returnDiscountPercent),
    promoCode: priced.promoCode,
    discountPct: String(priced.appliedPromoPct),
    userId: authenticatedUserId ?? '',
    // A compact JSON string (about 150 chars, inside the 500-char limit; never clamped, a cut JSON is useless).
    ...(cancelPolicy ? { cancelPolicy: JSON.stringify(cancelPolicy.snapshot) } : {}),
    // Phase 93 (TRIP-04, D-11, D-20): a tour booking carries the server-resolved tour (id, EN title snapshot, extra hours).
    // The hours of the day (included + extra) and the destination label replace the body's values, which a tour does not
    // send. Absent for every other trip, so the key set is unchanged for them. The title is cut to the 200-char column limit.
    ...(priced.tour
      ? {
          tourId: priced.tour.id,
          tourTitle: priced.tour.title.slice(0, 200),
          tourExtraHours: String(priced.tour.extraHours),
          hours: String(priced.tour.hoursIncluded + priced.tour.extraHours),
          destinationAddress: clamp500(priced.tour.destinationLabel),
        }
      : {}),
    // WR-06: how many stops the amount above was priced with (a count only, no addresses), so the webhook's fallback insert
    // can tell that a booking it creates without stops has lost what the client paid for. Absent for a booking without stops.
    ...(priced.stops.length > 0 ? { stopCount: String(priced.stops.length) } : {}),
    // STOP-05: the landing of an airport pickup, only when present. validateCheckoutBooking guarantees all three are
    // set together and that pickupDate / pickupTime above are the derived pickup, so the key set is unchanged for every
    // booking without a landing.
    ...(bookingData.landingDate && bookingData.landingTime && bookingData.pickupOffsetMin
      ? {
          landingDate: bookingData.landingDate,
          landingTime: bookingData.landingTime,
          pickupOffsetMin: bookingData.pickupOffsetMin,
        }
      : {}),
  }
}
