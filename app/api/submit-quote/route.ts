import { randomBytes } from 'crypto'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { saveBooking, withRetry, buildBookingRow } from '@/lib/supabase'
import { sendManagerAlert, sendEmergencyAlert } from '@/lib/email'
import type { BookingEmailData } from '@/lib/email'
import { enforceMaxBody, NO_LINE_BREAKS, safeEmail, safeString } from '@/lib/request-guards'
import { normalizeSiteLocale } from '@/i18n/locales'
import { isLandingOffset, pickupFromLanding } from '@/lib/airport-pickup'
import { saveBookingStops } from '@/lib/booking-stops'
import { MAX_STOPS, MAX_STOP_WAIT_MIN, isValidStopWait, priceStops } from '@/lib/stops'

const submitQuoteSchema = z.object({
  tripType: z.enum(['transfer', 'hourly', 'daily', 'round_trip']),
  origin: safeString(300).min(1),
  // Required for a trip between two places; an hourly or daily hire may have none (checked below).
  destination: safeString(300).min(1).optional(),
  pickupDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD'),
  pickupTime: z.string().regex(/^\d{2}:\d{2}$/, 'Must be HH:MM'),
  vehicleClass: z.enum(['economy', 'business', 'first_class', 'business_van']),
  passengers: z.number().int().min(1).max(20),
  luggage: z.number().int().min(0).max(20),
  hours: z.number().int().min(1).max(24).optional(),
  returnDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  returnTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  distanceKm: z.number().min(0).max(10000).optional(),
  extras: z.object({
    infantSeat: z.boolean().optional(),
    childSeat: z.boolean().optional(),
    boosterSeat: z.boolean().optional(),
    meetAndGreet: z.boolean().optional(),
    extraLuggage: z.boolean().optional(),
  }).strict().optional(),
  // Same rules as the paid checkout (lib/checkout/compute.ts): stops of a transfer in driving order, landing all or nothing.
  stops: z.array(z.strictObject({
    address: z.string().trim().max(500).regex(NO_LINE_BREAKS).optional(),
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
    waitMinutes: z.number().int().min(0).max(MAX_STOP_WAIT_MIN).refine(isValidStopWait),
  })).max(MAX_STOPS).optional(),
  landingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  landingTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  pickupOffsetMin: z.number().refine(isLandingOffset).optional(),
  locale: z.string().max(10).optional(),
  passengerDetails: z.object({
    firstName: safeString(100).min(1),
    lastName:  safeString(100).min(1),
    email:     safeEmail(200),
    phone:     safeString(30).min(5),
    flightNumber: safeString(20).optional(),
    terminal:     safeString(50).optional(),
    // specialRequests is free-form; newlines allowed, length capped.
    specialRequests: z.string().max(1000).optional(),
  }).strict(),
}).strict().superRefine((body, ctx) => {
  const refuse = (path: string) => ctx.addIssue({ code: 'custom', path: [path], message: 'Invalid for this trip' })
  const betweenPlaces = body.tripType === 'transfer' || body.tripType === 'round_trip'
  if (betweenPlaces && !body.destination) refuse('destination')
  if (body.tripType === 'round_trip' && !(body.returnDate && body.returnTime)) refuse('returnDate')
  if (body.stops?.length && body.tripType !== 'transfer') refuse('stops')

  const landing = [body.landingDate, body.landingTime, body.pickupOffsetMin].filter((v) => v !== undefined)
  if (landing.length === 0) return
  const derived =
    betweenPlaces && landing.length === 3
      ? pickupFromLanding(body.landingDate!, body.landingTime!, body.pickupOffsetMin!)
      : null
  // The pickup is always landing + offset; a request that says otherwise would send the office two different times.
  if (derived?.pickupDate !== body.pickupDate || derived?.pickupTime !== body.pickupTime) refuse('landingDate')
})

/**
 * The bookings row has one child-seat flag and no return time, so what it cannot hold is written in front of the client's
 * own words; the admin panel then shows it with the request.
 */
function requestNotes(body: z.infer<typeof submitQuoteSchema>): string {
  return [
    body.extras?.infantSeat ? 'Infant seat (0–9 kg)' : '',
    body.extras?.childSeat ? 'Child seat (18–36 kg)' : '',
    body.extras?.boosterSeat ? 'Booster seat' : '',
    body.returnTime ? `Return: ${body.returnDate} at ${body.returnTime}` : '',
    body.passengerDetails.specialRequests ?? '',
  ].filter(Boolean).join('\n')
}

function generateQuoteReference(): string {
  const now = new Date()
  const datePart = now.toISOString().slice(0, 10).replace(/-/g, '')
  const suffix = randomBytes(3).toString('hex').toUpperCase() // 16^6 = 16.7M combinations
  return `QR-${datePart}-${suffix}`
}

