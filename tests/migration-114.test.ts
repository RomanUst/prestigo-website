// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { latestFunctionBody, loadMigration } from './helpers/latest-migration'

// Phase 98, plan 98-02: comment-stripped text contract of migration 114 (gnet_close_lines_correction).
// It adds the close versions table, the SQL recompute of the charge lines (D-19), the first close with lines, the
// corrected CLOSE inside 30 days (D-21) and, through two re-created Phase 97 functions, the one narrow exception that
// lets a CLOSE correction pass an exchange closed by CLOSE.
// Nothing here touches a database; the live proof is the rolled-back smoke 98-02-smoke-114.sql (run by plan 98-17).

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

function hasRevokeGrant(sql: string, sig: string): boolean {
  const revoke = `REVOKE EXECUTE ON FUNCTION public.${sig} FROM PUBLIC, anon, authenticated;`
  const grant = `GRANT EXECUTE ON FUNCTION public.${sig} TO service_role;`
  return sql.includes(revoke) && sql.includes(grant)
}

/** Applies `from` -> `to` on a normalised text and fails loudly when the anchor is missing or not unique. */
function swap(text: string, from: string, to: string): string {
  expect(text.split(from).length - 1, `anchor not unique: ${from}`).toBe(1)
  return text.replace(from, to)
}

const m111 = tryLoad('111_gnet_status_pushes.sql')
const m112 = tryLoad('112_gnet_push_review_fixes.sql')
const m114 = tryLoad('114_gnet_close_lines_correction.sql')

const CARVE = "AND (NOT v_correction_only OR (s.kind = 'update' AND s.code = 'CLOSE'))"

describe('114: scope of the file', () => {
  it('exists and is not trivially small', () => {
    expect(m114.length).toBeGreaterThan(5000)
  })

  it('uses TEXT + CHECK, never an ENUM type', () => {
    expect(m114).not.toMatch(/CREATE\s+TYPE/i)
  })

  it('creates exactly the three new functions and re-creates exactly claim and manual re-send', () => {
    const names = [...m114.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1])
    expect(names.sort()).toEqual([
      'gnet_close_correct',
      'gnet_close_lines_total',
      'gnet_close_trip_lines',
      'gnet_push_claim',
      'gnet_push_manual_resend',
    ])
  })

  it('does not re-create gnet_push_record or gnet_push_plan, so a delivered correction never closes the exchange again', () => {
    expect(m114).not.toContain('CREATE OR REPLACE FUNCTION public.gnet_push_record(')
    expect(m114).not.toContain('CREATE OR REPLACE FUNCTION public.gnet_push_plan(')
    expect(m114).not.toContain('CREATE OR REPLACE FUNCTION public.gnet_close_trip(')
    expect(m114).not.toMatch(/exchange_closed_at\s*=/)
    expect(m114).not.toMatch(/exchange_closed_code\s*=/)
  })

  it('never assigns the agreed partner price (D-19, 97 D-22)', () => {
    expect(m114).not.toMatch(/agreed_amount_eur\s*=/)
    expect(m114).not.toMatch(/SET[^;]*agreed_amount_eur/)
  })

  it('does not alter the live ledger table or any 111/112 object other than through the two functions', () => {
    expect(m114).not.toMatch(/ALTER TABLE public\.gnet_status_pushes/)
    expect(m114).not.toMatch(/DROP FUNCTION/)
    expect(m114).not.toMatch(/gnet_status_pushes_once/)
  })

  it('every function is SECURITY DEFINER with an empty search_path', () => {
    for (const n of [
      'gnet_close_lines_total',
      'gnet_close_trip_lines',
      'gnet_close_correct',
      'gnet_push_claim',
      'gnet_push_manual_resend',
    ]) {
      const body = bodyIn(m114, n)
      expect(body.length, n).toBeGreaterThan(300)
      expect(body, n).toContain('SECURITY DEFINER')
      expect(body, n).toContain("SET search_path = ''")
    }
  })

  it('revokes PUBLIC, anon, authenticated and grants service_role with exact signatures', () => {
    for (const sig of [
      'gnet_close_trip_lines(uuid, numeric, jsonb, text)',
      'gnet_close_correct(uuid, numeric, jsonb, text)',
      'gnet_push_claim(uuid, integer)',
      'gnet_push_manual_resend(uuid)',
    ]) {
      expect(hasRevokeGrant(m114, sig), sig).toBe(true)
    }
  })

  it('the internal recompute helper is callable by nobody: revoked from service_role too, no GRANT line', () => {
    expect(m114).toContain(
      'REVOKE EXECUTE ON FUNCTION public.gnet_close_lines_total(numeric, jsonb) FROM PUBLIC, anon, authenticated;',
    )
    expect(m114).toContain('REVOKE EXECUTE ON FUNCTION public.gnet_close_lines_total(numeric, jsonb) FROM service_role;')
    expect(m114).not.toContain('GRANT EXECUTE ON FUNCTION public.gnet_close_lines_total')
  })

  it('every function body ends with $$; on its own line', () => {
    const count = (m114.match(/\n\$\$;/g) ?? []).length
    expect(count).toBe(5)
  })
})

