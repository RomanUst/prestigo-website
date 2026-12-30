// Phase 104 (API-03): what the driver reads over the API.
// Rules for everything under shared/: imports are relative or from 'zod' only.
//
// Answers are tolerant (unknown keys are dropped): an installed app has to survive a new field.
import { z } from 'zod'

// One live offer. The fields are those of the web cabinet: first name, route, day, class and the driver's own fee.
export const offerSchema = z.object({
  assignmentId: z.string(),
  pickupDate: z.string(),
  dayLabel: z.string(),
  time: z.string(),
  pickup: z.string(),
  dropoff: z.string(),
  firstName: z.string(),
  vehicleLabel: z.string(),
  feeLabel: z.string().nullable(),
  isTest: z.boolean(),
})
export type Offer = z.infer<typeof offerSchema>

export const offersResponseSchema = z.object({
  offers: z.array(offerSchema),
})
export type OffersResponse = z.infer<typeof offersResponseSchema>
