import { describe, it, expect } from 'vitest'
import { formatWallClockHm, getPragueTodayISO, pickupInstantMs, shiftIsoDate, wallClockInstantMs } from '@/lib/prague-date'

describe('getPragueTodayISO', () => {
  it('resolves a UTC-day boundary correctly in summer (CEST, UTC+2)', () => {
    // 23:30 UTC on Aug 28 is already 01:30 on Aug 29 in Prague during CEST.
    expect(getPragueTodayISO(new Date('2026-08-28T23:30:00Z'))).toBe('2026-08-29')
  })

  it('resolves a UTC-day boundary correctly in winter (CET, UTC+1)', () => {
    // 22:00 UTC on Jan 15 is still 23:00 on Jan 15 in Prague during CET.
    expect(getPragueTodayISO(new Date('2026-01-15T22:00:00Z'))).toBe('2026-01-15')
  })

  it('defaults to the current time and returns a YYYY-MM-DD string when called with no argument', () => {
    const result = getPragueTodayISO()
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('shiftIsoDate', () => {
  it('shifts back one whole day', () => {
    expect(shiftIsoDate('2026-08-29', -1)).toBe('2026-08-28')
  })

  it('shifts back across a month boundary', () => {
    expect(shiftIsoDate('2026-03-01', -7)).toBe('2026-02-22')
  })
})

describe('wallClockInstantMs (WR-01, D-05)', () => {
  it('reads a wall clock in the given zone', () => {
    expect(wallClockInstantMs('2027-01-15', '10:00', 'Europe/London')).toBe(Date.UTC(2027, 0, 15, 10, 0))
    expect(wallClockInstantMs('2027-01-15', '10:00', 'Europe/Istanbul')).toBe(Date.UTC(2027, 0, 15, 7, 0))
    expect(wallClockInstantMs('2027-01-15', '10:00', 'America/New_York')).toBe(Date.UTC(2027, 0, 15, 15, 0))
  })

  it('follows daylight saving of the zone', () => {
    // London is on BST (UTC+1) in July.
    expect(wallClockInstantMs('2027-07-15', '10:00', 'Europe/London')).toBe(Date.UTC(2027, 6, 15, 9, 0))
  })

  it('equals pickupInstantMs for Europe/Prague', () => {
    for (const [date, time] of [['2027-01-15', '10:00'], ['2027-07-15', '23:30'], ['2027-03-10', '11:00']]) {
      expect(wallClockInstantMs(date, time, 'Europe/Prague')).toBe(
        pickupInstantMs({ pickup_utc: null, pickup_date: date, pickup_time: time }),
      )
    }
  })

  it('returns null for an invalid zone, a bad date or an impossible date, and never throws', () => {
    expect(wallClockInstantMs('2027-01-15', '10:00', 'Mars/Base')).toBeNull()
    expect(wallClockInstantMs('2027-01-15', '10:00', '')).toBeNull()
    expect(wallClockInstantMs('nope', '10:00', 'Europe/London')).toBeNull()
    expect(wallClockInstantMs('2027-01-15', '??', 'Europe/London')).toBeNull()
    expect(wallClockInstantMs('2027-02-31', '10:00', 'Europe/London')).toBeNull()
    expect(wallClockInstantMs('2027-01-15', '25:00', 'Europe/London')).toBeNull()
  })
})

describe('formatWallClockHm (WR-01, D-05)', () => {
  it('formats HH:MM in the zone', () => {
    expect(formatWallClockHm(Date.UTC(2027, 0, 15, 9, 0), 'Europe/London')).toBe('09:00')
    expect(formatWallClockHm(Date.UTC(2027, 0, 15, 6, 0), 'Europe/Istanbul')).toBe('09:00')
    expect(formatWallClockHm(Date.UTC(2027, 0, 15, 23, 5), 'Europe/London')).toBe('23:05')
    expect(formatWallClockHm(Date.UTC(2027, 0, 15, 0, 0), 'Europe/London')).toBe('00:00')
  })

  it('returns null for an invalid zone or a non-finite instant', () => {
    expect(formatWallClockHm(Date.UTC(2027, 0, 15, 9, 0), 'Mars/Base')).toBeNull()
    expect(formatWallClockHm(Number.NaN, 'Europe/London')).toBeNull()
    expect(formatWallClockHm(Number.POSITIVE_INFINITY, 'Europe/London')).toBeNull()
  })
})
