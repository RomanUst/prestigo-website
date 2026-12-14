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

  it('returns res_no_conflict only for gnet_bookings_gnet_res_no_key and re-raises anything else', () => {
    expect(intake).toMatch(/EXCEPTION\s+WHEN unique_violation THEN/)
    expect(intake).toMatch(/GET STACKED DIAGNOSTICS\s+v_constraint = CONSTRAINT_NAME/)
    expect(intake).toMatch(/IF v_constraint = 'gnet_bookings_gnet_res_no_key' THEN\s+RETURN jsonb_build_object\('status', 'res_no_conflict'\);\s+END IF;\s+RAISE;/)
  })
})
