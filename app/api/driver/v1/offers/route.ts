import { listLiveOffers } from '@/lib/driver-cabinet/offers'
import { requireAppDriver } from '@/lib/driver-api/guard'
import { apiError, apiJson } from '@/lib/driver-api/http'
import { toOfferDto } from '@/lib/driver-api/dto'
import { canReadAssignments } from '@/lib/driver-api/ownership'
import { ensureDemoRides } from '@/lib/driver-api/demo'

/**
 * Phase 104 plan 104-03 (API-03): the driver's live offers. The loader is the cabinet's own, so the app and the web
 * show the same offers under the same rules (no client price, phone or order source). The driver comes from the
 * session, never from the request. A read that failed is 503, never an empty list (plan 104-06).
 *
 * For the demo driver of the store reviewers, stale demo rides are renewed before the read (plan 104-11, O-3).
 */
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const gate = await requireAppDriver(request, '/api/driver/v1/read')
  if (!gate.ok) return gate.response

  const { driverId, isDemo } = gate.session
  // Never throws: a failed renewal is logged and the list is read as it is.
  if (isDemo) await ensureDemoRides(gate.supabase, { full: false })

  try {
    const offers = await listLiveOffers(gate.supabase, driverId)
    if (offers.length === 0 && !(await canReadAssignments(gate.supabase, driverId))) {
      return apiError('unavailable', 503)
    }
    return apiJson({ offers: offers.map((offer) => toOfferDto(offer, { isDemo })) })
  } catch {
    console.error('[driver-api/offers] read failed reason=thrown')
    return apiError('unavailable', 503)
  }
}
