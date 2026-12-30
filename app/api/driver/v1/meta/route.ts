import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { apiError } from '@/lib/driver-api/http'

/** Phase 104 plan 104-06 (API-07): placeholder, the behaviour follows. */
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const { allowed } = await checkRateLimit('/api/driver/v1/meta', getClientIp(request))
  if (!allowed) return apiError('rate_limited', 429)
  return apiError('not_implemented', 501)
}
