import { NextResponse } from 'next/server'
import { z } from 'zod'
import { Receiver } from '@upstash/qstash'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { logEmail } from '@/lib/email-log'
import { sendClientReminderEmail, sendDriverReminderEmail } from '@/lib/email'
import { pickCurrentAssignment, vehicleLabel } from '@/lib/fleet'
import { enforceMaxBody } from '@/lib/request-guards'
import { isPartnerBooking } from '@/lib/booking-status'
import { isTestBooking } from '@/lib/gnet-test-flag'
import { mayNotifyDriver } from '@/lib/gnet-test-flag-read'
import type { ReminderEmailBooking } from '@/lib/email'
import { buildPolicyBlockHtml } from '@/lib/payments/emails/policy-block'

/** PostgREST returns an embedded to-one row as an object or a one-element array. */
function firstOf<T>(value: T | T[] | null | undefined): T | undefined {
  return (Array.isArray(value) ? value[0] : value) ?? undefined
}

const bodySchema = z.object({ booking_id: z.string().min(1) })

// Lazy singleton — mirrors qstash.ts pattern; avoids crash when signing keys absent in test/preview
let _receiver: Receiver | null = null
function getReceiver(): Receiver {
  if (!_receiver) {
    _receiver = new Receiver({
      currentSigningKey: process.env.QSTASH_CURRENT_SIGNING_KEY ?? '',
      nextSigningKey: process.env.QSTASH_NEXT_SIGNING_KEY ?? '',
    })
  }
  return _receiver
}

export async function POST(request: Request) {
  // 0. Body size guard (QStash payload is tiny; 1 KB is generous)
  const sizeError = enforceMaxBody(request, 1024)
  if (sizeError) return sizeError

  // 1. QStash signature verification — T-41-02
  const receiver = getReceiver()

  // MUST read body as text BEFORE verify — body stream is single-read
  const rawBody = await request.text()
  const signature = request.headers.get('Upstash-Signature') ?? ''

  const isValid = await receiver.verify({ signature, body: rawBody }).catch(() => false)
  if (!isValid) {
    return new Response('Unauthorized', { status: 401 })
  }

  // 2. Validate body shape — returns 400 on missing/invalid booking_id
  const parsed = bodySchema.safeParse(JSON.parse(rawBody))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })
  }
  const { booking_id } = parsed.data

  const supabase = createSupabaseServiceClient()

  // 3. Fetch booking
  const { data: booking, error: fetchError } = await supabase
    .from('bookings')
    .select(`
      id, client_email, booking_reference, pickup_date, pickup_time,
      origin_address, destination_address, vehicle_class, status,
      locale, cancel_policy_version, cancel_policy, trip_type, distance_km, pickup_utc, origin_lat, origin_lng,
      payment_mode, payment_amount_minor, payment_currency, amount_eur, outbound_amount_czk, return_amount_czk,
      leg, booking_source, anonymised_at, hours, tour_title, tour_extra_hours, tour_description,
      driver_id, is_test,
      driver_assignments!left(
        id, status, driver_id, created_at, released_at,
        drivers!inner(name, email),
        fleet_vehicles(make, model, color, plate)
      )
    `)
    .eq('id', booking_id)
    .single()

  if (fetchError || !booking) {
    // Return 200 to prevent QStash retry on missing booking — T-41-04
    return NextResponse.json({ ok: true, skipped: true, reason: 'not_found' })
  }

  // Skip silently unless confirmed or assigned (Phase 98, D-23) — return 200 to prevent QStash retry
  if (!['confirmed', 'assigned'].includes(booking.status)) {
    return NextResponse.json({ ok: true, skipped: true, reason: 'not_confirmed_or_assigned' })
  }

  // 3. Check notification_flags.reminder_2h
  const { data: flagsRow } = await supabase
    .from('pricing_globals')
    .select('notification_flags')
    .eq('id', 1)
    .single()

  const flags = flagsRow?.notification_flags as Record<string, boolean> | null
  const isEnabled = !flags || flags['reminder_2h'] !== false

  if (!isEnabled) {
    return NextResponse.json({ ok: true, skipped: true, reason: 'flag_disabled' })
  }

  // 4. Build reminder data
  // Phase 98 (RESEARCH R11, UI-SPEC Decision 19): the client sees the driver and the car only from the booking's
  // CURRENT assignment, and only once that driver accepted. A pending or replaced assignment shows nothing.
  const current = pickCurrentAssignment(booking.driver_assignments, booking.driver_id)
  const accepted = current && current.status === 'accepted' ? current : null
  const driver = firstOf(accepted?.drivers)
  const fleetVehicle = firstOf(accepted?.fleet_vehicles)

  const reminderBooking: ReminderEmailBooking = {
    booking_reference: booking.booking_reference,
    pickup_date: booking.pickup_date,
    pickup_time: booking.pickup_time,
    origin_address: booking.origin_address,
    destination_address: booking.destination_address,
    vehicle_class: booking.vehicle_class,
    client_email: booking.client_email,
    driver_name: driver?.name,
    driver_email: driver?.email,
    vehicle_label: fleetVehicle ? vehicleLabel(fleetVehicle) || undefined : undefined,
    // Phase 93 (TRIP-04): the client reminder of a tour shows its title and hours.
    trip_type: booking.trip_type,
    tour_title: booking.tour_title,
    tour_extra_hours: booking.tour_extra_hours,
    tour_description: booking.tour_description,
    hours: booking.hours,
  }

  // Phase 89 CANC-02: box and Manage button for the client mail only (a driver never gets the private link).
  const clientReminder = async (): Promise<void> => {
    const policyBlockHtml = await buildPolicyBlockHtml(booking as unknown as Record<string, unknown>).catch(() => '')
    await sendClientReminderEmail(policyBlockHtml ? { ...reminderBooking, policyBlockHtml } : reminderBooking, '2h')
  }

  // 96 D-06: the driver reminder carries date and route only, never a vehicle.
  const { vehicle_label: _vehicleLabel, ...driverReminderBooking } = reminderBooking
  void _vehicleLabel

  // CR-01 (D-12, D-23): partner passengers are the partner's clients and get no Prestigo mail; their client_email is
  // the partner's lead address or the noreply@gnet.local placeholder. The driver branch below is unchanged.
  // Phase 104 (O-7): the client of a test booking gets none either; only is_test stored as true counts.
  const skipClientMail = isPartnerBooking(booking) || isTestBooking(booking)

  // Phase 100 (D-09): a driver who is not a test driver hears nothing about a test booking. The rule is asked before
  // logEmail, so a reminder that is never sent leaves no log row; this job is published once, so nothing retries it.
  const driverReminder = async (driverId: string, email: string): Promise<void> => {
    const bookingIsTest = isTestBooking(booking)
    if (!(await mayNotifyDriver(supabase, { bookingId: booking.id, driverId, bookingIsTest }))) {
      console.log(`[cron/reminder-2h] driver notice skipped booking=${booking.id} code=test_booking_real_driver`)
      return
    }
    if (await logEmail({ bookingId: booking.id, emailType: 'reminder_2h', recipient: email })) {
      await sendDriverReminderEmail(driverReminderBooking, '2h')
    }
  }

  // 5. Client + driver dedup-check and send in parallel
  await Promise.all([
    skipClientMail
      ? undefined
      : logEmail({ bookingId: booking.id, emailType: 'reminder_2h', recipient: booking.client_email })
          .then(ok => ok ? clientReminder() : undefined),
    accepted && driver?.email ? driverReminder(accepted.driver_id, driver.email) : undefined,
  ])

  return NextResponse.json({ ok: true })
}