describe('114 task 1: gnet_close_versions', () => {
  const flat = norm(m114)

  it('has the columns, the CHECKs and the foreign keys', () => {
    expect(flat).toContain('CREATE TABLE IF NOT EXISTS public.gnet_close_versions')
    expect(flat).toContain('booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE')
    expect(flat).toContain('version integer NOT NULL CHECK (version >= 1)')
    expect(flat).toContain('base_eur numeric(10,2) NOT NULL CHECK (base_eur > 0 AND base_eur <= 100000)')
    expect(flat).toContain("lines jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(lines) = 'array')")
    expect(flat).toContain('total_eur numeric(10,2) NOT NULL CHECK (total_eur > 0 AND total_eur <= 100000)')
    expect(flat).toContain('created_by text CHECK (created_by IS NULL OR char_length(created_by) <= 254)')
    expect(flat).toContain('ledger_row_id uuid REFERENCES public.gnet_status_pushes(id) ON DELETE SET NULL')
    expect(flat).toContain('CONSTRAINT gnet_close_versions_booking_version_key UNIQUE (booking_id, version)')
    expect(flat).toContain('CREATE INDEX IF NOT EXISTS gnet_close_versions_booking_idx ON public.gnet_close_versions (booking_id, version DESC)')
  })

  it('is deny-all: RLS on, four closed policies, anon and authenticated revoked', () => {
    expect(flat).toContain('ALTER TABLE public.gnet_close_versions ENABLE ROW LEVEL SECURITY;')
    for (const [op, clause] of [
      ['read', 'FOR SELECT USING (false)'],
      ['insert', 'FOR INSERT WITH CHECK (false)'],
      ['update', 'FOR UPDATE USING (false)'],
      ['delete', 'FOR DELETE USING (false)'],
    ]) {
      expect(flat, op).toContain(`CREATE POLICY gnet_close_versions_no_public_${op} ON public.gnet_close_versions ${clause};`)
    }
    expect(flat).toContain('REVOKE ALL ON public.gnet_close_versions FROM anon, authenticated;')
  })
})

