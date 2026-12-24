import { NextResponse } from 'next/server'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { FLEET_VEHICLE_COLUMNS } from '@/lib/fleet'

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  // 1. Auth guard
  const { error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  // 2. Extract booking ID from params
  const { id: bookingId } = await params

  const supabase = createSupabaseServiceClient()

  // 3. Query latest assignment with driver join. Phase 98: the row also carries the vehicle (vehicle_id and the embedded
  // fleet vehicle) so the assign dialog can show the current choice.
  const { data } = await supabase
    .from('driver_assignments')
    .select(`id, driver_id, status, created_at, trip_token, trip_progress, trip_note, trip_progress_updated_at, vehicle_id, released_at, drivers(name, email), fleet_vehicles(${FLEET_VEHICLE_COLUMNS})`)
    .eq('booking_id', bookingId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  // 4. The booking facts the dialog needs for the class rule (D-07) and the partner rules (D-06)
  const { data: booking } = await supabase
    .from('bookings')
    .select('vehicle_class, booking_source, status, driver_id')
    .eq('id', bookingId)
    .maybeSingle()

  // 5. Return assignment (null if no assignment exists). D-05: when the newest row is released (a vehicle switch-off took
  // the trip away from that driver and vehicle) the trip is back in the office, unassigned. The newest row is kept as the
  // test on purpose: fleet_deactivate_vehicle releases only the newest live row, so skipping released rows would bring an
  // older live row of an earlier driver back as current. A driver-declined newest row (released_at empty) still shows.
  const assignment = data && (data as { released_at?: string | null }).released_at ? null : data
  return NextResponse.json({ assignment, booking: booking ?? null })
}
