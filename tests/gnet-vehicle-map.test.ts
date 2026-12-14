import { describe, it, expect } from 'vitest'
import { mapGnetVehicle, GNET_VEHICLE_MAP } from '@/lib/gnet-vehicle-map'

describe('CLIENT-03: mapGnetVehicle', () => {
  it('maps each known GNet vehicle code to expected VehicleClass', () => {
    // Authoritative GRDD codes confirmed from GRDD Connect dashboard (Phase 47 decision option-a)
    expect(mapGnetVehicle('SEDAN')).toBe('business')           // Mercedes-Benz E-Class
    expect(mapGnetVehicle('SEDAN_LUX')).toBe('first_class')    // Mercedes-Benz S-Class
    expect(mapGnetVehicle('VAN_MINI_LUXURY')).toBe('business_van') // Mercedes-Benz V-Class
  })

  it('returns null for unknown codes (never throws)', () => {
    expect(mapGnetVehicle('UNKNOWN_CODE')).toBeNull()
    expect(mapGnetVehicle('')).toBeNull()
    expect(mapGnetVehicle('HELICOPTER')).toBeNull()
    expect(mapGnetVehicle('BICYCLE')).toBeNull()
  })

  it('is case-insensitive', () => {
    expect(mapGnetVehicle('sedan')).toBe('business')
    expect(mapGnetVehicle('Sedan')).toBe('business')
    expect(mapGnetVehicle('SEDAN')).toBe('business')
    expect(mapGnetVehicle('sedan_lux')).toBe('first_class')
    expect(mapGnetVehicle('van_mini_luxury')).toBe('business_van')
  })

  it('exports GNET_VEHICLE_MAP as frozen object', () => {
    expect(Object.isFrozen(GNET_VEHICLE_MAP)).toBe(true)
  })

  it('keeps the 3 exact GRDD codes and maps the other partner codes to the nearest class', () => {
    expect(GNET_VEHICLE_MAP.SEDAN).toBe('business')
    expect(GNET_VEHICLE_MAP.SEDAN_LUX).toBe('first_class')
    expect(GNET_VEHICLE_MAP.VAN_MINI_LUXURY).toBe('business_van')
    expect(mapGnetVehicle('VAN_MINI')).toBe('business_van')
    expect(mapGnetVehicle('SUV_LUX')).toBe('business_van')
    expect(mapGnetVehicle('SEDAN_CORP')).toBe('business')
    // Nothing we cannot serve: buses, coaches, limousines.
    expect(mapGnetVehicle('COACH')).toBeNull()
    expect(mapGnetVehicle('BUS_MINI')).toBeNull()
    expect(mapGnetVehicle('LIMO')).toBeNull()
  })
})