describe('114 task 1: gnet_close_lines_total (D-17, D-18, D-19)', () => {
  const body = bodyIn(m114, 'gnet_close_lines_total')
  const flatBody = norm(body)

  it('has the signature and returns numeric', () => {
    expect(flatBody).toContain('gnet_close_lines_total( p_base numeric, p_lines jsonb )')
    expect(body).toContain('RETURNS numeric')
  })

  it('recomputes charged minutes, blocks and amount in numeric, with no float', () => {
    expect(flatBody).toContain('v_charged := greatest(0, v_minutes - v_free);')
    expect(flatBody).toContain('v_blocks := ceil(v_charged / 15.0)::integer;')
    expect(flatBody).toContain('v_amount := round(v_blocks * v_rate, 2);')
    expect(flatBody).not.toMatch(/double precision|\bfloat|::real/i)
  })

  it('refuses a stored value that differs from the recomputation', () => {
    expect(flatBody).toContain("(v_line ->> 'charged_minutes')::numeric <> v_charged")
    expect(flatBody).toContain("(v_line ->> 'blocks')::numeric <> v_blocks")
    expect(flatBody).toContain("(v_line ->> 'amount_eur')::numeric <> v_amount")
  })

  it('enforces the line rules: kinds, positions, free minutes, minutes, line count, pickups', () => {
    expect(flatBody).toContain("v_kind NOT IN ('pickup', 'stop')")
    expect(flatBody).toContain('jsonb_array_length(p_lines) > 21')
    expect(flatBody).toContain('v_minutes < 0 OR v_minutes > 480')
    expect(flatBody).toContain('v_free > 240')
    expect(flatBody).toContain('v_free <> 0')
    expect(flatBody).toContain('v_pickups > 1')
    expect(flatBody).toContain('v_pos = ANY (v_seen)')
    expect(flatBody).toContain("::numeric < 1 OR (v_line ->> 'position')::numeric > 20")
    expect(flatBody).toContain('v_rate < 0')
  })

  it('returns round(base, 2) plus the sum, NULL for an out-of-range base or total', () => {
    expect(flatBody).toContain('v_total := round(p_base, 2) + v_sum;')
    expect(flatBody).toContain('p_base IS NULL OR round(p_base, 2) <= 0 OR round(p_base, 2) > 100000')
    expect(flatBody).toContain('v_total <= 0 OR v_total > 100000')
    expect(flatBody).toMatch(/WHEN data_exception THEN RETURN NULL;/)
  })
})

