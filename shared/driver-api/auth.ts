// Phase 104 (API-01): sign-in requests and answers of the driver API.
// Rules for everything under shared/: imports are relative or from 'zod' only.
//
// Requests are strict (an unknown key is refused). Answers are tolerant (unknown keys are dropped), because an
// installed app has to survive a field added after it was built.
import { z } from 'zod'

const NO_LINE_BREAKS = /^[^\r\n]*$/

// Same rule as the web cabinet: trimmed, a valid address, at most 254 characters, no line break.
const emailSchema = z.string().trim().pipe(z.string().email().max(254).regex(NO_LINE_BREAKS))

export const requestCodeSchema = z.strictObject({
  email: emailSchema,
})
export type RequestCodeBody = z.infer<typeof requestCodeSchema>

export const verifyCodeSchema = z.strictObject({
  email: emailSchema,
  // Emailed codes have six digits. The code of the store reviewers' demo account has eight.
  code: z.string().regex(/^\d{6,10}$/),
})
export type VerifyCodeBody = z.infer<typeof verifyCodeSchema>

export const verifyCodeResponseSchema = z.object({
  token: z.string(),
  // ISO time at which the session ends if it is not used again
  expiresAt: z.string(),
})
export type VerifyCodeResponse = z.infer<typeof verifyCodeResponseSchema>

export const okResponseSchema = z.object({
  ok: z.boolean(),
})
export type OkResponse = z.infer<typeof okResponseSchema>

// Every refusal of the API has this shape. The value is a fixed word, never free text.
export const apiErrorSchema = z.object({
  error: z.string(),
})
export type ApiError = z.infer<typeof apiErrorSchema>
