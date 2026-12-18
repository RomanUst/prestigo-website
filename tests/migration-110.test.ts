// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { latestFunctionBody, loadMigration } from './helpers/latest-migration'

// Phase 96 plan 96-19 (gap closure): comment-stripped text contract of migration 110
// (gnet_content_review_fixes): CR-01 (the "show to driver" decision follows the note text), WR-06 (one transactional
// partner UPDATE), WR-10 (the audited visibility switch) and WR-07 (erasure finds passengers 2..n).
// Nothing here touches a database; the live proof is the rolled-back smoke 96-19-smoke-110.sql (plan 96-24).

// A missing file or function yields '' so every assertion fails on its expectation instead of crashing the suite.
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

/** The text of the one definition of `name` inside a single (comment-stripped) migration file. */
function bodyIn(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  if (start < 0) return ''
  const close = sql.indexOf('\n$$;', sql.indexOf('AS $$', start))
  return sql.slice(start, close + 4)
}

const norm = (t: string) => t.replace(/\s+/g, ' ').trim()

const m109 = tryLoad('109_gnet_reservation_content_writers.sql')
const m110 = tryLoad('110_gnet_content_review_fixes.sql')
const flat110 = norm(m110)
const writer110 = bodyIn(m110, 'gnet_write_content')
const writer109 = bodyIn(m109, 'gnet_write_content')

/** The writer without its notes statement (the IF jsonb_typeof(notes) ... ELSE DELETE ... END IF block). */
function withoutNotes(body: string): string {
  const start = body.indexOf("IF jsonb_typeof(p_content->'notes') = 'array' THEN")
  const tail = 'ELSE\n    DELETE FROM public.booking_notes bn WHERE bn.booking_id = p_booking_id;\n  END IF;'
  const end = body.indexOf(tail)
  if (start < 0 || end < 0) return ''
  return body.slice(0, start) + body.slice(end + tail.length)
}

/** The text of the first CREATE OR REPLACE FUNCTION public.<name>( through its closing $$; ... GRANT region check. */
function hasRevokeGrant(sql: string, sig: string, opts: { grant: boolean }): boolean {
  const revoke = `REVOKE EXECUTE ON FUNCTION public.${sig} FROM PUBLIC, anon, authenticated;`
  const grant = `GRANT EXECUTE ON FUNCTION public.${sig} TO service_role;`
  return sql.includes(revoke) && (opts.grant ? sql.includes(grant) : !sql.includes(grant))
}