describe('114 task 1: gnet_close_trip_lines', () => {
  const body = bodyIn(m114, 'gnet_close_trip_lines')
  const flatBody = norm(body)

  it('has the signature and locks the booking row first', () => {
    expect(flatBody).toContain(
      'gnet_close_trip_lines( p_booking_id uuid, p_base_eur numeric, p_lines jsonb, p_actor text )',
    )
    expect(body).toMatch(/FROM public\.gnet_bookings g\s+WHERE g\.booking_id = p_booking_id\s+FOR UPDATE;/)
  })

  it('keeps every gate of gnet_close_trip, in order, and adds bad_lines', () => {
    const order = ['not_gnet', 'exchange_closed', 'bad_lines', 'not_completed', 'already_closing'].map((r) =>
      flatBody.indexOf(`'reason', '${r}'`),
    )
    for (const i of order) expect(i).toBeGreaterThan(0)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(flatBody).toContain("v_status IS DISTINCT FROM 'completed'")
    expect(flatBody).toContain("s.kind = 'status' AND s.code = 'CLOSE' AND s.state <> 'superseded'")
  })

  it('recomputes the total in SQL and refuses a NULL total', () => {
    expect(flatBody).toContain('v_total := public.gnet_close_lines_total(p_base_eur, p_lines);')
    expect(flatBody).toContain('IF v_total IS NULL THEN')
  })

  it("plans CLOSE through gnet_push_plan with extras {version 1, total_eur}", () => {
    expect(body).toMatch(/gnet_push_plan\(\s*p_booking_id,\s*'CLOSE'/)
    expect(flatBody).toContain("jsonb_build_object('version', 1, 'total_eur', v_total::text)")
  })

  it('stores version 1 linked to the live CLOSE status row and the total in closed_total_eur', () => {
    expect(flatBody).toContain(
      'INSERT INTO public.gnet_close_versions (booking_id, version, base_eur, lines, total_eur, created_by, ledger_row_id) VALUES (p_booking_id, 1, round(p_base_eur, 2), p_lines, v_total, left(p_actor, 254), v_ledger);',
    )
    expect(flatBody).toContain("s.kind = 'status' AND s.code = 'CLOSE' AND s.state <> 'superseded'")
    expect(flatBody).toContain('SET closed_total_eur = v_total')
  })

  it('answers the shared result shape', () => {
    for (const k of ['status', 'reason', 'version', 'closed_total_eur', 'correctable_until', 'watchdog_key']) {
      expect(body, k).toContain(`'${k}'`)
    }
    for (const r of ['planned', 'refused']) expect(body, r).toContain(`'${r}'`)
  })
})

describe('114 task 1: gnet_close_correct (D-21, D-22)', () => {
  const body = bodyIn(m114, 'gnet_close_correct')
  const flatBody = norm(body)

  it('has the signature and locks the booking row first', () => {
    expect(flatBody).toContain('gnet_close_correct( p_booking_id uuid, p_base_eur numeric, p_lines jsonb, p_actor text )')
    expect(body).toMatch(/WHERE g\.booking_id = p_booking_id\s+FOR UPDATE;/)
  })

  it('refuses not_gnet, not_closed, window_over and bad_lines, in that order', () => {
    const order = ['not_gnet', 'not_closed', 'window_over', 'bad_lines'].map((r) => flatBody.indexOf(`'reason', '${r}'`))
    for (const i of order) expect(i).toBeGreaterThan(0)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  it("is open only for an exchange closed with CLOSE, for at most 30 days (the boundary itself is accepted)", () => {
    expect(flatBody).toContain("v_closed_at IS NULL OR v_closed_code IS DISTINCT FROM 'CLOSE'")
    expect(flatBody).toContain("IF now() > v_closed_at + interval '30 days' THEN")
    expect(flatBody).not.toContain("now() >= v_closed_at + interval '30 days'")
  })

  it('supersedes only unsent correction rows (never a delivered or sending one)', () => {
    expect(flatBody).toContain(
      "UPDATE public.gnet_status_pushes s SET state = 'superseded', lease_until = NULL, next_attempt_at = NULL WHERE s.booking_id = p_booking_id AND s.kind = 'update' AND s.code = 'CLOSE' AND s.state IN ('pending', 'failed', 'exhausted', 'refused');",
    )
  })

  it('writes a legacy version-1 snapshot (base = closed total, else agreed price) before the first correction', () => {
    expect(flatBody).toContain('v_legacy_base := COALESCE(v_closed_total, v_agreed);')
    expect(flatBody).toContain("round(v_legacy_base, 2), '[]'::jsonb, round(v_legacy_base, 2), 'legacy', v_legacy_ledger")
    expect(flatBody).toContain('v_next := 2;')
    expect(flatBody).toContain("s.kind = 'status' AND s.code = 'CLOSE' AND s.state = 'delivered'")
  })

  it('validates the lines before it writes anything (a refusal leaves no snapshot behind)', () => {
    expect(flatBody.indexOf('public.gnet_close_lines_total(p_base_eur, p_lines)')).toBeGreaterThan(0)
    expect(flatBody.indexOf('public.gnet_close_lines_total(p_base_eur, p_lines)')).toBeLessThan(
      flatBody.indexOf('INSERT INTO public.gnet_close_versions'),
    )
    expect(flatBody.indexOf("'reason', 'bad_lines'")).toBeLessThan(flatBody.indexOf('INSERT INTO public.gnet_close_versions'))
  })

  it("inserts one 'update' ledger row for CLOSE (pending, extras {version, total_eur}), never through gnet_push_plan", () => {
    expect(flatBody).toContain(
      "INSERT INTO public.gnet_status_pushes (booking_id, code, kind, state, extras) VALUES (p_booking_id, 'CLOSE', 'update', 'pending', jsonb_build_object('version', v_next, 'total_eur', v_total::text)) RETURNING id INTO v_ledger;",
    )
    expect(body).not.toContain('gnet_push_plan')
  })

  it('stores the new version linked to the ledger row and moves closed_total_eur', () => {
    expect(flatBody).toContain(
      'VALUES (p_booking_id, v_next, round(p_base_eur, 2), p_lines, v_total, left(p_actor, 254), v_ledger);',
    )
    expect(flatBody).toContain('SET closed_total_eur = v_total')
  })

  it('enqueues the gnet.push watchdog with the same key builder as gnet_push_plan', () => {
    expect(body).toMatch(/outbox_enqueue\(\s*'gnet\.push'/)
    expect(flatBody).toContain(
      "v_key := 'gnet.push:' || p_booking_id::text || ':s' || floor(extract(epoch from now()))::bigint::text;",
    )
    expect(flatBody).toContain("PERFORM public.outbox_enqueue( 'gnet.push', 'booking', p_booking_id, v_key, now() + interval '60 seconds' );")
  })

  it('answers the shared result shape', () => {
    for (const k of ['status', 'reason', 'version', 'closed_total_eur', 'correctable_until', 'watchdog_key']) {
      expect(body, k).toContain(`'${k}'`)
    }
  })
})

describe('114 task 1: gnet_push_claim carve-out (D-21, the exception to 97 D-17)', () => {
  const claim = norm(bodyIn(m114, 'gnet_push_claim'))
  const claim112 = norm(bodyIn(m112, 'gnet_push_claim'))

  it('is the latest definition of gnet_push_claim', () => {
    expect((m114.match(/CREATE OR REPLACE FUNCTION public\.gnet_push_claim\(/g) ?? []).length).toBe(1)
    expect(norm(tryBody('gnet_push_claim'))).toBe(claim)
  })

  it('equals the 112 body apart from the four carve-out edits', () => {
    expect(claim112.length).toBeGreaterThan(1500)
    let expected = claim112
    expected = swap(
      expected,
      'v_closed_at timestamptz; v_status text;',
      'v_closed_at timestamptz; v_closed_code text; v_correction_only boolean := false; v_status text;',
    )
    expected = swap(
      expected,
      'SELECT g.exchange_closed_at INTO v_closed_at FROM',
      'SELECT g.exchange_closed_at, g.exchange_closed_code INTO v_closed_at, v_closed_code FROM',
    )
    expected = swap(
      expected,
      "IF v_closed_at IS NOT NULL THEN RETURN jsonb_build_object('row', NULL, 'reason', 'exchange_closed', 'code', NULL, 'next_attempt_at', NULL); END IF;",
      "IF v_closed_at IS NOT NULL THEN IF v_closed_code IS DISTINCT FROM 'CLOSE' THEN RETURN jsonb_build_object('row', NULL, 'reason', 'exchange_closed', 'code', NULL, 'next_attempt_at', NULL); END IF; v_correction_only := true; END IF;",
    )
    expected = swap(
      expected,
      "AND s.state IN ('pending', 'sending', 'failed', 'exhausted', 'refused') ORDER BY s.seq LIMIT 1; IF NOT FOUND THEN RETURN jsonb_build_object('row', NULL, 'reason', 'nothing_open', 'code', NULL, 'next_attempt_at', NULL); END IF;",
      `AND s.state IN ('pending', 'sending', 'failed', 'exhausted', 'refused') ${CARVE} ORDER BY s.seq LIMIT 1; IF NOT FOUND THEN IF v_correction_only THEN RETURN jsonb_build_object('row', NULL, 'reason', 'exchange_closed', 'code', NULL, 'next_attempt_at', NULL); END IF; RETURN jsonb_build_object('row', NULL, 'reason', 'nothing_open', 'code', NULL, 'next_attempt_at', NULL); END IF;`,
    )
    expect(claim).toBe(expected)
  })

  it('lets a CLOSE-closed exchange hand out only kind update + code CLOSE, and any other closed exchange nothing', () => {
    expect(claim).toContain("s.kind = 'update' AND s.code = 'CLOSE'")
    expect(claim).toContain("IF v_closed_code IS DISTINCT FROM 'CLOSE' THEN RETURN jsonb_build_object('row', NULL, 'reason', 'exchange_closed'")
    expect(claim).toContain('v_correction_only := true;')
  })

  it('keeps the lease fence and the positive-lease guard of 112', () => {
    expect(claim).toContain("IF p_lease_seconds IS NULL OR p_lease_seconds <= 0 THEN RAISE EXCEPTION 'gnet_push_claim: lease must be positive'; END IF;")
    expect(claim).toContain("'lease_until', v_lease")
  })
})

describe('114 task 2: gnet_push_manual_resend carve-out (D-21, D-12)', () => {
  const resend = norm(bodyIn(m114, 'gnet_push_manual_resend'))
  const resend111 = norm(bodyIn(m111, 'gnet_push_manual_resend'))

  it('is the latest definition of gnet_push_manual_resend', () => {
    expect((m114.match(/CREATE OR REPLACE FUNCTION public\.gnet_push_manual_resend\(/g) ?? []).length).toBe(1)
    expect(norm(tryBody('gnet_push_manual_resend'))).toBe(resend)
  })

  it('equals the 111 body apart from the carve-out edits', () => {
    expect(resend111.length).toBeGreaterThan(900)
    let expected = resend111
    expected = swap(
      expected,
      'v_closed_at timestamptz; v_reset integer;',
      'v_closed_at timestamptz; v_closed_code text; v_correction_only boolean := false; v_reset integer;',
    )
    expected = swap(
      expected,
      'SELECT g.exchange_closed_at INTO v_closed_at FROM',
      'SELECT g.exchange_closed_at, g.exchange_closed_code INTO v_closed_at, v_closed_code FROM',
    )
    expected = swap(
      expected,
      "IF v_closed_at IS NOT NULL THEN RETURN jsonb_build_object('status', 'closed', 'reset', 0, 'open', 0, 'watchdog_key', NULL); END IF;",
      "IF v_closed_at IS NOT NULL THEN IF v_closed_code IS DISTINCT FROM 'CLOSE' OR now() > v_closed_at + interval '30 days' THEN RETURN jsonb_build_object('status', 'closed', 'reset', 0, 'open', 0, 'watchdog_key', NULL); END IF; v_correction_only := true; END IF;",
    )
    expected = swap(
      expected,
      's.lease_until <= now()))); GET DIAGNOSTICS',
      `s.lease_until <= now()))) ${CARVE}; GET DIAGNOSTICS`,
    )
    expected = swap(
      expected,
      'FROM public.gnet_status_pushes s WHERE s.booking_id = p_booking_id; IF v_reset = 0',
      `FROM public.gnet_status_pushes s WHERE s.booking_id = p_booking_id ${CARVE}; IF v_reset = 0`,
    )
    expect(resend).toBe(expected)
  })

  it('answers closed outside CLOSE or after 30 days, and restricts reset and counts to CLOSE corrections', () => {
    expect(resend).toContain("v_closed_code IS DISTINCT FROM 'CLOSE' OR now() > v_closed_at + interval '30 days'")
    expect((resend.match(/s\.kind = 'update' AND s\.code = 'CLOSE'/g) ?? []).length).toBe(2)
  })

  it('never writes the delivered state and enqueues the watchdog', () => {
    expect(resend).not.toMatch(/SET state = 'delivered'/)
    expect(resend).toContain("PERFORM public.outbox_enqueue( 'gnet.push', 'booking', p_booking_id, v_key, now() + interval '60 seconds' );")
  })

  it('states REVOKE and GRANT again (a re-created definer function regains PUBLIC EXECUTE)', () => {
    expect(m114).toContain('GRANT EXECUTE ON FUNCTION public.gnet_push_manual_resend(uuid) TO service_role;')
  })
})
