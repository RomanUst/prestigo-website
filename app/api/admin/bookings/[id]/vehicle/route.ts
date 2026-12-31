// Phase 98 plan 98-07 (STAT-07; D-07, D-08, D-09, D-10, D-11): the office changes the vehicle of a running trip.
// The change is an UPDATE of the current assignment row, never an insert: a new row would reset the driver's accepted
// state and send the offer email again. Only this admin route (and the assign route) writes driver_assignments.vehicle_id;
// no driver route can change the trip's vehicle (D-08).

import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import { TERMINAL_BOOKING_STATUSES } from '@/lib/booking-status'
import { pushGnetForTransition } from '@/lib/gnet-push'
import { sendDriverPush } from '@/lib/driver-cabinet/push'
import { alertKey } from '@/lib/driver-alerts/store'
import { loadCurrentAssignment } from '@/lib/fleet-vehicle'
import { FLEET_VEHICLE_COLUMNS, isVehicleAllowedForBooking, vehicleShortLabel, type FleetVehicleRow } from '@/lib/fleet'
import { isTestBooking } from '@/lib/gnet-test-flag'
import { mayNotifyDriver } from '@/lib/gnet-test-flag-read'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const idSchema = z.string().uuid()
const bodySchema = z.object({ vehicle_id: z.string().uuid().nullable() }).strict()

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const bodyCheck = enforceMaxBody(request, 2_000)
  if (bodyCheck) return bodyCheck

  const { user, error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const id = idSchema.safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'Invalid booking id' }, { status: 400 })
  const bookingId = id.data

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload', details: parsed.error.flatten() }, { status: 422 })
  }
  const newVehicleId = parsed.data.vehicle_id

  const supabase = createSupabaseServiceClient()

  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('id, status, booking_source, vehicle_class, booking_reference, amount_eur, is_test')
    .eq('id', bookingId)
    .maybeSingle()
  if (bookingError) return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  if (!booking) return NextResponse.json({ error: 'Booking not found' }, { status: 404 })

  // D-08: the office may change the vehicle until the trip has ended.
  if ((TERMINAL_BOOKING_STATUSES as ReadonlySet<string>).has(booking.status as string)) {
    return NextResponse.json(
      { error: 'booking_closed', message: `The vehicle of a ${booking.status} booking can not be changed` },
      { status: 422 },
    )
  }

  let current: Awaited<ReturnType<typeof loadCurrentAssignment>>
  try {
    current = await loadCurrentAssignment(supabase, bookingId)
  } catch {
    console.error('[vehicle] assignment read failed')
    return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  }
  if (!current) {
    return NextResponse.json(
      { error: 'no_assignment', message: 'Assign a driver before choosing a vehicle' },
      { status: 422 },
    )
  }

  const isPartner = booking.booking_source === 'gnet'
  // D-06: a partner booking never runs without a vehicle.
  if (isPartner && newVehicleId === null) {
    return NextResponse.json(
      { error: 'vehicle_required', message: 'A partner booking needs a vehicle' },
      { status: 422 },
    )
  }

  // Choosing the vehicle that is already set changes nothing: no update, no audit, no push.
  if (newVehicleId === (current.vehicle?.id ?? null)) {
    return NextResponse.json({ ok: true, unchanged: true, vehicle: current.vehicle, booking_status: booking.status })
  }

  let newVehicle: FleetVehicleRow | null = null
  if (newVehicleId) {
    const { data: vehicle, error: vehicleError } = await supabase
      .from('fleet_vehicles')
      .select(FLEET_VEHICLE_COLUMNS)
      .eq('id', newVehicleId)
      .maybeSingle()
    if (vehicleError) {
      console.error('[vehicle] vehicle read failed:', vehicleError.message)
      return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
    }
    if (!vehicle) {
      return NextResponse.json({ error: 'vehicle_not_found', message: 'This vehicle does not exist' }, { status: 422 })
    }
    if (vehicle.active !== true) {
      return NextResponse.json({ error: 'vehicle_inactive', message: 'This vehicle is switched off' }, { status: 422 })
    }
    // D-07, T-98-18: an upgrade is allowed, a downgrade never.
    if (!isVehicleAllowedForBooking(booking.vehicle_class as string | null, vehicle.vehicle_class as string | null)) {
      return NextResponse.json(
        { error: 'vehicle_class_not_allowed', message: 'The vehicle class is lower than the booked class' },
        { status: 422 },
      )
    }
    newVehicle = vehicle as FleetVehicleRow
  }

  // D-09: in place. The driver's offer state and the assignment id stay as they are.
  const { error: updateError } = await supabase
    .from('driver_assignments')
    .update({ vehicle_id: newVehicleId })
    .eq('id', current.assignmentId)
  if (updateError) {
    console.error('[vehicle] assignment update failed:', updateError.message)
    return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
  }

  // T-98-21: the change leaves a trace. A failed audit write is logged and never fails the answer.
  const { error: auditError } = await supabase.from('booking_edit_audit_log').insert([
    {
      booking_id: bookingId,
      field: 'vehicle',
      old_value: current.vehicle ? vehicleShortLabel(current.vehicle) || '-' : '-',
      new_value: newVehicle ? vehicleShortLabel(newVehicle) || '-' : '-',
      operator_id: user?.id ?? null,
    },
  ])
  if (auditError) console.error('[vehicle] audit insert failed:', auditError.message)

  // D-10: GNet wants an update whenever driver or vehicle changes. The ledger plans it only once ASSIGNED was delivered
  // and merges a second quick change into the open row.
  if (isPartner) {
    after(() =>
      pushGnetForTransition({
        bookingId,
        bookingSource: 'gnet',
        status: booking.status as string,
        amountEur: booking.amount_eur,
        logTag: '[vehicle:gnet-update]',
        kind: 'update',
      }),
    )
  }

  // D-11: the current driver hears about it on the phone. No email (96 D-06).
  if (newVehicle) {
    const nv = newVehicle
    const changedAt = new Date().toISOString()
    const reference = String(booking.booking_reference ?? '')
    after(async () => {
      try {
        // Phase 100 (D-09): a real driver still on a booking that became test hears nothing about it. The change stays.
        const bookingIsTest = isTestBooking(booking)
        if (!(await mayNotifyDriver(supabase, { bookingId, driverId: current.driverId, bookingIsTest }))) {
          console.log(`[vehicle] notice skipped booking=${bookingId} code=test_booking_real_driver`)
          return
        }
        await sendDriverPush(supabase, current.driverId, {
          title: 'Vehicle changed',
          body: `${reference}: ${nv.make} ${nv.model}, ${nv.plate}. Open the trip to check.`,
          url: '/driver/rides',
          tag: `vehicle-changed-${bookingId}`,
          alert: {
            kind: 'vehicle_changed',
            bookingId,
            assignmentId: current.assignmentId,
            eventKey: alertKey.vehicle(current.assignmentId, nv.id, changedAt),
          },
        })
      } catch {
        console.error('[vehicle] driver push failed')
      }
    })
  }

  return NextResponse.json({ ok: true, vehicle: newVehicle, booking_status: booking.status })
}
