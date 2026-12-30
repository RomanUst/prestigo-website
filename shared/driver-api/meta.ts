// Phase 104 (API-07): the answer of GET /api/driver/v1/meta and the version comparison.
// Rules for everything under shared/: imports are relative or from 'zod' only.
import { z } from 'zod'

export const metaResponseSchema = z.object({
  apiVersion: z.string(),
  minAppVersion: z.object({ ios: z.string(), android: z.string() }),
})
export type MetaResponse = z.infer<typeof metaResponseSchema>

/** Placeholder, the behaviour follows. */
export function isVersionSupported(_current: string, _minimum: string): boolean {
  return true
}
