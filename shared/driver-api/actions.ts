// Phase 104 (API-04, API-05, API-06): what the app sends to write, and what it reads back.
// Rules for everything under shared/: imports are relative or from 'zod' only.
// Placeholder of the RED commit: the schemas accept nothing yet.
import { z } from 'zod'

export const APP_TRIP_STEPS = [] as readonly string[]
export const MAX_TAP_AGE_MS = 0

export const tripActionSchema = z.never()
export const offerRespondSchema = z.never()
export const actionResponseSchema = z.object({})
