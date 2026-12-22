import { createSupabaseServiceClient } from '@/lib/supabase'
import { FLEET_VEHICLE_COLUMNS, pickCurrentAssignment, pickTripAssignment, type FleetVehicleRow } from '@/lib/fleet'

/**
 * Phase 98: server loaders of "the" assignment of a trip and the fleet vehicle on it (RESEARCH R11). Server only: the
 * service client is passed in or created inside each call, never at module level. Every reader (the push engine, the
 * admin list, the cabinet, the emails) goes through these so they agree on which assignment is current.
 */

// Minimal structural type of the service client (same approach as lib/driver-cabinet/assignments.ts).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ServiceClient = { from: (table: string) => any }

const ASSIGNMENT_SELECT = `id, booking_id, driver_id, status, created_at, released_at, vehicle_id, fleet_vehicles(${FLEET_VEHICLE_COLUMNS})`

type AssignmentRow = {
  id: string
  booking_id?: string
  driver_id: string
  status: string | null
  created_at: string
  released_at: string | null
  vehicle_id: string | null
  fleet_vehicles: FleetVehicleRow | FleetVehicleRow[] | null
}

export type CurrentAssignment = {
  assignmentId: string
  driverId: string
  assignmentStatus: string | null
  vehicle: FleetVehicleRow | null
}

/** PostgREST returns an embedded to-one row as an object or a one-element array. */
function embeddedVehicle(value: AssignmentRow['fleet_vehicles']): FleetVehicleRow | null {
  const row = Array.isArray(value) ? (value[0] ?? null) : value
  return row ?? null
}

/**
 * The trip's current assignment with its fleet vehicle, or null when there is no live assignment. A booking with a
 * driver uses that driver's newest live row; a booking without one (a pending or unpaid booking assigned through the
 * assign route) uses the newest row of the booking when it is live (pickTripAssignment, 98-21 WR-02). A read error
 * throws a message with no personal data, so the push engine can retry.
 */
export async function loadCurrentAssignment(svc: ServiceClient, bookingId: string): Promise<CurrentAssignment | null> {
  const booking = await svc.from('bookings').select('driver_id').eq('id', bookingId).maybeSingle()
  if (booking?.error) throw new Error('assignment read failed')
  const driverId: string | null = booking?.data?.driver_id ?? null

  const res = await svc.from('driver_assignments').select(ASSIGNMENT_SELECT).eq('booking_id', bookingId)
  if (res?.error) throw new Error('assignment read failed')
  const rows = (Array.isArray(res?.data) ? res.data : []) as AssignmentRow[]

  const current = pickTripAssignment(rows, driverId)
  if (!current) return null
  return {
    assignmentId: current.id,
    driverId: current.driver_id,
    assignmentStatus: current.status ?? null,
    vehicle: embeddedVehicle(current.fleet_vehicles),
  }
}

/**
 * The current assignment id and vehicle of many trips with one query. Only rows with a driver are asked about; empty
 * input makes no query. Keyed on bookings.driver_id on purpose: the board and the list say 'Not assigned' for a booking
 * without a driver, so they never show its car or a No vehicle chip (its vehicle state lives in the booking panel). A failed read returns an empty map (display enrichment must not break a list) and calls onReadFailed, for a caller
 * that must not read the empty map as "no vehicle".
 */
export async function loadCurrentVehicles(
  svc: ServiceClient,
  rows: ReadonlyArray<{ id: string; driver_id?: string | null }>,
  onReadFailed?: () => void,
): Promise<Map<string, { assignmentId: string; vehicle: FleetVehicleRow | null }>> {
  const out = new Map<string, { assignmentId: string; vehicle: FleetVehicleRow | null }>()
  const driverByBooking = new Map<string, string>()
  for (const row of rows) if (row.driver_id) driverByBooking.set(row.id, row.driver_id)
  if (driverByBooking.size === 0) return out

  let data: AssignmentRow[]
  try {
    const res = await svc.from('driver_assignments').select(ASSIGNMENT_SELECT).in('booking_id', [...driverByBooking.keys()])
    if (res?.error || !Array.isArray(res?.data)) {
      console.error('[fleet-vehicle] read failed')
      onReadFailed?.()
      return out
    }
    data = res.data as AssignmentRow[]
  } catch {
    console.error('[fleet-vehicle] read failed')
    onReadFailed?.()
    return out
  }

  const byBooking = new Map<string, AssignmentRow[]>()
  for (const row of data) {
    if (!row.booking_id) continue
    const list = byBooking.get(row.booking_id)
    if (list) list.push(row)
    else byBooking.set(row.booking_id, [row])
  }
  for (const [bookingId, driverId] of driverByBooking) {
    const current = pickCurrentAssignment(byBooking.get(bookingId) ?? [], driverId)
    if (current) out.set(bookingId, { assignmentId: current.id, vehicle: embeddedVehicle(current.fleet_vehicles) })
  }
  return out
}

/**
 * Adds trip_vehicle (the fleet vehicle on the current assignment, or null) to every row. Never throws. When the read
 * failed, a row with a driver also gets trip_vehicle_unread: true, so its null does not have to mean "no vehicle".
 */
export async function attachTripVehicles<T extends { id: string; driver_id?: string | null }>(
  rows: T[],
): Promise<Array<T & { trip_vehicle: FleetVehicleRow | null; trip_vehicle_unread?: true }>> {
  let map = new Map<string, { assignmentId: string; vehicle: FleetVehicleRow | null }>()
  let unread = false
  const readFailed = () => {
    unread = true
  }
  try {
    map = await loadCurrentVehicles(createSupabaseServiceClient(), rows, readFailed)
  } catch {
    console.error('[fleet-vehicle] read failed')
    readFailed()
  }
  return rows.map((row) => ({
    ...row,
    trip_vehicle: map.get(row.id)?.vehicle ?? null,
    ...(unread && row.driver_id ? { trip_vehicle_unread: true as const } : {}),
  }))
}
