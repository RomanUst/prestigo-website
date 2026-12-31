import { getDriverProfile, getDriverStats } from '@/lib/driver-cabinet/profile'
import { watchReads } from '@/lib/watch-reads'
import { requireAppDriver } from '@/lib/driver-api/guard'
import { apiError, apiJson } from '@/lib/driver-api/http'
import { toMeDto } from '@/lib/driver-api/dto'

/**
 * Phase 104 plan 104-06 (API-03): the signed-in driver's details and counts, as the cabinet's You tab shows them.
 * The driver comes from the session. When any read failed the answer is 503: zero rides must not replace the figures the
 * app has.
 */
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const gate = await requireAppDriver(request, '/api/driver/v1/read')
  if (!gate.ok) return gate.response

  const { driverId } = gate.session

  try {
    let readFailed = false
    const supabase = watchReads(gate.supabase, () => (readFailed = true))
    const [profile, stats] = await Promise.all([
      getDriverProfile(supabase, driverId),
      getDriverStats(supabase, driverId),
    ])
    if (!profile || readFailed) return apiError('unavailable', 503)
    return apiJson(toMeDto(profile, stats))
  } catch {
    console.error('[driver-api/me] read failed reason=thrown')
    return apiError('unavailable', 503)
  }
}
