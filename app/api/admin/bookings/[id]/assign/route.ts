import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import { logEmail } from '@/lib/email-log'
import { sendDriverAssignmentEmail } from '@/lib/email'
import { notifyCabinetDriverOfOffer } from '@/lib/driver-cabinet/offer-notify'
import { notifyPreviousDriver } from '@/lib/driver-alerts/reassigned'
import { VALID_TRANSITIONS } from '@/lib/booking-transitions'
import { IN_PROGRESS_BOOKING_STATUSES, TERMINAL_BOOKING_STATUSES } from '@/lib/booking-status'
import { advanceBookingStatus } from '@/lib/booking-status-service'
import { pushGnetForTransition } from '@/lib/gnet-push'
import { isVehicleAllowedForBooking } from '@/lib/fleet'
import { ASSIGNMENT_RULE_MESSAGES, assignmentRuleError, canNotifyDriver, isTestBooking } from '@/lib/gnet-test-flag'
import { loadDriverIsTest } from '@/lib/gnet-test-flag-read'
import { DEMO_DRIVER_RULE_MESSAGE, loadBookingIsDemo, loadDriverIsDemo } from '@/lib/driver-demo-flag'

// Phase 98 (D-01, D-09): vehicle_id absent = the driver's default vehicle, explicit null = no vehicle.
const assignSchema = z.object({
  driver_id: z.string().uuid(),
  vehicle_id: z.string().uuid().nullable().optional(),
})

