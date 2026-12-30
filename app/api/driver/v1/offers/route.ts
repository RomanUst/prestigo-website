import { listLiveOffers } from '@/lib/driver-cabinet/offers'
import { requireAppDriver } from '@/lib/driver-api/guard'
import { apiJson } from '@/lib/driver-api/http'
import { toOfferDto } from '@/lib/driver-api/dto'

/**
 * Phase 104 plan 104-03 (API-03): the driver's live offers. The loader is the cabinet's own, so the app and the web
 * show the same offers under the same rules (no client price, phone or order source). The driver comes from the
 * session, never from the request.
 */
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const gate = await requireAppDriver(request, '/api/driver/v1/read')
  if (!gate.ok) return gate.response

  const { driverId, isDemo } = gate.session
  const offers = await listLiveOffers(gate.supabase, driverId)
  return apiJson({ offers: offers.map((offer) => toOfferDto(offer, { isDemo })) })
}
