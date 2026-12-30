import { resolveCabinetRide } from '@/lib/driver-cabinet/ride-detail'
import { loadDriverTripView } from '@/lib/driver-trip-view'
import { loadNameSignByToken } from '@/lib/name-sign'
import { requireAppDriver } from '@/lib/driver-api/guard'
import { apiError, apiJson } from '@/lib/driver-api/http'
import { toActiveTripDto, toClosedRideDto } from '@/lib/driver-api/dto'
import { canReadAssignments, findOwnedAssignment } from '@/lib/driver-api/ownership'

/**
 * Phase 104 plan 104-06 (API-03; O-5, O-6): one ride of the signed-in driver.
 *
 * Ownership comes first (the session's driver, the newest assignment of the booking), then the cabinet's own resolver
 * says what the id opens: a trip being driven, a finished ride or an offer still to be answered. The rules for phones,
 * money and the order source stay in the loaders the web uses. The trip token is read and used here and never sent.
 *
 * Every "not yours" is the identical 404 not_available. A database that cannot answer is 503, so that the app keeps the
 * trip it already has.
 */
export const dynamic = 'force-dynamic'

const notAvailable = () => apiError('not_available', 404)
const unavailable = () => apiError('unavailable', 503)

/** The cash of a finished ride, so that the app can still confirm it. */
async function cashOfCompleted(tripToken: string) {
  const view = await loadDriverTripView(tripToken, { showDriverFee: true })
  return view.kind === 'completed' ? view.cash : null
}

export async function GET(request: Request, ctx: { params: Promise<{ assignmentId: string }> }) {
  const gate = await requireAppDriver(request, '/api/driver/v1/read')
  if (!gate.ok) return gate.response

  const { driverId, isDemo } = gate.session
  const { assignmentId } = await ctx.params

  try {
    const found = await findOwnedAssignment(gate.supabase, driverId, assignmentId)
    if (found.kind === 'error') return unavailable()
    if (found.kind === 'none') return notAvailable()
    const { owned } = found

    // The ride can be closed, cancelled or reassigned between the two reads: a second look answers for what it is now.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const ride = await resolveCabinetRide(gate.supabase, driverId, owned.assignmentId)
      if (ride.kind === 'not_available') break
      if (ride.kind === 'offer') return apiJson({ kind: 'offer' })

      if (ride.kind === 'closed') {
        const cash = ride.state === 'completed' ? await cashOfCompleted(owned.tripToken) : null
        return apiJson({ kind: 'closed', closed: toClosedRideDto(ride.state, ride.summary, cash, { isDemo }) })
      }

      const view = await loadDriverTripView(ride.tripToken, { showDriverFee: true })
      if (view.kind === 'active') {
        const { signToken } = view.props.trip
        const sign = signToken ? await loadNameSignByToken(signToken) : null
        return apiJson({
          kind: 'active',
          trip: toActiveTripDto(owned.assignmentId, view.props, { isDemo, nameSign: sign?.text ?? null }),
        })
      }
    }

    // Nothing to show. A database that stopped answering must not read as "not yours".
    return (await canReadAssignments(gate.supabase, driverId)) ? notAvailable() : unavailable()
  } catch {
    console.error('[driver-api/trips] read failed reason=thrown')
    return unavailable()
  }
}
