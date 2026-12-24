// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fleetVehicleToGnet } from '@/lib/fleet'

describe('fleetVehicleToGnet (STAT-05)', () => {
  it('sends exactly the documented keys and omits an empty colour', () => {
    const out = fleetVehicleToGnet({ id: 'v1', make: 'Mercedes-Benz', model: 'S-Class', color: null, plate: '2AB 1', year: 2024 })
    expect(out).toEqual({ vehicleId: 'v1', make: 'Mercedes-Benz', model: 'S-Class', plateNo: '2AB 1', year: '2024' })
    expect(Object.keys(out)).not.toContain('vColor')
  })

  it('sends vColor from the row and omits year when it is NULL', () => {
    const out = fleetVehicleToGnet({ id: 'v2', make: 'Mercedes-Benz', model: 'V-Class', color: 'Obsidian Black', plate: '3AB 7', year: null })
    expect(out).toEqual({ vehicleId: 'v2', make: 'Mercedes-Benz', model: 'V-Class', plateNo: '3AB 7', vColor: 'Obsidian Black' })
    expect(Object.keys(out)).not.toContain('year')
  })

  it('omits a blank or whitespace-only colour', () => {
    const out = fleetVehicleToGnet({ id: 'v3', make: 'A', model: 'B', color: '  \t ', plate: '1', year: null })
    expect(Object.keys(out).sort()).toEqual(['make', 'model', 'plateNo', 'vehicleId'])
  })

  it('sanitises the typed text and normalises the plate on the wire (T-98-10)', () => {
    const out = fleetVehicleToGnet({ id: 'v4', make: 'Merce\u0000des', model: ' E-Class ', color: 'Bl\nack', plate: ' 1ab   2345 ', year: 2023 })
    expect(out.make).toBe('Mercedes')
    expect(out.model).toBe('E-Class')
    expect(out.vColor).toBe('Bl ack')
    expect(out.plateNo).toBe('1AB 2345')
    expect(out.year).toBe('2023')
  })

  it('never sends vin, mileage or a chauffeur field', () => {
    const out = fleetVehicleToGnet({ id: 'v5', make: 'A', model: 'B', color: 'C', plate: '1', year: 2020 }) as Record<string, unknown>
    for (const key of ['vin', 'mileage', 'chauffeurId', 'firstName', 'lastName', 'phoneNumber', 'vehicleType']) {
      expect(out).not.toHaveProperty(key)
    }
  })

  it('keeps no colour constant in lib/fleet.ts: colours come only from the row', () => {
    const src = readFileSync(join(process.cwd(), 'lib/fleet.ts'), 'utf8')
    for (const colour of ["'Black'", "'White'", "'Silver'", "'Grey'", "'Blue'", '"Black"']) {
      expect(src).not.toContain(colour)
    }
    expect(src).not.toContain("from '@/lib/supabase")
  })
})
