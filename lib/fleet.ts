import type { GnetVehicle } from '@/lib/gnet-client'

/**
 * Phase 98: the fleet rules every surface shares (the picker, the admin routes, the push engine, the cabinet and the
 * emails). Pure and client-safe: no server imports, no I/O. The rules here must agree with what migration 113 enforces
 * in the database (class NOT NULL, plate format, normalised unique plate).
 */

export const VEHICLE_CLASSES = ['business', 'first_class', 'business_van'] as const
export type VehicleClass = (typeof VEHICLE_CLASSES)[number]

/**
 * D-07: which vehicle classes may carry a booking of a given class. Only the booked class itself or an upgrade; never
 * a downgrade. A Business booking may take First Class or Business Van, the other two take their own class only.
 */
export const ALLOWED_VEHICLE_CLASSES: Record<VehicleClass, readonly VehicleClass[]> = {
  business: ['business', 'first_class', 'business_van'],
  first_class: ['first_class'],
  business_van: ['business_van'],
}

/** The columns every reader selects from fleet_vehicles. */
export const FLEET_VEHICLE_COLUMNS = 'id, make, model, color, plate, year, vehicle_class, active'

export type FleetVehicleRow = {
  id: string
  make: string
  model: string
  color: string | null
  plate: string
  year: number | null
  vehicle_class: VehicleClass
  active: boolean
}

function asVehicleClass(value: string | null | undefined): VehicleClass | null {
  return (VEHICLE_CLASSES as readonly string[]).includes(value ?? '') ? (value as VehicleClass) : null
}

/** D-07: false for a NULL or unknown class on either side, so a classless row can never carry a booking. */
export function isVehicleAllowedForBooking(
  bookingClass: string | null | undefined,
  vehicleClass: string | null | undefined,
): boolean {
  const booked = asVehicleClass(bookingClass)
  const vehicle = asVehicleClass(vehicleClass)
  if (!booked || !vehicle) return false
  return ALLOWED_VEHICLE_CLASSES[booked].includes(vehicle)
}

/** True when the vehicle is allowed and of a higher class than the booked one. */
export function isUpgrade(bookingClass: string | null | undefined, vehicleClass: string | null | undefined): boolean {
  return isVehicleAllowedForBooking(bookingClass, vehicleClass) && bookingClass !== vehicleClass
}

type Orderable = Pick<FleetVehicleRow, 'vehicle_class' | 'make' | 'model' | 'plate' | 'active'>

function byMakeModelPlate<T extends Orderable>(a: T, b: T): number {
  return (
    a.make.localeCompare(b.make, 'en') ||
    a.model.localeCompare(b.model, 'en') ||
    a.plate.localeCompare(b.plate, 'en')
  )
}

/**
 * D-07 "matching class first": the active vehicles allowed for a booking, the booked class first, then each upgrade
 * class in VEHICLE_CLASSES order. Inside a group by make, model, plate (localeCompare 'en'). Array.prototype.sort is
 * stable, so equal keys keep their input order. Empty upgrade groups are left out.
 */
export function orderVehiclesForBooking<T extends Orderable>(
  vehicles: T[],
  bookingClass: string | null | undefined,
): { sameClass: T[]; upgrades: Array<{ vehicleClass: VehicleClass; vehicles: T[] }> } {
  const booked = asVehicleClass(bookingClass)
  if (!booked) return { sameClass: [], upgrades: [] }
  const live = vehicles.filter((v) => v.active && isVehicleAllowedForBooking(booked, v.vehicle_class))
  const sameClass = live.filter((v) => v.vehicle_class === booked).sort(byMakeModelPlate)
  const upgrades: Array<{ vehicleClass: VehicleClass; vehicles: T[] }> = []
  for (const cls of VEHICLE_CLASSES) {
    if (cls === booked) continue
    const group = live.filter((v) => v.vehicle_class === cls).sort(byMakeModelPlate)
    if (group.length > 0) upgrades.push({ vehicleClass: cls, vehicles: group })
  }
  return { sameClass, upgrades }
}

/** Mirrors the database check fleet_vehicles_plate_format_check (migration 113). ASCII only. */
export const PLATE_PATTERN = /^[A-Z0-9][A-Z0-9 -]{0,15}$/

/**
 * Trim, collapse every run of ASCII whitespace to one space, upper-case. ASCII whitespace only on purpose: the
 * database normalised index uses regexp_replace(btrim(plate), '\s+', ' ') and a non-ASCII space must fail the pattern
 * rather than be silently rewritten here and rejected there.
 */
export function normalizePlate(raw: string): string {
  return String(raw ?? '')
    .replace(/[ \t\n\r\f\v]+/g, ' ')
    .replace(/^ | $/g, '')
    .toUpperCase()
}

/** True when the normalised plate matches PLATE_PATTERN. */
export function isValidPlate(raw: string): boolean {
  return PLATE_PATTERN.test(normalizePlate(raw))
}

