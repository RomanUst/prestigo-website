import { readEnv } from '@/lib/env'
import { isAirportLocation, parseCoordinates, type GnetLocationLike } from '@/lib/gnet-location'

/**
 * Google Routes distance for a GNet reservation (Phase 95, plan 95-08). Moved out of the Farm In route so the
 * background price job and the QUOTE path share one bounded client. Nothing here ever throws or hangs: every
 * failure resolves to null, and logs carry status codes only (never an address, body or coordinate).
 */

// Prague Vaclav Havel Airport (PRG): used when pickup or drop-off is an airport without usable coordinates
// (typical for IATA-only entries).
export const PRG_LAT = 50.1008
export const PRG_LNG = 14.26

export type Waypoint = { lat: number; lng: number } | { address: string }

/** Default bound for one Google Routes call when the caller passes no signal. */
const DEFAULT_TIMEOUT_MS = 8000

/**
 * Where a location is, for the distance lookup: its coordinates when the payload has usable ones, otherwise
 * its address (GNet does not require lat/lon), which Google resolves itself.
 *
 * Last resort (Phase 96, WR-09, D-12): a landmark together with a city becomes "landmark, city, country", so a
 * stop (or a pickup or drop-off) the partner described only by name is still routed, consistent with the stored
 * address (address, else landmark). A landmark is used only with a city so Google gets a place it can resolve
 * with some confidence; a bare landmark is refused and the price fails closed, never a guessed price.
 * null when nothing usable exists.
 */
export function resolveWaypoint(loc: GnetLocationLike): Waypoint | null {
  const coords = parseCoordinates(loc)
  if (coords) return coords
  const address = (loc?.address ?? '').trim()
  if (isAirportLocation(loc)) {
    // Airports arrive as an IATA code. PRG (or nothing) is our own airport; any other code is looked up by name.
    if (!address || address.toUpperCase() === 'PRG') return { lat: PRG_LAT, lng: PRG_LNG }
    return { address: /^[A-Za-z]{3}$/.test(address) ? `${address.toUpperCase()} airport` : address }
  }
  if (address) return { address }
  const landmark = (loc?.landmark ?? '').trim()
  const city = (loc?.city ?? '').trim()
  if (landmark && city) {
    const country = (loc?.country ?? '').trim()
    return { address: [landmark, city, country].filter(Boolean).join(', ') }
  }
  return null
}

export function toRoutesWaypoint(w: Waypoint): Record<string, unknown> {
  return 'address' in w
    ? { address: w.address }
    : { location: { latLng: { latitude: w.lat, longitude: w.lng } } }
}

/** Rejects as soon as the signal aborts, so a fetch stub or socket that ignores the signal still cannot hang us. */
function abortion(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    const fail = () => reject(new Error('aborted'))
    if (signal.aborted) fail()
    else signal.addEventListener('abort', fail, { once: true })
  })
}

/**
 * Driving distance in km, or null on a timeout, a network error, a non-OK status or a missing distance.
 * Always bounded by `opts.signal` (8 s when the caller passes none).
 *
 * `opts.intermediates` are the stops between origin and destination, routed in the order given (Phase 96,
 * RECV-06). The key is left out of the request entirely when the list is empty, so a trip without stops sends
 * exactly the request it always did. Route.distanceMeters covers all legs, so the returned distance is the total.
 */
export async function googleRoutesDistanceKm(
  origin: Waypoint,
  destination: Waypoint,
  opts: { signal?: AbortSignal; intermediates?: Waypoint[] } = {},
): Promise<number | null> {
  const apiKey = readEnv('GOOGLE_MAPS_API_KEY')
  if (!apiKey) {
    console.error('[gnet-geo] code=no_api_key')
    return null
  }
  const signal = opts.signal ?? AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
  const intermediates = opts.intermediates ?? []
  try {
    const work = (async (): Promise<number | null> => {
      const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': 'routes.distanceMeters',
          Referer: 'https://rideprestigo.com',
        },
        body: JSON.stringify({
          origin: toRoutesWaypoint(origin),
          destination: toRoutesWaypoint(destination),
          ...(intermediates.length > 0 ? { intermediates: intermediates.map(toRoutesWaypoint) } : {}),
          travelMode: 'DRIVE',
        }),
        signal,
      })
      if (!res.ok) {
        console.error(`[gnet-geo] code=routes_http status=${res.status}`)
        return null
      }
      const data = await res.json()
      const meters = data?.routes?.[0]?.distanceMeters
      if (typeof meters !== 'number' || !Number.isFinite(meters) || meters <= 0) {
        console.error('[gnet-geo] code=no_distance')
        return null
      }
      return meters / 1000
    })()
    // If the abort wins the race, the losing fetch rejects later; swallow it so it is never unhandled.
    work.catch(() => undefined)
    return await Promise.race([work, abortion(signal)])
  } catch {
    console.error('[gnet-geo] code=routes_failed')
    return null
  }
}
