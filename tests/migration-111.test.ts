// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { latestFunctionBody, loadMigration } from './helpers/latest-migration'

// Phase 97 plan 97-01: comment-stripped text contract of migration 111 (gnet_status_pushes): the per-code delivery
// ledger and the SECURITY DEFINER functions that decide what goes to GNet, in which order, how often it is retried and
// when the exchange is over (STAT-01, STAT-02, STAT-09, STAT-10).
// Nothing here touches a database; the live proof is the rolled-back smoke 97-01-smoke-111.sql (plan 97-03).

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

/** Quoted literals of the `<constraint> CHECK (<column> IN (...))` inside one migration text, uppercase allowed. */
function checkList(sql: string, constraint: string): string[] {
  const re = new RegExp(`${constraint}\\s+CHECK\\s*\\(\\s*\\w+\\s+IN\\s*\\(([\\s\\S]*?)\\)\\s*\\)`)
  const m = re.exec(sql)
  if (!m) return []
  return [...m[1].matchAll(/'([A-Za-z_]+)'/g)].map((x) => x[1])
}

function hasRevokeGrant(sql: string, sig: string): boolean {
  const revoke = `REVOKE EXECUTE ON FUNCTION public.${sig} FROM PUBLIC, anon, authenticated;`
  const grant = `GRANT EXECUTE ON FUNCTION public.${sig} TO service_role;`
  return sql.includes(revoke) && sql.includes(grant)
}

const m111 = tryLoad('111_gnet_status_pushes.sql')
const flat = norm(m111)

const CODES = [
  'CONFIRMED',
  'ASSIGNED',
  'EN_ROUTE',
  'ON_LOCATION',
  'PASSENGER_ON_BOARD',
  'COMPLETE',
  'CLOSE',
  'CANCEL',
  'REJECT',
  'NO_SHOW',
]

describe('111 task 1: the ledger table', () => {
  const table = (() => {
    const s = m111.indexOf('CREATE TABLE IF NOT EXISTS public.gnet_status_pushes')
    return s < 0 ? '' : norm(m111.slice(s, m111.indexOf('\n);', s) + 3))
  })()

  it('creates public.gnet_status_pushes with every column of the contract', () => {
    expect(table.length).toBeGreaterThan(200)
    for (const col of [
      'id uuid PRIMARY KEY',
      'booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE',
      'seq bigint GENERATED ALWAYS AS IDENTITY',
      'code text NOT NULL',
      'kind text NOT NULL DEFAULT \'status\'',
      'state text NOT NULL DEFAULT \'pending\'',
      'failed_attempts integer NOT NULL DEFAULT 0',
      'last_error text',
      'last_attempt_at timestamptz',
      'next_attempt_at timestamptz',
      'delivered_at timestamptz',
      'lease_until timestamptz',
      'extras jsonb NOT NULL DEFAULT \'{}\'::jsonb',
      'created_at timestamptz NOT NULL DEFAULT now()',
    ]) {
      expect(table, col).toContain(col)
    }
  })

  it('caps the free-text error at 400 characters and the attempt counter at zero or more', () => {
    expect(table).toContain('CHECK (failed_attempts >= 0)')
    expect(table).toContain('CHECK (last_error IS NULL OR char_length(last_error) <= 400)')
  })

  it('pins exactly the ten codes, the seven states and the two kinds with TEXT + CHECK (no ENUM)', () => {
    expect(checkList(m111, 'gnet_status_pushes_code_check')).toEqual(CODES)
    expect(checkList(m111, 'gnet_status_pushes_state_check')).toEqual([
      'pending',
      'sending',
      'delivered',
      'failed',
      'exhausted',
      'refused',
      'superseded',
    ])
    expect(checkList(m111, 'gnet_status_pushes_kind_check')).toEqual(['status', 'update'])
    expect(m111).not.toMatch(/CREATE TYPE/i)
  })

  it('makes a second live status row for one code impossible (partial unique index)', () => {
    expect(flat).toContain(
      "CREATE UNIQUE INDEX IF NOT EXISTS gnet_status_pushes_once ON public.gnet_status_pushes (booking_id, code) WHERE kind = 'status' AND state <> 'superseded';",
    )
    expect(flat).toContain(
      'CREATE INDEX IF NOT EXISTS gnet_status_pushes_booking_seq_idx ON public.gnet_status_pushes (booking_id, seq);',
    )
  })

  it('locks the table down: RLS on, four deny-all policies, no anon/authenticated privileges', () => {
    expect(m111).toContain('ALTER TABLE public.gnet_status_pushes ENABLE ROW LEVEL SECURITY;')
    for (const [op, clause] of [
      ['read', 'FOR SELECT USING (false)'],
      ['insert', 'FOR INSERT WITH CHECK (false)'],
      ['update', 'FOR UPDATE USING (false)'],
      ['delete', 'FOR DELETE USING (false)'],
    ] as const) {
      expect(flat).toContain(`CREATE POLICY gnet_status_pushes_no_public_${op} ON public.gnet_status_pushes ${clause};`)
    }
    expect(m111).toContain('REVOKE ALL ON public.gnet_status_pushes FROM anon, authenticated;')
  })
})

