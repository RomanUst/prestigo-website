import { timingSafeEqual } from 'crypto'
import { NextResponse } from 'next/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { logEmail } from '@/lib/email-log'
import { sendClientReminderEmail, sendDriverReminderEmail } from '@/lib/email'
import type { ReminderEmailBooking } from '@/lib/email'
import { pickCurrentAssignment, vehicleLabel } from '@/lib/fleet'
import { isPartnerBooking } from '@/lib/booking-status'
import { isTestBooking } from '@/lib/gnet-test-flag'
import { mayNotifyDriver } from '@/lib/gnet-test-flag-read'
import { purgeQuoteLeads } from '@/lib/purge-quote-leads'
import { buildPolicyBlockHtml } from '@/lib/payments/emails/policy-block'

export const maxDuration = 300

/** PostgREST returns an embedded to-one row as an object or a one-element array. */
function firstOf<T>(value: T | T[] | null | undefined): T | undefined {
  return (Array.isArray(value) ? value[0] : value) ?? undefined
}

export async function GET(request: Request) {
  // 1. CRON_SECRET guard (fail-closed: also 401 if env var not set) — T-41-01
  // SEC-14: timing-safe comparison to prevent secret brute-force via timing side-channel
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || !authHeader) return new Response('Unauthorized', { status: 401 })
  const expected = Buffer.from(`Bearer ${cronSecret}`)
  const got = Buffer.from(authHeader)
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) {
    return new Response('Unauthorized', { status: 401 })
  }

  const supabase = createSupabaseServiceClient()

  // 2. Check notification_flags.reminder_24h
  const { data: flagsRow } = await supabase
    .from('pricing_globals')
    .select('notification_flags')
    .eq('id', 1)
    .single()

  const flags = flagsRow?.notification_flags as Record<string, boolean> | null
  const isEnabled = !flags || flags['reminder_24h'] !== false

  if (!isEnabled) {
    return NextResponse.json({ ok: true, processed: 0, failed: 0, skipped_reason: 'flag_disabled' })
  }

  // 3. Query bookings with pickup_utc in 24-25h window, status confirmed or assigned (Phase 98, D-23)
  const now = Date.now()
  // 23h–25h window (2h wide) instead of 24h–25h (1h) — prevents gaps when cron
  // fires slightly late or pickups fall outside the narrow 1h slot.
  // logEmail dedup prevents double-send on any overlap.
  const windowStart = new Date(now + 23 * 3600 * 1000).toISOString()
  const windowEnd = new Date(now + 25 * 3600 * 1000).toISOString()

  const { data: bookings, error: dbError } = await supabase
    .from('bookings')
    .select(`
      id, client_email, booking_reference, pickup_date, pickup_time,
      origin_address, destination_address, vehicle_class,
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
    .in('status', ['confirmed', 'assigned'])
    .gte('pickup_utc', windowStart)
    .lte('pickup_utc', windowEnd)
    .order('pickup_utc', { ascending: true })
    .limit(500)

  if (dbError) {
    console.error('[cron/reminder-24h] query failed:', dbError.message)
    return NextResponse.json({ ok: false, error: 'DB_QUERY_FAILED' }, { status: 500 })
  }

  // 4. Per-booking loop — skip-and-continue on failure
  const results = { processed: 0, failed: 0 }

  for (const booking of (bookings ?? [])) {
    try {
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
        await sendClientReminderEmail(policyBlockHtml ? { ...reminderBooking, policyBlockHtml } : reminderBooking, '24h')
      }

      // 96 D-06: the driver reminder carries date and route only, never a vehicle.
      const { vehicle_label: _vehicleLabel, ...driverReminderBooking } = reminderBooking
      void _vehicleLabel

      // CR-01 (D-12, D-23): partner passengers are the partner's clients and get no Prestigo mail; their client_email is
      // the partner's lead address or the noreply@gnet.local placeholder. The driver branch below is unchanged.
      // Phase 104 (O-7): the client of a test booking gets none either; only is_test stored as true counts.
      const skipClientMail = isPartnerBooking(booking) || isTestBooking(booking)

      // Phase 100 (D-09): a driver who is not a test driver hears nothing about a test booking. The rule is asked before
      // logEmail, so a reminder that is never sent leaves no log row; a later run asks the rule again.
      const driverReminder = async (driverId: string, email: string): Promise<void> => {
        const bookingIsTest = isTestBooking(booking)
        if (!(await mayNotifyDriver(supabase, { bookingId: booking.id, driverId, bookingIsTest }))) {
          console.log(`[cron/reminder-24h] driver notice skipped booking=${booking.id} code=test_booking_real_driver`)
          return
        }
        if (await logEmail({ bookingId: booking.id, emailType: 'reminder_24h', recipient: email })) {
          await sendDriverReminderEmail(driverReminderBooking, '24h')
        }
      }

      // Client + driver dedup-check and send in parallel
      await Promise.all([
        skipClientMail
          ? undefined
          : logEmail({ bookingId: booking.id, emailType: 'reminder_24h', recipient: booking.client_email })
              .then(ok => ok ? clientReminder() : undefined),
        accepted && driver?.email ? driverReminder(accepted.driver_id, driver.email) : undefined,
      ])

      results.processed++
    } catch (err) {
      console.error('[cron/reminder-24h] error for booking', booking.id, err)
      results.failed++
    }
  }

  // LEAD-04: daily purge of quote_leads rows older than 30 days.
  // Wrapped in try/catch — a purge failure must not block reminder sends.
  let purged: number | null = null
  try {
    const purgeResult = await purgeQuoteLeads(supabase)
    purged = purgeResult.deleted
  } catch (err) {
    console.error('[reminder-24h] purgeQuoteLeads failed', err)
  }

  return NextResponse.json({ ok: true, ...results, purged })
}
