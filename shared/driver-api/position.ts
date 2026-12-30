// Phase 104 (API-10): the position of the car. Placeholders, so that the tests fail on what is missing.
// Rules for everything under shared/: imports are relative or from 'zod' only.
import { z } from 'zod'

export const POSITION_ANSWER_WORDS: readonly string[] = []
export const POSITION_INTERVAL_MS = 0
export const POSITION_MAX_FIX_AGE_MS = 0
export const positionRequestSchema = z.never()
export const positionResponseSchema = z.never()
