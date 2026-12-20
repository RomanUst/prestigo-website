// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  ALLOWED_VEHICLE_CLASSES,
  VEHICLE_CLASSES,
  cleanVehicleText,
  isUpgrade,
  isValidPlate,
  isVehicleAllowedForBooking,
  normalizePlate,
  orderVehiclesForBooking,
  pickCurrentAssignment,
  pickTripAssignment,
  vehicleLabel,
  vehicleShortLabel,
  type VehicleClass,
} from '@/lib/fleet'

describe('class rule (D-07)', () => {
  it('lists the allowed classes per booked class', () => {
    expect(ALLOWED_VEHICLE_CLASSES.business).toEqual(['business', 'first_class', 'business_van'])
    expect(ALLOWED_VEHICLE_CLASSES.first_class).toEqual(['first_class'])
    expect(ALLOWED_VEHICLE_CLASSES.business_van).toEqual(['business_van'])
  })

  it('answers every one of the nine class pairs', () => {
    const expected: Record<string, boolean> = {
      'business>business': true,
      'business>first_class': true,
      'business>business_van': true,
      'first_class>business': false,
      'first_class>first_class': true,
      'first_class>business_van': false,
      'business_van>business': false,
      'business_van>first_class': false,
      'business_van>business_van': true,
    }
    for (const booked of VEHICLE_CLASSES) {
      for (const vehicle of VEHICLE_CLASSES) {
        expect(isVehicleAllowedForBooking(booked, vehicle), `${booked}>${vehicle}`).toBe(expected[`${booked}>${vehicle}`])
      }
    }
  })

  it('refuses a NULL, undefined or unknown class on either side', () => {
    expect(isVehicleAllowedForBooking(null, 'business')).toBe(false)
    expect(isVehicleAllowedForBooking('business', null)).toBe(false)
    expect(isVehicleAllowedForBooking(undefined, undefined)).toBe(false)
    expect(isVehicleAllowedForBooking('suv', 'business')).toBe(false)
    expect(isVehicleAllowedForBooking('business', 'suv')).toBe(false)
    expect(isVehicleAllowedForBooking('business', '')).toBe(false)
  })

  it('treats the exact booked class as allowed and not an upgrade, a higher class as an upgrade, a lower one as refused', () => {
    expect(isUpgrade('business', 'business')).toBe(false)
    expect(isUpgrade('business', 'business_van')).toBe(true)
    expect(isUpgrade('business', 'first_class')).toBe(true)
    expect(isUpgrade('first_class', 'business')).toBe(false)
    expect(isVehicleAllowedForBooking('first_class', 'business')).toBe(false)
    expect(isUpgrade(null, 'business')).toBe(false)
  })
})

describe('orderVehiclesForBooking', () => {
  const v = (id: string, cls: VehicleClass, make: string, model: string, plate: string, active = true) => ({
    id, vehicle_class: cls, make, model, plate, active,
  })

  it('puts the booked class first, then first_class, then business_van, and drops inactive and downgrades', () => {
    const rows = [
      v('van', 'business_van', 'Mercedes-Benz', 'V-Class', '3AB 1'),
      v('s', 'first_class', 'Mercedes-Benz', 'S-Class', '2AB 1'),
      v('e2', 'business', 'Mercedes-Benz', 'E-Class', '1AB 2'),
      v('e1', 'business', 'Mercedes-Benz', 'E-Class', '1AB 1'),
      v('off', 'business', 'Mercedes-Benz', 'E-Class', '1AB 0', false),
    ]
    const out = orderVehiclesForBooking(rows, 'business')
    expect(out.sameClass.map((x) => x.id)).toEqual(['e1', 'e2'])
    expect(out.upgrades.map((g) => g.vehicleClass)).toEqual(['first_class', 'business_van'])
    expect(out.upgrades[0].vehicles.map((x) => x.id)).toEqual(['s'])
    expect(out.upgrades[1].vehicles.map((x) => x.id)).toEqual(['van'])

    const firstClass = orderVehiclesForBooking(rows, 'first_class')
    expect(firstClass.sameClass.map((x) => x.id)).toEqual(['s'])
    expect(firstClass.upgrades).toEqual([])
  })

  it('omits empty upgrade groups and returns nothing for an unknown booked class', () => {
    const rows = [v('e', 'business', 'A', 'B', '1')]
    expect(orderVehiclesForBooking(rows, 'business').upgrades).toEqual([])
    expect(orderVehiclesForBooking(rows, null)).toEqual({ sameClass: [], upgrades: [] })
    expect(orderVehiclesForBooking(rows, 'suv')).toEqual({ sameClass: [], upgrades: [] })
  })

  it('orders a group by make, model, plate and keeps input order on equal keys', () => {
    const rows = [
      v('b', 'business', 'Skoda', 'Superb', '1AB 1'),
      v('a2', 'business', 'Audi', 'A6', '1AB 2'),
      v('a1', 'business', 'Audi', 'A6', '1AB 1'),
      v('twin1', 'business', 'Audi', 'A8', '1AB 1'),
      v('twin2', 'business', 'Audi', 'A8', '1AB 1'),
    ]
    expect(orderVehiclesForBooking(rows, 'business').sameClass.map((x) => x.id)).toEqual(['a1', 'a2', 'twin1', 'twin2', 'b'])
  })
})