describe('111 task 1: the six gnet_bookings columns', () => {
  it('adds the exchange, decline and close columns additively', () => {
    for (const col of [
      'ADD COLUMN IF NOT EXISTS exchange_closed_at timestamptz',
      'ADD COLUMN IF NOT EXISTS exchange_closed_code text',
      'ADD COLUMN IF NOT EXISTS declined_at timestamptz',
      'ADD COLUMN IF NOT EXISTS decline_reason_code text',
      'ADD COLUMN IF NOT EXISTS decline_comment text',
      'ADD COLUMN IF NOT EXISTS closed_total_eur numeric(10,2)',
    ]) {
      expect(flat, col).toContain(col)
    }
  })

  it('lists the ten codes plus PARTNER_CANCEL for the closing code and the five decline reasons', () => {
    expect(checkList(m111, 'gnet_bookings_exchange_closed_code_check')).toEqual([...CODES, 'PARTNER_CANCEL'])
    expect(checkList(m111, 'gnet_bookings_decline_reason_code_check')).toEqual([
      'no_vehicle',
      'outside_area',
      'class_unavailable',
      'too_late',
      'other',
    ])
  })

  it('bounds the decline comment at 300 characters and the closing total to 0 < total <= 100000', () => {
    expect(flat).toContain('char_length(decline_comment) <= 300')
    expect(flat).toContain('closed_total_eur IS NULL OR (closed_total_eur > 0 AND closed_total_eur <= 100000)')
  })
})

describe('111 task 1: gnet_push_chain_rank', () => {
  const body = bodyIn(m111, 'gnet_push_chain_rank')

  it('is plain IMMUTABLE SQL with a fixed search_path and ranks the seven chain codes 1..7', () => {
    expect(body.length).toBeGreaterThan(100)
    expect(body).toContain('RETURNS integer')
    expect(body).toContain('LANGUAGE sql')
    expect(body).toContain('IMMUTABLE')
    expect(body).toContain("SET search_path = ''")
    const flatBody = norm(body)
    CODES.slice(0, 7).forEach((c, i) => expect(flatBody).toContain(`WHEN '${c}' THEN ${i + 1}`))
    expect(flatBody).toContain('ELSE NULL')
    for (const c of ['CANCEL', 'REJECT', 'NO_SHOW']) expect(flatBody).not.toContain(`WHEN '${c}'`)
  })
})

