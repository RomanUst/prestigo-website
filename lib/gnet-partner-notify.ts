// Phase 99, plans 99-05 (partner CANCEL) and 99-09 (partner UPDATE): the notices that follow a partner request.
//
// Server-only. Runs only inside after(), never throws and never changes the answer GNet got. A driver message carries
// the reference, the date and the time, and for a change the pickup, drop-off, stops and the names of what changed: no
// passenger name, phone, e-mail, note, vehicle class or amount (96 D-06, D-11). Logs carry ids and codes only, never
// partner or database text.

import { createSupabaseServiceClient } from '@/lib/supabase'
import { sendDriverPush } from '@/lib/driver-cabinet/push'
import { logEmail } from '@/lib/email-log'
import {
  sendDriverCancelledEmail,
  sendDriverPartnerChangeEmail,
  sendGnetPartnerChangeAlert,
  type GnetPartnerChangeAlert,
} from '@/lib/email'
import { loadStopsByBookingIds } from '@/lib/booking-stops'
import { driverFieldLabels, type PartnerCancelOutcome, type PartnerUpdateOutcome } from '@/lib/gnet-partner-change'

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>
type CancelledOutcome = Extract<PartnerCancelOutcome, { status: 'cancelled' }>
type UpdatedOutcome = Extract<PartnerUpdateOutcome, { status: 'updated' }>

interface DriverContact {
  email: string | null
  name: string | null
}

/** One notice step. A failure is logged by label and id and never stops the other steps. */
async function attempt(label: string, id: string, run: () => Promise<unknown>): Promise<void> {
  try {
    await run()
  } catch {
    console.error(`[gnet-partner-notify] ${label} failed ${id}`)
  }
}

async function readDriver(supabase: ServiceClient, driverId: string): Promise<DriverContact | null> {
  const { data, error } = await supabase.from('drivers').select('email, name').eq('id', driverId).maybeSingle()
  if (error) {
    console.error(`[gnet-partner-notify] driver read failed code=${error.code ?? 'unknown'}`)
    return null
  }
  return (data as DriverContact | null) ?? null
}

/** The driver's permanent trip link, or null: the email is still sent, without the button. */
async function readTripUrl(supabase: ServiceClient, assignmentId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('driver_assignments')
    .select('trip_token')
    .eq('id', assignmentId)
    .maybeSingle()
  if (error) {
    console.error(`[gnet-partner-notify] trip link read failed code=${error.code ?? 'unknown'}`)
    return null
  }
  const token = (data as { trip_token?: string | null } | null)?.trip_token
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rideprestigo.com').trim().replace(/\/+$/, '')
  return token ? `${siteUrl}/driver/trip/${token}` : null
}

/**
 * The office mail, at most once per 10 minutes per booking and email type. Without MANAGER_EMAIL there is nothing to
 * deduplicate: the sender logs that the alert was not sent.
 */
async function alertOffice(bookingId: string, emailType: string, alert: GnetPartnerChangeAlert): Promise<void> {
  const manager = process.env.MANAGER_EMAIL
  if (manager && !(await logEmail({ bookingId, emailType, recipient: manager }))) return
  await sendGnetPartnerChangeAlert(alert)
}

/**
 * The driver of the current assignment, by name, for the office. Null only when the trip had no driver: a name that
 * cannot be read is said so, never reported as "no driver".
 */
async function driverNameForOffice(bookingId: string, driverId: string | null | undefined): Promise<string | null> {
  if (!driverId) return null
  let name: string | null | undefined
  await attempt('driver name', `booking=${bookingId}`, async () => {
    name = (await readDriver(createSupabaseServiceClient(), driverId))?.name
  })
  return name || 'name not available, open the booking'
}

/**
 * D-11, D-14: the driver who accepted the trip is told at once, by push and by the existing "Trip cancelled" email. A
 * driver who was only offered the trip is not told: the offer page reads the live status.
 */
async function tellDriverOfCancel(bookingId: string, outcome: CancelledOutcome): Promise<void> {
  const assignment = outcome.assignment
  if (assignment?.assignmentStatus !== 'accepted' || !assignment.driverId) return
  const driverId = assignment.driverId
  const supabase = createSupabaseServiceClient()
  const id = `booking=${bookingId}`

  await attempt('driver push', id, () =>
    sendDriverPush(supabase, driverId, {
      title: 'Trip cancelled',
      body: `${outcome.reference} on ${outcome.pickupDate} at ${outcome.pickupTime} was cancelled by the partner. You do not need to go.`,
      url: '/driver/rides',
      tag: `partner-cancel-${bookingId}`,
    }),
  )

  await attempt('driver email', id, async () => {
    const email = (await readDriver(supabase, driverId))?.email
    if (!email) return
    const tripUrl = await readTripUrl(supabase, assignment.assignmentId)
    // The same key as the office cancel, so the driver never gets two cancel mails within 10 minutes.
    const allowed = await logEmail({ bookingId, emailType: 'driver_cancelled', recipient: email })
    if (!allowed) return
    await sendDriverCancelledEmail({
      driverEmail: email,
      bookingReference: outcome.reference,
      pickupDate: outcome.pickupDate,
      pickupTime: outcome.pickupTime,
      tripUrl,
      cancelledBy: 'partner',
    })
  })
}

/**
 * The notices of one partner CANCEL: the accepted driver and the office (D-17), or, on a refused cancel, the office only
 * and urgently (D-05). A replay and the other outcomes tell nobody.
 */
