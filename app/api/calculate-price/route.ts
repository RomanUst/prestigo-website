import { NextResponse } from 'next/server'
import { z } from 'zod'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { enforceMaxBody } from '@/lib/request-guards'
import { buildPriceMap, dateDiffDays, VEHICLE_CLASSES } from '@/lib/pricing'
import { getPricingConfig } from '@/lib/pricing-config'
import { createSupabasePublicReadClient } from '@/lib/supabase'
import { isInAnyZone } from '@/lib/zones'
import { isNightTime, isHolidayDate, applyGlobals } from '@/lib/server-pricing'
import { getRoutePrice, findRouteByPlaceIds, type RoutePrice } from '@/lib/route-prices'
import { CHILD_SEAT_PRICE } from '@/lib/pricing-helpers'
import { isAirportTrip } from '@/lib/airport'
import { computeRouteDistance } from '@/lib/route-distance'
import {
  MAX_STOPS,
  MAX_STOP_WAIT_MIN,
  WAIT_BLOCK_MIN,
  totalWaitingBlocks,
  waitingFeeEur,
} from '@/lib/stops'
// Re-export extracted helpers so legacy consumers (tests/pricing.test.ts)
// that imported them directly from this route continue to compile. The single
// source of truth is @/lib/server-pricing; this re-export is a compat shim.
export { isHolidayDate, applyGlobals }

const coordSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
}).nullable()

const calculatePriceSchema = z.object({
  origin: coordSchema,
  destination: coordSchema,
  tripType: z.enum(['transfer', 'hourly', 'daily']),
  hours: z.number().int().min(1).max(24).optional().default(2),
  pickupDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  returnDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  pickupTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  returnTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  isAirport: z.boolean().optional().default(false),
  intermediates: z.array(
    z.object({
      lat: z.number().finite().min(-90).max(90),
      lng: z.number().finite().min(-180).max(180),
      // STOP-03: minutes the car waits at this stop; the first 15 are free, the rest is billed in blocks.
      waitMinutes: z
        .number()
        .int()
        .min(0)
        .max(MAX_STOP_WAIT_MIN)
        .refine((m) => m % WAIT_BLOCK_MIN === 0)
        .optional()
        .default(0),
    })
  ).max(MAX_STOPS).optional().default([]),
  // CALC-07: intercity auto-detect fields
  routeSlug: z.string().min(1).max(80).regex(/^[a-z0-9-]+$/).optional(),
  originPlaceId: z.string().min(1).max(200).optional(),
  destinationPlaceId: z.string().min(1).max(200).optional(),
  // CALC-05: calculator-specific extras
  childSeats: z.number().int().min(0).max(3).optional().default(0),
})

type VehiclePrice = { base: number; extras: number; total: number; currency: string; waitingEur?: number | null }

/**
 * Add childSeats × CHILD_SEAT_PRICE to .extras (CALC-05). D-02: there is no flat fee per stop any more;
 * a body that still carries the old calculator stop-count field is stripped by the schema and ignored.
 */
function applyExtrasAndRound(
  adjusted: Record<string, VehiclePrice>,
  childSeats: number
): Record<string, VehiclePrice> {
  const extrasAdd = childSeats * CHILD_SEAT_PRICE
  const out: Record<string, VehiclePrice> = {}
  for (const [k, v] of Object.entries(adjusted)) {
    const newExtras = v.extras + extrasAdd
    const newTotal = v.base + newExtras
    out[k] = { base: v.base, extras: newExtras, total: newTotal, currency: v.currency }
  }
  return out
}

/**
 * STOP-03: add the paid waiting to base and total of every class and expose it as waitingEur.
 * A class with no admin rate gets waitingEur null (nothing added) and is listed as unavailable when any
 * stop waits more than the free 15 minutes. Rounded once for the whole booking.
 */