describe('111 task 1: gnet_push_plan', () => {
  const body = bodyIn(m111, 'gnet_push_plan')
  const flatBody = norm(body)

  it('has the contract signature and is SECURITY DEFINER with an empty search_path', () => {
    expect(body.length).toBeGreaterThan(1500)
    expect(flatBody).toContain(
      "gnet_push_plan( p_booking_id uuid, p_target text, p_kind text DEFAULT 'status', p_extras jsonb DEFAULT '{}'::jsonb )",
    )
    expect(body).toContain('RETURNS jsonb')
    expect(body).toContain('SECURITY DEFINER')
    expect(body).toContain("SET search_path = ''")
    expect((m111.match(/CREATE OR REPLACE FUNCTION public\.gnet_push_plan\(/g) ?? []).length).toBe(1)
  })

  it('locks the booking gnet_bookings row FOR UPDATE as its first statement (the per-booking mutex)', () => {
    expect(body).toMatch(/\bBEGIN\s+SELECT [^;]*FROM public\.gnet_bookings g\s+WHERE g\.booking_id = p_booking_id\s+FOR UPDATE;/)
  })

  it('refuses unknown codes and kinds with a raised exception', () => {
    expect(body).toContain("RAISE EXCEPTION 'gnet_push_plan: unknown code'")
  })

  it('returns the planned count, the reason and the watchdog key on every path', () => {
    for (const reason of [
      'no_row',
      'exchange_closed',
      'booking_closed',
      'booking_completed',
      'already_planned',
      'nothing_delivered',
      'covered_by_open',
    ]) {
      expect(body, reason).toContain(`'${reason}'`)
    }
    expect(body).toContain("jsonb_build_object('planned'")
    expect(body).toContain("'watchdog_key'")
  })

  it('allows only CANCEL or REJECT while cancelled, only NO_SHOW while no_show, no update once completed', () => {
    expect(flatBody).toMatch(/v_status = 'cancelled' THEN IF NOT \(p_kind = 'status' AND p_target IN \('CANCEL', 'REJECT'\)\)/)
    expect(flatBody).toMatch(/v_status = 'no_show' THEN IF NOT \(p_kind = 'status' AND p_target = 'NO_SHOW'\)/)
    expect(flatBody).toMatch(/v_status = 'completed' AND p_kind = 'update'/)
  })

  it('back-fills every chain code above the furthest planned rank up to the target, in rank order', () => {
    expect(flatBody).toContain("s.state <> 'superseded'")
    expect(flatBody).toMatch(/public\.gnet_push_chain_rank\(c\.code\) > v_max/)
    expect(flatBody).toMatch(/public\.gnet_push_chain_rank\(c\.code\) <= v_upto/)
    expect(flatBody).toMatch(/ORDER BY public\.gnet_push_chain_rank\(c\.code\)/)
    expect(flatBody).toMatch(/IF v_rank <= v_max THEN/)
    expect(body).toContain('ON CONFLICT DO NOTHING')
  })

  it('back-fills NO_SHOW only up to ON_LOCATION (rank 4)', () => {
    expect(flatBody).toMatch(/p_target = 'NO_SHOW' THEN[\s\S]*v_upto := 4;/)
  })

  it('supersedes pending, failed and exhausted rows when CANCEL or REJECT is planned (sending rows finish)', () => {
    expect(flatBody).toMatch(
      /SET state = 'superseded'[^;]*WHERE s\.booking_id = p_booking_id AND s\.state IN \('pending', 'failed', 'exhausted'\)/,
    )
  })

  it('plans one update row repeating the furthest delivered chain code, never CLOSE, only with nothing open', () => {
    expect(flatBody).toContain("s.state = 'delivered'")
    expect(flatBody).toMatch(/gnet_push_chain_rank\(s\.code\) BETWEEN 1 AND 6/)
    expect(flatBody).toMatch(/s\.state IN \('pending', 'failed', 'exhausted'\)/)
    expect(flatBody).toContain("'update'")
  })

  it('enqueues one gnet.push watchdog, keyed per second, available after 60 seconds, only when it inserted', () => {
    expect(flatBody).toContain("v_key := 'gnet.push:' || p_booking_id::text || ':s' || floor(extract(epoch from now()))::bigint::text;")
    expect(flatBody).toMatch(
      /PERFORM public\.outbox_enqueue\( 'gnet\.push', 'booking', p_booking_id, v_key, now\(\) \+ interval '60 seconds' \);/,
    )
    expect(flatBody).toMatch(/IF v_planned > 0 THEN/)
  })
})

describe('111 task 1: gnet_push_claim', () => {
  const body = bodyIn(m111, 'gnet_push_claim')
  const flatBody = norm(body)

  it('has the contract signature and the hardening', () => {
    expect(body.length).toBeGreaterThan(800)
    expect(flatBody).toContain('gnet_push_claim( p_booking_id uuid, p_lease_seconds integer )')
    expect(body).toContain('RETURNS jsonb')
    expect(body).toContain('SECURITY DEFINER')
    expect(body).toContain("SET search_path = ''")
  })

  it('locks the booking row and hands out only the head: the lowest seq among the five open states', () => {
    expect(body).toMatch(/FROM public\.gnet_bookings g\s+WHERE g\.booking_id = p_booking_id\s+FOR UPDATE;/)
    expect(flatBody).toContain("s.state IN ('pending', 'sending', 'failed', 'exhausted', 'refused')")
    expect(flatBody).toMatch(/ORDER BY s\.seq LIMIT 1/)
  })

  it('answers every refusal with a reason', () => {
    for (const reason of ['no_row', 'exchange_closed', 'nothing_open', 'busy', 'not_due', 'exhausted', 'refused']) {
      expect(body, reason).toContain(`'${reason}'`)
    }
  })

  it('takes a lease: state sending, lease_until from the lease seconds, last_attempt_at', () => {
    expect(flatBody).toContain("SET state = 'sending'")
    expect(flatBody).toContain('lease_until = now() + make_interval(secs => p_lease_seconds)')
    expect(flatBody).toContain('last_attempt_at = now()')
    expect(flatBody).toContain("jsonb_build_object( 'id'")
  })
})

describe('111 task 1: gnet_push_record', () => {
  const body = bodyIn(m111, 'gnet_push_record')
  const flatBody = norm(body)

  it('has the contract signature and the hardening', () => {
    expect(body.length).toBeGreaterThan(1200)
    expect(flatBody).toContain(
      'gnet_push_record( p_id uuid, p_result text, p_error text, p_retry_seconds integer, p_max_auto_retries integer )',
    )
    expect(body).toContain('RETURNS jsonb')
    expect(body).toContain('SECURITY DEFINER')
    expect(body).toContain("SET search_path = ''")
  })

  it('locks the booking row, then updates only a row that is still sending', () => {
    expect(body).toMatch(/FROM public\.gnet_bookings g\s+WHERE g\.booking_id = v_booking_id\s+FOR UPDATE;/)
    expect(flatBody).toMatch(/v_row\.state <> 'sending'/)
  })

  it('accepts only delivered, failed and refused', () => {
    expect(flatBody).toContain("p_result NOT IN ('delivered', 'failed', 'refused')")
    expect(body).toContain('RAISE EXCEPTION')
  })

  it('counts failures: below the cap failed with a retry time, above the cap exhausted', () => {
    expect(flatBody).toContain('v_row.failed_attempts + 1')
    expect(flatBody).toMatch(/IF v_attempts > p_max_auto_retries THEN/)
    expect(flatBody).toContain("'exhausted'")
    expect(flatBody).toContain('next_attempt_at = now() + make_interval(secs => p_retry_seconds)')
  })

  it('moves a refused row to refused with no next attempt', () => {
    expect(flatBody).toMatch(/p_result = 'refused' THEN[\s\S]*state = 'refused'[\s\S]*next_attempt_at = NULL/)
  })

  it('closes the exchange when CANCEL, REJECT, NO_SHOW or CLOSE is delivered and supersedes every other open row', () => {
    expect(flatBody).toContain("v_row.code IN ('CANCEL', 'REJECT', 'NO_SHOW', 'CLOSE')")
    expect(flatBody).toContain('exchange_closed_at = now()')
    expect(flatBody).toContain('exchange_closed_code = v_row.code')
    expect(flatBody).toMatch(/SET state = 'superseded'[^;]*s\.id <> p_id/)
  })

  it('keeps the legacy last_push_status / last_push_error / last_pushed_at summary up to date', () => {
    expect(flatBody).toContain('last_push_status = v_row.code')
    expect(flatBody).toContain('last_push_error =')
    expect(flatBody).toContain('last_pushed_at = now()')
  })

  it('returns state, failed_attempts, exhausted, closed and next_attempt_at', () => {
    for (const k of ['state', 'failed_attempts', 'exhausted', 'closed', 'next_attempt_at']) {
      expect(body, k).toContain(`'${k}'`)
    }
  })
})

describe('111 task 1: grants (T-97-01)', () => {
  it('revokes PUBLIC, anon and authenticated and grants service_role on each function with its exact signature', () => {
    for (const sig of [
      'gnet_push_chain_rank(text)',
      'gnet_push_plan(uuid, text, text, jsonb)',
      'gnet_push_claim(uuid, integer)',
      'gnet_push_record(uuid, text, text, integer, integer)',
    ]) {
      expect(hasRevokeGrant(m111, sig), sig).toBe(true)
    }
  })

  it('makes every function except the rank helper SECURITY DEFINER with an empty search_path', () => {
    const names = [...m111.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1])
    expect(names.length).toBeGreaterThanOrEqual(4)
    for (const n of names) {
      const body = bodyIn(m111, n)
      expect(body, n).toContain("SET search_path = ''")
      if (n !== 'gnet_push_chain_rank') expect(body, n).toContain('SECURITY DEFINER')
    }
  })

  it("the latest definition of each core function is 111's or its 112 replacement (pinned in tests/migration-112.test.ts)", () => {
    const m112 = tryLoad('112_gnet_push_review_fixes.sql')
    for (const n of ['gnet_push_plan', 'gnet_push_claim', 'gnet_push_record']) {
      expect(bodyIn(m111, n).length, n).toBeGreaterThan(500)
      const in112 = bodyIn(m112, n)
      // Phase 98 (migration 114) re-creates gnet_push_claim with the CLOSE-correction carve-out; its text is pinned in
      // tests/migration-114.test.ts, so the latest definition of the claim is 114's, and 112's otherwise.
      const in114 = n === 'gnet_push_claim' ? bodyIn(tryLoad('114_gnet_close_lines_correction.sql'), n) : ''
      const expected = in114 !== '' ? in114 : in112 !== '' ? in112 : bodyIn(m111, n)
      expect(tryBody(n), n).toBe(expected)
    }
  })
})

