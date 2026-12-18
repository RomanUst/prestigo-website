// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  PHONE_LEAD_MS,
  PHONE_TRAIL_MS,
  effectivePassengerCount,
  isPhoneWindowOpen,
  phoneUnlockLabel,
  phoneHintText,
  NO_PHONE_TEXT,
  LOAD_FAILED_TEXT,
  NAME_NOT_GIVEN,
  PHONE_NOT_GIVEN,
  EMAIL_NOT_GIVEN,
  clientNameDisplay,
  clientPhoneDisplay,
  clientEmailDisplay,
  passengerDisplayName,
  leadPassengerLabel,
  passengerCountLabel,
  countMismatchLabel,
  OVER_CAPACITY_LABEL,
  isOverCapacity,
  overCapacityHelper,
  formatBookedDuration,
  pricedAsHelper,
  airportLine,
  noteCaption,
  NOTE_DISPLAY_ORDER,
  sortNotesForDisplay,
  DISPLAY_NOTE_SCOPES,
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

describe('isPhoneWindowOpen end of the window (WR-02, D-05)', () => {
  const pickup = Date.parse('2099-05-10T12:00:00Z')
  const HOUR = 60 * MIN

  it('PHONE_TRAIL_MS is 12 hours', () => {
    expect(PHONE_TRAIL_MS).toBe(12 * HOUR)
  })

  it('a transfer (no booked minutes) is open until pickup + 12 h and closed one minute later', () => {
    expect(isPhoneWindowOpen(pickup, pickup + 12 * HOUR)).toBe(true)
    expect(isPhoneWindowOpen(pickup, pickup + 12 * HOUR + MIN)).toBe(false)
  })

  it('an hourly hire adds its booked minutes to the end', () => {
    expect(isPhoneWindowOpen(pickup, pickup + 14 * HOUR + 59 * MIN, 180)).toBe(true)
    expect(isPhoneWindowOpen(pickup, pickup + 15 * HOUR, 180)).toBe(true)
    expect(isPhoneWindowOpen(pickup, pickup + 15 * HOUR + MIN, 180)).toBe(false)
  })

  it('a negative or non-finite booked duration counts as 0', () => {
    expect(isPhoneWindowOpen(pickup, pickup + 12 * HOUR + MIN, -60)).toBe(false)
    expect(isPhoneWindowOpen(pickup, pickup + 12 * HOUR + MIN, Number.NaN)).toBe(false)
    expect(isPhoneWindowOpen(pickup, pickup + 12 * HOUR, Number.NaN)).toBe(true)
  })

  it('the start of the window is unchanged', () => {
    expect(isPhoneWindowOpen(pickup, pickup - 61 * MIN, 180)).toBe(false)
    expect(isPhoneWindowOpen(pickup, pickup - 60 * MIN, 180)).toBe(true)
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

describe('storage placeholders read honestly (D-04, RECV-04)', () => {
  it('GNet/Partner on a gnet booking read Name not given', () => {
    expect(clientNameDisplay({ firstName: 'GNet', lastName: 'Partner', bookingSource: 'gnet' })).toEqual({
      text: 'Name not given',
      missing: true,
    })
  })

  it('a real first name beside the Partner placeholder keeps only the real part', () => {
    expect(clientNameDisplay({ firstName: 'Anna', lastName: 'Partner', bookingSource: 'gnet' })).toEqual({
      text: 'Anna',
      missing: false,
    })
    expect(clientNameDisplay({ firstName: 'GNet', lastName: 'Novak', bookingSource: 'gnet' }).text).toBe('Novak')
  })

  it('a site booking shows its values unchanged', () => {
    expect(clientNameDisplay({ firstName: 'GNet', lastName: 'Partner', bookingSource: 'website' })).toEqual({
      text: 'GNet Partner',
      missing: false,
    })
  })

  it('empty names are missing on every booking', () => {
    expect(clientNameDisplay({ firstName: '', lastName: '  ', bookingSource: 'website' }).missing).toBe(true)
    expect(clientNameDisplay({ firstName: null, lastName: undefined, bookingSource: null }).text).toBe(NAME_NOT_GIVEN)
  })

  it('phone unknown or empty reads Phone not given on gnet', () => {
    expect(clientPhoneDisplay({ phone: 'unknown', bookingSource: 'gnet' })).toEqual({
      text: 'Phone not given',
      missing: true,
    })
    expect(clientPhoneDisplay({ phone: '', bookingSource: 'gnet' }).missing).toBe(true)
    expect(clientPhoneDisplay({ phone: '+420725986855', bookingSource: 'gnet' })).toEqual({
      text: '+420725986855',
      missing: false,
    })
    expect(clientPhoneDisplay({ phone: '', bookingSource: 'website' }).text).toBe(PHONE_NOT_GIVEN)
  })

  it('an @gnet.local address reads Email not given', () => {
    expect(clientEmailDisplay({ email: 'noreply@gnet.local', bookingSource: 'gnet' })).toEqual({
      text: 'Email not given',
      missing: true,
    })
    expect(clientEmailDisplay({ email: 'a@example.com', bookingSource: 'gnet' }).text).toBe('a@example.com')
    expect(clientEmailDisplay({ email: '', bookingSource: 'website' }).text).toBe(EMAIL_NOT_GIVEN)
  })

  it('passengerDisplayName joins non-empty parts or gives null', () => {
    expect(passengerDisplayName({ firstName: 'Anna', middleName: ' ', lastName: 'Novak' })).toBe('Anna Novak')
    expect(passengerDisplayName({ firstName: 'Anna', middleName: 'Maria', lastName: 'Novak' })).toBe('Anna Maria Novak')
    expect(passengerDisplayName({ firstName: null, middleName: null, lastName: '' })).toBeNull()
  })
})

describe('lead passenger and counts', () => {
  it('shows +N where N = max(rows, count) - 1', () => {
    expect(leadPassengerLabel({ passengers: [{ name: 'Anna Novak' }, { name: null }], passengerCount: 5 })).toBe(
      'Anna Novak +4',
    )
    expect(leadPassengerLabel({ passengers: [{ name: 'Anna Novak' }], passengerCount: 1 })).toBe('Anna Novak')
    expect(
      leadPassengerLabel({ passengers: [{ name: 'A' }, { name: 'B' }, { name: 'C' }], passengerCount: 2 }),
    ).toBe('A +2')
  })

  it('falls back to Name not given, or to the fallback name', () => {
    expect(leadPassengerLabel({ passengers: [], passengerCount: 1, fallbackName: null })).toBe('Name not given')
    expect(leadPassengerLabel({ passengers: [], passengerCount: 1, fallbackName: 'Jan' })).toBe('Jan')
    expect(leadPassengerLabel({ passengers: [{ name: null }], passengerCount: 2 })).toBe('Name not given +1')
  })

  it('passengerCountLabel and countMismatchLabel', () => {
    expect(passengerCountLabel(1)).toBe('1 passenger')
    expect(passengerCountLabel(3)).toBe('3 passengers')
    expect(countMismatchLabel(5, 3)).toBe('5 passengers, 3 named.')
    expect(countMismatchLabel(3, 3)).toBeNull()
  })
})

describe('effectivePassengerCount (WR-05, D-03)', () => {
  it('is the larger of the stated count and the listed rows', () => {
    expect(effectivePassengerCount(1, 5)).toBe(5)
    expect(effectivePassengerCount(3, 2)).toBe(3)
    expect(effectivePassengerCount(2, 2)).toBe(2)
  })

  it('is 0 when neither is usable', () => {
    expect(effectivePassengerCount(null, 0)).toBe(0)
    expect(effectivePassengerCount(undefined, 0)).toBe(0)
    expect(effectivePassengerCount(Number.NaN, Number.NaN)).toBe(0)
    expect(effectivePassengerCount(0, 0)).toBe(0)
    expect(effectivePassengerCount(-2, -1)).toBe(0)
  })

  it('ignores an unusable stated count when rows exist, and the reverse', () => {
    expect(effectivePassengerCount(null, 4)).toBe(4)
    expect(effectivePassengerCount(Number.NaN, 4)).toBe(4)
    expect(effectivePassengerCount(3, Number.NaN)).toBe(3)
  })
})

describe('over seat limit (D-03)', () => {
  it('business: 4 passengers is over, 3 is not', () => {
    expect(isOverCapacity({ bookingSource: 'gnet', vehicleClass: 'business', passengerCount: 4 })).toBe(true)
    expect(isOverCapacity({ bookingSource: 'gnet', vehicleClass: 'business', passengerCount: 3 })).toBe(false)
  })

  it('first_class seats 3', () => {
    expect(isOverCapacity({ bookingSource: 'gnet', vehicleClass: 'first_class', passengerCount: 4 })).toBe(true)
  })

  it('business_van: 7 is over, 6 is not', () => {
    expect(isOverCapacity({ bookingSource: 'gnet', vehicleClass: 'business_van', passengerCount: 6 })).toBe(false)
    expect(isOverCapacity({ bookingSource: 'gnet', vehicleClass: 'business_van', passengerCount: 7 })).toBe(true)
  })

  it('site bookings and unknown classes are never over', () => {
    expect(isOverCapacity({ bookingSource: 'website', vehicleClass: 'business', passengerCount: 9 })).toBe(false)
    expect(isOverCapacity({ bookingSource: 'gnet', vehicleClass: 'minibus', passengerCount: 9 })).toBe(false)
    expect(isOverCapacity({ bookingSource: 'gnet', vehicleClass: null, passengerCount: 9 })).toBe(false)
  })

  it('the chip label and the helper sentence', () => {
    expect(OVER_CAPACITY_LABEL).toBe('Over seat limit')
    expect(overCapacityHelper(4, 'business')).toBe(
      'More passengers than seats: 4 passengers, Business seats 3. The reservation is accepted. Change the class or decline it by hand.',
    )
    expect(overCapacityHelper(8, 'business_van')).toContain('Business Van seats 6')
  })
})

describe('booked duration (D-14, RECV-07)', () => {
  it('formats exactly the stored minutes', () => {
    expect(formatBookedDuration(45)).toBe('45 min')
    expect(formatBookedDuration(60)).toBe('1 h')
    expect(formatBookedDuration(120)).toBe('2 h')
    expect(formatBookedDuration(150)).toBe('2 h 30 min')
    expect(formatBookedDuration(0)).toBeNull()
    expect(formatBookedDuration(-5)).toBeNull()
    expect(formatBookedDuration(null)).toBeNull()
    expect(formatBookedDuration(undefined)).toBeNull()
  })

  it('pricedAsHelper shows only for a non-whole-hour booking', () => {
    expect(pricedAsHelper({ bookedMinutes: 150, hours: 3 })).toBe('Priced as 3 h.')
    expect(pricedAsHelper({ bookedMinutes: 180, hours: 3 })).toBeNull()
    expect(pricedAsHelper({ bookedMinutes: null, hours: 3 })).toBeNull()
  })
})

describe('airportLine (D-15)', () => {
  it('joins code, airline and flight', () => {
    expect(airportLine({ airportIata: 'PRG', airlineCode: 'LH', flightNumber: '1234' })).toBe('PRG \u00b7 LH 1234')
  })

  it("reads airline '00' as FBO", () => {
    expect(airportLine({ airportIata: 'PRG', airlineCode: '00', flightNumber: '1234' })).toBe('PRG \u00b7 FBO 1234')
  })

  it('skips missing pieces with their separator', () => {
    expect(airportLine({ airportIata: 'PRG', airlineCode: null, flightNumber: '1234' })).toBe('PRG \u00b7 1234')
    expect(airportLine({ airportIata: 'PRG', airlineCode: 'LH', flightNumber: null })).toBe('PRG \u00b7 LH')
    expect(airportLine({ airportIata: 'PRG', airlineCode: null, flightNumber: null })).toBe('PRG')
    expect(airportLine({ airportIata: null, airlineCode: 'LH', flightNumber: '1234' })).toBe('LH 1234')
    expect(airportLine({ airportIata: null, airlineCode: null, flightNumber: null })).toBeNull()
  })
})

describe('note captions and order (NOTE-01)', () => {
  it('captions', () => {
    expect(noteCaption('trip', null, 'office')).toBe('Trip note')
    expect(noteCaption('pickup', null, 'driver')).toBe('Pickup note')
    expect(noteCaption('dropoff', null, 'office')).toBe('Drop-off note')
    expect(noteCaption('stop', 2, 'office')).toBe('Stop 2 note')
    expect(noteCaption('driver', null, 'driver')).toBe('Driver note')
    expect(noteCaption('affiliate', null, 'office')).toBe('Affiliate note')
    expect(noteCaption('name_sign', null, 'driver')).toBe('Name sign')
  })

  it('an unrecognised note names its context to the office but not to the driver', () => {
    expect(noteCaption('other', null, 'office', 'DISPATCH')).toBe('Other note (DISPATCH)')
    expect(noteCaption('other', null, 'office', null)).toBe('Other note (no context)')
    expect(noteCaption('other', null, 'office', '  ')).toBe('Other note (no context)')
    expect(noteCaption('other', null, 'driver', 'DISPATCH')).toBe('Other note')
  })

  it('NOTE_DISPLAY_ORDER and DISPLAY_NOTE_SCOPES', () => {
    expect([...NOTE_DISPLAY_ORDER]).toEqual(['trip', 'pickup', 'dropoff', 'stop', 'driver', 'other', 'affiliate'])
    expect([...DISPLAY_NOTE_SCOPES]).toEqual([
      'trip',
      'pickup',
      'dropoff',
      'stop',
      'name_sign',
      'driver',
      'affiliate',
      'other',
    ])
  })

  it('sortNotesForDisplay orders regardless of input order, stops by position', () => {
    const input = [
      { scope: 'affiliate', stop_position: null, id: 'af' },
      { scope: 'other', stop_position: null, id: 'ot' },
      { scope: 'stop', stop_position: 2, id: 's2' },
      { scope: 'driver', stop_position: null, id: 'dr' },
      { scope: 'dropoff', stop_position: null, id: 'do' },
      { scope: 'stop', stop_position: 1, id: 's1' },
      { scope: 'trip', stop_position: null, id: 'tr' },
      { scope: 'pickup', stop_position: null, id: 'pu' },
    ]
    expect(sortNotesForDisplay(input).map(n => n.id)).toEqual(['tr', 'pu', 'do', 's1', 's2', 'dr', 'ot', 'af'])
    // input untouched
    expect(input[0].id).toBe('af')
  })

  it('is stable for equal scopes', () => {
    const input = [
      { scope: 'trip', stop_position: null, id: 'a' },
      { scope: 'trip', stop_position: null, id: 'b' },
    ]
    expect(sortNotesForDisplay(input).map(n => n.id)).toEqual(['a', 'b'])
  })
})
