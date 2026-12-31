import { resolveCabinetRide } from '@/lib/driver-cabinet/ride-detail'
import { loadDriverTripView } from '@/lib/driver-trip-view'
import { loadNameSignByToken } from '@/lib/name-sign'
import { watchReads } from '@/lib/watch-reads'
import { requireAppDriver } from '@/lib/driver-api/guard'
import { apiError, apiJson } from '@/lib/driver-api/http'
import { toActiveTripDto, toClosedRideDto } from '@/lib/driver-api/dto'
import { findOwnedAssignment } from '@/lib/driver-api/ownership'

/**
 * Phase 104 plan 104-06 (API-03; O-5, O-6): one ride of the signed-in driver.
 *
 * Ownership comes first (the session's driver, the newest assignment of the booking), then the cabinet's own resolver
 * says what the id opens: a trip being driven, a finished ride or an offer still to be answered. The rules for phones,
 * money and the order source stay in the loaders the web uses. The trip token is read and used here and never sent.
 *
 * Every "not yours" is the identical 404 not_available. When any read failed the answer is 503, so that the app keeps the
 * trip it already has instead of one without its stops. The one exception is announced in the answer: passengers and
 * notes that could not be read are contentFailed.
 */
export const dynamic = 'force-dynamic'

const notAvailable = () => apiError('not_available', 404)
const unavailable = () => apiError('unavailable', 503)

export async function GET(request: Request, ctx: { params: Promise<{ assignmentId: string }> }) {
  const gate = await requireAppDriver(request, '/api/driver/v1/read')
  if (!gate.ok) return gate.response

  const { driverId, isDemo } = gate.session
  const { assignmentId } = await ctx.params

  let readFailed = false
  const onReadFailure = () => {
    readFailed = true
  }

  try {
    const found = await findOwnedAssignment(gate.supabase, driverId, assignmentId)
    if (found.kind === 'error') return unavailable()
    if (found.kind === 'none') return notAvailable()
    const { owned } = found

    const reads = watchReads(gate.supabase, onReadFailure)
    const readView = (tripToken: string) => loadDriverTripView(tripToken, { showDriverFee: true, onReadFailure })

    // The ride can be closed, cancelled or reassigned between the two reads: a second look answers for what it is now.
    let takenOff = false
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const ride = await resolveCabinetRide(reads, driverId, owned.assignmentId)
      if (readFailed) return unavailable()
      // Every read worked, so this is what the ride is: declined, superseded or not to be opened.
      if (ride.kind === 'not_available') return notAvailable()
      if (ride.kind === 'offer') return apiJson({ kind: 'offer' })

      if (ride.kind === 'closed' && ride.state !== 'completed') {
        return apiJson({ kind: 'closed', closed: toClosedRideDto(ride.state, ride.summary, null, { isDemo }) })
      }

      const view = await readView(ride.kind === 'closed' ? owned.tripToken : ride.tripToken)
      if (readFailed) return unavailable()
      // With every read good, 'invalid' says that the booking no longer names this driver.
      takenOff = view.kind === 'invalid'

      if (ride.kind === 'closed') {
        // The cash of a finished ride, so that the app can still confirm it. There is none to confirm for a driver the
        // booking does not name (rides from before bookings had a driver); any other view does not fit the ride.
        if (view.kind !== 'completed' && !takenOff) return unavailable()
        const cash = view.kind === 'completed' ? view.cash : null
        return apiJson({ kind: 'closed', closed: toClosedRideDto(ride.state, ride.summary, cash, { isDemo }) })
      }

      if (view.kind === 'active') {
        const { signToken } = view.props.trip
        const sign = signToken ? await loadNameSignByToken(signToken, onReadFailure) : null
        if (readFailed) return unavailable()
        return apiJson({
          kind: 'active',
          trip: toActiveTripDto(owned.assignmentId, view.props, { isDemo, nameSign: sign?.text ?? null, signToken: signToken ?? null }),
        })
      }
    }

    // Two looks and no trip to show: "not yours" only when that is what the reads said.
    return takenOff ? notAvailable() : unavailable()
  } catch {
    console.error('[driver-api/trips] read failed reason=thrown')
    return unavailable()
  }
}