// ---- Task 2: decline, close, manual re-send, partner cancel, sign-in alert throttle ------------------------------

describe('111 task 2: gnet_decline_reservation', () => {
  const body = bodyIn(m111, 'gnet_decline_reservation')
  const flatBody = norm(body)

  it('has the contract signature and the hardening', () => {
    expect(body.length).toBeGreaterThan(1200)
    expect(flatBody).toContain(
      'gnet_decline_reservation( p_booking_id uuid, p_reason_code text, p_comment text, p_actor_id text )',
    )
    expect(body).toContain('RETURNS jsonb')
    expect(body).toContain('SECURITY DEFINER')
    expect(body).toContain("SET search_path = ''")
  })

  it('locks gnet_bookings FOR UPDATE and refuses unless the booking is pending and not declined before', () => {
    expect(body).toMatch(/FROM public\.gnet_bookings g\s+WHERE g\.booking_id = p_booking_id\s+FOR UPDATE;/)
    for (const reason of ['not_gnet', 'exchange_closed', 'already_declined', 'bad_reason', 'not_pending']) {
      expect(body, reason).toContain(`'${reason}'`)
    }
    expect(flatBody).toMatch(/FROM public\.bookings b WHERE b\.id = p_booking_id FOR UPDATE/)
    expect(flatBody).toContain("v_status IS DISTINCT FROM 'pending'")
    expect(flatBody).toContain('declined_at IS NOT NULL')
  })

  it('accepts only the five reason codes', () => {
    expect(flatBody).toContain("p_reason_code NOT IN ('no_vehicle', 'outside_area', 'class_unavailable', 'too_late', 'other')")
  })

  it('moves pending to cancelled through advance_booking_status with source admin_gnet_decline', () => {
    expect(flatBody).toContain(
      "public.advance_booking_status(p_booking_id, 'pending', 'cancelled', 'admin', p_actor_id, 'admin_gnet_decline', '{}'::jsonb)",
    )
  })

  it('writes the decline columns only after the status change applied, then plans one REJECT', () => {
    const adv = body.indexOf('public.advance_booking_status(')
    const applied = body.indexOf("'applied'")
    const store = body.indexOf('declined_at = now()')
    const plan = body.indexOf("public.gnet_push_plan(p_booking_id, 'REJECT'")
    expect(adv).toBeGreaterThan(0)
    expect(applied).toBeGreaterThan(adv)
    expect(store).toBeGreaterThan(applied)
    expect(plan).toBeGreaterThan(store)
    expect(flatBody).toContain('decline_reason_code = p_reason_code')
    expect(flatBody).toContain("decline_comment = NULLIF(left(btrim(p_comment), 300), '')")
    expect(flatBody).toContain("public.gnet_push_plan(p_booking_id, 'REJECT', 'status', jsonb_build_object('reason_code', p_reason_code))")
  })

  it('answers declined with the booking reference and the watchdog key', () => {
    for (const k of ['status', 'reason', 'booking_reference', 'watchdog_key']) expect(body, k).toContain(`'${k}'`)
    expect(body).toContain("'declined'")
  })
})

