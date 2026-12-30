import { after } from 'next/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { enforceMaxBody } from '@/lib/request-guards'
import { sendDriverLoginCodeEmail } from '@/lib/email'
import { issueLoginCode, normalizeDriverEmail, sha256Hex } from '@/lib/driver-cabinet/auth'
import { readJsonBody } from '@/lib/driver-api/body'
import { apiError, apiJson, withApiHeaders } from '@/lib/driver-api/http'
import { isDemoAddress } from '@/lib/driver-api/demo'
import { requestCodeSchema } from '@/shared/driver-api'

/**
 * Phase 104 plan 104-03 (API-01): the app's twin of the cabinet's request-code route.
 *
 * Every well-formed address gets the identical 200 { ok: true }: an unknown or disabled one creates no row and sends
 * no email, and the email is sent inside after() so the answer time does not depend on whether the address exists.
 * The two limit keys are the cabinet's own and fail closed, so web and app share one budget. The address is never
 * logged. No session is needed: this is how one is asked for.
 *
 * Plan 104-11 (API-08, O-2): the demo address of the store reviewers gets the same answer and nothing else. Its code is
 * fixed, so no code is made and no email is sent, and the budget by address is not spent: nobody can use it up for the
 * reviewer. The limit by the caller's address counts as for everybody.
 */
export const dynamic = 'force-dynamic'

const MAX_BODY_BYTES = 1_000

export async function POST(request: Request) {
  const tooBig = enforceMaxBody(request, MAX_BODY_BYTES)
  if (tooBig) return withApiHeaders(tooBig)

  const ip = await checkRateLimit('/api/driver/cabinet/request-code', getClientIp(request), { failClosed: true })
  if (!ip.allowed) return apiError('rate_limited', 429)

  const read = await readJsonBody(request, MAX_BODY_BYTES)
  if (!read.ok) return read.response

  const parsed = requestCodeSchema.safeParse(read.json)
  if (!parsed.success) return apiError('invalid_email', 400)
  const email = normalizeDriverEmail(parsed.data.email)

  if (isDemoAddress(email)) return apiJson({ ok: true })

  const perEmail = await checkRateLimit('/api/driver/cabinet/request-code#email', sha256Hex(email), { failClosed: true })
  if (!perEmail.allowed) return apiError('rate_limited', 429)

  const issued = await issueLoginCode(createSupabaseServiceClient(), email)
  if (issued) {
    after(async () => {
      await sendDriverLoginCodeEmail({ to: issued.to, code: issued.code })
    })
  }

  return apiJson({ ok: true })
}
