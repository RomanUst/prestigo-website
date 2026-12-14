/**
 * Phase 95 (plan 95-12): the GNet vehicle type -> Prestigo class lookup, read from the table the office
 * edits (gnet_vehicle_types, migration 104). Replaces the constant map in lib/gnet-vehicle-map.ts (D-06).
 *
 * The table is read on EVERY request: no module cache, so a mapping the office adds or removes applies to
 * the very next reservation (D-07). Server module; never throws.
 */
import { GNET_TYPE_RE } from '@/lib/gnet-admin-schemas'
import type { createSupabaseServiceClient } from '@/lib/supabase'

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>

export type VehicleTypeLookup =
  | { ok: true; gnetType: string; vehicleClass: 'business' | 'first_class' | 'business_van'; isExact: boolean }
  | { ok: false; reason: 'unmapped' | 'db_error' }

const CLASSES = new Set(['business', 'first_class', 'business_van'])

/**
 * Looks one requested type up. The input is trimmed and upper-cased; anything that cannot be a GNet type
 * (spaces, symbols, empty, over 50 characters) is unmapped without a query.
 */
export async function lookupGnetVehicleType(supabase: ServiceClient, requested: string): Promise<VehicleTypeLookup> {
  const key = typeof requested === 'string' ? requested.trim().toUpperCase() : ''
  if (!GNET_TYPE_RE.test(key)) return { ok: false, reason: 'unmapped' }

  try {
    const { data, error } = await supabase
      .from('gnet_vehicle_types')
      .select('gnet_type, vehicle_class, is_exact')
      .eq('gnet_type', key)
      .maybeSingle()
    if (error) {
      console.error(`[gnet-farmin] vehicle type lookup failed code=${error.code ?? 'unknown'}`)
      return { ok: false, reason: 'db_error' }
    }
    if (!data) return { ok: false, reason: 'unmapped' }

    const row = data as { gnet_type?: unknown; vehicle_class?: unknown; is_exact?: unknown }
    if (typeof row.vehicle_class !== 'string' || !CLASSES.has(row.vehicle_class)) {
      console.error('[gnet-farmin] vehicle type row has an unknown class')
      return { ok: false, reason: 'db_error' }
    }
    return {
      ok: true,
      gnetType: typeof row.gnet_type === 'string' ? row.gnet_type : key,
      vehicleClass: row.vehicle_class as 'business' | 'first_class' | 'business_van',
      isExact: row.is_exact === true,
    }
  } catch {
    console.error('[gnet-farmin] vehicle type lookup threw')
    return { ok: false, reason: 'db_error' }
  }
}
