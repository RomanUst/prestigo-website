// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { loadMigration, latestFunctionBody } from './helpers/latest-migration'

// Phase 95 plan 95-01: comment-stripped text contract for migrations 104 (partners, vehicle types,
// gnet_bookings snapshot columns) and 105 (gnet_intake_new, gnet_find_booking, gnet_apply_price).
// The live proof is the rolled-back smoke 95-01-smoke-104-105.sql, run by the orchestrator.

// A missing file or function yields '' so every assertion below fails on its expectation
// instead of crashing the suite on a read error.
function tryLoad(name: string): string {
  try {
    return loadMigration(name)
  } catch {
    return ''
  }
}

function tryBody(name: string): string {
  try {
    return latestFunctionBody(name)
  } catch {
    return ''
  }
}

const m104 = tryLoad('104_gnet_partners_vehicle_types.sql')
const m105 = tryLoad('105_gnet_intake.sql')
const intake = tryBody('gnet_intake_new')

const INTAKE_SIG = 'text,text,text,jsonb,jsonb,text,text,text,text,text,boolean,text,text'

describe('104_gnet_partners_vehicle_types.sql - gnet_partners', () => {
  it('creates gnet_partners with RLS enabled, four deny policies and REVOKE ALL from anon/authenticated', () => {
    expect(m104).toMatch(/CREATE TABLE IF NOT EXISTS public\.gnet_partners/)
    expect(m104).toMatch(/ALTER TABLE public\.gnet_partners ENABLE ROW LEVEL SECURITY/)
    expect(m104).toMatch(/ON public\.gnet_partners FOR SELECT\s+USING \(false\)/)
    expect(m104).toMatch(/ON public\.gnet_partners FOR INSERT\s+WITH CHECK \(false\)/)
    expect(m104).toMatch(/ON public\.gnet_partners FOR UPDATE\s+USING \(false\)/)
    expect(m104).toMatch(/ON public\.gnet_partners FOR DELETE\s+USING \(false\)/)
    expect(m104).toMatch(/REVOKE ALL ON public\.gnet_partners FROM anon, authenticated/)
  })

  it('has a partial unique index on account_number and a single service record index', () => {
    expect(m104).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS gnet_partners_account_number_key\s+ON public\.gnet_partners \(account_number\)\s+WHERE account_number IS NOT NULL/,
    )
    expect(m104).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS gnet_partners_single_service_record\s+ON public\.gnet_partners \(\(true\)\)\s+WHERE account_number IS NULL/,
    )
  })

  it('seeds exactly one service record named "GNet - no account" with a NULL account number', () => {
    expect(m104).toContain("'GNet - no account'")
    expect(m104).toMatch(/WHERE NOT EXISTS \(\s*SELECT 1 FROM public\.gnet_partners WHERE account_number IS NULL\s*\)/)
  })

  it('uses TEXT + CHECK for review_state and source, never an ENUM', () => {
    expect(m104).toMatch(/review_state\s+text\s+NOT NULL DEFAULT 'to_review'\s+CHECK \(review_state IN \('to_review', 'reviewed'\)\)/)
    expect(m104).toMatch(/source\s+text\s+NOT NULL\s+CHECK \(source IN \('auto', 'admin', 'migration'\)\)/)
    expect(m104).not.toMatch(/CREATE TYPE/i)
  })

  it('adds the nine nullable snapshot columns to gnet_bookings with no default on price_calc_state', () => {
    for (const col of [
      'partner_id',
      'account_number',
      'requester_id',
      'requested_vehicle_type',
      'mapped_vehicle_class',
      'mapping_exact',
      'pickup_tz',
      'pickup_tz_source',
      'price_calc_state',
    ]) {
      expect(m104).toMatch(new RegExp(`ADD COLUMN IF NOT EXISTS ${col}\\s`))
    }
    expect(m104).toMatch(/partner_id\s+uuid REFERENCES public\.gnet_partners\(id\) ON DELETE RESTRICT/)
    expect(m104).toMatch(/price_calc_state\s+text\s+CHECK \(price_calc_state IN \('pending', 'done', 'failed'\)\)/)
    const priceState = m104.slice(m104.indexOf('ADD COLUMN IF NOT EXISTS price_calc_state'))
    expect(priceState.slice(0, priceState.indexOf(';'))).not.toMatch(/DEFAULT/)
    expect(m104).toMatch(/gnet_bookings_partner_id_idx\s+ON public\.gnet_bookings \(partner_id\)/)
  })
})

