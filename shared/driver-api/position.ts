// Phase 104 (API-10): the position of the car on a partner trip, and on a demo ride where it is thrown away.
// Rules for everything under shared/: imports are relative or from 'zod' only.
//
// What the app does, as the web trip screen does it: it sends only while the trip is on the way or at the pickup, at
// most every POSITION_INTERVAL_MS, never a fix older than POSITION_MAX_FIX_AGE_MS, and it sends the AGE of the fix,
// never a clock time of the phone. A position has no action id: a lost one is not repeated, the next one replaces it.
//
// The bounds are the web's (lib/gnet-position-rules.ts), written out because this folder cannot import from lib/; a
// test holds the two schemas to the same verdict.
import { z } from 'zod'

/** `wait`: keep sending. `closed`: not in this stage. `unavailable`: sharing is off, stop asking for this trip. */
export const POSITION_ANSWER_WORDS = ['accepted', 'wait', 'closed', 'unavailable'] as const

export const POSITION_INTERVAL_MS = 30_000
export const POSITION_MAX_FIX_AGE_MS = 60_000

// The location service refuses a position with EITHER coordinate equal to 0.
const latitude = z.number().refine((v) => v !== 0 && Math.abs(v) <= 90)
const longitude = z.number().refine((v) => v !== 0 && Math.abs(v) <= 180)
const accuracy = z.number().min(0).max(1000)
const ageMs = z.number().int().min(0).max(POSITION_MAX_FIX_AGE_MS)

// POST /api/driver/v1/trips/[assignmentId]/position
export const positionRequestSchema = z.union([
  z.strictObject({ lat: latitude, lng: longitude, accuracy, ageMs }),
  // Why the phone is not sharing. No coordinate goes with it.
  z.strictObject({ state: z.enum(['denied', 'unavailable']) }),
])
export type PositionRequest = z.infer<typeof positionRequestSchema>

// The answer of a 200. A refusal has `error` instead. The word is a plain string, as in every answer the app reads.
export const positionResponseSchema = z.object({ status: z.string() })
export type PositionResponse = z.infer<typeof positionResponseSchema>
