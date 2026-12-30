import { createSupabaseServiceClient } from '@/lib/supabase'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { enforceMaxBody } from '@/lib/request-guards'
import { bearerFrom, deleteAppSession } from '@/lib/driver-api/auth'
import { apiError, apiJson, withApiHeaders } from '@/lib/driver-api/http'

/**
 * Phase 104 plan 104-03 (API-02): end the app session of this phone. Only the row of this token goes; the driver's
 * other phones and his web cabinet stay signed in. Idempotent: with no header, a malformed token (which never reaches
 * the database) or a session already gone the answer is 200 { ok: true }. When the database cannot do it the answer is
 * 503, so that the app can repeat it. No session check: a token that no longer works may still be signed out.
 */
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const tooBig = enforceMaxBody(request, 1_000)
  if (tooBig) return withApiHeaders(tooBig)

  const { allowed } = await checkRateLimit('/api/driver/v1/auth/sign-out', getClientIp(request))
  if (!allowed) return apiError('rate_limited', 429)

  const token = bearerFrom(request.headers.get('authorization'))
  if (token && !(await deleteAppSession(createSupabaseServiceClient(), token))) return apiError('unavailable', 503)

  return apiJson({ ok: true })
}