describe('105_gnet_intake.sql - gnet_intake_new', () => {
  it('takes the per-transaction advisory lock before it selects by transaction id', () => {
    const lock = intake.indexOf("pg_advisory_xact_lock(hashtextextended('gnet:farmin:' || p_transaction_id, 0))")
    const select = intake.indexOf('g.transaction_id = p_transaction_id')
    expect(lock).toBeGreaterThan(-1)
    expect(select).toBeGreaterThan(-1)
    expect(lock).toBeLessThan(select)
  })

  it('matches the transaction id byte-exact: no trim, lower or upper on either side', () => {
    expect(intake).toMatch(/g\.transaction_id = p_transaction_id/)
    expect(intake).not.toMatch(/(lower|upper|btrim|trim|ltrim|rtrim)\(\s*(g\.)?transaction_id/i)
    expect(intake).not.toMatch(/(lower|upper|btrim|trim|ltrim|rtrim)\(\s*p_transaction_id/i)
  })

  it('inserts bookings with an explicit column list that names booking_source and status and never pickup_utc', () => {
    const m = intake.match(/INSERT INTO public\.bookings\s*\(([\s\S]*?)\)\s*VALUES/)
    expect(m).not.toBeNull()
    const cols = m![1].split(',').map((c) => c.trim())
    expect(cols).toContain('booking_source')
    expect(cols).toContain('status')
    expect(cols).not.toContain('pickup_utc')
    expect(intake).not.toContain('pickup_utc')
    expect(intake).not.toMatch(/jsonb_populate_record|jsonb_to_record/)
    expect(intake).toMatch(/'gnet'/)
    expect(intake).toMatch(/'pending'/)
  })

  it('enqueues the gnet.price outbox job in the same function', () => {
    expect(intake).toMatch(
      /PERFORM public\.outbox_enqueue\(\s*'gnet\.price',\s*'booking',\s*v_booking_id,\s*'gnet\.price:' \|\| v_booking_id::text/,
    )
  })

  it('is SECURITY DEFINER with an empty search_path', () => {
    expect(intake).toMatch(/SECURITY DEFINER/)
    expect(intake).toMatch(/SET search_path = ''/)
  })

  it('revokes EXECUTE from PUBLIC, anon, authenticated and grants it to service_role', () => {
    expect(m105).toContain(
      `REVOKE EXECUTE ON FUNCTION public.gnet_intake_new(${INTAKE_SIG}) FROM PUBLIC, anon, authenticated;`,
    )
    expect(m105).toContain(`GRANT EXECUTE ON FUNCTION public.gnet_intake_new(${INTAKE_SIG}) TO service_role;`)
  })

  it('resolves the partner with ON CONFLICT on the partial unique index', () => {
    expect(intake).toMatch(/ON CONFLICT \(account_number\) WHERE account_number IS NOT NULL DO NOTHING/)
  })

  it('returns res_no_conflict only for the reservation-number constraint and re-raises anything else', () => {
    expect(intake).toMatch(/EXCEPTION\s+WHEN unique_violation THEN/)
    expect(intake).toMatch(/GET STACKED DIAGNOSTICS\s+v_constraint = CONSTRAINT_NAME/)
    expect(intake).toMatch(/IF v_constraint IN \('gnet_bookings_partner_res_no_key', 'gnet_bookings_gnet_res_no_key'\) THEN\s+RETURN jsonb_build_object\('status', 'res_no_conflict'\);\s+END IF;\s+RAISE;/)
  })
})

// Review follow-up (WR-03, WR-06): migration 108 redefines gnet_intake_new and the reservation-number rule.
describe('108_gnet_intake_review_fixes.sql', () => {
  const m108 = tryLoad('108_gnet_intake_review_fixes.sql')

  it('makes the reservation number unique per partner, keeping the table-wide rule for rows without a partner', () => {
    expect(m108).toMatch(/DROP CONSTRAINT IF EXISTS gnet_bookings_gnet_res_no_key/)
    expect(m108).toMatch(/ADD CONSTRAINT gnet_bookings_partner_res_no_key UNIQUE NULLS NOT DISTINCT \(partner_id, gnet_res_no\)/)
  })

  it('the replay answer carries the stored booking status', () => {
    expect(intake).toMatch(/SELECT g\.booking_id, b\.booking_reference, b\.status\s+INTO v_booking_id, v_ref, v_status/)
    expect(intake).toMatch(/'status', 'duplicate',\s+'booking_id', v_booking_id,\s+'booking_reference', v_ref,\s+'booking_status', v_status/)
  })

  it('redefines the function with the same signature and repeats the REVOKE and GRANT', () => {
    expect(m108).toMatch(/CREATE OR REPLACE FUNCTION public\.gnet_intake_new\(/)
    expect(m108).toMatch(/SECURITY DEFINER\s+SET search_path = ''/)
    expect(m108).toContain(`REVOKE EXECUTE ON FUNCTION public.gnet_intake_new(${INTAKE_SIG}) FROM PUBLIC, anon, authenticated;`)
    expect(m108).toContain(`GRANT EXECUTE ON FUNCTION public.gnet_intake_new(${INTAKE_SIG}) TO service_role;`)
  })

  it('differs from the 105 definition only in the status read, the replay answer and the constraint names', () => {
    const body105 = m105.slice(m105.indexOf('CREATE OR REPLACE FUNCTION public.gnet_intake_new('), m105.indexOf('CREATE OR REPLACE FUNCTION public.gnet_find_booking'))
    const body108 = m108.slice(m108.indexOf('CREATE OR REPLACE FUNCTION public.gnet_intake_new('))
    const normalise = (t: string) =>
      t
        .replace(/\s+v_status\s+text;/, '')
        .replace('b.booking_reference, b.status', 'b.booking_reference')
        .replace('v_booking_id, v_ref, v_status', 'v_booking_id, v_ref')
        .replace(/,\s+'booking_status', v_status/, '')
        .replace("IN ('gnet_bookings_partner_res_no_key', 'gnet_bookings_gnet_res_no_key')", "= 'gnet_bookings_gnet_res_no_key'")
        .replace(/\s+/g, ' ')
        .trim()
    expect(body108.length).toBeGreaterThan(1000)
    expect(normalise(body108)).toBe(normalise(body105))
  })
})

// The 12 rows of the retired code map (lib/gnet-vehicle-map.ts). Kept inline: this fixture outlives that file.
const SEED_FIXTURE: Record<string, { cls: string; exact: boolean }> = {
  SEDAN: { cls: 'business', exact: true },
  SEDAN_LUX: { cls: 'first_class', exact: true },
  VAN_MINI_LUXURY: { cls: 'business_van', exact: true },
  SEDAN_CORP: { cls: 'business', exact: false },
  SEDAN_HYBRID: { cls: 'business', exact: false },
  SEDAN_ECONOMY: { cls: 'business', exact: false },
  VAN_MINI: { cls: 'business_van', exact: false },
  VAN_MINI_ECONOMY: { cls: 'business_van', exact: false },
  VAN_CORP: { cls: 'business_van', exact: false },
  SUV: { cls: 'business_van', exact: false },
  SUV_LUX: { cls: 'business_van', exact: false },
  SUV_CORP: { cls: 'business_van', exact: false },
}

describe('104_gnet_partners_vehicle_types.sql - gnet_vehicle_types seed', () => {
  const seedStart = m104.indexOf('INSERT INTO public.gnet_vehicle_types')
  const seedSql = seedStart === -1 ? '' : m104.slice(seedStart, m104.indexOf(';', seedStart))
  const seeded = [...seedSql.matchAll(/\('([A-Z0-9_]+)',\s*'(business|first_class|business_van)',\s*(true|false)\)/g)].map(
    (m) => ({ type: m[1], cls: m[2], exact: m[3] === 'true' }),
  )

  it('seeds exactly the 12 distinct gnet types of the retired code map with the same classes', () => {
    expect(seeded).toHaveLength(12)
    expect(new Set(seeded.map((s) => s.type)).size).toBe(12)
    expect(Object.fromEntries(seeded.map((s) => [s.type, s.cls]))).toEqual(
      Object.fromEntries(Object.entries(SEED_FIXTURE).map(([k, v]) => [k, v.cls])),
    )
  })

  it('marks is_exact true only for SEDAN, SEDAN_LUX and VAN_MINI_LUXURY', () => {
    expect(seeded.filter((s) => s.exact).map((s) => s.type).sort()).toEqual(['SEDAN', 'SEDAN_LUX', 'VAN_MINI_LUXURY'])
  })

  it('seeds idempotently with ON CONFLICT (gnet_type) DO NOTHING', () => {
    expect(seedSql).toMatch(/ON CONFLICT \(gnet_type\) DO NOTHING/)
  })

  it('constrains gnet_type and vehicle_class, enables RLS and revokes all from anon/authenticated', () => {
    expect(m104).toMatch(/CREATE TABLE IF NOT EXISTS public\.gnet_vehicle_types/)
    expect(m104).toMatch(/gnet_type\s+text\s+PRIMARY KEY CHECK \(gnet_type ~ '\^\[A-Z0-9_\]\{1,50\}\$'\)/)
    expect(m104).toMatch(/vehicle_class\s+text\s+NOT NULL CHECK \(vehicle_class IN \('business', 'first_class', 'business_van'\)\)/)
    expect(m104).toMatch(/ALTER TABLE public\.gnet_vehicle_types ENABLE ROW LEVEL SECURITY/)
    expect(m104).toMatch(/ON public\.gnet_vehicle_types FOR SELECT\s+USING \(false\)/)
    expect(m104).toMatch(/ON public\.gnet_vehicle_types FOR INSERT\s+WITH CHECK \(false\)/)
    expect(m104).toMatch(/ON public\.gnet_vehicle_types FOR UPDATE\s+USING \(false\)/)
    expect(m104).toMatch(/ON public\.gnet_vehicle_types FOR DELETE\s+USING \(false\)/)
    expect(m104).toMatch(/REVOKE ALL ON public\.gnet_vehicle_types FROM anon, authenticated/)
  })
})

describe('104_gnet_partners_vehicle_types.sql - backfill', () => {
  it('links rows without an account number to the service record and only touches unlinked rows', () => {
    expect(m104).toMatch(
      /SET partner_id = \(SELECT id FROM public\.gnet_partners WHERE account_number IS NULL\)\s+WHERE partner_id IS NULL/,
    )
    expect(m104).toMatch(/SET partner_id = p\.id, account_number = p\.account_number[\s\S]*?AND gb\.partner_id IS NULL/)
  })

  it('creates reviewed migration-sourced partners with ON CONFLICT on the partial unique index', () => {
    expect(m104).toMatch(/'reviewed', 'migration'[\s\S]*?ON CONFLICT \(account_number\) WHERE account_number IS NOT NULL DO NOTHING/)
  })

  it('is idempotent: requested type, timezone and price state fill only NULL columns', () => {
    expect(m104).toMatch(/WHERE gb\.requested_vehicle_type IS NULL/)
    expect(m104).toMatch(/SET pickup_tz = 'Europe\/Prague', pickup_tz_source = 'default'\s+WHERE pickup_tz IS NULL/)
    expect(m104).toMatch(/SET price_calc_state = 'done'\s+WHERE price_calc_state IS NULL/)
  })

  it('never sets an email on a backfilled partner', () => {
    const start = m104.indexOf('INSERT INTO public.gnet_partners (account_number, name, review_state, source)\nSELECT DISTINCT')
    expect(start).toBeGreaterThan(-1)
    expect(m104.slice(start)).not.toMatch(/contact_email/)
  })
})

describe('105_gnet_intake.sql - gnet_find_booking', () => {
  const find = tryBody('gnet_find_booking')

  it('takes the same advisory lock before it selects by transaction id', () => {
    const lock = find.indexOf("pg_advisory_xact_lock(hashtextextended('gnet:farmin:' || p_transaction_id, 0))")
    const select = find.indexOf('g.transaction_id = p_transaction_id')
    expect(lock).toBeGreaterThan(-1)
    expect(select).toBeGreaterThan(-1)
    expect(lock).toBeLessThan(select)
  })

  it('returns NULL when absent and is locked down to service_role', () => {
    expect(find).toMatch(/RETURN NULL/)
    expect(find).toMatch(/SECURITY DEFINER/)
    expect(find).toMatch(/SET search_path = ''/)
    expect(m105).toContain('REVOKE EXECUTE ON FUNCTION public.gnet_find_booking(text) FROM PUBLIC, anon, authenticated;')
    expect(m105).toContain('GRANT EXECUTE ON FUNCTION public.gnet_find_booking(text) TO service_role;')
  })
})

describe('105_gnet_intake.sql - gnet_apply_price', () => {
  const apply = tryBody('gnet_apply_price')
  const SIG = 'uuid,double precision,integer,integer'

  it('writes the price only while no agreed amount exists and the booking is still open', () => {
    expect(apply).toMatch(/UPDATE public\.bookings/)
    expect(apply).toMatch(/status NOT IN \('cancelled', 'completed', 'no_show'\)/)
    expect(apply).toMatch(/agreed_amount_eur IS NULL/)
  })

  it('marks price_calc_state done and answers applied or skipped', () => {
    expect(apply).toMatch(/SET price_calc_state = 'done'/)
    expect(apply).toMatch(/RETURN 'applied'/)
    expect(apply).toMatch(/RETURN 'skipped'/)
  })

  it('refuses a zero or negative price', () => {
    expect(apply).toMatch(/p_amount_eur IS NULL OR p_amount_eur <= 0/)
    expect(apply).toMatch(/p_amount_czk IS NULL OR p_amount_czk <= 0/)
    expect(apply).toMatch(/RAISE EXCEPTION/)
  })

  it('is SECURITY DEFINER with an empty search_path and locked down to service_role', () => {
    expect(apply).toMatch(/SECURITY DEFINER/)
    expect(apply).toMatch(/SET search_path = ''/)
    expect(m105).toContain(`REVOKE EXECUTE ON FUNCTION public.gnet_apply_price(${SIG}) FROM PUBLIC, anon, authenticated;`)
    expect(m105).toContain(`GRANT EXECUTE ON FUNCTION public.gnet_apply_price(${SIG}) TO service_role;`)
  })

  it('every SECURITY DEFINER function of 105 has a REVOKE and a GRANT', () => {
    const defs = m105.match(/CREATE OR REPLACE FUNCTION public\.\w+\(/g) ?? []
    expect(defs).toHaveLength(3)
    expect((m105.match(/REVOKE EXECUTE ON FUNCTION/g) ?? []).length).toBe(3)
    expect((m105.match(/GRANT EXECUTE ON FUNCTION/g) ?? []).length).toBe(3)
    expect((m105.match(/SET search_path = ''/g) ?? []).length).toBe(3)
  })
})
