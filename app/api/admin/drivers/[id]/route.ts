import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { enforceMaxBody, safeString, safeEmail } from '@/lib/request-guards'
import { TERMINAL_BOOKING_STATUSES, type BookingStatus } from '@/lib/booking-status'
import { pickTripAssignment } from '@/lib/fleet'
import { DRIVER_SWITCH_REFUSAL, isTestBooking } from '@/lib/gnet-test-flag'

const driverPatchSchema = z.object({
  name: safeString(200).min(1).optional(),
  email: safeEmail(200).optional(),
  phone: safeString(200).optional().nullable(),
  // Phase 98 (D-01, D-02): null clears the default vehicle.
  default_vehicle_id: z.string().uuid().nullable().optional(),
  // Phase 100 (D-08): the Test driver mark, written only when the body carries it (the column comes with migration 121).
  is_test: z.boolean().optional(),
})

type TripAssignmentRow = {
  id: string
  driver_id: string
  status: string | null
  created_at: string
  released_at: string | null
}

type TripBooking = {
  driver_id: string | null
  status: string
  is_test?: boolean | null
  driver_assignments: TripAssignmentRow[] | null
}

/**
 * A-06: does the driver hold a live assignment on an unfinished booking of the given kind (test or not test)?
 * "Live" is what gnet_current_assignment of migration 116 means, and pickTripAssignment is the same rule in
 * TypeScript: with a booking driver, that driver's newest row that is neither declined nor released; without one, the
 * newest row of the whole booking, and only when that row is itself live. Finished bookings do not count.
 * null means the trips could not be read, and the caller then writes nothing.
 */
async function holdsLiveTrip(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  driverId: string,
  testTrips: boolean,
): Promise<boolean | null> {
  // The filters only bound the answer (a driver collects finished rows for years); the rule itself is below.
  const { data, error } = await supabase
    .from('driver_assignments')
    .select('bookings!inner(driver_id, status, is_test, driver_assignments(id, driver_id, status, created_at, released_at))')
    .eq('driver_id', driverId)
    .neq('status', 'declined')
    .is('released_at', null)
    .not('bookings.status', 'in', `(${[...TERMINAL_BOOKING_STATUSES].join(',')})`)

  if (error || !Array.isArray(data)) {
    console.error(`[admin-drivers] trip read failed driver=${driverId} code=${error?.code ?? 'no_data'}`)
    return null
  }

  const rows = data as unknown as Array<{ bookings: TripBooking | TripBooking[] | null }>
  return rows.some((row) => {
    const booking = Array.isArray(row.bookings) ? row.bookings[0] : row.bookings
    if (!booking || TERMINAL_BOOKING_STATUSES.has(booking.status as BookingStatus)) return false
    if (isTestBooking(booking) !== testTrips) return false
    return pickTripAssignment(booking.driver_assignments, booking.driver_id)?.driver_id === driverId
  })
}

/** A-06: the refusal of the Test driver switch, the same before the write and after a write-back. */
function refuseSwitch(turningOn: boolean): NextResponse {
  return NextResponse.json(
    turningOn
      ? { error: 'driver_has_real_trips', message: DRIVER_SWITCH_REFUSAL.hasRealTrips }
      : { error: 'driver_has_test_trips', message: DRIVER_SWITCH_REFUSAL.hasTestTrips },
    { status: 422 },
  )
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const tooBig = enforceMaxBody(request, 50_000)
  if (tooBig) return tooBig

  const { error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const { id } = await params  // Next.js 15+ params is a Promise (Pitfall 1)
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
  }

  const body = await request.json()
  const parsed = driverPatchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload', issues: parsed.error.issues }, { status: 400 })
  }

  // Build update object — only include provided fields
  const updateData: Record<string, unknown> = {}
  if (parsed.data.name !== undefined) updateData.name = parsed.data.name
  if (parsed.data.email !== undefined) updateData.email = parsed.data.email
  if (parsed.data.phone !== undefined) updateData.phone = parsed.data.phone ?? ''  // NOT NULL in schema
  if (parsed.data.default_vehicle_id !== undefined) updateData.default_vehicle_id = parsed.data.default_vehicle_id
  if (parsed.data.is_test !== undefined) updateData.is_test = parsed.data.is_test

  const supabase = createSupabaseServiceClient()

  // A default vehicle must exist and be switched on (T-98-18). Null clears it and needs no check.
  if (parsed.data.default_vehicle_id) {
    const { data: vehicle, error: vehicleError } = await supabase
      .from('fleet_vehicles')
      .select('id, active')
      .eq('id', parsed.data.default_vehicle_id)
      .maybeSingle()
    if (vehicleError) return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
    if (!vehicle) return NextResponse.json({ error: 'vehicle_not_found' }, { status: 422 })
    if (vehicle.active !== true) return NextResponse.json({ error: 'vehicle_inactive' }, { status: 422 })
  }

  // A-06: a test driver sits on no real trip, and a driver on a TEST reservation stays a test driver (T-100-45).
  // This read and the write below are two statements, so an assignment can commit between them. The second read after
  // the write closes that gap in both directions. An assignment that commits after the second read is still possible;
  // for one direction (a real driver on a TEST booking) the trigger of migration 121 covers it.
  if (parsed.data.is_test !== undefined) {
    const turningOn = parsed.data.is_test
    const blocked = await holdsLiveTrip(supabase, id, !turningOn)
    if (blocked === null) return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
    if (blocked) return refuseSwitch(turningOn)
  }

  const { data, error: dbError } = await supabase
    .from('drivers')
    .update(updateData)
    .eq('id', id)
    .select()

  if (dbError) return NextResponse.json({ error: 'DB update failed' }, { status: 500 })

  if (parsed.data.is_test !== undefined) {
    const turningOn = parsed.data.is_test
    // A failed second read (null) keeps the saved value: the write was allowed by the first one. holdsLiveTrip logs it.
    if (await holdsLiveTrip(supabase, id, !turningOn)) {
      // The form sends the switch only when it changed, so the old value is the opposite of the sent one.
      const { error: undoError } = await supabase.from('drivers').update({ is_test: !turningOn }).eq('id', id)
      if (undoError) {
        console.error(`[admin-drivers] flag write-back failed driver=${id} code=${undoError.code || 'unknown'}`)
        return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
      }
      return refuseSwitch(turningOn)
    }
  }

  return NextResponse.json({ data })
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const { id } = await params  // Next.js 15+ params is a Promise (Pitfall 1)
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
  }

  const supabase = createSupabaseServiceClient()

  // Migration 128 decides in one transaction: open rides refuse the deletion, finished rides stay without the person.
  const { data, error: dbError } = await supabase.rpc('delete_driver', { p_driver_id: id })
  const result = data as { status?: string; trips?: string[] } | null
  if (dbError || !result) {
    console.error(`[admin-drivers] delete failed driver=${id} code=${dbError?.code ?? 'no_data'}`)
    return NextResponse.json({ error: 'DB delete failed' }, { status: 500 })
  }

  switch (result.status) {
    case 'deleted':
    case 'anonymised':
      return NextResponse.json({ ok: true })
    case 'not_found':
      return NextResponse.json({ error: 'Driver not found' }, { status: 404 })
    case 'demo_driver':
      return NextResponse.json({ error: 'The demo driver of the app stores can not be deleted.' }, { status: 409 })
    case 'open_trips':
      return NextResponse.json(
        { error: `This driver still has open rides: ${(result.trips ?? []).join(', ')}. Give them to another driver or close them first.` },
        { status: 409 },
      )
    default:
      return NextResponse.json({ error: 'DB delete failed' }, { status: 500 })
  }
}