describe('111 task 2: gnet_close_trip', () => {
  const body = bodyIn(m111, 'gnet_close_trip')
  const flatBody = norm(body)

  it('has the contract signature and the hardening', () => {
    expect(body.length).toBeGreaterThan(900)
    expect(flatBody).toContain('gnet_close_trip( p_booking_id uuid, p_total_eur numeric )')
    expect(body).toContain('RETURNS jsonb')
    expect(body).toContain('SECURITY DEFINER')
    expect(body).toContain("SET search_path = ''")
  })

  it('refuses unless completed, open and not already closing', () => {
    expect(body).toMatch(/FROM public\.gnet_bookings g\s+WHERE g\.booking_id = p_booking_id\s+FOR UPDATE;/)
    for (const reason of ['not_gnet', 'exchange_closed', 'bad_total', 'not_completed', 'already_closing']) {
      expect(body, reason).toContain(`'${reason}'`)
    }
    expect(flatBody).toContain("v_status IS DISTINCT FROM 'completed'")
    expect(flatBody).toMatch(/s\.code = 'CLOSE' AND s\.state <> 'superseded'/)
  })

  it('stores the rounded total in its own column and never touches agreed_amount_eur', () => {
    expect(flatBody).toContain('closed_total_eur = round(p_total_eur, 2)')
    expect(body).not.toMatch(/agreed_amount_eur\s*=/)
  })

  it('plans CLOSE with the total as text', () => {
    expect(flatBody).toContain("public.gnet_push_plan( p_booking_id, 'CLOSE', 'status', jsonb_build_object('total_eur', round(p_total_eur, 2)::text) )")
  })
})

