// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  PHONE_LEAD_MS,
  isPhoneWindowOpen,
  phoneUnlockLabel,
  phoneHintText,
  NO_PHONE_TEXT,
  LOAD_FAILED_TEXT,
  NAME_NOT_GIVEN,
  PHONE_NOT_GIVEN,
  EMAIL_NOT_GIVEN,
} from '@/lib/reservation-display'

const MIN = 60 * 1000

describe('isPhoneWindowOpen (D-05 gate)', () => {
  const pickup = Date.parse('2099-05-10T12:00:00Z')

  it('PHONE_LEAD_MS is one hour', () => {
    expect(PHONE_LEAD_MS).toBe(3_600_000)
  })

  it('is closed at pickup - 61 min', () => {
    expect(isPhoneWindowOpen(pickup, pickup - 61 * MIN)).toBe(false)
  })

  it('is open at exactly pickup - 60 min', () => {
    expect(isPhoneWindowOpen(pickup, pickup - 60 * MIN)).toBe(true)
  })

  it('is open at pickup - 59 min', () => {
    expect(isPhoneWindowOpen(pickup, pickup - 59 * MIN)).toBe(true)
  })

  it('stays open after pickup', () => {
    expect(isPhoneWindowOpen(pickup, pickup + 30 * MIN)).toBe(true)
  })

  it('fails closed on a null pickup', () => {
    expect(isPhoneWindowOpen(null, Date.parse('2099-05-10T12:00:00Z'))).toBe(false)
    expect(isPhoneWindowOpen(null, 0)).toBe(false)
    expect(isPhoneWindowOpen(null, Number.MAX_SAFE_INTEGER)).toBe(false)
  })

  it('fails closed on a non-finite pickup or now', () => {
    expect(isPhoneWindowOpen(Number.NaN, pickup)).toBe(false)
    expect(isPhoneWindowOpen(pickup, Number.NaN)).toBe(false)
  })
})

describe('phoneUnlockLabel', () => {
  it('is the Prague wall clock of pickup - 60 min (summer, UTC+2)', () => {
    // 14:30 Prague (CEST) = 12:30Z
    const pickup = Date.parse('2099-06-10T12:30:00Z')
    expect(phoneUnlockLabel(pickup)).toBe('13:30')
  })

  it('follows the wall clock across the October DST change', () => {
    // Prague falls back on 2099-10-25 at 03:00 CEST -> 02:00 CET.
    // Pickup 02:30 CET (01:30Z): pickup - 60 min = 00:30Z = 02:30 CEST (still summer time).
    const pickup = Date.parse('2099-10-25T01:30:00Z')
    expect(phoneUnlockLabel(pickup)).toBe('02:30')
    // Pickup 08:00 CET (07:00Z) the same day: minus 60 min = 07:00 CET.
    expect(phoneUnlockLabel(Date.parse('2099-10-25T07:00:00Z'))).toBe('07:00')
  })

  it('is null for a null pickup', () => {
    expect(phoneUnlockLabel(null)).toBeNull()
  })
})

describe('copy constants', () => {
  it('phoneHintText', () => {
    expect(phoneHintText('13:30')).toBe('Phone appears at 13:30, one hour before pickup.')
  })

  it('fixed strings match the UI-SPEC', () => {
    expect(NO_PHONE_TEXT).toBe('No phone number was given. Contact the office.')
    expect(LOAD_FAILED_TEXT).toBe('Passenger details could not be loaded. Contact the office.')
    expect(NAME_NOT_GIVEN).toBe('Name not given')
    expect(PHONE_NOT_GIVEN).toBe('Phone not given')
    expect(EMAIL_NOT_GIVEN).toBe('Email not given')
  })
})
