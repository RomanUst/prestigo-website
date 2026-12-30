// Phase 104 plan 104-03 (API-01, API-02): the one guard of every signed-in route of the driver API.
//
// Order: declared body size, limit by address, session lookup, limit by session. A database that cannot answer is 503,
// never 401: an outage on our side must not sign a driver out. The limiter fails open here, as in the cabinet. A route
// that may not wait for it (positions, plan 104-09) says how long with limiterBudgetMs.

import type { NextResponse } from 'next/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { enforceMaxBody } from '@/lib/request-guards'
import { findAppSession, type AppSession, type AppSessionLookup } from '@/lib/driver-api/auth'
import { apiError, withApiHeaders } from '@/lib/driver-api/http'
import type { DriverApiLimitKey } from '@/lib/driver-api/config'

// Lives beside the session, which also reads it; routes take it from here.
export { clientInfoFrom } from '@/lib/driver-api/auth'

const DEFAULT_MAX_BODY = 1_000

export type AppDriverGate =
  | { ok: true; supabase: ReturnType<typeof createSupabaseServiceClient>; session: AppSession }
  | { ok: false; response: NextResponse }

const refuse = (code: string, status: number): AppDriverGate => ({ ok: false, response: apiError(code, status) })

/** The value of `work`, or `late` when it has not settled within `ms`. */
export async function within<T>(ms: number, work: Promise<T>, late: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const budget = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(late), ms)
  })
  try {
    return await Promise.race([work, budget])
  } finally {
    clearTimeout(timer)
  }
}

/** With a budget, only a clear "not allowed" within it refuses: a silent or failing limiter lets the request through. */
async function isAllowed(key: string, id: string, budgetMs: number | undefined): Promise<boolean> {
  if (budgetMs === undefined) return (await checkRateLimit(key, id)).allowed
  try {
    return await within(budgetMs, checkRateLimit(key, id).then((result) => result.allowed), true)
  } catch {
    return true
  }
}

export async function requireAppDriver(
  request: Request,
  limitKey: DriverApiLimitKey,
  options: { maxBody?: number; limiterBudgetMs?: number } = {},
): Promise<AppDriverGate> {
  const tooBig = enforceMaxBody(request, options.maxBody ?? DEFAULT_MAX_BODY)
  if (tooBig) return { ok: false, response: withApiHeaders(tooBig) }

  if (!(await isAllowed(limitKey, getClientIp(request), options.limiterBudgetMs))) return refuse('rate_limited', 429)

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

  if (!(await isAllowed(`${limitKey}#session`, found.session.sessionId, options.limiterBudgetMs))) {
    return refuse('rate_limited', 429)
  }

  return { ok: true, supabase, session: found.session }
}
