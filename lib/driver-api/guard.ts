// Phase 104 plan 104-03 (API-01, API-02): the one guard of every signed-in route of the driver API.
//
// Order: declared body size, limit by address, session lookup, limit by session. A database that cannot answer is 503,
// never 401: an outage on our side must not sign a driver out. The limiter fails open here, as in the cabinet.

import type { NextResponse } from 'next/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { enforceMaxBody } from '@/lib/request-guards'
import {
  APP_BUILD_HEADER,
  APP_PLATFORM_HEADER,
  APP_VERSION_HEADER,
  clientInfoSchema,
  type ClientInfo,
} from '@/shared/driver-api'
import { findAppSession, type AppSession, type AppSessionLookup } from '@/lib/driver-api/auth'
import { apiError, withApiHeaders } from '@/lib/driver-api/http'
import type { DriverApiLimitKey } from '@/lib/driver-api/config'

const DEFAULT_MAX_BODY = 1_000

/** The build that is talking, from its three headers; null when any of them is missing or malformed. */
export function clientInfoFrom(request: Request): ClientInfo | null {
  const parsed = clientInfoSchema.safeParse({
    platform: request.headers.get(APP_PLATFORM_HEADER),
    appVersion: request.headers.get(APP_VERSION_HEADER),
    buildNumber: request.headers.get(APP_BUILD_HEADER),
  })
  return parsed.success ? parsed.data : null
}

export type AppDriverGate =
  | { ok: true; supabase: ReturnType<typeof createSupabaseServiceClient>; session: AppSession }
  | { ok: false; response: NextResponse }

const refuse = (code: string, status: number): AppDriverGate => ({ ok: false, response: apiError(code, status) })

export async function requireAppDriver(
  request: Request,
  limitKey: DriverApiLimitKey,
  options: { maxBody?: number } = {},
): Promise<AppDriverGate> {
  const tooBig = enforceMaxBody(request, options.maxBody ?? DEFAULT_MAX_BODY)
  if (tooBig) return { ok: false, response: withApiHeaders(tooBig) }

  const byAddress = await checkRateLimit(limitKey, getClientIp(request))
  if (!byAddress.allowed) return refuse('rate_limited', 429)

  let supabase: ReturnType<typeof createSupabaseServiceClient>
  let found: AppSessionLookup
  try {
    supabase = createSupabaseServiceClient()
    found = await findAppSession(supabase, request)
  } catch {
    console.error('[driver-api/guard] session check failed code=thrown')
    return refuse('unavailable', 503)
  }
  if (found.kind === 'error') return refuse('unavailable', 503)
  if (found.kind === 'none') return refuse('unauthorized', 401)

  const bySession = await checkRateLimit(`${limitKey}#session`, found.session.sessionId)
  if (!bySession.allowed) return refuse('rate_limited', 429)

  return { ok: true, supabase, session: found.session }
}
