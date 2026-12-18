// @vitest-environment node
/**
 * Phase 95, plan 95-08 (D-15, T-95-24, T-95-27): the shared Google Routes client never hangs, never throws and
 * never logs an address. fetch is stubbed; no real call is made.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { googleRoutesDistanceKm, resolveWaypoint, PRG_LAT, PRG_LNG } from '@/lib/gnet-geo'

const ORIGIN = { lat: 50.1, lng: 14.26 }
const DESTINATION = { address: 'Wenceslas Square 1 Praha' }

function okResponse(body: unknown, init: { ok?: boolean; status?: number } = {}) {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => body,
    text: async () => JSON.stringify(body),
  }
}

let errorSpy: ReturnType<typeof vi.spyOn>
let logSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.stubEnv('GOOGLE_MAPS_API_KEY', 'test-key')
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  errorSpy.mockRestore()
  logSpy.mockRestore()
})

describe('googleRoutesDistanceKm', () => {
  it('resolves null within the timeout when fetch never resolves', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)))
    const started = Date.now()
    const result = await googleRoutesDistanceKm(ORIGIN, DESTINATION, { signal: AbortSignal.timeout(50) })
    expect(result).toBeNull()
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('passes the abort signal to fetch', async () => {
    const fetchMock = vi.fn(async () => okResponse({ routes: [{ distanceMeters: 1000 }] }))
    vi.stubGlobal('fetch', fetchMock)
    const signal = AbortSignal.timeout(5000)
    await googleRoutesDistanceKm(ORIGIN, DESTINATION, { signal })
    expect((fetchMock.mock.calls as unknown as [string, { signal: AbortSignal }][])[0][1].signal).toBe(signal)
  })

  it('still carries a signal when the caller passes none', async () => {
    const fetchMock = vi.fn(async () => okResponse({ routes: [{ distanceMeters: 1000 }] }))
    vi.stubGlobal('fetch', fetchMock)
    await googleRoutesDistanceKm(ORIGIN, DESTINATION)
    expect((fetchMock.mock.calls as unknown as [string, { signal: unknown }][])[0][1].signal).toBeInstanceOf(AbortSignal)
  })

  it('resolves null when fetch rejects', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('network'))))
    expect(await googleRoutesDistanceKm(ORIGIN, DESTINATION)).toBeNull()
  })

  it('resolves null on a non-OK status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => okResponse({ error: 'denied' }, { ok: false, status: 403 })))
    expect(await googleRoutesDistanceKm(ORIGIN, DESTINATION)).toBeNull()
  })

  it('resolves null when the distance is missing or zero', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => okResponse({ routes: [{}] })))
    expect(await googleRoutesDistanceKm(ORIGIN, DESTINATION)).toBeNull()
    vi.stubGlobal('fetch', vi.fn(async () => okResponse({ routes: [{ distanceMeters: 0 }] })))
    expect(await googleRoutesDistanceKm(ORIGIN, DESTINATION)).toBeNull()
    vi.stubGlobal('fetch', vi.fn(async () => okResponse({})))
    expect(await googleRoutesDistanceKm(ORIGIN, DESTINATION)).toBeNull()
  })

  it('returns kilometres for a distance in metres', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => okResponse({ routes: [{ distanceMeters: 32400 }] })))
    expect(await googleRoutesDistanceKm(ORIGIN, DESTINATION)).toBe(32.4)
  })

  it('does not call fetch without an API key', async () => {
    vi.stubEnv('GOOGLE_MAPS_API_KEY', '')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await googleRoutesDistanceKm(ORIGIN, DESTINATION)).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends the waypoint to Google but never logs an address on an error', async () => {
    const fetchMock = vi.fn(async () => okResponse({ error: DESTINATION.address }, { ok: false, status: 500 }))
    vi.stubGlobal('fetch', fetchMock)
    await googleRoutesDistanceKm(ORIGIN, DESTINATION)
    const sent = (fetchMock.mock.calls as unknown as [string, { body: string }][])[0][1].body
    expect(sent).toContain(DESTINATION.address)
    const output = [...errorSpy.mock.calls, ...logSpy.mock.calls].map((c: unknown[]) => c.join(' ')).join('\n')
    expect(output).not.toContain(DESTINATION.address)
    expect(output).not.toContain('14.26')
  })

  it('never logs an address when fetch itself fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error(`bad ${DESTINATION.address}`))))
    await googleRoutesDistanceKm(ORIGIN, DESTINATION)
    const output = errorSpy.mock.calls.map((c: unknown[]) => c.join(' ')).join('\n')
    expect(output).not.toContain(DESTINATION.address)
  })
})

describe('googleRoutesDistanceKm - intermediates (Phase 96, RECV-06)', () => {
  const STOP_A = { lat: 50.2, lng: 14.3 }
  const STOP_B = { address: 'Karlovo namesti 1 Praha' }

  function bodyOf(fetchMock: ReturnType<typeof vi.fn>): Record<string, unknown> {
    return JSON.parse((fetchMock.mock.calls as unknown as [string, { body: string }][])[0][1].body)
  }

  it('posts the stops as intermediates in the order given', async () => {
    const fetchMock = vi.fn(async () => okResponse({ routes: [{ distanceMeters: 50000 }] }))
    vi.stubGlobal('fetch', fetchMock)
    const km = await googleRoutesDistanceKm(ORIGIN, DESTINATION, { intermediates: [STOP_A, STOP_B] })
    expect(km).toBe(50)
    expect(bodyOf(fetchMock).intermediates).toEqual([
      { location: { latLng: { latitude: 50.2, longitude: 14.3 } } },
      { address: STOP_B.address },
    ])
  })

  it('keeps the order when the stops are swapped', async () => {
    const fetchMock = vi.fn(async () => okResponse({ routes: [{ distanceMeters: 1000 }] }))
    vi.stubGlobal('fetch', fetchMock)
    await googleRoutesDistanceKm(ORIGIN, DESTINATION, { intermediates: [STOP_B, STOP_A] })
    expect(bodyOf(fetchMock).intermediates).toEqual([
      { address: STOP_B.address },
      { location: { latLng: { latitude: 50.2, longitude: 14.3 } } },
    ])
  })

  it('sends no intermediates key with no options, empty options or an empty list', async () => {
    for (const opts of [undefined, {}, { intermediates: [] }]) {
      const fetchMock = vi.fn(async () => okResponse({ routes: [{ distanceMeters: 1000 }] }))
      vi.stubGlobal('fetch', fetchMock)
      await googleRoutesDistanceKm(ORIGIN, DESTINATION, opts)
      expect('intermediates' in bodyOf(fetchMock)).toBe(false)
    }
  })

  it('keeps the field mask and the null-on-failure contract with stops', async () => {
    const fetchMock = vi.fn(async () => okResponse({ error: 'x' }, { ok: false, status: 500 }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await googleRoutesDistanceKm(ORIGIN, DESTINATION, { intermediates: [STOP_A] })).toBeNull()
    const headers = (fetchMock.mock.calls as unknown as [string, { headers: Record<string, string> }][])[0][1].headers
    expect(headers['X-Goog-FieldMask']).toBe('routes.distanceMeters')
  })

  it('never logs a stop address or coordinate on an error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error(`bad ${STOP_B.address}`))))
    await googleRoutesDistanceKm(ORIGIN, DESTINATION, { intermediates: [STOP_A, STOP_B] })
    const output = [...errorSpy.mock.calls, ...logSpy.mock.calls].map((c: unknown[]) => c.join(' ')).join('\n')
    expect(output).not.toContain(STOP_B.address)
    expect(output).not.toContain('50.2')
  })
})

describe('resolveWaypoint', () => {
  it('resolves PRG airports in any casing to the PRG coordinates', () => {
    expect(resolveWaypoint({ locationType: 'AIRPORT', address: 'PRG' })).toEqual({ lat: PRG_LAT, lng: PRG_LNG })
    expect(resolveWaypoint({ locationType: 'airport' })).toEqual({ lat: PRG_LAT, lng: PRG_LNG })
    expect(resolveWaypoint({ locationType: ' Airport ', address: 'prg' })).toEqual({ lat: PRG_LAT, lng: PRG_LNG })
  })

  it('looks another airport code up by name', () => {
    expect(resolveWaypoint({ locationType: 'AIRPORT', address: 'LHR' })).toEqual({ address: 'LHR airport' })
    expect(resolveWaypoint({ locationType: 'AIRPORT', address: 'lhr' })).toEqual({ address: 'LHR airport' })
  })

  it('uses usable coordinates first', () => {
    expect(resolveWaypoint({ lat: '50.0755', lon: '14.4378', address: 'x' })).toEqual({ lat: 50.0755, lng: 14.4378 })
  })

  it('falls back to the address when coordinates are the (0,0) placeholder', () => {
    expect(resolveWaypoint({ lat: '0', lon: '0', address: 'Karlovo namesti 1' })).toEqual({ address: 'Karlovo namesti 1' })
  })

  it('returns null with no coordinates and no address', () => {
    expect(resolveWaypoint({})).toBeNull()
    expect(resolveWaypoint({ address: '   ' })).toBeNull()
  })

  // Phase 96 WR-09 (D-12): a landmark is routable only together with a city.
  it('routes a landmark with a city as "landmark, city, country"', () => {
    expect(resolveWaypoint({ landmark: 'Old Town Square', city: 'Prague', country: 'CZ' })).toEqual({
      address: 'Old Town Square, Prague, CZ',
    })
    expect(resolveWaypoint({ landmark: ' Old Town Square ', city: ' Prague ' })).toEqual({
      address: 'Old Town Square, Prague',
    })
    expect(resolveWaypoint({ landmark: 'Old Town Square', city: 'Prague', country: '  ' })).toEqual({
      address: 'Old Town Square, Prague',
    })
  })

  it('refuses a bare landmark or a landmark that is blank', () => {
    expect(resolveWaypoint({ landmark: 'Old Town Square' })).toBeNull()
    expect(resolveWaypoint({ landmark: 'Old Town Square', country: 'CZ' })).toBeNull()
    expect(resolveWaypoint({ landmark: '  ', city: 'Prague' })).toBeNull()
    expect(resolveWaypoint({ city: 'Prague' })).toBeNull()
  })

  it('keeps the order: coordinates, then airport, then address, then landmark', () => {
    const landmark = { landmark: 'Old Town Square', city: 'Prague', country: 'CZ' }
    expect(resolveWaypoint({ ...landmark, lat: '50.0755', lon: '14.4378' })).toEqual({ lat: 50.0755, lng: 14.4378 })
    expect(resolveWaypoint({ ...landmark, locationType: 'AIRPORT', address: 'LHR' })).toEqual({ address: 'LHR airport' })
    expect(resolveWaypoint({ ...landmark, address: 'Karlovo namesti 1' })).toEqual({ address: 'Karlovo namesti 1' })
  })
})