export async function notifyPartnerCancel(input: { bookingId: string; outcome: PartnerCancelOutcome }): Promise<void> {
  const { bookingId, outcome } = input
  const id = `booking=${bookingId}`
  try {
    if (outcome.status === 'refused') {
      await attempt('office alert', id, () =>
        alertOffice(bookingId, 'partner_cancel_refused', {
          kind: 'cancel_refused',
          bookingReference: outcome.reference,
          reason: outcome.reason,
          bookingStatus: outcome.bookingStatus,
          pickupDate: outcome.pickupDate,
          pickupTime: outcome.pickupTime,
        }),
      )
    }
    if (outcome.status === 'cancelled') {
      // The driver first: he may be about to leave. Neither part can stop the other.
      await attempt('driver notice', id, () => tellDriverOfCancel(bookingId, outcome))
      await attempt('office alert', id, async () =>
        alertOffice(bookingId, 'partner_cancelled', {
          kind: 'cancelled',
          bookingReference: outcome.reference,
          driverName: await driverNameForOffice(bookingId, outcome.assignment?.driverId),
          previousStatus: outcome.previousStatus,
          pickupDate: outcome.pickupDate,
          pickupTime: outcome.pickupTime,
        }),
      )
    }
  } catch {
    console.error(`[gnet-partner-notify] cancel notice failed ${id}`)
  }
}

interface TripDetails {
  pickup_date: string | null
  pickup_time: string | null
  origin_address: string | null
  destination_address: string | null
}

/** The trip as it is stored now, or null when it cannot be read. */
async function readTripDetails(supabase: ServiceClient, bookingId: string): Promise<TripDetails | null> {
  const { data, error } = await supabase
    .from('bookings')
    .select('pickup_date, pickup_time, origin_address, destination_address')
    .eq('id', bookingId)
    .maybeSingle()
  if (error) {
    console.error(`[gnet-partner-notify] trip read failed code=${error.code ?? 'unknown'}`)
    return null
  }
  return (data as TripDetails | null) ?? null
}

/** The stop addresses in trip order. A failed read is said so: a driver must never think the stops are gone. */
async function readStopAddresses(bookingId: string): Promise<string[]> {
  try {
    const stops = (await loadStopsByBookingIds([bookingId])).get(bookingId) ?? []
    return stops.map(
      (stop) =>
        stop.address ||
        [stop.parts?.line, stop.parts?.landmark, stop.parts?.city, stop.parts?.country].filter(Boolean).join(', ') ||
        `Stop ${stop.position}: open the trip`,
    )
  } catch {
    console.error(`[gnet-partner-notify] stops read failed booking=${bookingId}`)
    return ['Open the trip to see the stops']
  }
}

/**
 * D-08, D-11, D-12: the driver who accepted the trip and still holds it is told what changed, by push and by the "Trip
 * changed" email. Only changes he can see count, and only their names travel in the push. A driver who was only offered
 * the trip is not told: the offer page reads the live trip.
 */
async function tellDriverOfChange(bookingId: string, outcome: UpdatedOutcome): Promise<void> {
  const assignment = outcome.assignment
  if (!outcome.driverNotice || assignment?.assignmentStatus !== 'accepted' || !assignment.driverId) return
  const labels = driverFieldLabels(outcome.changes.filter((c) => c.driverVisible).map((c) => c.field))
  if (labels.length === 0) return
  const driverId = assignment.driverId
  const supabase = createSupabaseServiceClient()
  const id = `booking=${bookingId}`

  await attempt('driver push', id, () =>
    sendDriverPush(supabase, driverId, {
      title: 'Trip changed',
      body: `${outcome.reference}: ${labels.join(', ')} changed. Open the trip.`,
      url: `/driver/rides/${assignment.assignmentId}`,
      tag: `partner-change-${outcome.eventId}`,
    }),
  )

  await attempt('driver email', id, async () => {
    const email = (await readDriver(supabase, driverId))?.email
    if (!email) return
    // Without the trip there are no new details to show; the push and the "Changed by partner" block still tell him.
    const trip = await readTripDetails(supabase, bookingId)
    if (!trip?.pickup_date || !trip.pickup_time) return
    const tripUrl = await readTripUrl(supabase, assignment.assignmentId)
    const stops = await readStopAddresses(bookingId)
    const allowed = await logEmail({ bookingId, emailType: `driver_partner_change:${outcome.eventId}`, recipient: email })
    if (!allowed) return
    await sendDriverPartnerChangeEmail({
      driverEmail: email,
      bookingReference: outcome.reference,
      pickupDate: trip.pickup_date,
      pickupTime: trip.pickup_time,
      originAddress: trip.origin_address ?? '',
      destinationAddress: trip.destination_address,
      stops,
      changed: labels,
      tripUrl,
    })
  })
}

/** The notices of one partner UPDATE. An unchanged or closed answer tells nobody. */
export async function notifyPartnerUpdate(input: { bookingId: string; outcome: PartnerUpdateOutcome }): Promise<void> {
  const { bookingId, outcome } = input
  const id = `booking=${bookingId}`
  try {
    if (outcome.status === 'updated') {
      await attempt('driver notice', id, () => tellDriverOfChange(bookingId, outcome))
    }
  } catch {
    console.error(`[gnet-partner-notify] update notice failed ${id}`)
  }
}
