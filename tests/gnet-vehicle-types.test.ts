import { describe, it, expect } from 'vitest'
import { lookupGnetVehicleType } from '@/lib/gnet-vehicle-types'

// The 12 rows migration 104 seeds. They document the day-one behaviour of the webhook:
// the three own classes are exact, every other type is a substitution.
const SEED = [
  { gnet_type: 'SEDAN', vehicle_class: 'business', is_exact: true },
  { gnet_type: 'SEDAN_LUX', vehicle_class: 'first_class', is_exact: true },
  { gnet_type: 'VAN_MINI_LUXURY', vehicle_class: 'business_van', is_exact: true },
  { gnet_type: 'SEDAN_CORP', vehicle_class: 'business', is_exact: false },
  { gnet_type: 'SEDAN_HYBRID', vehicle_class: 'business', is_exact: false },
  { gnet_type: 'SEDAN_ECONOMY', vehicle_class: 'business', is_exact: false },
  { gnet_type: 'VAN_MINI', vehicle_class: 'business_van', is_exact: false },
  { gnet_type: 'VAN_MINI_ECONOMY', vehicle_class: 'business_van', is_exact: false },
  { gnet_type: 'VAN_CORP', vehicle_class: 'business_van', is_exact: false },
  { gnet_type: 'SUV', vehicle_class: 'business_van', is_exact: false },
  { gnet_type: 'SUV_LUX', vehicle_class: 'business_van', is_exact: false },
  { gnet_type: 'SUV_CORP', vehicle_class: 'business_van', is_exact: false },
]

function fakeClient(rows: typeof SEED, opts: { error?: boolean } = {}) {
  const queries: Array<{ table: string; column: string; value: string }> = []
  const client = {
    from: (table: string) => ({
      select: () => ({
        eq: (column: string, value: string) => {
          queries.push({ table, column, value })
          return {
            maybeSingle: async () =>
              opts.error
                ? { data: null, error: { code: 'XX000' } }
                : { data: rows.find((r) => r.gnet_type === value) ?? null, error: null },
          }
        },
      }),
    }),
  }
  return { client: client as never, queries }
}

describe('lookupGnetVehicleType (MAP-01)', () => {
  it('upper-cases and trims the input before it queries the table', async () => {
    const { client, queries } = fakeClient(SEED)
    const result = await lookupGnetVehicleType(client, ' suv_lux ')
    expect(queries).toEqual([{ table: 'gnet_vehicle_types', column: 'gnet_type', value: 'SUV_LUX' }])
    expect(result).toEqual({ ok: true, gnetType: 'SUV_LUX', vehicleClass: 'business_van', isExact: false })
  })

  it('a type without a row is unmapped', async () => {
    const { client } = fakeClient(SEED)
    expect(await lookupGnetVehicleType(client, 'LIMO')).toEqual({ ok: false, reason: 'unmapped' })
  })

  it('a database error is reported as db_error, never as unmapped', async () => {
    const { client } = fakeClient(SEED, { error: true })
    expect(await lookupGnetVehicleType(client, 'SEDAN')).toEqual({ ok: false, reason: 'db_error' })
  })

  it('an input that cannot be a GNet type is unmapped without any query', async () => {
    const { client, queries } = fakeClient(SEED)
    for (const bad of ['SUV LUX', '', '   ', "SEDAN'; --", 'A'.repeat(51), 'SEDAN\n']) {
      expect(await lookupGnetVehicleType(client, bad)).toEqual({ ok: false, reason: 'unmapped' })
    }
    expect(queries).toHaveLength(0)
  })

  it('reads the table on every call (no cache)', async () => {
    const { client, queries } = fakeClient(SEED)
    await lookupGnetVehicleType(client, 'SEDAN')
    await lookupGnetVehicleType(client, 'SEDAN')
    expect(queries).toHaveLength(2)
  })

  it('a thrown client error is a db_error', async () => {
    const throwing = { from: () => { throw new Error('boom') } } as never
    expect(await lookupGnetVehicleType(throwing, 'SEDAN')).toEqual({ ok: false, reason: 'db_error' })
  })

  it.each(SEED)('day one: $gnet_type maps to $vehicle_class (exact: $is_exact)', async (row) => {
    const { client } = fakeClient(SEED)
    expect(await lookupGnetVehicleType(client, row.gnet_type.toLowerCase())).toEqual({
      ok: true,
      gnetType: row.gnet_type,
      vehicleClass: row.vehicle_class,
      isExact: row.is_exact,
    })
  })
})
