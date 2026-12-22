import { z } from 'zod'

/**
 * The rules of a driver position (Phase 101): the switch, the body the phone sends, the bounds, the answer words and
 * the body that goes to GNet. PURE and client-safe: no server import, no I/O, no service client - the phone hook
 * imports this module. `isGnetPositionEnabled` reads a SERVER environment value, so a client component never calls it
 * (it gets a prop from the server).
 */

// ── Numbers the phone and the server share ──────────────────────────────────────
export const POSITION_SEND_INTERVAL_MS = 30_000
export const POSITION_SEND_JITTER_MS = 3_000
/** A fix older than this is replaced by a fresh one before the next send (A-06). */
export const POSITION_FRESH_FIX_AGE_MS = 20_000
/** A fix older than this is refused (A-03). */
export const POSITION_MAX_FIX_AGE_MS = 60_000
export const POSITION_MAX_ACCURACY_M = 1000
export const POSITION_MAX_LATITUDE = 90
export const POSITION_MAX_LONGITUDE = 180

/** What the position route answers (D-18). */
export const POSITION_ANSWERS = ['accepted', 'wait', 'closed', 'unavailable'] as const
export type PositionAnswer = (typeof POSITION_ANSWERS)[number]

/** Why the phone is not sharing (D-28). No coordinate goes with it. */
export const POSITION_OFF_STATES = ['denied', 'unavailable'] as const
export type PositionOffState = (typeof POSITION_OFF_STATES)[number]

// ── The switch (A-11, D-25) ─────────────────────────────────────────────────────
/** ON only when the setting, cleaned like the other GNET_ values, is exactly `on`. The only reader of the setting. */
export function isGnetPositionEnabled(): boolean {
  return process.env.GNET_POSITION_SHARING?.replace(/\\n$/, '').trim() === 'on'
}

// ── The body of a position (D-16, A-02, A-03) ───────────────────────────────────
const finite = z.number().refine(Number.isFinite)
// GNet refuses a position with EITHER coordinate equal to 0 (A-02).
const latitude = finite.refine((v) => v !== 0 && Math.abs(v) <= POSITION_MAX_LATITUDE)
const longitude = finite.refine((v) => v !== 0 && Math.abs(v) <= POSITION_MAX_LONGITUDE)
const accuracy = finite.refine((v) => v >= 0 && v <= POSITION_MAX_ACCURACY_M)
/** The AGE of the fix in milliseconds, never a clock time of the phone (A-03). */
const ageMs = finite.refine((v) => Number.isInteger(v) && v >= 0 && v <= POSITION_MAX_FIX_AGE_MS)

export const positionBodySchema = z.union([
  z.strictObject({ lat: latitude, lng: longitude, accuracy, ageMs }),
  z.strictObject({ state: z.enum(POSITION_OFF_STATES) }),
])
export type PositionBody = z.infer<typeof positionBodySchema>

/** The same bounds as the schema, for a fix the phone holds. */
export function isUsableFix(fix: { lat: number; lng: number; accuracy: number }): boolean {
  return (
    latitude.safeParse(fix.lat).success &&
    longitude.safeParse(fix.lng).success &&
    accuracy.safeParse(fix.accuracy).success
  )
}

/** The booking statuses in which a position may be on its way to GNet. */
export function isPositionWindowStatus(status: string | null | undefined): boolean {
  return status === 'en_route' || status === 'on_location'
}

// ── The body on the wire (D-21, D-22, A-04) ─────────────────────────────────────
export interface PositionWireBody {
  transactionId: string
  latitude: number
  longitude: number
  locationDateTime: string
}

/**
 * Exactly four keys and nothing about the chauffeur (D-21). The time is OUR clock at the moment the position arrived,
 * in UTC with a Z and no milliseconds.
 */
export function buildPositionWireBody(input: {
  transactionId: string
  lat: number
  lng: number
  receivedAt: Date
}): PositionWireBody {
  return {
    transactionId: input.transactionId,
    latitude: input.lat,
    longitude: input.lng,
    locationDateTime: `${input.receivedAt.toISOString().slice(0, 19)}Z`,
  }
}
