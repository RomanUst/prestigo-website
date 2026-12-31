// Phase 106 (PUSH-01; D-16, D-17): the events of our own office that told a driver nothing on the phone until now: a
// cancelled trip and an edited trip. A partner's cancel and change have their own notices (lib/gnet-partner-notify.ts).
//
// Only the driver who accepted the trip is told; an open offer reads the live trip. The names of the changed fields
// travel, never their values. Each function is made for after(): it never throws and changes no answer.

import { sendDriverPush } from '@/lib/driver-cabinet/push'
import { pickTripAssignment } from '@/lib/fleet'
import { mayNotifyDriver } from '@/lib/gnet-test-flag-read'
import { TERMINAL_BOOKING_STATUSES } from '@/lib/booking-status'
import { pickupInstantMs } from '@/lib/prague-date'
import { alertKey, type ServiceClient } from './store'

/** An edit or a cancel of a trip this long gone is a correction of the books, not news for a driver. */
export const OLD_TRIP_MS = 6 * 60 * 60_000

/** What the driver can see of an edit, in the words of the partner's notices. Anything else tells him nothing. */
const FIELD_LABELS: Record<string, string> = {
  pickup_date: 'Date',
  pickup_time: 'Pickup time',
  origin_address: 'Pickup address',
  destination_address: 'Drop-off address',
  vehicle_class: 'Vehicle class',
  flight_number: 'Flight',
  client_first_name: 'Passenger details',
  client_last_name: 'Passenger details',
  client_phone: 'Passenger details',
  name_sign: 'Name sign',
}

/** The pickup is so long gone that no driver needs to hear about the trip. An unknown pickup is not old. */
export function isOldTrip(row: Parameters<typeof pickupInstantMs>[0]): boolean {
  const pickupMs = pickupInstantMs(row)
  return pickupMs !== null && Date.now() - pickupMs > OLD_TRIP_MS
}

interface AcceptedTrip {
  assignmentId: string
  driverId: string
  status: string
  reference: string
  pickupDate: string
  pickupTime: string
}

/** The trip and the driver who accepted it and still holds it; null when there is no such driver or the trip is old. */
async function loadAcceptedTrip(supabase: ServiceClient, bookingId: string): Promise<AcceptedTrip | null> {
  const [booking, assignments] = await Promise.all([
    supabase
      .from('bookings')
      .select('id, status, driver_id, booking_reference, pickup_date, pickup_time, pickup_utc')
      .eq('id', bookingId)
      .maybeSingle(),
    supabase
      .from('driver_assignments')
      .select('id, booking_id, driver_id, status, released_at, created_at')
      .eq('booking_id', bookingId),
  ])
  if (booking.error || assignments.error) throw new Error('read failed')
  if (!booking.data) return null
  const row = booking.data
  const current = pickTripAssignment(
    (assignments.data ?? []) as Array<{ id: string; driver_id: string; status: string; released_at: string | null; created_at: string }>,
    row.driver_id,
  )
  if (!current || current.status !== 'accepted') return null
  if (isOldTrip(row)) return null
  // D-09: a real driver hears nothing about a test reservation.
  if (!(await mayNotifyDriver(supabase, { bookingId, driverId: current.driver_id }))) return null
  return {
    assignmentId: current.id,
    driverId: current.driver_id,
    status: String(row.status ?? ''),
    reference: String(row.booking_reference ?? ''),
    pickupDate: String(row.pickup_date ?? ''),
    pickupTime: String(row.pickup_time ?? '').slice(0, 5),
  }
}

/** The office or the client cancelled the trip. The partner's cancel uses the same event key: it is told once. */
export async function alertDriverOfCancel(supabase: ServiceClient, bookingId: string): Promise<void> {
  try {
    const trip = await loadAcceptedTrip(supabase, bookingId)
    if (!trip) return
    await sendDriverPush(supabase, trip.driverId, {
      title: 'Trip cancelled',
      body: `${trip.reference} on ${trip.pickupDate} at ${trip.pickupTime} was cancelled. You do not need to go.`,
      url: '/driver/rides',
      tag: `cancel-${trip.assignmentId}`,
      alert: {
        kind: 'trip_cancelled',
        bookingId,
        assignmentId: trip.assignmentId,
        eventKey: alertKey.cancel(trip.assignmentId),
      },
    })
  } catch {
    console.error(`[driver-alerts] cancel alert failed booking=${bookingId}`)
  }
}

/** The office changed the trip. `fields` are column names; `at` is the moment of the change. */
export async function alertDriverOfOfficeChange(
  supabase: ServiceClient,
  input: { bookingId: string; fields: readonly string[]; at: string },
): Promise<void> {
  const labels = [...new Set(input.fields.flatMap((field) => FIELD_LABELS[field] ?? []))]
  if (labels.length === 0) return
  try {
    const trip = await loadAcceptedTrip(supabase, input.bookingId)
    if (!trip || (TERMINAL_BOOKING_STATUSES as ReadonlySet<string>).has(trip.status)) return
    await sendDriverPush(supabase, trip.driverId, {
      title: 'Trip changed',
      body: `${trip.reference}: ${labels.join(', ')} changed. Open the trip.`,
      url: `/driver/rides/${trip.assignmentId}`,
      tag: `change-${trip.assignmentId}`,
      alert: {
        kind: 'trip_changed',
        bookingId: input.bookingId,
        assignmentId: trip.assignmentId,
        eventKey: alertKey.officeChange(trip.assignmentId, input.at),
      },
    })
  } catch {
    console.error(`[driver-alerts] change alert failed booking=${input.bookingId}`)
  }
}