// Phase 100: the office sentence for a refusal of the database trigger of migration 121.
const TEST_DRIVER_RULE_MESSAGE =
  'A TEST booking takes only a test driver, and a real booking never does. Reload the page and choose again.'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  // 1. Enforce max body size
  const bodyCheck = enforceMaxBody(request, 50_000)
  if (bodyCheck) return bodyCheck

  // 2. Auth guard
  const { user, error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  // 3. Extract booking ID from params
  const { id: bookingId } = await params

  // 4. Zod parse body
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = assignSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload', details: parsed.error.flatten() }, { status: 400 })
  }

  const { driver_id: driverId } = parsed.data
  const explicitVehicle = parsed.data.vehicle_id !== undefined
  const supabase = createSupabaseServiceClient()

  // 5a. Verify driver exists
  const { data: driver, error: driverError } = await supabase
    .from('drivers')
    .select('id, name, email, cabinet_enabled, phone, default_vehicle_id')
    .eq('id', driverId)
    .single()

  if (driverError || !driver) {
    return NextResponse.json({ error: 'Driver not found' }, { status: 404 })
  }

  // 5b. Verify booking exists and get trip details for email (blocking — required for email)
  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('id, booking_reference, pickup_date, pickup_time, origin_address, destination_address, status, driver_id, booking_source, amount_eur, amount_czk, driver_price_czk, landing_date, landing_time, pickup_offset_min, vehicle_class, trip_type, tour_title, is_test')
    .eq('id', bookingId)
    .single()

  if (bookingError || !booking) {
    return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
  }

  // 5b-bis. WR-02 (Phase 89): a closed booking (completed, cancelled, no_show) can not be assigned. Before this gate the
  // insert below ran first and only the status logic after it was skipped, so a cancelled booking still got an
  // assignment row, a live driver trip link and a driver email. Checked before the insert: no row, no email.
  if ((TERMINAL_BOOKING_STATUSES as ReadonlySet<string>).has(booking.status as string)) {
    return NextResponse.json(
      { error: 'booking_closed', message: `A ${booking.status} booking can not be assigned to a driver` },
      { status: 422 },
    )
  }

  // 5b-ter. Phase 98: the vehicle of this assignment, resolved and checked on the server (T-98-18). An absent key takes
  // the driver's default vehicle, explicit null means none. The default is a convenience: when it is switched off or of
  // a lower class it is dropped silently, while an id the office chose is refused with a code.
  const isPartner = booking.booking_source === 'gnet'
  const requestedVehicleId: string | null = explicitVehicle
    ? (parsed.data.vehicle_id ?? null)
    : ((driver.default_vehicle_id as string | null | undefined) ?? null)
  let vehicleId: string | null = null
  if (requestedVehicleId) {
    const { data: vehicle, error: vehicleError } = await supabase
      .from('fleet_vehicles')
      .select('id, vehicle_class, active')
      .eq('id', requestedVehicleId)
      .maybeSingle()
    if (vehicleError) {
      console.error('[assign] vehicle read failed:', vehicleError.message)
      return NextResponse.json({ error: 'Failed to read vehicle' }, { status: 500 })
    }
    if (!vehicle) {
      if (explicitVehicle) {
        return NextResponse.json({ error: 'vehicle_not_found', message: 'This vehicle does not exist' }, { status: 422 })
      }
    } else if (vehicle.active !== true) {
      if (explicitVehicle) {
        return NextResponse.json({ error: 'vehicle_inactive', message: 'This vehicle is switched off' }, { status: 422 })
      }
    } else if (!isVehicleAllowedForBooking(booking.vehicle_class as string | null, vehicle.vehicle_class as string | null)) {
      if (explicitVehicle) {
        return NextResponse.json(
          { error: 'vehicle_class_not_allowed', message: 'The vehicle class is lower than the booked class' },
          { status: 422 },
        )
      }
    } else {
      vehicleId = vehicle.id as string
    }
  }
  // D-06: a partner booking is never assigned without a vehicle. A site booking may be (marked "vehicle not chosen").
  if (isPartner && !vehicleId) {
    return NextResponse.json(
      { error: 'vehicle_required', message: 'A partner booking needs a vehicle before a driver can be assigned' },
      { status: 422 },
    )
  }
  // STAT-04, D-13: the partner receives the chauffeur's own phone, so a partner booking cannot go to a driver without one.
  if (isPartner && String(driver.phone ?? '').trim() === '') {
    return NextResponse.json(
      { error: 'driver_phone_missing', message: 'This driver has no phone number, add it before assigning a partner booking' },
      { status: 422 },
    )
  }

  // D-09, A-06 (Phase 100): a test trip takes a test driver and a real trip never does. drivers.is_test exists only after
  // migration 121, so it is read on its own and never added to the driver select above: a failed read counts as "not a
  // test driver" and a real booking is assigned as before. The trigger of 121 is the second layer.
  const bookingIsTest = isTestBooking(booking)
  const { isTest: driverIsTest } = await loadDriverIsTest(supabase, driverId)
  const ruleError = assignmentRuleError({ bookingIsTest, driverIsTest })
  if (ruleError) {
    return NextResponse.json({ error: ruleError, message: ASSIGNMENT_RULE_MESSAGES[ruleError] }, { status: 422 })
  }

  // Phase 104 (O-2): the demo driver of the store review takes the demo rides and nothing else, so that a reviewer's taps
  // never reach a partner. A demo row is always a test row, so the marks are read only for a test pair and a real
  // assignment reads what it read before. A mark that cannot be read is "not demo"; the trigger of 126 is the second layer.
  if (bookingIsTest && driverIsTest) {
    const [bookingIsDemo, driverIsDemo] = await Promise.all([
      loadBookingIsDemo(supabase, bookingId),
      loadDriverIsDemo(supabase, driverId),
    ])
    if (bookingIsDemo !== driverIsDemo) {
      return NextResponse.json({ error: 'demo_driver_rule', message: DEMO_DRIVER_RULE_MESSAGE }, { status: 422 })
    }
  }

  // 5c. Insert assignment (DB generates token + token_expires_at). The vehicle is written in the same insert.
  const { data: assignment, error: insertError } = await supabase
    .from('driver_assignments')
    .insert({ booking_id: bookingId, driver_id: driverId, vehicle_id: vehicleId })
    .select('id, driver_id, status, token, trip_token')
    .single()

  if (insertError || !assignment) {
    // Only the triggers' own refusals are rules: any other check violation stays an insert error.
    if (insertError?.code === '23514' && insertError.message?.includes('test_driver_rule')) {
      console.error(`[assign] insert refused booking=${bookingId} driver=${driverId} code=23514`)
      return NextResponse.json({ error: 'test_driver_rule', message: TEST_DRIVER_RULE_MESSAGE }, { status: 422 })
    }
    if (insertError?.code === '23514' && insertError.message?.includes('demo_driver_rule')) {
      console.error(`[assign] insert refused booking=${bookingId} driver=${driverId} code=23514`)
      return NextResponse.json({ error: 'demo_driver_rule', message: DEMO_DRIVER_RULE_MESSAGE }, { status: 422 })
    }
    console.error('[assign] insert error:', insertError?.message)
    return NextResponse.json({ error: 'Failed to create assignment' }, { status: 500 })
  }

  // 5c-bis: Update bookings.driver_id (+ status if first assign) per D-04 + D-07
  // Use status and booking_source already fetched in 5b — no second round-trip needed.
  const previousStatus: string | null = booking.status as string
  const isFirstAssign = previousStatus !== null && previousStatus !== 'assigned'
  const canTransitionToAssigned =
    isFirstAssign && (VALID_TRANSITIONS[previousStatus ?? '']?.includes('assigned') ?? false)

  // Status reported back to the caller: 'assigned' on a won first-assign, the winner's status
  // when the compare-and-set was lost (the booking changed under the assignment).
  let reportedStatus: string = canTransitionToAssigned ? 'assigned' : (previousStatus ?? 'unknown')

  if (previousStatus !== null) {
    if (canTransitionToAssigned) {
      // confirmed → assigned (or any other valid → assigned transition).
      // Phase 87 D-01/D-04: the status write and the GNet ASSIGNED push (first
      // assign only, D-05/D-07) go through the status service.
      const assignResult = await advanceBookingStatus({
        bookingId,
        to: 'assigned',
        actor: { type: 'admin', id: user?.id ?? null },
        source: 'admin_assign',
        profile: 'assign-route',
        current: booking,
        expectedFrom: previousStatus,
        patch: { driver_id: driverId },
      })
      if (assignResult.ok && booking.booking_source === 'gnet') {
        // D-05, D-10: a booking that came back after its vehicle was switched off already has ASSIGNED at GNet, so the
        // status path above plans nothing the second time. An update carries the new chauffeur and vehicle across.
        // The assignment is already saved: a failed ledger read is logged and never fails the request.
        try {
          const { data: delivered } = await supabase
            .from('gnet_status_pushes')
            .select('id')
            .eq('booking_id', bookingId)
            .eq('code', 'ASSIGNED')
            .eq('kind', 'status')
            .in('state', ['delivered', 'sending'])
            .limit(1)
          if (Array.isArray(delivered) && delivered.length > 0) {
            after(() =>
              pushGnetForTransition({
                bookingId,
                bookingSource: 'gnet',
                status: 'assigned',
                amountEur: booking.amount_eur,
                logTag: '[assign:gnet-after-release]',
                kind: 'update',
              }),
            )
          }
        } catch {
          console.error('[assign] ledger read failed')
        }
      }
      if (!assignResult.ok) {
        if (assignResult.code === 'conflict') {
          // Lost the race (e.g. the booking was cancelled meanwhile): the assignment row stays,
          // bookings.status is untouched and nothing is pushed to GNet.
          console.error('[assign] status changed concurrently', {
            bookingId,
            expected: previousStatus,
            currentStatus: assignResult.currentStatus,
          })
          reportedStatus = assignResult.currentStatus ?? reportedStatus
        } else {
          console.error('[assign] bookings update failed:', assignResult.message)
        }
      }
    } else if (
      previousStatus === 'assigned' ||
      (IN_PROGRESS_BOOKING_STATUSES as ReadonlySet<string>).has(previousStatus)
    ) {
      // D-07 / Phase 97 D-08: a driver change at assigned or at any in-progress step (en_route, on_location,
      // on_board) writes only bookings.driver_id and never touches the status. Before Phase 97 only 'assigned'
      // reached this write, so a change mid-trip inserted the assignment row while the booking kept the old
      // driver. driver_id now follows every change, which also ends the previous driver's trip link.
      const { error: updateErr } = await supabase
        .from('bookings')
        .update({ driver_id: driverId })
        .eq('id', bookingId)
      if (updateErr) {
        console.error('[assign] bookings reassign update failed:', updateErr.message)
      } else if (booking.booking_source === 'gnet') {
        // The partner must see the new chauffeur: an 'update' push repeats the furthest status GNet already has
        // with the driver now on the booking (GNet wants an update whenever driver or vehicle changes). The
        // engine sends only after ASSIGNED was delivered and never after the exchange ended (97-01/97-04 rules).
        after(() =>
          pushGnetForTransition({
            bookingId,
            bookingSource: 'gnet',
            status: previousStatus,
            amountEur: booking.amount_eur,
            logTag: '[assign:gnet-reassign]',
            kind: 'update',
          }),
        )
      }
    }
    // else: status not in valid transition AND not assigned / in progress (e.g. pending) —
    // driver_assignments row is still created; bookings.status untouched (admin must
    // first confirm the booking via PATCH /api/admin/bookings before assigning).
  }

  // Phase 106: the driver who had accepted this trip hears that it is no longer his. The helper checks what was saved.
  after(() =>
    notifyPreviousDriver({
      bookingId,
      newAssignmentId: assignment.id as string,
      previousDriverId: (booking.driver_id as string | null | undefined) ?? null,
    }),
  )

  // 5c-tris (GNet ASSIGNED push on first assign, D-05/D-07) now runs inside
  // advanceBookingStatus — one GNet push implementation (Phase 87 D-04).

  // 5d. Check notification_flags gate
  const { data: config } = await supabase
    .from('pricing_globals')
    .select('notification_flags')
    .eq('id', 1)
    .single()

  // D-09 (send-time guard): every driver sender asks the rule. The gate above has already refused the mismatch.
  const shouldSendEmail =
    config?.notification_flags?.driver_assigned !== false && canNotifyDriver({ bookingIsTest, driverIsTest })

  // 5e. Send assignment email (gated on notification_flags + logEmail dedup)
  // Dedup key: assignment.id encoded in emailType so each new assignment gets
  // its own 10-min dedup window, even for the same driver re-assigned to the
  // same booking. bookingId=null avoids FK collision while still logging.
  if (shouldSendEmail) {
    const allowed = await logEmail({
      bookingId: null,
      emailType: `driver_assigned:${assignment.id}`,
      recipient: driver.email,
    })

    if (allowed && driver.cabinet_enabled === true) {
      // Phase 94 (D-18, D-09): a driver with a cabinet gets the one-button 'Open in cabinet' email and a web push.
      // Both go through the same notification_flags switch and the same dedup as the token email below.
      after(() =>
        notifyCabinetDriverOfOffer({
          supabase,
          driverId: driver.id as string,
          bookingId,
          assignmentId: assignment.id as string,
          testFlags: { bookingIsTest, driverIsTest },
          email: {
            to: driver.email,
            pickupDate: booking.pickup_date,
            pickupTime: booking.pickup_time,
            originAddress: booking.origin_address,
            destinationAddress: (booking.destination_address as string | null) ?? null,
            vehicleClass: (booking.vehicle_class as string | null) ?? '',
            driverPriceCzk: (booking.driver_price_czk as number | null) ?? null,
            tourTitle: booking.trip_type === 'tour' ? ((booking.tour_title as string | null) ?? '') : null,
          },
        }).catch(err => console.error('[driver-assign]:', err)),
      )
    } else if (allowed) {
      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rideprestigo.com'
      const acceptUrl = `${siteUrl}/driver/response?token=${assignment.token}&action=accepted`
      const declineUrl = `${siteUrl}/driver/response?token=${assignment.token}&action=declined`
      const tripUrl = `${siteUrl}/driver/trip/${assignment.trip_token}`

      after(() => sendDriverAssignmentEmail({
        driverName: driver.name,
        driverEmail: driver.email,
        bookingReference: booking.booking_reference,
        pickupDate: booking.pickup_date,
        pickupTime: booking.pickup_time,
        originAddress: booking.origin_address,
        destinationAddress: booking.destination_address,
        driverPriceCzk: (booking.driver_price_czk as number | null) ?? null,
        // Phase 91 (STOP-04, STOP-05): the email reads the stored stops by id and shows the landing and pickup rows.
        bookingId: booking.id as string,
        landingDate: (booking.landing_date as string | null) ?? null,
        landingTime: (booking.landing_time as string | null) ?? null,
        pickupOffsetMin: (booking.pickup_offset_min as number | null) ?? null,
        acceptUrl,
        declineUrl,
        tripUrl,
      }).catch(err => console.error('[driver-assign]:', err)))
    }
  }

  // 6. Return assignment
  return NextResponse.json(
    {
      assignment: {
        id: assignment.id,
        driver_id: assignment.driver_id,
        status: assignment.status,
        vehicle_id: vehicleId,
        // SEC-18: token omitted — used only server-side for email URL, must not be returned to browser
      },
      booking_status: reportedStatus,
    },
    { status: 201 }
  )
}
