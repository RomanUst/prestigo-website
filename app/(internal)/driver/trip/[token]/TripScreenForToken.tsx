import { loadDriverTripView } from '@/lib/driver-trip-view'
import InvalidTripLinkView from './InvalidTripLinkView'
import TripCompleted from './TripCompleted'
import TripScreen from './TripScreen'

// Phase 94 (D-01, D-15): the single loader of the trip screen. The token page and the driver cabinet both render it.
// The token page stays byte-for-byte what Phase 87 shipped; the cabinet differs only by the optional props.
// Phase 104 (API-09): the data is read by lib/driver-trip-view; this component only chooses the view.
export default async function TripScreenForToken({
  token,
  backHref,
  showDriverFee = false,
}: {
  token: string
  /** Set by the cabinet only: the Back link target of the header (D-01). */
  backHref?: string
  /** Set by the cabinet only: select and show the driver's own fee (D-11). */
  showDriverFee?: boolean
}) {
  // Phase 94 (DCAB-05): in the cabinet a race between the list and this screen shows the same uniform view with a way back.
  const cabinet = backHref ? { cabinetBackHref: backHref } : {}

  const trip = await loadDriverTripView(token, { showDriverFee })

  if (trip.kind === 'invalid') {
    return <InvalidTripLinkView {...cabinet} />
  }

  if (trip.kind === 'cancelled') {
    return <InvalidTripLinkView cancelledReference={trip.bookingReference} {...cabinet} />
  }

  if (trip.kind === 'completed') {
    return trip.cash ? (
      <TripCompleted variant="reopened" token={trip.token} cash={trip.cash} {...(backHref ? { backHref } : {})} />
    ) : (
      <TripCompleted variant="reopened" {...(backHref ? { backHref } : {})} />
    )
  }

  return <TripScreen token={trip.token} {...trip.props} {...(backHref ? { backHref } : {})} />
}