describe('111 task 2: gnet_push_manual_resend', () => {
  const body = bodyIn(m111, 'gnet_push_manual_resend')
  const flatBody = norm(body)

  it('has the contract signature and the hardening', () => {
    expect(body.length).toBeGreaterThan(700)
    expect(flatBody).toContain('gnet_push_manual_resend(p_booking_id uuid)')
    expect(body).toContain('SECURITY DEFINER')
    expect(body).toContain("SET search_path = ''")
    expect(body).toMatch(/FROM public\.gnet_bookings g\s+WHERE g\.booking_id = p_booking_id\s+FOR UPDATE;/)
  })

  it('resets failed, exhausted, refused and lease-expired sending rows to pending with zero attempts', () => {
    expect(flatBody).toContain("s.state IN ('failed', 'exhausted', 'refused')")
    expect(flatBody).toMatch(/s\.state = 'sending' AND \(s\.lease_until IS NULL OR s\.lease_until <= now\(\)\)/)
    expect(flatBody).toContain("SET state = 'pending', failed_attempts = 0")
  })

  it('never writes the delivered state and enqueues a fresh gnet.push watchdog', () => {
    expect(flatBody).not.toMatch(/SET state = 'delivered'/)
    expect(flatBody).toMatch(/PERFORM public\.outbox_enqueue\( 'gnet\.push', 'booking', p_booking_id, v_key, now\(\) \+ interval '60 seconds' \)/)
    for (const s of ['queued', 'nothing', 'closed', 'no_row']) expect(body, s).toContain(`'${s}'`)
    for (const k of ['reset', 'open', 'watchdog_key']) expect(body, k).toContain(`'${k}'`)
  })
})

