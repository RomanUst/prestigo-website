import { createSupabaseServiceClient } from '@/lib/supabase'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { enforceMaxBody } from '@/lib/request-guards'
import { verifyLoginCode } from '@/lib/driver-cabinet/auth'
import { createAppSession } from '@/lib/driver-api/auth'
import { clientInfoFrom } from '@/lib/driver-api/guard'
import { apiError, apiJson, withApiHeaders } from '@/lib/driver-api/http'
import { verifyCodeSchema } from '@/shared/driver-api'

/**
 * Phase 104 plan 104-03 (API-01, API-02): exchange an emailed code for an app token, returned in the body.
 *
 * The check is the cabinet's own: five attempts per code, expiry and single use live in consume_driver_login_code
 * under a row lock, so two requests with one code give one token. The limit key is the cabinet's and fails closed.
 * A code whose answer is lost is used up; the driver asks for a new one.
 */
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const tooBig = enforceMaxBody(request, 1_000)
  if (tooBig) return withApiHeaders(tooBig)

  const { allowed } = await checkRateLimit('/api/driver/cabinet/verify', getClientIp(request), { failClosed: true })
  if (!allowed) return apiError('rate_limited', 429)

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return apiError('invalid_json', 400)
  }

  const parsed = verifyCodeSchema.safeParse(body)
  if (!parsed.success) return apiError('invalid_payload', 400)

  const supabase = createSupabaseServiceClient()
  const result = await verifyLoginCode(supabase, parsed.data.email, parsed.data.code)
  if (!result.ok) return apiError(result.reason === 'wrong' ? 'wrong_code' : 'code_expired', 400)

  try {
    const session = await createAppSession(supabase, result.driverId, clientInfoFrom(request))
    return apiJson({ token: session.token, expiresAt: session.expiresAt.toISOString() })
  } catch {
    console.error('[driver-api/auth] session create failed')
    return apiError('unavailable', 503)
  }
}
