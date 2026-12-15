// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { AIRPORT_TZ_GROUPS, COUNTRY_TZ } from '@/lib/data/airport-timezones'
import { isAirportLocation, parseCoordinates } from '@/lib/gnet-location'
import {
  resolvePickupTimezone,
  wallClockNow,
  isPickupInPast,
  DEFAULT_PICKUP_TZ,
} from '@/lib/gnet-pickup-timezone'

const NOON_UTC = new Date('2026-12-14T12:00:00Z')

describe('isAirportLocation', () => {
  it.each([
    [{ locationType: 'AIRPORT' }, true],
    [{ locationType: 'airport' }, true],
    [{ locationType: ' Airport ' }, true],
    [{ locationType: 'ADDRESS' }, false],
    [{}, false],
  ])('%j -> %s', (loc, expected) => {
    expect(isAirportLocation(loc)).toBe(expected)
  })
})

describe('parseCoordinates', () => {
  it('parses valid strings', () => {
    expect(parseCoordinates({ lat: '51.47', lon: '-0.4543' })).toEqual({ lat: 51.47, lng: -0.4543 })
  })
  it.each([
    [{ lat: '0', lon: '0' }],
    [{ lat: '999', lon: '0' }],
    [{ lat: '0', lon: '181' }],
    [{ lat: 'abc', lon: '10' }],
    [{ lat: '10' }],
    [{}],
  ])('%j -> null', (loc) => {
    expect(parseCoordinates(loc)).toBeNull()
  })
})

describe('resolvePickupTimezone - coordinates tier', () => {
  it('London from coordinates', () => {
    expect(resolvePickupTimezone({ lat: '51.47', lon: '-0.4543' })).toEqual({
      tz: 'Europe/London',
      source: 'coordinates',
    })
  })

  it.each([
    ['JFK', '40.6413', '-73.7781', 'America/New_York'],
    ['DXB', '25.2532', '55.3657', 'Asia/Dubai'],
    ['Dresden', '51.05', '13.74', 'Europe/Berlin'],
    ['PRG', '50.1008', '14.26', 'Europe/Prague'],
  ])('%s', (_n, lat, lon, tz) => {
    expect(resolvePickupTimezone({ lat, lon })).toEqual({ tz, source: 'coordinates' })
  })

  it.each([
    [{ lat: '0', lon: '0' }],
    [{ lat: '999', lon: '0' }],
    [{ lat: 'abc', lon: 'def' }],
    [{}],
  ])('%j falls to default without throwing', (loc) => {
    expect(resolvePickupTimezone(loc)).toEqual({ tz: 'Europe/Prague', source: 'default' })
  })
})

describe('wallClockNow', () => {
  it.each([
    ['Europe/Prague', '2026-12-14T13:00'],
    ['Europe/London', '2026-12-14T12:00'],
    ['America/Los_Angeles', '2026-12-14T04:00'],
    ['Asia/Tokyo', '2026-12-14T21:00'],
    ['Pacific/Auckland', '2026-12-15T01:00'],
  ])('%s', (tz, expected) => {
    expect(wallClockNow(tz, NOON_UTC)).toBe(expected)
  })

  it('falls back to the Prague wall clock on an invalid zone', () => {
    expect(wallClockNow('Not/AZone', NOON_UTC)).toBe('2026-12-14T13:00')
  })

  it('exposes the default zone', () => {
    expect(DEFAULT_PICKUP_TZ).toBe('Europe/Prague')
  })
})

describe('isPickupInPast', () => {
  it('same pickup is ahead in London but past in Prague', () => {
    expect(isPickupInPast('2026-12-14', '12:30', 'Europe/London', NOON_UTC)).toBe(false)
    expect(isPickupInPast('2026-12-14', '12:30', 'Europe/Prague', NOON_UTC)).toBe(true)
  })

  it('does not throw on the spring-forward day', () => {
    const now = new Date('2026-03-29T00:45:00Z')
    expect(typeof isPickupInPast('2026-03-29', '02:30', 'Europe/Prague', now)).toBe('boolean')
  })
})

describe('resolvePickupTimezone - airport tier', () => {
  it.each([
    ['LHR', 'Europe/London'],
    ['lhr', 'Europe/London'],
    ['JFK', 'America/New_York'],
    ['PRG', 'Europe/Prague'],
  ])('airport %s', (address, tz) => {
    expect(resolvePickupTimezone({ locationType: 'AIRPORT', address })).toEqual({ tz, source: 'airport' })
  })

  it('unknown code falls through to the country tier, else default', () => {
    expect(resolvePickupTimezone({ locationType: 'airport', address: 'QQQ' })).toEqual({
      tz: 'Europe/Prague',
      source: 'default',
    })
    expect(resolvePickupTimezone({ locationType: 'airport', address: 'QQQ', country: 'DE' })).toEqual({
      tz: 'Europe/Berlin',
      source: 'country',
    })
  })

  it('an address that is not three letters skips the airport tier', () => {
    expect(resolvePickupTimezone({ locationType: 'AIRPORT', address: 'Heathrow Terminal 5' })).toEqual({
      tz: 'Europe/Prague',
      source: 'default',
    })
  })

  it('a non-airport location ignores a three-letter address', () => {
    expect(resolvePickupTimezone({ locationType: 'ADDRESS', address: 'LHR' }).source).toBe('default')
  })

  it('coordinates win over the airport code', () => {
    expect(
      resolvePickupTimezone({ locationType: 'AIRPORT', address: 'LHR', lat: '40.6413', lon: '-73.7781' }),
    ).toEqual({ tz: 'America/New_York', source: 'coordinates' })
  })
})

describe('resolvePickupTimezone - country tier', () => {
  it.each([
    ['DE', 'Europe/Berlin', 'country'],
    ['de', 'Europe/Berlin', 'country'],
    ['US', 'Europe/Prague', 'default'],
    ['Czech Republic', 'Europe/Prague', 'default'],
  ])('country %s', (country, tz, source) => {
    expect(resolvePickupTimezone({ country })).toEqual({ tz, source })
  })
})

describe('generated table', () => {
  it('contains only zones Intl accepts', () => {
    const zones = [...Object.keys(AIRPORT_TZ_GROUPS), ...Object.values(COUNTRY_TZ)]
    expect(zones.length).toBeGreaterThan(100)
    for (const timeZone of zones) {
      expect(() => new Intl.DateTimeFormat('en', { timeZone })).not.toThrow()
    }
  })

  it('has only three-letter upper-case codes and two-letter countries', () => {
    for (const codes of Object.values(AIRPORT_TZ_GROUPS)) {
      for (const code of codes.split(' ')) expect(code).toMatch(/^[A-Z]{3}$/)
    }
    for (const cc of Object.keys(COUNTRY_TZ)) expect(cc).toMatch(/^[A-Z]{2}$/)
  })
})