function addWaiting(
  prices: Record<string, VehiclePrice>,
  blocks: number,
  waitingRate: Record<string, number>,
): { prices: Record<string, VehiclePrice>; unavailable: string[] } {
  const out: Record<string, VehiclePrice> = {}
  const unavailable: string[] = []
  const order = [...VEHICLE_CLASSES, ...Object.keys(prices).filter((k) => !(VEHICLE_CLASSES as string[]).includes(k))]
  for (const vc of order) {
    const v = prices[vc]
    if (!v) continue
    const rate = waitingRate[vc]
    let waitingEur: number | null
    if (blocks === 0) {
      waitingEur = 0
    } else if (typeof rate === 'number' && rate > 0) {
      waitingEur = waitingFeeEur(blocks, rate)
    } else {
      waitingEur = null
      unavailable.push(vc)
    }
    const add = waitingEur ?? 0
    out[vc] = { ...v, base: v.base + add, total: v.total + add, waitingEur }
  }
  return { prices: out, unavailable }
}

/**
 * Build a flat price map from a route_prices row (CALC-07).
 * e_class_eur → business, s_class_eur → first_class, v_class_eur → business_van
 */
function buildIntercityPrices(route: RoutePrice): Record<string, VehiclePrice> {
  return {
    business:     { base: route.eClassEur, extras: 0, total: route.eClassEur, currency: 'EUR' },
    first_class:  { base: route.sClassEur, extras: 0, total: route.sClassEur, currency: 'EUR' },
    business_van: { base: route.vClassEur, extras: 0, total: route.vClassEur, currency: 'EUR' },
  }
}

// Active coverage zones via the least-privilege public-read client (anon key), so an accidental
// write to coverage_zones here would be silently no-op'd by RLS instead of succeeding via service_role.
async function loadActiveZones() {
  const supabase = createSupabasePublicReadClient()
  const { data } = await supabase
    .from('coverage_zones')
    .select('id, geojson')
    .eq('active', true)
  return data ?? []
}

