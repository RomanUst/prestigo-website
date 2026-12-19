// Phase 94 plan 94-12 (DCAB-05, DCAB-10; D-13): the signed-in driver's profile and two simple stats for the You tab.
//
// Every read is keyed by the driver id of the session (.eq gates), never by anything from the request. The profile
// holds only the columns the You tab prints (the vehicle comes from the driver's default fleet vehicle, Phase 98 D-01
// and D-02, never from free text); the stats are a count of completed rides and the share of answered offers the driver
// accepted (a ride released by a vehicle switch-off is not an answer, D-05).

import { loadDriverRides, pastRideRows } from '@/lib/driver-cabinet/rides'
import { plateLabel } from '@/lib/driver-cabinet/format'

// Minimal structural type of the service client: the tests pass an in-memory stand-in.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ServiceClient = { from: (table: string) => any }

export interface DriverProfile {
  name: string
  phone: string | null
  email: string
  vehicleInfo: string | null
  plate: string | null
}

export interface DriverStats {
  ridesCompleted: number
  offersAcceptedPercent: number | null
}

/** Column gate: exactly what the You tab prints. */
export const PROFILE_SELECT = 'name, phone, email, default_vehicle_id, fleet_vehicles(make, model, color, plate)'

interface ProfileVehicle {
  make?: string | null
  model?: string | null
  color?: string | null
  plate?: string | null
}

/** '{Make} {Model}' plus ', {Colour}' when the vehicle has one; null when the vehicle has neither make nor model. */
function vehicleText(v: ProfileVehicle | null | undefined): string | null {
  if (!v) return null
  const name = [textOrNull(v.make), textOrNull(v.model)].filter((p): p is string => p !== null).join(' ')
  if (name === '') return null
  const colour = textOrNull(v.color)
  return colour ? `${name}, ${colour}` : name
}

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text === '' ? null : text
}

/** The session driver's own details, or null when the row is missing or unreadable. */
export async function getDriverProfile(supabase: ServiceClient, driverId: string): Promise<DriverProfile | null> {
  const { data, error } = await supabase.from('drivers').select(PROFILE_SELECT).eq('id', driverId).maybeSingle()
  if (error || !data) return null
  const row = data as {
    name?: string | null
    phone?: string | null
    email?: string | null
    default_vehicle_id?: string | null
    fleet_vehicles?: ProfileVehicle | ProfileVehicle[] | null
  }
  const vehicle = Array.isArray(row.fleet_vehicles) ? row.fleet_vehicles[0] : row.fleet_vehicles
  return {
    name: typeof row.name === 'string' ? row.name.trim() : '',
    phone: textOrNull(row.phone),
    email: typeof row.email === 'string' ? row.email.trim() : '',
    vehicleInfo: vehicleText(vehicle),
    plate: plateLabel(vehicle?.plate),
  }
}

/**
 * Rides completed (the driver's past rides whose booking is completed, newest-assignment rules of rides.ts) and the
 * offers accepted share: round(100 * accepted / (accepted + declined)), pending excluded, null when nothing was answered.
 * A failing read counts as nothing answered / no rides, never as a wrong number.
 */
export async function getDriverStats(supabase: ServiceClient, driverId: string): Promise<DriverStats> {
  const source = await loadDriverRides(supabase, driverId)
  const ridesCompleted = pastRideRows(source).filter((r) => r.bookingStatus === 'completed').length

  const { data, error } = await supabase
    .from('driver_assignments')
    .select('status')
    .eq('driver_id', driverId)
    .in('status', ['accepted', 'declined'])
    .is('released_at', null)
  let offersAcceptedPercent: number | null = null
  if (!error && Array.isArray(data)) {
    let accepted = 0
    let declined = 0
    for (const row of data as Array<{ status: string }>) {
      if (row.status === 'accepted') accepted += 1
      else if (row.status === 'declined') declined += 1
    }
    const answered = accepted + declined
    if (answered > 0) offersAcceptedPercent = Math.round((100 * accepted) / answered)
  }

  return { ridesCompleted, offersAcceptedPercent }
}