describe('plate and text encoding', () => {
  it('normalizePlate trims, collapses whitespace and upper-cases', () => {
    expect(normalizePlate('  1ab   2345 ')).toBe('1AB 2345')
    expect(normalizePlate('1ab\t\n2345')).toBe('1AB 2345')
    expect(normalizePlate('')).toBe('')
  })

  it('isValidPlate checks the normalised value against the database pattern', () => {
    expect(isValidPlate('1AB 2345')).toBe(true)
    expect(isValidPlate(' 1ab   2345 ')).toBe(true)
    expect(isValidPlate('AB-12')).toBe(true)
    expect(isValidPlate('1AB_2345')).toBe(false)
    expect(isValidPlate('')).toBe(false)
    expect(isValidPlate(' - 1')).toBe(false)
    expect(isValidPlate('A'.repeat(16))).toBe(true)
    expect(isValidPlate('A'.repeat(17))).toBe(false)
  })

  it('refuses non-ASCII letters and a non-ASCII space', () => {
    expect(isValidPlate('ŠPZ 123')).toBe(false)
    expect(isValidPlate('1AB\u00a02345')).toBe(false)
  })

  it('cleanVehicleText collapses whitespace, strips control characters and bounds the length', () => {
    expect(cleanVehicleText('  Mercedes   Benz \n', 50)).toBe('Mercedes Benz')
    expect(cleanVehicleText('Mer\u0000ce\u007fdes\u001f', 50)).toBe('Mercedes')
    expect(cleanVehicleText('x'.repeat(100), 10)).toBe('x'.repeat(10))
    expect(cleanVehicleText('', 10)).toBe('')
  })
})

describe('labels', () => {
  const base = { make: 'Mercedes-Benz', model: 'E-Class', color: 'Black', plate: '1AB 2345' }

  it('builds the full label and skips a missing colour with its separator', () => {
    expect(vehicleLabel(base)).toBe('Mercedes-Benz E-Class, Black, 1AB 2345')
    expect(vehicleLabel({ ...base, color: null })).toBe('Mercedes-Benz E-Class, 1AB 2345')
    expect(vehicleLabel({ ...base, make: '' })).toBe('E-Class, Black, 1AB 2345')
  })

  it('builds the short label', () => {
    expect(vehicleShortLabel(base)).toBe('E-Class · 1AB 2345')
    expect(vehicleShortLabel({ model: '', plate: '1AB 2345' })).toBe('1AB 2345')
  })
})

describe('pickCurrentAssignment (R11)', () => {
  const row = (id: string, driver: string, status: string | null, created: string, released: string | null = null) => ({
    id, driver_id: driver, status, created_at: created, released_at: released,
  })

  it('picks the newest live row of the booking driver', () => {
    const rows = [
      row('a1', 'd1', 'accepted', '2026-12-01T10:00:00Z'),
      row('a2', 'd1', 'pending', '2026-12-02T10:00:00Z'),
      row('a3', 'd2', 'accepted', '2026-12-03T10:00:00Z'),
    ]
    expect(pickCurrentAssignment(rows, 'd1')?.id).toBe('a2')
  })

  it('skips declined and released rows and rows of another driver', () => {
    const rows = [
      row('a1', 'd1', 'accepted', '2026-12-01T10:00:00Z'),
      row('a2', 'd1', 'declined', '2026-12-02T10:00:00Z'),
      row('a3', 'd1', 'accepted', '2026-12-03T10:00:00Z', '2026-12-04T10:00:00Z'),
    ]
    expect(pickCurrentAssignment(rows, 'd1')?.id).toBe('a1')
    expect(pickCurrentAssignment(rows, 'd9')).toBeNull()
  })

  it('returns null for a booking without a driver, no rows or null rows', () => {
    const rows = [row('a1', 'd1', 'accepted', '2026-12-01T10:00:00Z')]
    expect(pickCurrentAssignment(rows, null)).toBeNull()
    expect(pickCurrentAssignment(rows, undefined)).toBeNull()
    expect(pickCurrentAssignment([], 'd1')).toBeNull()
    expect(pickCurrentAssignment(null, 'd1')).toBeNull()
  })

  it('compares the instant across offsets, then the raw string, then the id', () => {
    const offset = [
      row('x', 'd1', 'accepted', '2026-12-01T12:00:00+02:00'), // 10:00Z
      row('y', 'd1', 'accepted', '2026-12-01T10:30:00Z'),
    ]
    expect(pickCurrentAssignment(offset, 'd1')?.id).toBe('y')
    const sub = [
      row('p', 'd1', 'accepted', '2026-12-01T10:00:00.000100Z'),
      row('q', 'd1', 'accepted', '2026-12-01T10:00:00.000200Z'),
    ]
    expect(pickCurrentAssignment(sub, 'd1')?.id).toBe('q')
    const tie = [
      row('a', 'd1', 'accepted', '2026-12-01T10:00:00Z'),
      row('b', 'd1', 'accepted', '2026-12-01T10:00:00Z'),
    ]
    expect(pickCurrentAssignment(tie, 'd1')?.id).toBe('b')
  })

  it('treats a null status as live', () => {
    expect(pickCurrentAssignment([row('a', 'd1', null, '2026-12-01T10:00:00Z')], 'd1')?.id).toBe('a')
  })
})