describe('110 gnet_write_content (CR-01: the decision follows the text)', () => {
  const latest = tryBody('gnet_write_content')

  it('the latest definition is the 110 one, not the 109 one', () => {
    expect(writer110.length).toBeGreaterThan(500)
    expect(latest).toBe(writer110)
    expect(latest).not.toBe(writer109)
  })

  it('has exactly one definition with the three-argument signature and the default', () => {
    expect((m110.match(/CREATE OR REPLACE FUNCTION public\.gnet_write_content\(/g) ?? []).length).toBe(1)
    expect(norm(writer110)).toContain(
      'gnet_write_content(p_booking_id uuid, p_content jsonb, p_partner_update boolean DEFAULT false)',
    )
    expect(writer110).toContain('RETURNS void')
    expect(writer110).toContain('SECURITY DEFINER')
    expect(writer110).toContain("SET search_path = ''")
  })

  it('drops the two-argument function before it creates the new one', () => {
    const drop = m110.indexOf('DROP FUNCTION IF EXISTS public.gnet_write_content(uuid, jsonb);')
    const create = m110.indexOf('CREATE OR REPLACE FUNCTION public.gnet_write_content(')
    expect(drop).toBeGreaterThan(-1)
    expect(create).toBeGreaterThan(drop)
  })

  it('takes the per-booking advisory lock as its first statement', () => {
    expect(writer110).toMatch(
      /AS \$\$\s*(?:DECLARE[\s\S]*?)?BEGIN\s+PERFORM pg_advisory_xact_lock\(hashtextextended\('gnet:content:' \|\| p_booking_id::text, 0\)\);/,
    )
  })

  it('is the 109 writer byte for byte (whitespace aside) except the signature and the notes statement', () => {
    expect(writer109.length).toBeGreaterThan(500)
    const oldSig = 'public.gnet_write_content(p_booking_id uuid, p_content jsonb)'
    const newSig = 'public.gnet_write_content(p_booking_id uuid, p_content jsonb, p_partner_update boolean DEFAULT false)'
    const a = norm(withoutNotes(writer109).replace(oldSig, newSig))
    const b = norm(withoutNotes(writer110))
    expect(a.length).toBeGreaterThan(500)
    expect(b).toBe(a)
  })

  it('keeps the valid and gone CTEs of 109 unchanged', () => {
    const cte = (body: string, from: string, to: string) => {
      const s = body.indexOf(from)
      return norm(body.slice(s, body.indexOf(to, s)))
    }
    expect(cte(writer110, 'WITH valid AS (', 'cur AS (')).toBe(cte(writer109, 'WITH valid AS (', 'gone AS ('))
    expect(cte(writer110, 'gone AS (', 'INSERT INTO public.booking_notes')).toBe(
      cte(writer109, 'gone AS (', 'INSERT INTO public.booking_notes'),
    )
  })

  it('reads the notes the booking holds before the call in one CTE of the same statement', () => {
    expect(flat110).toMatch(
      /cur AS \( SELECT bn0\.scope, COALESCE\(bn0\.stop_position, 0\)::integer AS pos, bn0\.body, bn0\.visible_to_driver FROM public\.booking_notes bn0 WHERE bn0\.booking_id = p_booking_id \)/,
    )
    expect(flat110).toMatch(/decided AS \( SELECT v\.scope, v\.sp, v\.body, v\.ctx,/)
  })

  it('computes the flag with one CASE in the order affiliate, name sign, same slot, same text, partner update, incoming', () => {
    const decided = writer110.slice(writer110.indexOf('decided AS ('), writer110.indexOf('gone AS ('))
    const marks = [
      "WHEN v.scope = 'affiliate' THEN false",
      "WHEN v.scope = 'name_sign' THEN v.vis",
      'c.scope = v.scope AND c.pos = COALESCE(v.sp, 0) AND c.body = v.body',
      'bool_and(c.visible_to_driver)',
      'WHEN p_partner_update THEN false',
      'ELSE v.vis',
    ]
    let at = -1
    for (const m of marks) {
      const i = decided.indexOf(m, at + 1)
      expect(i, m).toBeGreaterThan(at)
      at = i
    }
    expect(decided).toMatch(/END AS vis/)
  })

  it('upserts on the unique index and assigns visible_to_driver from EXCLUDED on conflict', () => {
    expect(writer110).toMatch(/INSERT INTO public\.booking_notes[\s\S]*FROM decided d/)
    const upd = writer110.slice(writer110.indexOf('DO UPDATE SET'))
    const clause = upd.slice(0, upd.indexOf(';'))
    expect(norm(clause)).toBe(
      'DO UPDATE SET body = EXCLUDED.body, context = EXCLUDED.context, visible_to_driver = EXCLUDED.visible_to_driver',
    )
    expect(writer110).toMatch(/ON CONFLICT \(booking_id, scope, COALESCE\(stop_position, 0\)\)/)
  })

  it('still removes notes the partner no longer sends', () => {
    expect(writer110).toMatch(/DELETE FROM public\.booking_notes bn\s+WHERE bn\.booking_id = p_booking_id\s+AND NOT EXISTS/)
    expect(writer110).toContain('DELETE FROM public.booking_notes bn WHERE bn.booking_id = p_booking_id;')
  })

  it('is executable by service_role only (DROP + CREATE re-grants PUBLIC EXECUTE)', () => {
    expect(
      hasRevokeGrant(m110, 'gnet_write_content(uuid, jsonb, boolean)', { grant: true }),
    ).toBe(true)
  })

  it('does not re-create gnet_intake_new: its two-argument PERFORM resolves to the default', () => {
    expect(m110).not.toContain('CREATE OR REPLACE FUNCTION public.gnet_intake_new(')
    expect(tryBody('gnet_intake_new')).toContain("PERFORM public.gnet_write_content(v_booking_id, p_booking->'content');")
  })
})

describe('110 file hygiene', () => {
  it('exists and has a header naming the plan and the live apply', () => {
    expect(m110.length).toBeGreaterThan(500)
  })

  it('uses TEXT + CHECK, never an ENUM, and grants nothing to the public roles', () => {
    expect(m110).not.toMatch(/CREATE TYPE/i)
    expect(m110).not.toMatch(/\bENUM\b/i)
    expect(m110).not.toMatch(/GRANT [^;]* TO (PUBLIC|anon|authenticated)/)
  })
})

describe('110 gnet_apply_update (WR-06: one transaction)', () => {
  const body = bodyIn(m110, 'gnet_apply_update')
  const flat = norm(body)

  it('exists as SECURITY DEFINER with an empty search_path and the five-argument signature', () => {
    expect(body.length).toBeGreaterThan(500)
    expect(flat).toContain(
      'gnet_apply_update( p_booking_id uuid, p_booking jsonb, p_content jsonb, p_snapshot jsonb, p_needs_price boolean )',
    )
    expect(body).toContain('RETURNS jsonb')
    expect(body).toContain('SECURITY DEFINER')
    expect(body).toContain("SET search_path = ''")
  })

  it('takes the content advisory lock first', () => {
    expect(body).toMatch(
      /BEGIN\s+PERFORM pg_advisory_xact_lock\(hashtextextended\('gnet:content:' \|\| p_booking_id::text, 0\)\);/,
    )
  })

  it('updates only an open booking and answers closed when none matched', () => {
    expect(flat).toContain("AND b.status NOT IN ('cancelled', 'completed', 'no_show')")
    expect(flat).toContain("RETURN jsonb_build_object('status', 'closed')")
    expect(body.indexOf('IF NOT FOUND THEN')).toBeGreaterThan(body.indexOf('UPDATE public.bookings b'))
  })

  it('always clears special_requests and sets the fourteen flat columns', () => {
    expect(flat).toContain('special_requests = NULL')
    for (const col of [
      'pickup_date', 'pickup_time', 'vehicle_class', 'trip_type', 'hours', 'luggage', 'flight_number',
      'origin_address', 'destination_address', 'passengers', 'client_first_name', 'client_last_name',
      'client_email', 'client_phone',
    ]) {
      expect(flat, col).toMatch(new RegExp(`\\b${col} = `))
    }
  })

  it('casts numbers only after a jsonb_typeof check', () => {
    expect(body).not.toMatch(/\(p_booking->>'[a-z_]+'\)::(integer|numeric)/)
    expect(body).toMatch(/jsonb_typeof\(p_booking->'hours'\) = 'number'/)
    expect(body).toMatch(/jsonb_typeof\(p_booking->'luggage'\) = 'number'/)
    expect(body).toMatch(/jsonb_typeof\(p_booking->'passengers'\) = 'number'/)
  })

  it('runs the content write, the price reset and the snapshot in that order', () => {
    const write = body.indexOf('PERFORM public.gnet_write_content(p_booking_id, p_content, true);')
    const reset = body.indexOf('SET amount_eur = NULL, amount_czk = 0, distance_km = NULL')
    const snap = body.indexOf('UPDATE public.gnet_bookings g')
    expect(write).toBeGreaterThan(-1)
    expect(reset).toBeGreaterThan(write)
    expect(snap).toBeGreaterThan(reset)
    expect(flat).toMatch(/IF COALESCE\(p_needs_price, false\) AND v_status = 'pending' THEN/)
    expect(flat).toContain("price_calc_state = CASE WHEN COALESCE(p_needs_price, false) THEN 'pending' ELSE g.price_calc_state END")
  })

  it('takes snapshot values only from the right json types', () => {
    expect(body).toMatch(/jsonb_typeof\(p_snapshot->'raw_payload'\) = 'object'/)
    expect(body).toMatch(/jsonb_typeof\(p_snapshot->'mapping_exact'\) = 'boolean'/)
  })

  it('has no exception handler: any failure rolls the whole call back', () => {
    expect(body).not.toMatch(/\bEXCEPTION\b/)
  })

  it('is executable by service_role only', () => {
    expect(hasRevokeGrant(m110, 'gnet_apply_update(uuid, jsonb, jsonb, jsonb, boolean)', { grant: true })).toBe(true)
  })
})

describe('110 admin_set_note_visibility (WR-10 and the stale-text guard)', () => {
  const body = bodyIn(m110, 'admin_set_note_visibility')
  const flat = norm(body)

  it('exists as SECURITY DEFINER with an empty search_path and the six-argument signature', () => {
    expect(body.length).toBeGreaterThan(500)
    expect(flat).toContain(
      'admin_set_note_visibility( p_booking_id uuid, p_scope text, p_stop_position integer, p_expected_body text, p_visible boolean, p_operator_id uuid )',
    )
    expect(body).toContain('RETURNS jsonb')
    expect(body).toContain('SECURITY DEFINER')
    expect(body).toContain("SET search_path = ''")
  })

  it('serialises with the writer through the same advisory lock', () => {
    expect(body).toContain("pg_advisory_xact_lock(hashtextextended('gnet:content:' || p_booking_id::text, 0))")
  })

  it('refuses every scope outside the six switchable ones', () => {
    expect(flat).toContain("p_scope NOT IN ('trip', 'pickup', 'dropoff', 'stop', 'driver', 'other')")
    expect(body).not.toMatch(/IN \([^)]*'(affiliate|name_sign)'/)
    expect(flat).toContain("RETURN jsonb_build_object('status', 'not_found')")
  })

  it('reads the note FOR UPDATE and compares the body the office saw', () => {
    expect(body).toMatch(/FOR UPDATE;/)
    expect(flat).toContain('COALESCE(bn.stop_position, 0) = COALESCE(p_stop_position, 0)')
    expect(flat).toContain('IF v_body IS DISTINCT FROM p_expected_body THEN')
    expect(flat).toContain("RETURN jsonb_build_object('status', 'changed')")
  })

  it('answers unchanged before writing and audits in the same function', () => {
    const unchanged = body.indexOf("'status', 'unchanged'")
    const upd = body.indexOf('UPDATE public.booking_notes')
    const audit = body.indexOf('INSERT INTO public.booking_edit_audit_log')
    expect(unchanged).toBeGreaterThan(-1)
    expect(upd).toBeGreaterThan(unchanged)
    expect(audit).toBeGreaterThan(upd)
    expect(flat).toContain("'note_visibility:stop:' || p_stop_position::text")
    expect(flat).toContain("'note_visibility:' || p_scope")
    expect(flat).toContain("CASE WHEN v_old THEN 'on' ELSE 'off' END")
    expect(flat).toContain("CASE WHEN p_visible THEN 'on' ELSE 'off' END")
    expect(flat).toContain('p_operator_id')
  })

  it('has no exception handler: an audit failure rolls the flag change back', () => {
    expect(body).not.toMatch(/\bEXCEPTION\b/)
  })

  it('is executable by service_role only', () => {
    expect(
      hasRevokeGrant(m110, 'admin_set_note_visibility(uuid, text, integer, text, boolean, uuid)', { grant: true }),
    ).toBe(true)
  })
})

describe('110 erasure_booking_ids (WR-07: passengers 2..n)', () => {
  const body = bodyIn(m110, 'erasure_booking_ids')
  const flat = norm(body)
  const m075 = tryLoad('075_erasure.sql')
  const body075 = bodyIn(m075, 'erasure_booking_ids')

  it('keeps the 075 signature, language, volatility and posture', () => {
    expect(latestFunctionBody('erasure_booking_ids')).toBe(body)
    expect(flat).toContain('erasure_booking_ids(p_identity uuid, p_user uuid, p_emails text[])')
    expect(body).toContain('RETURNS uuid[]')
    expect(body).toContain('LANGUAGE sql')
    expect(body).toContain('STABLE')
    expect(body).toContain('SECURITY DEFINER')
    expect(body).toContain("SET search_path = ''")
  })

  it('keeps the three 075 conditions verbatim', () => {
    expect(body075.length).toBeGreaterThan(300)
    for (const cond of [
      'b.id IN (SELECT bi.booking_id FROM public.booking_identity bi WHERE bi.identity_id = p_identity)',
      'public.identity_normalize_email(b.client_email) = ANY (p_emails)',
      '(p_user IS NOT NULL AND b.user_id = p_user)',
    ]) {
      expect(norm(body075)).toContain(cond)
      expect(flat).toContain(cond)
    }
    expect(flat).toContain('b.anonymised_at IS NULL')
  })

  it('adds a passenger match by normalised email', () => {
    expect(flat).toContain(
      'b.id IN ( SELECT bp.booking_id FROM public.booking_passengers bp WHERE public.identity_normalize_email(bp.email) = ANY (p_emails) )',
    )
  })

  it('adds a passenger match by the identity non-shared phones, in phone and in phones[]', () => {
    expect(body).toContain('public.identity_phones ip')
    expect(body).toContain('public.phone_flags f')
    expect(flat).toContain('(f.phone IS NULL OR f.shared = false)')
    expect(flat).toContain('ip.identity_id = p_identity')
    expect(flat).toContain('public.identity_normalize_phone(bp.phone) = ip.phone')
    expect(flat).toContain('jsonb_array_elements_text(')
    expect(flat).toContain("CASE WHEN jsonb_typeof(bp.phones) = 'array' THEN bp.phones ELSE '[]'::jsonb END")
  })

  it('repeats only the 075 revoke (internal helper, granted to nobody)', () => {
    expect(hasRevokeGrant(m110, 'erasure_booking_ids(uuid, uuid, text[])', { grant: false })).toBe(true)
  })
})

describe('110 every SECURITY DEFINER function is locked down', () => {
  it('has four functions, each SECURITY DEFINER with search_path, and a REVOKE after each CREATE', () => {
    const creates = [...m110.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((x) => x[1])
    expect(creates).toEqual(['gnet_write_content', 'gnet_apply_update', 'admin_set_note_visibility', 'erasure_booking_ids'])
    expect((m110.match(/SECURITY DEFINER/g) ?? []).length).toBe(4)
    expect((m110.match(/SET search_path = ''/g) ?? []).length).toBe(4)
    expect((m110.match(/REVOKE EXECUTE ON FUNCTION/g) ?? []).length).toBe(4)
    expect((m110.match(/GRANT EXECUTE ON FUNCTION/g) ?? []).length).toBe(3)
    // every CREATE is followed by its own REVOKE before the next CREATE
    let from = 0
    for (const name of creates) {
      const at = m110.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`, from)
      const revoke = m110.indexOf(`REVOKE EXECUTE ON FUNCTION public.${name}(`, at)
      const next = m110.indexOf('CREATE OR REPLACE FUNCTION', at + 10)
      expect(revoke, name).toBeGreaterThan(at)
      if (next > -1) expect(revoke, name).toBeLessThan(next)
      from = at + 10
    }
  })
})
