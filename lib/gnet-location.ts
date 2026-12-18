/**
 * Pure helpers over a GNet reservation location (no server imports, no I/O).
 * Shared by the intake's timezone resolver and the airport checks so that
 * GNet's documented upper-case `AIRPORT` and lower-case fixtures behave the same.
 */

export type GnetLocationLike = {
  address?: string
  /** A named place without a street address (Phase 96, WR-09). Routable only together with a city. */
  landmark?: string
  lat?: string
  lon?: string
  locationType?: string
  country?: string
  city?: string
}

/** True when locationType is "airport" in any casing (surrounding spaces ignored). */
export function isAirportLocation(loc: GnetLocationLike): boolean {
  return typeof loc?.locationType === 'string' && loc.locationType.trim().toLowerCase() === 'airport'
}

/**
 * Parse lat/lon strings into numbers. Returns null for anything that is not a
 * usable point: non-finite values, |lat| > 90, |lng| > 180, or exactly (0,0)
 * (the "no coordinates" placeholder partners send).
 */
export function parseCoordinates(loc: GnetLocationLike): { lat: number; lng: number } | null {
  const lat = parseFloat(String(loc?.lat ?? ''))
  const lng = parseFloat(String(loc?.lon ?? ''))
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null
  if (lat === 0 && lng === 0) return null
  return { lat, lng }
}
