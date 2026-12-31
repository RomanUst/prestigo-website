// Phase 105 plan 105-13 (APP-11): the answer to a driver who asks to have his account deleted.
// Rules for everything under shared/: imports are relative or from 'zod' only.
import { z } from 'zod'

export const accountDeletionResponseSchema = z.object({
  ok: z.boolean(),
  // ISO time of the request the office has. A repeat gets the time of the first one.
  requestedAt: z.string(),
})
export type AccountDeletionResponse = z.infer<typeof accountDeletionResponseSchema>
