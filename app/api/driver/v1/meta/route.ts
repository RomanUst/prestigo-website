import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { minAppVersions } from '@/lib/driver-api/config'
import { apiError, apiJson } from '@/lib/driver-api/http'
import { DRIVER_API_VERSION } from '@/shared/driver-api'

/**
 * Phase 104 plan 104-06 (API-07; O-8): the version of the API and the oldest app version still supported.
 *
 * No session: an app that is too old must be able to learn it before it signs in. No database is opened. The app
 * compares with isVersionSupported of shared/; the server refuses no version by itself.
 */
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const { allowed } = await checkRateLimit('/api/driver/v1/meta', getClientIp(request))
  if (!allowed) return apiError('rate_limited', 429)
  return apiJson({ apiVersion: DRIVER_API_VERSION, minAppVersion: minAppVersions() })
}