describe('pickTripAssignment (98-21, WR-02 / WR-04)', () => {
  const row = (id: string, driver: string, status: string | null, created: string, released: string | null = null) => ({
    id, driver_id: driver, status, created_at: created, released_at: released,
  })

  it('with a booking driver it is exactly pickCurrentAssignment', () => {
    const rows = [
      row('a1', 'd1', 'accepted', '2026-12-01T10:00:00Z'),
      row('a2', 'd1', 'pending', '2026-12-02T10:00:00Z'),
      row('a3', 'd2', 'accepted', '2026-12-03T10:00:00Z'),
    ]
    expect(pickTripAssignment(rows, 'd1')).toBe(pickCurrentAssignment(rows, 'd1'))
    expect(pickTripAssignment(rows, 'd1')?.id).toBe('a2')
    expect(pickTripAssignment(rows, 'd9')).toBeNull()
  })

  it('without a booking driver it returns the live pending row of a booking assigned through the assign route', () => {
    expect(pickTripAssignment([row('a1', 'd1', 'pending', '2026-12-01T10:00:00Z')], null)?.id).toBe('a1')
    expect(pickTripAssignment([row('a1', 'd1', 'accepted', '2026-12-01T10:00:00Z')], undefined)?.id).toBe('a1')
  })

  it('without a booking driver the newest row decides: a released newest row does not bring back an older live row', () => {
    const rows = [
      row('A', 'd1', 'accepted', '2026-12-01T10:00:00Z'),
      row('B', 'd2', 'declined', '2026-12-02T10:00:00Z', '2026-12-03T10:00:00Z'),
    ]
    expect(pickTripAssignment(rows, null)).toBeNull()
  })

  it('without a booking driver a declined newest row gives null', () => {
    expect(pickTripAssignment([row('a1', 'd1', 'declined', '2026-12-01T10:00:00Z')], undefined)).toBeNull()
    expect(
      pickTripAssignment(
        [row('a1', 'd1', 'accepted', '2026-12-01T10:00:00Z'), row('a2', 'd2', 'declined', '2026-12-02T10:00:00Z')],
        null,
      ),
    ).toBeNull()
  })

  it('without a booking driver the newest live row of any driver wins over an older one', () => {
    const rows = [
      row('a1', 'd1', 'accepted', '2026-12-01T10:00:00Z', '2026-12-02T09:00:00Z'),
      row('a2', 'd2', 'pending', '2026-12-02T10:00:00Z'),
    ]
    expect(pickTripAssignment(rows, null)?.id).toBe('a2')
  })

  it('returns null for no rows or null rows', () => {
    expect(pickTripAssignment([], null)).toBeNull()
    expect(pickTripAssignment(null, null)).toBeNull()
    expect(pickTripAssignment(undefined, 'd1')).toBeNull()
  })

  it('uses the same tie rule: instant across offsets, then the raw string, then the larger id', () => {
    const offset = [
      row('x', 'd1', 'accepted', '2026-12-01T12:00:00+02:00'), // 10:00Z
      row('y', 'd2', 'accepted', '2026-12-01T10:30:00Z'),
    ]
    expect(pickTripAssignment(offset, null)?.id).toBe('y')
    const tie = [
      row('a', 'd1', 'accepted', '2026-12-01T10:00:00Z'),
      row('b', 'd2', 'accepted', '2026-12-01T10:00:00Z'),
    ]
    expect(pickTripAssignment(tie, null)?.id).toBe('b')
  })
})
