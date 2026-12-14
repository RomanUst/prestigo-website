/**
 * Offline, synchronous "where and when is this pickup" layer for the GNet intake.
 * Resolves a pickup location's IANA timezone (coordinates -> airport code ->
 * single-zone country -> Europe/Prague) and its current wall clock. The zone is
 * used ONLY for the "pickup in the past" check; the stored/displayed time stays
 * exactly as the partner sent it (D-11, D-12, D-13). Never throws, never does I/O.
 */
import tzLookup from '@photostructure/tz-lookup'
import { AIRPORT_TZ_GROUPS, COUNTRY_TZ } from '@/lib/data/airport-timezones'
import { isAirportLocation, parseCoordinates, type GnetLocationLike } from '@/lib/gnet-location'

export const DEFAULT_PICKUP_TZ = 'Europe/Prague'

export type PickupTzSource = 'coordinates' | 'airport' | 'country' | 'default'

function isValidZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

function fromCoordinates(loc: GnetLocationLike): string | null {
  const coords = parseCoordinates(loc)
  if (!coords) return null
  try {
    const tz = tzLookup(coords.lat, coords.lng)
    if (typeof tz !== 'string' || tz === '' || tz.startsWith('Etc/')) return null
    return isValidZone(tz) ? tz : null
  } catch {
    return null
  }
}

let airportMap: Map<string, string> | null = null

function getAirportMap(): Map<string, string> {
  if (!airportMap) {
    const map = new Map<string, string>()
    for (const [zone, codes] of Object.entries(AIRPORT_TZ_GROUPS)) {
      for (const code of codes.split(' ')) if (code) map.set(code, zone)
    }
    airportMap = map
  }
  return airportMap
}

function fromAirportCode(loc: GnetLocationLike): string | null {
  const code = typeof loc.address === 'string' ? loc.address.trim().toUpperCase() : ''
  if (!/^[A-Z]{3}$/.test(code)) return null
  return getAirportMap().get(code) ?? null
}

function fromCountry(loc: GnetLocationLike): string | null {
  const cc = typeof loc.country === 'string' ? loc.country.trim().toUpperCase() : ''
  if (!/^[A-Z]{2}$/.test(cc)) return null
  return Object.prototype.hasOwnProperty.call(COUNTRY_TZ, cc) ? COUNTRY_TZ[cc] : null
}

export function resolvePickupTimezone(loc: GnetLocationLike): { tz: string; source: PickupTzSource } {
  try {
    const byCoords = fromCoordinates(loc)
    if (byCoords) return { tz: byCoords, source: 'coordinates' }
    if (isAirportLocation(loc)) {
      const byAirport = fromAirportCode(loc)
      if (byAirport) return { tz: byAirport, source: 'airport' }
    }
    const byCountry = fromCountry(loc)
    if (byCountry) return { tz: byCountry, source: 'country' }
  } catch {
    // fall through to the default zone
  }
  return { tz: DEFAULT_PICKUP_TZ, source: 'default' }
}

function formatWallClock(tz: string, now: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`
}

/** Wall clock at `tz` as 'YYYY-MM-DDTHH:MM'; an invalid zone falls back to Prague. */
export function wallClockNow(tz: string, now: Date = new Date()): string {
  try {
    return formatWallClock(tz, now)
  } catch {
    return formatWallClock(DEFAULT_PICKUP_TZ, now)
  }
}

/** True when the partner's wall-clock date+time is already behind the clock at the pickup location. */
export function isPickupInPast(date: string, time: string, tz: string, now?: Date): boolean {
  return `${date}T${time}` < wallClockNow(tz, now)
}