describe('111 task 2: gnet_mark_partner_cancel', () => {
  const body = bodyIn(m111, 'gnet_mark_partner_cancel')
  const flatBody = norm(body)

  it('stamps PARTNER_CANCEL only on an open exchange and supersedes the open rows', () => {
    expect(body.length).toBeGreaterThan(300)
    expect(flatBody).toContain('gnet_mark_partner_cancel(p_booking_id uuid)')
    expect(body).toContain('RETURNS boolean')
    expect(body).toContain('SECURITY DEFINER')
    expect(body).toContain("SET search_path = ''")
    expect(flatBody).toContain("exchange_closed_code = 'PARTNER_CANCEL'")
    expect(flatBody).toContain('exchange_closed_at IS NULL')
    expect(flatBody).toMatch(/SET state = 'superseded'/)
    expect(body).toMatch(/FOR UPDATE;/)
  })
})

describe('111 task 2: gnet_claim_auth_alert', () => {
  const body = bodyIn(m111, 'gnet_claim_auth_alert')
  const flatBody = norm(body)

  it('is a compare-and-set on integration_config key gnet_auth_alert_at', () => {
    expect(body.length).toBeGreaterThan(300)
    expect(flatBody).toContain('gnet_claim_auth_alert(p_window_seconds integer)')
    expect(body).toContain('RETURNS boolean')
    expect(body).toContain('SECURITY DEFINER')
    expect(body).toContain("SET search_path = ''")
    expect(flatBody).toContain('INSERT INTO public.integration_config')
    expect(body).toContain("'gnet_auth_alert_at'")
    expect(flatBody).toContain('ON CONFLICT (key) DO UPDATE')
    expect(flatBody).toContain('updated_at < now() - make_interval(secs => p_window_seconds)')
    expect(flatBody).toContain('RETURNING')
  })
})

describe('111 task 2: grants and uses of the plan function', () => {
  it('revokes PUBLIC, anon and authenticated and grants service_role with exact signatures', () => {
    for (const sig of [
      'gnet_decline_reservation(uuid, text, text, text)',
      'gnet_close_trip(uuid, numeric)',
      'gnet_push_manual_resend(uuid)',
      'gnet_mark_partner_cancel(uuid)',
      'gnet_claim_auth_alert(integer)',
    ]) {
      expect(hasRevokeGrant(m111, sig), sig).toBe(true)
    }
  })

  it('routes decline and close through gnet_push_plan', () => {
    expect(bodyIn(m111, 'gnet_decline_reservation')).toContain('public.gnet_push_plan(')
    expect(bodyIn(m111, 'gnet_close_trip')).toContain('public.gnet_push_plan(')
  })
})

// ---- Task 3: backfill of the existing GNet bookings and the rolled-back smoke ------------------------------------

