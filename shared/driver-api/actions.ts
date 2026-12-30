// Phase 104 (API-04, API-05, API-06): what the app sends to write, and what it reads back.
// Rules for everything under shared/: imports are relative or from 'zod' only.
//
// Installed apps cannot be changed later, so the server keeps these promises and asks the app to keep its own:
//   actionId  a new tap gets a new id; a repeat of the same tap keeps it. The server runs an id once.
//   tapAgeMs  milliseconds since the tap, measured on the phone; never a clock time, because the phone's clock may be
//             wrong. It grows with every repeat. It is kept as evidence and decides nothing, so any finite number is
//             taken: the server rounds it and keeps it between 0 and MAX_TAP_AGE_MS.
//   answers   a 4xx answer is final for its actionId, except in_progress. After 429, any 5xx or no answer at all the
//             app sends the same action again. Actions take effect in the order in which they reach the server.
//
// Requests are strict (an unknown key is refused). Answers are tolerant: unknown keys are dropped and every word the
// app reads is a plain string, so an installed app survives a new field and a new value.
import { z } from 'zod'

// The steps a driver can make, in their order. A test holds them equal to the web's.
export const APP_TRIP_STEPS = ['en_route', 'on_site', 'on_board', 'completed'] as const
export type AppTripStep = (typeof APP_TRIP_STEPS)[number]

// The oldest tap the server records: 30 days. An older one is recorded as 30 days old.
export const MAX_TAP_AGE_MS = 30 * 86_400_000

// Every write carries these two.
const envelope = {
  actionId: z.uuid(),
  tapAgeMs: z.number(),
}

// POST /api/driver/v1/trips/[assignmentId]/actions
export const tripActionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('step'), step: z.enum(APP_TRIP_STEPS), ...envelope }),
  // An empty note clears the note, as on the web.
  z.strictObject({ type: z.literal('note'), note: z.string().max(2000), ...envelope }),
  z.strictObject({ type: z.literal('request_no_show'), ...envelope }),
  // `at` is the time of the changed-trip block the driver was shown: nothing newer is confirmed.
  z.strictObject({ type: z.literal('ack_trip_change'), at: z.iso.datetime({ offset: true }), ...envelope }),
  z.strictObject({ type: z.literal('confirm_cash'), ...envelope }),
  // `geo` is {lat, lng, accuracy} when the phone has it. Anything else is dropped and the mark is still saved.
  z.strictObject({
    type: z.literal('stop_mark'),
    stop: z.number().int().min(1).max(20),
    event: z.enum(['arrive', 'leave']),
    geo: z.unknown().optional(),
    ...envelope,
  }),
])
export type TripAction = z.infer<typeof tripActionSchema>

// POST /api/driver/v1/offers/[assignmentId]/respond
export const offerRespondSchema = z.strictObject({
  action: z.enum(['accepted', 'declined']),
  ...envelope,
})
export type OfferRespond = z.infer<typeof offerRespondSchema>

// The answer of both routes. Which fields are there depends on the action; a refusal has `error`.
export const actionResponseSchema = z.object({
  ok: z.boolean().optional(),
  assignmentId: z.string().optional(),
  status: z.string().optional(),
  nextStep: z.string().nullable().optional(),
  replay: z.boolean().optional(),
  unlocksAt: z.string().optional(),
  completedAt: z.string().optional(),
  noShowAvailableAt: z.string().optional(),
  noShowRequestedAt: z.string().optional(),
  cash: z.string().optional(),
  seen: z.number().optional(),
  stop: z.number().optional(),
  arrivedAt: z.string().nullable().optional(),
  leftAt: z.string().nullable().optional(),
  arrivalPosition: z.boolean().optional(),
  leavePosition: z.boolean().optional(),
  error: z.string().optional(),
})
export type ActionResponse = z.infer<typeof actionResponseSchema>