export async function POST(req: Request) {
  // 20 KB is plenty for a quote submission (addresses + passenger details).
  const tooBig = enforceMaxBody(req, 20_000)
  if (tooBig) return tooBig

  const { allowed, limit } = await checkRateLimit('/api/submit-quote', getClientIp(req))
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
    const raw = await req.json()
    const parsed = submitQuoteSchema.safeParse(raw)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    }
    const body = parsed.data

    // Business rule: bookings must be at least 12 hours in advance
    // SEC-13: interpret pickup as Prague local time (CET/CEST) to avoid UTC off-by-2h bypass.
    const _month = new Date().getUTCMonth() + 1
    const _pragueOffset = _month >= 4 && _month <= 10 ? '+02:00' : '+01:00'
    const pickupDT = new Date(`${body.pickupDate}T${body.pickupTime}:00${_pragueOffset}`)
    const minAllowedDT = new Date(Date.now() + 12 * 60 * 60 * 1000)
    if (!isFinite(pickupDT.getTime()) || pickupDT < minAllowedDT) {
      return NextResponse.json(
        { error: 'Bookings must be made at least 12 hours in advance.', code: 'LEAD_TIME' },
        { status: 422 }
      )
    }

    const quoteReference = generateQuoteReference()

    // Normalize body into metadata-style Record<string, string> for buildBookingRow
    const meta: Record<string, string> = {
      bookingReference: quoteReference,
      tripType: body.tripType || '',
      originAddress: body.origin || '',
      destinationAddress: body.destination || '',
      pickupDate: body.pickupDate || '',
      pickupTime: body.pickupTime || '',
      vehicleClass: body.vehicleClass || '',
      passengers: String(body.passengers || 1),
      luggage: String(body.luggage || 0),
      hours: body.hours ? String(body.hours) : '',
      returnDate: body.returnDate || '',
      distanceKm: body.distanceKm ? String(body.distanceKm) : '',
      amountCzk: '0', // quotes have no payment
      extraChildSeat: String(Boolean(body.extras?.infantSeat || body.extras?.childSeat || body.extras?.boosterSeat)),
      extraMeetGreet: String(body.extras?.meetAndGreet ?? false),
      extraLuggage: String(body.extras?.extraLuggage ?? false),
      firstName: body.passengerDetails.firstName,
      lastName: body.passengerDetails.lastName,
      email: body.passengerDetails.email,
      phone: body.passengerDetails.phone,
      flightNumber: body.passengerDetails.flightNumber || '',
      terminal: body.passengerDetails.terminal || '',
      specialRequests: requestNotes(body),
      landingDate: body.landingDate || '',
      landingTime: body.landingTime || '',
      pickupOffsetMin: body.pickupOffsetMin === undefined ? '' : String(body.pickupOffsetMin),
      locale: body.locale ? normalizeSiteLocale(body.locale) : '',
    }

    // Save to Supabase (quote mode — no payment_intent_id)
    const bookingRow = buildBookingRow(meta, null, 'quote')
    try {
      const saved = await withRetry(() => saveBooking(bookingRow), 3, 1000)
      const bookingId = saved?.[0]?.id
      if (bookingId && body.stops?.length) {
        // Not fatal: the office email below lists the stops as well.
        await saveBookingStops(bookingId, priceStops(body.stops, null)).catch(() =>
          console.error('Quote stops save failed:', quoteReference),
        )
      }
    } catch (err) {
      console.error('Supabase save failed for quote:', err)
      await sendEmergencyAlert(quoteReference, bookingRow)
    }

    // Send manager alert (no client email for quotes — not confirmed yet)
    const emailData: BookingEmailData = {
      bookingReference: quoteReference,
      tripType: meta.tripType,
      originAddress: meta.originAddress,
      destinationAddress: meta.destinationAddress,
      pickupDate: meta.pickupDate,
      pickupTime: meta.pickupTime,
      returnDate: meta.returnDate || undefined,
      vehicleClass: meta.vehicleClass,
      passengers: parseInt(meta.passengers) || 1,
      luggage: parseInt(meta.luggage) || 0,
      hours: meta.hours ? parseInt(meta.hours) : undefined,
      amountCzk: 0,
      extraChildSeat: body.extras?.childSeat ?? false,
      extraMeetGreet: meta.extraMeetGreet === 'true',
      extraLuggage: meta.extraLuggage === 'true',
      firstName: meta.firstName,
      lastName: meta.lastName,
      email: meta.email,
      phone: meta.phone,
      flightNumber: meta.flightNumber || undefined,
      terminal: meta.terminal || undefined,
      specialRequests: body.passengerDetails.specialRequests || undefined,
      landingDate: body.landingDate,
      landingTime: body.landingTime,
      pickupOffsetMin: body.pickupOffsetMin,
      quoteRequest: {
        returnTime: body.returnTime,
        infantSeat: body.extras?.infantSeat,
        boosterSeat: body.extras?.boosterSeat,
        stops: body.stops?.map((stop) => ({ address: stop.address ?? '', waitMinutes: stop.waitMinutes })),
      },
    }
    await sendManagerAlert(emailData)

    return NextResponse.json({ quoteReference })
  } catch (error) {
    console.error('submit-quote error:', error)
    return NextResponse.json(
      { error: 'Failed to submit quote' },
      { status: 500 }
    )
  }
}