describe('111 task 3: gnet_push_backfill_legacy', () => {
  const body = bodyIn(m111, 'gnet_push_backfill_legacy')
  const flatBody = norm(body)

  it('is a SECURITY DEFINER integer function with an empty search_path and the usual grants', () => {
    expect(body.length).toBeGreaterThan(1200)
    expect(flatBody).toContain('gnet_push_backfill_legacy()')
    expect(body).toContain('RETURNS integer')
    expect(body).toContain('SECURITY DEFINER')
    expect(body).toContain("SET search_path = ''")
    expect(hasRevokeGrant(m111, 'gnet_push_backfill_legacy()')).toBe(true)
  })

  it('touches only open exchanges that have no ledger row yet', () => {
    expect(flatBody).toContain('g.exchange_closed_at IS NULL')
    expect(flatBody).toMatch(/NOT EXISTS \( SELECT 1 FROM public\.gnet_status_pushes p WHERE p\.booking_id = g\.booking_id \)/)
  })

  it('keeps the rank of last_push_status without an error and one rank less with an error', () => {
    expect(flatBody).toMatch(/last_push_error IS NOT NULL THEN v_rank := v_rank - 1/)
    expect(flatBody).toContain('public.gnet_push_chain_rank(r.last_push_status)')
  })

  it('counts CLOSE as delivered after COMPLETE without an error and stamps CLOSE', () => {
    expect(flatBody).toMatch(/r\.last_push_status = 'COMPLETE'[\s\S]*v_rank := 7/)
    expect(body).toContain("'CLOSE'")
  })

  it('inserts CANCEL or NO_SHOW as one delivered row and stamps the exchange', () => {
    expect(flatBody).toContain("r.last_push_status IN ('CANCEL', 'NO_SHOW')")
    expect(flatBody).toContain("'delivered'")
  })

  it('closes the exchange of a completed, cancelled or no_show booking at last_pushed_at', () => {
    expect(flatBody).toContain("r.booking_status IN ('completed', 'cancelled', 'no_show')")
    expect(flatBody).toContain('COALESCE(r.last_pushed_at, now())')
  })

  it('runs once at the end of the migration', () => {
    expect(m111.trimEnd().endsWith('SELECT public.gnet_push_backfill_legacy();')).toBe(true)
  })
})

describe('111 task 3: the rolled-back smoke', () => {
  const smoke = (() => {
    try {
      return readFileSync(
        join(process.cwd(), '.planning', 'milestones', 'v6.0-phases', '97-reliable-status-delivery', '97-01-smoke-111.sql'),
        'utf8',
      )
    } catch {
      return ''
    }
  })()

  it('ends in a rollback with the success token and names a failure token', () => {
    expect(smoke).toContain("RAISE EXCEPTION 'SMOKE_OK_111 %'")
    expect(smoke).toContain('SMOKE_FAIL_111')
    expect(smoke.trimEnd().endsWith('END $$;')).toBe(true)
  })

  it('calls every function of the migration', () => {
    for (const fn of [
      'gnet_push_plan',
      'gnet_push_claim',
      'gnet_push_record',
      'gnet_push_manual_resend',
      'gnet_decline_reservation',
      'gnet_close_trip',
      'gnet_mark_partner_cancel',
      'gnet_claim_auth_alert',
      'gnet_push_backfill_legacy',
    ]) {
      expect(smoke, fn).toContain(`public.${fn}(`)
    }
  })

  it('names every proof step', () => {
    for (const step of [
      'plan_one',
      'step_back',
      'head_only',
      'retry_wait',
      'cap_six',
      'resend_keeps_delivered',
      'reject_final',
      'close_once',
      'cancel_refused',
      'partner_cancel',
      'alert_throttle',
      'backfill',
    ]) {
      expect(smoke, step).toContain(step)
    }
  })

  it('uses only throwaway data', () => {
    expect(smoke).toContain('example.invalid')
    expect(smoke).toContain('SMOKE-97')
  })
})
