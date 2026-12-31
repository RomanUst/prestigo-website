// Phase 104 (API-07): the answer of GET /api/driver/v1/meta and the version comparison.
// Rules for everything under shared/: imports are relative or from 'zod' only.
import { z } from 'zod'

export const metaResponseSchema = z.object({
  apiVersion: z.string(),
  minAppVersion: z.object({ ios: z.string(), android: z.string() }),
})
export type MetaResponse = z.infer<typeof metaResponseSchema>

const THREE_NUMBERS = /^(\d+)\.(\d+)\.(\d+)$/

function numbers(version: string): number[] | null {
  const match = THREE_NUMBERS.exec(version)
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

/**
 * Whether an app of version `current` is still supported when the oldest supported one is `minimum`.
 *
 * The app decides with this (APP-10, Phase 105): the server tells the minimum and never refuses anybody because of it
 * (O-8). The three parts are compared as numbers, so 1.10.0 is newer than 1.9.0. A version that cannot be read, on
 * either side, counts as supported: a fault must never lock a driver out of his rides.
 *
 * This rule is bundled into every installed app. A later change of it does not reach old installs.
 */
export function isVersionSupported(current: string, minimum: string): boolean {
  const have = numbers(current)
  const need = numbers(minimum)
  if (!have || !need) return true
  const differs = need.findIndex((part, index) => have[index] !== part)
  return differs === -1 || have[differs] > need[differs]
}