/**
 * Free vehicle text (make, model, colour) typed in the admin. Whitespace runs collapse to one space, remaining control
 * characters (U+0000-U+001F, U+007F) are removed, the result is trimmed and cut to max characters (T-98-10).
 */
export function cleanVehicleText(raw: string, max: number): string {
  const spaced = String(raw ?? '').replace(/\s+/g, ' ')
  // eslint-disable-next-line no-control-regex
  const stripped = spaced.replace(/[\u0000-\u001F\u007F]/g, '')
  return stripped.trim().slice(0, Math.max(0, max))
}

/** Full label: `{Make} {Model}, {Colour}, {PLATE}`; a missing part is skipped together with its separator. */
export function vehicleLabel(v: Pick<FleetVehicleRow, 'make' | 'model' | 'color' | 'plate'>): string {
  const name = [v.make, v.model].map((s) => (s ?? '').trim()).filter(Boolean).join(' ')
  return [name, (v.color ?? '').trim(), (v.plate ?? '').trim()].filter(Boolean).join(', ')
}

/** Short label: `{Model} · {PLATE}`; a missing part is skipped together with its separator. */
export function vehicleShortLabel(v: Pick<FleetVehicleRow, 'model' | 'plate'>): string {
  return [(v.model ?? '').trim(), (v.plate ?? '').trim()].filter(Boolean).join(' · ')
}

// Length bounds of the typed text on the wire (T-98-10).
const WIRE_TEXT_MAX = 60

/**
 * The vehicle block of a GNet status update, built from one fleet row (STAT-05, RESEARCH R1). Only vehicleId, make,
 * model, plateNo and, when the row has them, vColor and year (a string). Never a class constant, never a fixed colour,
 * never vin, mileage or any chauffeur field. vehicleType stays the partner's own and is added by the push engine.
 */
export function fleetVehicleToGnet(
  v: Pick<FleetVehicleRow, 'id' | 'make' | 'model' | 'color' | 'plate' | 'year'>,
): GnetVehicle {
  const out: GnetVehicle = {
    vehicleId: v.id,
    make: cleanVehicleText(v.make, WIRE_TEXT_MAX),
    model: cleanVehicleText(v.model, WIRE_TEXT_MAX),
    plateNo: normalizePlate(v.plate),
  }
  const color = v.color == null ? '' : cleanVehicleText(v.color, WIRE_TEXT_MAX)
  if (color) out.vColor = color
  if (v.year != null && Number.isFinite(v.year)) out.year = String(v.year)
  return out
}

type AssignmentLike = {
  id: string
  driver_id: string
  status: string | null
  created_at: string
  released_at?: string | null
}

/** The tie rule of newestAssignmentByBooking: created_at instant, then the raw string, then id. */
function isNewerAssignment(a: AssignmentLike, b: AssignmentLike): boolean {
  const stamp = (r: AssignmentLike) => {
    const raw = String(r.created_at ?? '')
    const parsed = Date.parse(raw)
    return { ms: Number.isFinite(parsed) ? parsed : 0, raw }
  }
  const sa = stamp(a)
  const sb = stamp(b)
  return sa.ms !== sb.ms ? sa.ms > sb.ms : sa.raw !== sb.raw ? sa.raw > sb.raw : a.id > b.id
}

/**
 * RESEARCH R11: the booking's current assignment. The newest row (created_at instant, then the raw string, then id,
 * the tie rule of newestAssignmentByBooking) whose driver is the booking's driver and that is neither declined nor
 * released. A booking without a driver has no current assignment.
 */
export function pickCurrentAssignment<T extends AssignmentLike>(
  rows: T[] | null | undefined,
  bookingDriverId: string | null | undefined,
): T | null {
  if (!bookingDriverId || !Array.isArray(rows)) return null
  let best: T | null = null
  for (const row of rows) {
    if (row.driver_id !== bookingDriverId) continue
    if (row.status === 'declined' || row.released_at) continue
    if (best === null || isNewerAssignment(row, best)) best = row
  }
  return best
}

/**
 * The trip's current assignment for a reader that cannot rely on bookings.driver_id (98-21, WR-02 / WR-04).
 * With a booking driver this is pickCurrentAssignment, unchanged. Without one (a pending or unpaid booking assigned
 * through the assign route keeps driver_id empty) it is the newest row of the whole booking, and only when that row is
 * itself live (not declined, not released).
 *
 * The newest row must itself be live, not "the newest live row": fleet_deactivate_vehicle (migration 113) releases only
 * the newest live row, so after a switch-off an older live row of an earlier driver still exists and would come back
 * as current (D-05).
 */
export function pickTripAssignment<T extends AssignmentLike>(
  rows: T[] | null | undefined,
  bookingDriverId: string | null | undefined,
): T | null {
  if (bookingDriverId) return pickCurrentAssignment(rows, bookingDriverId)
  if (!Array.isArray(rows)) return null
  let newest: T | null = null
  for (const row of rows) {
    if (newest === null || isNewerAssignment(row, newest)) newest = row
  }
  if (!newest || newest.status === 'declined' || newest.released_at) return null
  return newest
}
