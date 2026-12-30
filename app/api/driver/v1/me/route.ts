import { getDriverProfile, getDriverStats } from '@/lib/driver-cabinet/profile'
import { requireAppDriver } from '@/lib/driver-api/guard'
import { apiError, apiJson } from '@/lib/driver-api/http'
import { toMeDto } from '@/lib/driver-api/dto'
import { canReadAssignments } from '@/lib/driver-api/ownership'

/**
 * Phase 104 plan 104-06 (API-03): the signed-in driver's details and counts, as the cabinet's You tab shows them.
 * The driver comes from the session. A profile that cannot be read is 503.
 */
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const gate = await requireAppDriver(request, '/api/driver/v1/read')
  if (!gate.ok) return gate.response

  const { driverId } = gate.session

  try {
    const [profile, stats] = await Promise.all([
      getDriverProfile(gate.supabase, driverId),
      getDriverStats(gate.supabase, driverId),
    ])
    if (!profile) return apiError('unavailable', 503)
    // Nothing counted may also mean nothing could be read: zero rides must not replace the figures the app has.
    const nothingCounted = stats.ridesCompleted === 0 && stats.offersAcceptedPercent === null
    if (nothingCounted && !(await canReadAssignments(gate.supabase, driverId))) return apiError('unavailable', 503)
    return apiJson(toMeDto(profile, stats))
  } catch {
    console.error('[driver-api/me] read failed reason=thrown')
    return apiError('unavailable', 503)
  }
}
