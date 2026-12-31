// Phase 105 plan 105-13 (APP-08): the signed identity the help chat opens with.
// Rules for everything under shared/: imports are relative or from 'zod' only.
import { z } from 'zod'

export const helpResponseSchema = z.discriminatedUnion('enabled', [
  // The chat is not set up: the app offers the phone call instead.
  z.object({ enabled: z.literal(false) }),
  z.object({
    enabled: z.literal(true),
    baseUrl: z.string(),
    websiteToken: z.string(),
    user: z.object({
      identifier: z.string(),
      identifierHash: z.string(),
      name: z.string(),
      email: z.null(),
      phone: z.null(),
    }),
    conversation: z.object({ chat_role: z.literal('driver'), driver_trip_ref: z.string() }),
  }),
])
export type HelpResponse = z.infer<typeof helpResponseSchema>
