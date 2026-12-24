// The admin Fleet section (Phase 98, plan 98-06; D-01, D-03, STAT-05). GET lists every vehicle with the drivers that
// have it as their default and the number of future trips on it; POST adds one vehicle by hand (D-04: this is the only
// writer of fleet_vehicles, nothing is copied from drivers.vehicle_info). CSRF (Origin) is enforced for /api/admin by
// middleware. Logs carry ids and fixed codes only, never a plate or a driver name.

import { NextResponse } from 'next/server'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import { FLEET_VEHICLE_COLUMNS, type FleetVehicleRow } from '@/lib/fleet'
import { fleetVehicleCreateSchema } from '@/lib/fleet-admin-schemas'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type DefaultFor = { id: string; name: string }
type ServiceClient = ReturnType<typeof createSupabaseServiceClient>

async function guard(): Promise<{ userId: string | null } | NextResponse> {
  const { user, error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  return { userId: user?.id ?? null }
}

/** Active first, then make, model, plate (the section's list order). */
function listOrder(a: FleetVehicleRow, b: FleetVehicleRow): number {
  if (a.active !== b.active) return a.active ? -1 : 1
  return (
    a.make.localeCompare(b.make, 'en') || a.model.localeCompare(b.model, 'en') || a.plate.localeCompare(b.plate, 'en')
  )
}

type AssignmentRow = {
  id: string
  booking_id: string
  vehicle_id: string | null
  created_at: string
  bookings?: { status?: string | null } | Array<{ status?: string | null }> | null
}

const TERMINAL_STATUSES = new Set(['completed', 'cancelled', 'no_show'])

function bookingStatusOf(row: AssignmentRow): string | null {
  const b = Array.isArray(row.bookings) ? row.bookings[0] : row.bookings
  return b?.status ?? null
}

function isNewer(a: AssignmentRow, b: AssignmentRow): boolean {
  const am = Date.parse(String(a.created_at ?? ''))
  const bm = Date.parse(String(b.created_at ?? ''))
  const ams = Number.isFinite(am) ? am : 0
  const bms = Number.isFinite(bm) ? bm : 0
  if (ams !== bms) return ams > bms
  const ar = String(a.created_at ?? '')
  const br = String(b.created_at ?? '')
  if (ar !== br) return ar > br
  return a.id > b.id
}

/**
 * vehicleId -> number of bookings whose NEWEST live assignment (not declined, not released) carries the vehicle and
 * whose booking is not finished (the same set migration 113 calls the vehicle's trips). Two reads: the bookings that
 * have a live assignment on one of the vehicles, then every live assignment of those bookings to find the newest.
 */
async function futureTripCounts(supabase: ServiceClient, vehicleIds: string[]): Promise<Map<string, number> | null> {
  const counts = new Map<string, number>()
  if (vehicleIds.length === 0) return counts

  const { data: onVehicles, error: firstError } = await supabase
    .from('driver_assignments')
    .select('booking_id')
    .in('vehicle_id', vehicleIds)
    .neq('status', 'declined')
    .is('released_at', null)
  if (firstError) return null
  const bookingIds = [...new Set(((onVehicles ?? []) as Array<{ booking_id: string }>).map((r) => r.booking_id))]
  if (bookingIds.length === 0) return counts

  const { data: live, error: secondError } = await supabase
    .from('driver_assignments')
    .select('id, booking_id, vehicle_id, created_at, bookings(status)')
    .in('booking_id', bookingIds)
    .neq('status', 'declined')
    .is('released_at', null)
  if (secondError) return null

  const newest = new Map<string, AssignmentRow>()
  for (const row of (live ?? []) as unknown as AssignmentRow[]) {
    const current = newest.get(row.booking_id)
    if (!current || isNewer(row, current)) newest.set(row.booking_id, row)
  }
  for (const row of newest.values()) {
    if (!row.vehicle_id) continue
    const status = bookingStatusOf(row)
    if (status && TERMINAL_STATUSES.has(status)) continue
    counts.set(row.vehicle_id, (counts.get(row.vehicle_id) ?? 0) + 1)
  }
  return counts
}

export async function GET() {
  const auth = await guard()
  if (auth instanceof NextResponse) return auth

  const supabase = createSupabaseServiceClient()
  const { data, error } = await supabase.from('fleet_vehicles').select(FLEET_VEHICLE_COLUMNS)
  if (error) {
    console.error('[admin/fleet.GET] read failed:', error.message)
    return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  }
  const vehicles = ((data ?? []) as unknown as FleetVehicleRow[]).slice().sort(listOrder)

  const { data: drivers, error: driversError } = await supabase
    .from('drivers')
    .select('id, name, default_vehicle_id')
    .not('default_vehicle_id', 'is', null)
  if (driversError) {
    console.error('[admin/fleet.GET] drivers read failed:', driversError.message)
    return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  }
  const defaultsByVehicle = new Map<string, DefaultFor[]>()
  for (const d of (drivers ?? []) as Array<{ id: string; name: string; default_vehicle_id: string | null }>) {
    if (!d.default_vehicle_id) continue
    const list = defaultsByVehicle.get(d.default_vehicle_id) ?? []
    list.push({ id: d.id, name: d.name })
    defaultsByVehicle.set(d.default_vehicle_id, list)
  }
  for (const list of defaultsByVehicle.values()) list.sort((a, b) => a.name.localeCompare(b.name, 'en'))

  const counts = await futureTripCounts(
    supabase,
    vehicles.map((v) => v.id),
  )
  if (counts === null) {
    console.error('[admin/fleet.GET] trip count read failed')
    return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  }

  return NextResponse.json({
    vehicles: vehicles.map((v) => ({
      ...v,
      defaultFor: defaultsByVehicle.get(v.id) ?? [],
      futureTripCount: counts.get(v.id) ?? 0,
    })),
  })
}

export async function POST(request: Request) {
  const tooBig = enforceMaxBody(request, 5_000)
  if (tooBig) return tooBig

  const auth = await guard()
  if (auth instanceof NextResponse) return auth

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const parsed = fleetVehicleCreateSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload', details: parsed.error.flatten() }, { status: 422 })
  }
  const { default_driver_ids, year, ...fields } = parsed.data

  const supabase = createSupabaseServiceClient()
  const { data: created, error } = await supabase
    .from('fleet_vehicles')
    .insert({ ...fields, year: year ?? null })
    .select(FLEET_VEHICLE_COLUMNS)
    .single()
  if (error || !created) {
    if (error?.code === '23505') return NextResponse.json({ error: 'duplicate_plate' }, { status: 409 })
    console.error('[admin/fleet.POST] insert failed:', error?.message)
    return NextResponse.json({ error: 'DB insert failed' }, { status: 500 })
  }
  const vehicle = created as unknown as FleetVehicleRow

  // D-01: the listed drivers get this vehicle as their default. The vehicle exists already, so a failure here is
  // reported on the answer instead of hiding the created vehicle.
  let defaultFor: DefaultFor[] = []
  let warning: string | undefined
  const ids = [...new Set(default_driver_ids ?? [])]
  if (ids.length > 0) {
    const { data: linked, error: linkError } = await supabase
      .from('drivers')
      .update({ default_vehicle_id: vehicle.id })
      .in('id', ids)
      .select('id, name')
    if (linkError) {
      console.error(`[admin/fleet.POST] default drivers failed vehicle=${vehicle.id}:`, linkError.message)
      warning = 'default_drivers_failed'
    } else {
      defaultFor = ((linked ?? []) as DefaultFor[]).map((d) => ({ id: d.id, name: d.name }))
    }
  }

  return NextResponse.json(warning ? { vehicle, defaultFor, warning } : { vehicle, defaultFor }, { status: 201 })
}