export async function POST(req: Request) {
  // 6 KB is generous for a price lookup (two coords + route fields + extras).
  const tooBig = enforceMaxBody(req, 6_000)
  if (tooBig) return tooBig

  const { allowed, limit } = await checkRateLimit('/api/calculate-price', getClientIp(req))
  if (!allowed) {
    return NextResponse.json(
      { error: 'Too many requests' },
      {
        status: 429,
        headers: {
          'Retry-After': '60',
          'X-RateLimit-Limit': String(limit),
          'X-RateLimit-Remaining': '0',
        },
      }
    )
  }

  try {
    const rawBody = await req.json()
    const parsed = calculatePriceSchema.safeParse(rawBody)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    }
    const {
      origin, destination, tripType, hours, pickupDate, returnDate,
      pickupTime, returnTime, intermediates,
      routeSlug, originPlaceId, destinationPlaceId, childSeats,
    } = parsed.data

    // Detect airport server-side by coordinates only (not by client-provided placeId, which can mismatch
    // between Places API versions, and never by the browser's isAirport flag: T-91-05 parity with the
    // checkout). The isAirport body field stays accepted so old clients still validate, but it is unused.
    const airportFlag = isAirportTrip(origin, destination)

    // Load rates from DB (cached with tag 'pricing-config')
    let rates
    try {
      rates = await getPricingConfig()
    } catch (err) {
      console.error('Failed to load pricing config from DB:', err)
      return NextResponse.json({ prices: null, distanceKm: null, quoteMode: true })
    }

    const isHoliday = isHolidayDate(pickupDate ?? null, rates.globals.holidayDates)

    // Hourly: no distance needed, but the pickup must be inside a coverage zone (Prague).
    // An hourly hire that starts in Berlin or Salzburg has no fixed price: it is a quote.
    if (tripType === 'hourly') {
      const zones = await loadActiveZones()
      if (zones.length > 0 && (!origin || !isInAnyZone(origin.lat, origin.lng, zones))) {
        return NextResponse.json({ prices: null, returnLegPrices: null, returnDiscountPercent: null, distanceKm: null, quoteMode: true, matchedRouteSlug: null })
      }
      const prices = buildPriceMap('hourly', null, hours || 2, 0, rates)
      const adjusted = applyGlobals(prices, rates.globals, airportFlag, isNightTime(pickupTime ?? null), isHoliday, rates.minFare)
      return NextResponse.json({ prices: applyExtrasAndRound(adjusted, childSeats), returnLegPrices: null, returnDiscountPercent: null, distanceKm: null, quoteMode: false, matchedRouteSlug: null })
    }

    // Daily: no distance needed, no zone check
    if (tripType === 'daily') {
      if (!pickupDate || !returnDate) {
        return NextResponse.json({ prices: null, returnLegPrices: null, returnDiscountPercent: null, distanceKm: null, quoteMode: true, matchedRouteSlug: null })
      }
      const days = dateDiffDays(pickupDate, returnDate)
      const prices = buildPriceMap('daily', null, 0, days, rates)
      const adjusted = applyGlobals(prices, rates.globals, airportFlag, isNightTime(pickupTime ?? null), isHoliday, rates.minFare)
      return NextResponse.json({ prices: applyExtrasAndRound(adjusted, childSeats), returnLegPrices: null, returnDiscountPercent: null, distanceKm: null, quoteMode: false, matchedRouteSlug: null })
    }

    // Transfer types: need origin + destination
    if (!origin || !destination) {
      return NextResponse.json({ prices: null, returnLegPrices: null, distanceKm: null, quoteMode: true, matchedRouteSlug: null })
    }

    // CALC-07: intercity auto-detect — flat price from route_prices when the pair matches.
    // Must run BEFORE zone check and Google Routes call.
    // D-01: a trip with stops is NOT a fixed-price route; it is priced per km through every stop below.
    if (intermediates.length === 0 && tripType === 'transfer' && (routeSlug || (originPlaceId && destinationPlaceId))) {
      let route: RoutePrice | null = null
      if (routeSlug) {
        route = await getRoutePrice(routeSlug)
      }
      if (!route && originPlaceId && destinationPlaceId) {
        route = await findRouteByPlaceIds(originPlaceId, destinationPlaceId)
      }
      if (route) {
        const base = buildIntercityPrices(route)
        const adjusted = applyGlobals(base, rates.globals, airportFlag, isNightTime(pickupTime ?? null), isHoliday, rates.minFare)
        const withExtras = applyExtrasAndRound(adjusted, childSeats)

        // Round-trip return leg for matched intercity routes. Same flat route
        // base, coefficient computed from the RETURN datetime, minus the return
        // discount. Without this the price summary could never combine both legs
        // on known routes (returnLegPrices was null), so round trips displayed a
        // one-way price. Mirrors the distance-based branch below.
        const routeDiscountPct = rates.globals.returnDiscountPercent
        let routeReturnLegPrices:
          | Record<string, { base: number; extras: number; total: number; currency: string }>
          | null = null
        if (returnDate && returnTime) {
          const returnAdjusted = applyGlobals(
            buildIntercityPrices(route),
            rates.globals,
            airportFlag,
            isNightTime(returnTime ?? null),
            isHolidayDate(returnDate ?? null, rates.globals.holidayDates),
            rates.minFare,
          )
          routeReturnLegPrices = Object.fromEntries(
            Object.entries(returnAdjusted).map(([vc, b]) => {
              const discountedTotal = Math.round(b.base * (1 - routeDiscountPct / 100))
              // No extras on the return leg (RTPR-03)
              return [vc, { base: discountedTotal, extras: 0, total: discountedTotal, currency: b.currency }]
            }),
          )
        }

        return NextResponse.json({
          prices: withExtras,
          returnLegPrices: routeReturnLegPrices,
          returnDiscountPercent: routeReturnLegPrices ? routeDiscountPct : null,
          distanceKm: route.distanceKm,
          quoteMode: false,
          matchedRouteSlug: route.slug,
        })
      }
      // fall through — no match, use Google Routes below
    }

    // ZONES-04 + ZONES-05: Zone check for transfer trips only.
    // Uses the least-privilege public-read client (anon key) so an accidental
    // write to coverage_zones here would be silently no-op'd by RLS instead
    // of succeeding via service_role privilege escalation.
    const zones = await loadActiveZones()

    if (zones.length > 0) {
      const originInZone = isInAnyZone(origin.lat, origin.lng, zones)
      const destInZone = isInAnyZone(destination.lat, destination.lng, zones)
      if (!originInZone && !destInZone) {
        return NextResponse.json({ prices: null, returnLegPrices: null, distanceKm: null, quoteMode: true, matchedRouteSlug: null })
      }
    }

    // Google Routes distance through origin, the client's stops (in order) and destination. The module
    // never throws; any failure falls back to a manual quote.
    const routeResult = await computeRouteDistance({
      origin,
      destination,
      intermediates: intermediates.map((stop) => ({ lat: stop.lat, lng: stop.lng })),
    })
    if (!routeResult.ok) {
      return NextResponse.json({ prices: null, returnLegPrices: null, distanceKm: null, quoteMode: true, matchedRouteSlug: null })
    }
    const { distanceKm, durationMin } = routeResult

    const prices = buildPriceMap('transfer', distanceKm, 0, 0, rates)
    const adjusted = applyGlobals(prices, rates.globals, airportFlag, isNightTime(pickupTime ?? null), isHoliday, rates.minFare)
    const discountPct = rates.globals.returnDiscountPercent

    // Compute return-leg price ONLY when returnDate + returnTime are both provided
    let returnLegPrices: Record<string, { base: number; extras: number; total: number; currency: string }> | null = null
    if (returnDate && returnTime) {
      const isReturnNight = isNightTime(returnTime ?? null)
      const isReturnHoliday = isHolidayDate(returnDate ?? null, rates.globals.holidayDates)
      // Reuse distanceKm from outbound — no second Google Routes call (RTPR-01)
      const returnBase = buildPriceMap('transfer', distanceKm, 0, 0, rates)
      const returnAdjusted = applyGlobals(returnBase, rates.globals, airportFlag, isReturnNight, isReturnHoliday, rates.minFare)
      returnLegPrices = Object.fromEntries(
        Object.entries(returnAdjusted).map(([vc, b]) => {
          const discountedTotal = Math.round(b.base * (1 - discountPct / 100))
          // No extras on return leg (RTPR-03)
          return [vc, { base: discountedTotal, extras: 0, total: discountedTotal, currency: b.currency }]
        })
      )
    }

    const withExtras = applyExtrasAndRound(adjusted, childSeats)

    // STOP-03: paid waiting is added AFTER the night, holiday, airport and minimum-fare adjustments, so
    // none of them changes it (D-14). Only quotes with stops carry waiting fields (D-03).
    if (intermediates.length > 0) {
      const { prices: withWaiting, unavailable } = addWaiting(withExtras, totalWaitingBlocks(intermediates), rates.waitingRate ?? {})
      return NextResponse.json({ prices: withWaiting, returnLegPrices, returnDiscountPercent: discountPct, distanceKm, durationMin, quoteMode: false, matchedRouteSlug: null, waitingUnavailable: unavailable })
    }

    return NextResponse.json({ prices: withExtras, returnLegPrices, returnDiscountPercent: discountPct, distanceKm, durationMin, quoteMode: false, matchedRouteSlug: null })
  } catch (error) {
    console.error('calculate-price error:', error)
    return NextResponse.json({
      prices: null,
      returnLegPrices: null,
      returnDiscountPercent: null,
      distanceKm: null,
      quoteMode: true,
      matchedRouteSlug: null,
    })
  }
}
