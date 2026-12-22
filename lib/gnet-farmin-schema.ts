// GNet Farm In payload schemas (Phase 49, moved out of the route in Phase 96 so lib/ never imports app/).
// Pure module: zod only, no server imports, no I/O.

import { z } from 'zod'

// ── Zod schemas (actual GNet payload format) ───────────────────────────────
// WR-05: partner free text is bounded before it reaches the booking, the admin, the driver screen and Google.
// The limits mirror the CHECKs of booking_location_parts (migration 106).
const line = (max: number) => z.string().max(max).optional()
export const GnetLocationSchema = z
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
        airlineCode:  z.string().max(50).optional(),
        flightNumber: z.string().max(50).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough()

// SEC-09: SMTP header injection is blocked by the single-line regex and the email check, which stay on every
// passenger text. Since Phase 96 the passenger object is .passthrough() so raw_payload keeps every key the partner
// sends (the stripped data is otherwise unrecoverable); bounds are generous because the mapper clamps to the database
// limits, and an overlong phone must not fail the whole reservation (RESEARCH Pitfall 2).
export const NO_CRLF = /^[^\r\n]*$/
// GNet sends the passenger email blank (or not an address at all) when the partner has none, e.g. the fleet
// "Test Reservation" form. That is no reason to refuse the trip: the value is dropped and the booking gets the
// placeholder address. Anything that survives is a valid one-line address, so SEC-09 still holds.
const StrictEmail = z.string().email().max(200).regex(NO_CRLF)
const PassengerEmail = z.preprocess((value) => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return StrictEmail.safeParse(trimmed).success ? trimmed : undefined
}, z.string().optional())
export const GnetPassengerSchema = z
  .object({
    firstName:   z.string().max(100).regex(NO_CRLF).optional(),
    middleName:  z.string().max(100).regex(NO_CRLF).optional(),
    lastName:    z.string().max(100).regex(NO_CRLF).optional(),
    email:       PassengerEmail,
    phoneNumber: z.string().max(200).regex(NO_CRLF).optional(),
    phones: z
      .array(
        z
          .object({
            number: z.string().max(200).regex(NO_CRLF).optional(),
            type:   z.string().max(40).optional(),
          })
          .passthrough(),
      )
      .max(10)
      .optional(),
    commentsForDriver:     z.string().max(10000).optional(),
    commentsForDispatcher: z.string().max(10000).optional(),
  })
  .passthrough()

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
      .array(z.object({ context: z.string().max(200).optional(), message: z.string().max(10000).optional() }).passthrough())
      .max(20)
      .optional(),
    passengerCount: z.union([z.string(), z.number()]).optional(),
    passengers:     z.array(GnetPassengerSchema).optional(),
    reservationType: z.string().max(50).optional(),
    luggageCount:        z.union([z.string(), z.number()]).optional(),
    specialInstructions: z.string().max(10000).optional(),
    namesignInstructions: z.string().max(10000).optional(),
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

// U+0000 and unpaired UTF-16 surrogates: Postgres text and jsonb refuse them, so one such character would make the
// intake raise and GNet retry the same payload for ever (T-96-05). A valid surrogate pair (emoji) is kept.
const UNSAFE_TEXT = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/** Deep copy of `value` with U+0000 and lone surrogates removed from every string (keys included); prototype keys are dropped. */
export function stripUnsafeText(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(UNSAFE_TEXT, '')
  if (Array.isArray(value)) return value.map(stripUnsafeText)
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      const clean = key.replace(UNSAFE_TEXT, '')
      // IN-01: assigning '__proto__' on a plain object calls the prototype setter, so its values would sit on the
      // prototype, invisible to Object.keys and JSON.stringify. 'constructor' and 'prototype' are dropped with it.
      if (clean === '__proto__' || clean === 'constructor' || clean === 'prototype') continue
      out[clean] = stripUnsafeText(inner)
    }
    return out
  }
  return value
}
