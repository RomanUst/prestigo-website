/**
 * Backlog 999.14: once the assigned driver accepts a SITE booking, the client gets one letter with the chauffeur, the
 * car and the journey ("Your chauffeur is assigned").
 *
 * Called from lib/driver-offer.ts inside the accept effects. Creates its own service client, never throws, and logs
 * only the assignment id and an outcome code (no name, email, phone or address).
 *
 * Not sent: for a GNet reservation (the passenger is the partner's client, not ours), for a test booking, for a
 * booking without a client email or already anonymised, when the assignment is no longer the booking's accepted one,
 * and when the office switched the notice off (notification flag `client_chauffeur_assigned`; missing = on).
 * One letter per assignment: a new driver who accepts later means a new letter with the new chauffeur.
 */

import { createSupabaseServiceClient } from '@/lib/supabase'
import { logEmail } from '@/lib/email-log'
import { sendClientChauffeurAssignedEmail } from '@/lib/email'
import { isTripLinkValid } from '@/lib/trip-token'
import { isTestBooking } from '@/lib/gnet-test-flag'

export const CLIENT_CHAUFFEUR_FLAG = 'client_chauffeur_assigned'

export type ClientChauffeurOutcome = 'sent' | 'skipped' | 'send_failed'

type BookingRow = {
  id: string
  booking_reference: string
  booking_source: string | null
  status: string
  driver_id: string | null
  pickup_date: string
  pickup_time: string
  origin_address: string
  destination_address: string | null
  vehicle_class: string | null
  client_first_name: string | null
  client_email: string | null
  passengers: number | null
  luggage: number | null
  extra_meet_greet: boolean | null
  landing_time: string | null
  anonymised_at: string | null
  is_test?: boolean | null
}
type DriverRow = { name: string; phone: string | null; is_test?: boolean | null }
type VehicleRow = { make: string | null; model: string | null; plate: string | null; vehicle_class: string | null }

function one<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null
  return value ?? null
}

function skip(assignmentId: string, code: string): ClientChauffeurOutcome {
  console.log(`[client-chauffeur] assignment=${assignmentId} outcome=${code}`)
  return 'skipped'
}

export async function sendClientChauffeurAssignedNotice(assignmentId: string): Promise<ClientChauffeurOutcome> {
  const supabase = createSupabaseServiceClient()

  const { data, error } = await supabase
    .from('driver_assignments')
    .select(
      'id, driver_id, status, bookings!inner(id, booking_reference, booking_source, status, driver_id, pickup_date, pickup_time, origin_address, destination_address, vehicle_class, client_first_name, client_email, passengers, luggage, extra_meet_greet, landing_time, anonymised_at, is_test), drivers(name, phone, is_test), fleet_vehicles(make, model, plate, vehicle_class)',
    )
    .eq('id', assignmentId)
    .single()

  if (error || !data) {
    console.error(`[client-chauffeur] assignment=${assignmentId} outcome=read_failed`)
    return 'skipped'
  }

  const booking = one<BookingRow>(data.bookings as BookingRow | BookingRow[] | null)
  const driver = one<DriverRow>(data.drivers as DriverRow | DriverRow[] | null)
  const vehicle = one<VehicleRow>(data.fleet_vehicles as VehicleRow | VehicleRow[] | null)
  if (!booking || !driver) return skip(assignmentId, 'no_booking_or_driver')
  if (booking.booking_source === 'gnet') return skip(assignmentId, 'partner_booking')
  if (isTestBooking(booking) || driver.is_test === true) return skip(assignmentId, 'test')
  if (booking.anonymised_at) return skip(assignmentId, 'anonymised')
  const recipient = (booking.client_email ?? '').trim()
  if (!recipient) return skip(assignmentId, 'no_client_email')

  // The same boundary as the driver's letter: this assignment must still be the booking's accepted one, and the
  // booking must not be completed, cancelled or a no-show.
  if (
    !isTripLinkValid({
      assignmentDriverId: data.driver_id,
      bookingDriverId: booking.driver_id,
      bookingStatus: booking.status,
      assignmentStatus: data.status,
    })
  ) {
    return skip(assignmentId, 'not_current')
  }

  const { data: config } = await supabase.from('pricing_globals').select('notification_flags').eq('id', 1).single()
  if (config?.notification_flags?.[CLIENT_CHAUFFEUR_FLAG] === false) return skip(assignmentId, 'flag_off')

  const allowed = await logEmail({
    bookingId: booking.id,
    emailType: `client_chauffeur_assigned:${assignmentId}`,
    recipient,
  })
  if (!allowed) return skip(assignmentId, 'deduped')

  const delivered = await sendClientChauffeurAssignedEmail({
    clientEmail: recipient,
    clientFirstName: booking.client_first_name,
    bookingReference: booking.booking_reference,
    pickupDate: booking.pickup_date,
    pickupTime: booking.pickup_time,
    originAddress: booking.origin_address,
    destinationAddress: booking.destination_address,
    vehicleClass: booking.vehicle_class,
    driverName: driver.name,
    driverPhone: driver.phone,
    car: vehicle
      ? { make: vehicle.make, model: vehicle.model, plate: vehicle.plate, vehicleClass: vehicle.vehicle_class }
      : null,
    passengers: booking.passengers,
    luggage: booking.luggage,
    meetAndGreet: booking.extra_meet_greet === true,
    pickupAfterLanding: Boolean(booking.landing_time),
  })

  if (!delivered) {
    console.error(`[client-chauffeur] assignment=${assignmentId} outcome=send_failed`)
    return 'send_failed'
  }
  console.log(`[client-chauffeur] assignment=${assignmentId} outcome=sent`)
  return 'sent'
}
