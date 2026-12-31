import { createSupabaseServiceClient } from '@/lib/supabase'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { enforceMaxBody } from '@/lib/request-guards'
import { normalizeDriverEmail, sha256Hex, verifyLoginCode } from '@/lib/driver-cabinet/auth'
import { createAppSession } from '@/lib/driver-api/auth'
import { readJsonBody } from '@/lib/driver-api/body'
import { ensureDemoRides, isDemoAddress, verifyDemoCode } from '@/lib/driver-api/demo'
import { clientInfoFrom } from '@/lib/driver-api/guard'
import { apiError, apiJson, withApiHeaders } from '@/lib/driver-api/http'
import { verifyCodeSchema } from '@/shared/driver-api'

/**
 * Phase 104 plan 104-03 (API-01, API-02): exchange an emailed code for an app token, returned in the body.
 *
 * The check is the cabinet's own: five attempts per code, expiry and single use live in consume_driver_login_code
 * under a row lock, so two requests with one code give one token. The limit key is the cabinet's and fails closed.
 * A code whose answer is lost is used up; the driver asks for a new one.
 *
 * Plan 104-11 (API-08, O-2): the demo address of the store reviewers takes another way. Its fixed code is checked by
 * verifyDemoCode under a second limit, per hour, and the emailed-code check is never asked for that address. A demo
 * sign-in also makes the three demo rides fresh; a renewal that fails is logged and does not refuse the sign-in.
 */
export const dynamic = 'force-dynamic'

const MAX_BODY_BYTES = 1_000

export async function POST(request: Request) {
  const tooBig = enforceMaxBody(request, MAX_BODY_BYTES)
  if (tooBig) return withApiHeaders(tooBig)

  const { allowed } = await checkRateLimit('/api/driver/cabinet/verify', getClientIp(request), { failClosed: true })
  if (!allowed) return apiError('rate_limited', 429)

  const read = await readJsonBody(request, MAX_BODY_BYTES)
  if (!read.ok) return read.response

  const parsed = verifyCodeSchema.safeParse(read.json)
  if (!parsed.success) return apiError('invalid_payload', 400)

  const { email, code } = parsed.data
  const supabase = createSupabaseServiceClient()
  const demo = isDemoAddress(email)
  let driverId: string

  if (demo) {
    const tries = await checkRateLimit('/api/driver/v1/auth/verify#demo', sha256Hex(normalizeDriverEmail(email)), {
      failClosed: true,
    })
    if (!tries.allowed) return apiError('rate_limited', 429)

    const found = await verifyDemoCode(supabase, { email, code })
    if (found === 'unavailable') return apiError('unavailable', 503)
    if (!found) return apiError('wrong_code', 400)
    driverId = found.driverId
  } else {
    const result = await verifyLoginCode(supabase, email, code)
    if (!result.ok) return apiError(result.reason === 'wrong' ? 'wrong_code' : 'code_expired', 400)
    driverId = result.driverId
  }

  let session: { token: string; expiresAt: Date }
  try {
    session = await createAppSession(supabase, driverId, clientInfoFrom(request))
  } catch {
    console.error('[driver-api/auth] session create failed')
    return apiError('unavailable', 503)
  }

  // Never throws.
  if (demo) await ensureDemoRides(supabase, { full: true })

  return apiJson({ token: session.token, expiresAt: session.expiresAt.toISOString() })
}
