import type { VehicleClass } from '@/types/booking'

/**
 * GNet vehicle type strings → Prestigo VehicleClass mapping.
 *
 * Source: Authoritative GRDD vehicle codes confirmed from GRDD Connect dashboard
 *   (Phase 47 plan 02, Task 1 — option-a, resolved 2026-05-04).
 * Used by: app/api/gnet/farmin/route.ts (Phase 49)
 *
 * Unknown codes intentionally return null (not throw) so Phase 49 can
 * reject them as business failures (HTTP 200, success: false) rather
 * than 4xx — GNet retries on non-2xx.
 *
 * Threat mitigations:
 *   T-47-06: never throws — returns null on any unknown/malformed input
 *   T-47-08: Object.freeze() prevents runtime mutation of routing decisions
 */
export const GNET_VEHICLE_MAP: Readonly<Record<string, VehicleClass>> = Object.freeze({
  SEDAN:           'business',      // Mercedes-Benz E-Class (3 pax, 2 large + 2 cabin)
  SEDAN_LUX:       'first_class',   // Mercedes-Benz S-Class (3 pax, 2 large + 2 cabin)
  VAN_MINI_LUXURY: 'business_van',  // Mercedes-Benz V-Class (6 pax, 6 luggage)
  // Nearest class for the other GNet codes a partner can send (docs.grdd.dev vehicle-types).
  // The booking's notes name the type that was asked for, so the office sees the substitution.
  SEDAN_CORP:       'business',
  SEDAN_HYBRID:     'business',
  SEDAN_ECONOMY:    'business',
  VAN_MINI:         'business_van',
  VAN_MINI_ECONOMY: 'business_van',
  VAN_CORP:         'business_van',
  SUV:              'business_van',
  SUV_LUX:          'business_van',
  SUV_CORP:         'business_van',
})

/** GNet codes that are our own classes exactly; any other mapped code is a substitution. */
export const GNET_EXACT_VEHICLE_CODES: ReadonlySet<string> = new Set(['SEDAN', 'SEDAN_LUX', 'VAN_MINI_LUXURY'])

/**
 * Maps a GNet vehicle type string to a Prestigo VehicleClass.
 * Case-insensitive. Returns null for unknown codes — never throws.
 */
export function mapGnetVehicle(gnetVehicleType: string): VehicleClass | null {
  if (!gnetVehicleType) return null
  const key = gnetVehicleType.toUpperCase()
  return GNET_VEHICLE_MAP[key] ?? null
}
