// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { latestFunctionBody, loadMigration } from './helpers/latest-migration'

// Phase 97 gap closure, plans 97-13 and 97-14: comment-stripped text contract of migration 112
// (gnet_push_review_fixes). It re-creates three functions of the live migration 111 with CREATE OR REPLACE FUNCTION
// so that a row being sent takes part in the ordering rules: CR-01 (an update never repeats a code older than one in
// flight), WR-01 (a failed send never retries ahead of a planned CANCEL/REJECT) and WR-02 (a cancelled booking hands
// out only CANCEL or REJECT). Plan 97-14 extends the same file with the lease fence (WR-03).
// Nothing here touches a database; the live proof is the rolled-back smoke 97-13-smoke-112.sql (plan 97-15).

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

const m112 = tryLoad('112_gnet_push_review_fixes.sql')
const m111 = tryLoad('111_gnet_status_pushes.sql')

describe('112: scope of the file', () => {
  it('holds only CREATE OR REPLACE FUNCTION, REVOKE and GRANT statements: no table, index, type or column change', () => {
    expect(m112.length).toBeGreaterThan(1000)
    expect(m112).not.toMatch(/CREATE\s+TABLE/i)
    expect(m112).not.toMatch(/ALTER\s+TABLE/i)
    expect(m112).not.toMatch(/CREATE\s+(UNIQUE\s+)?INDEX/i)
    expect(m112).not.toMatch(/CREATE\s+TYPE/i)
    expect(m112).not.toMatch(/\bADD\s+COLUMN\b/i)
  })

  it('defines only gnet_push_plan, gnet_push_claim and gnet_push_record', () => {
    const names = [...m112.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1])
    expect(names.length).toBeGreaterThanOrEqual(3)
    for (const n of names) expect(['gnet_push_plan', 'gnet_push_claim', 'gnet_push_record'], n).toContain(n)
  })

  it('makes every re-created function SECURITY DEFINER with an empty search_path', () => {
    for (const n of ['gnet_push_plan', 'gnet_push_claim', 'gnet_push_record']) {
      const body = bodyIn(m112, n)
      expect(body.length, n).toBeGreaterThan(500)
      expect(body, n).toContain('SECURITY DEFINER')
      expect(body, n).toContain("SET search_path = ''")
      expect(body, n).toContain('RETURNS jsonb')
    }
  })
})

describe('112 task 1: gnet_push_plan (CR-01)', () => {
  const body = bodyIn(m112, 'gnet_push_plan')
  const flatBody = norm(body)

  it('has the contract signature and is SECURITY DEFINER with an empty search_path', () => {
    expect(body.length).toBeGreaterThan(1500)
    expect(flatBody).toContain(
      "gnet_push_plan( p_booking_id uuid, p_target text, p_kind text DEFAULT 'status', p_extras jsonb DEFAULT '{}'::jsonb )",
    )
    expect(body).toContain('RETURNS jsonb')
    expect(body).toContain('SECURITY DEFINER')
    expect(body).toContain("SET search_path = ''")
    expect((m112.match(/CREATE OR REPLACE FUNCTION public\.gnet_push_plan\(/g) ?? []).length).toBe(1)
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

  it('CR-01: repeats the furthest delivered OR sending chain code, never CLOSE', () => {
    expect(flatBody).toContain("s.state IN ('delivered', 'sending')")
    expect(flatBody).not.toContain("s.state = 'delivered'")
    expect(flatBody).toMatch(/gnet_push_chain_rank\(s\.code\) BETWEEN 1 AND 6/)
    expect(flatBody).toMatch(/ORDER BY public\.gnet_push_chain_rank\(s\.code\) DESC LIMIT 1/)
    expect(flatBody).toContain("'update'")
  })

  it('CR-01: only pending, failed and exhausted rows cover an update; a sending row never does', () => {
    const covered = /IF EXISTS \( SELECT 1 FROM public\.gnet_status_pushes s WHERE s\.booking_id = p_booking_id AND s\.state IN \(([^)]*)\) \) THEN RETURN jsonb_build_object\('planned', 0, 'reason', 'covered_by_open'/.exec(
      flatBody,
    )
    expect(covered).not.toBeNull()
    expect((covered as RegExpExecArray)[1]).toBe("'pending', 'failed', 'exhausted'")
  })

  it('enqueues one gnet.push watchdog, keyed per second, available after 60 seconds, only when it inserted', () => {
    expect(flatBody).toContain("v_key := 'gnet.push:' || p_booking_id::text || ':s' || floor(extract(epoch from now()))::bigint::text;")
    expect(flatBody).toMatch(
      /PERFORM public\.outbox_enqueue\( 'gnet\.push', 'booking', p_booking_id, v_key, now\(\) \+ interval '60 seconds' \);/,
    )
    expect(flatBody).toMatch(/IF v_planned > 0 THEN/)
  })

  it('differs from the 111 body in step (f) only', () => {
    const old111 = norm(bodyIn(m111, 'gnet_push_plan'))
    expect(old111.length).toBeGreaterThan(1500)
    expect(flatBody).toBe(old111.replace("AND s.state = 'delivered'", "AND s.state IN ('delivered', 'sending')"))
  })
})

describe('112 task 2: gnet_push_claim (WR-02)', () => {
  const body = bodyIn(m112, 'gnet_push_claim')
  const flatBody = norm(body)

  it('has the contract signature and the hardening', () => {
    expect(body.length).toBeGreaterThan(800)
    expect(flatBody).toContain('gnet_push_claim( p_booking_id uuid, p_lease_seconds integer )')
    expect(body).toContain('RETURNS jsonb')
    expect(body).toContain('SECURITY DEFINER')
    expect(body).toContain("SET search_path = ''")
    expect((m112.match(/CREATE OR REPLACE FUNCTION public\.gnet_push_claim\(/g) ?? []).length).toBe(1)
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
    expect(flatBody).toContain('v_lease := now() + make_interval(secs => p_lease_seconds)')
    expect(flatBody).toContain('lease_until = v_lease')
    expect(flatBody).toContain('last_attempt_at = now()')
    expect(flatBody).toContain("jsonb_build_object( 'id'")
  })

  it('WR-02: reads bookings.status after the exchange_closed check and before the head selection', () => {
    expect(flatBody).toContain('v_status text;')
    expect(flatBody).toContain('SELECT b.status INTO v_status FROM public.bookings b WHERE b.id = p_booking_id;')
    const iClosed = flatBody.indexOf("'exchange_closed'")
    const iStatus = flatBody.indexOf('SELECT b.status INTO v_status')
    const iHead = flatBody.indexOf('SELECT * INTO v_head')
    expect(iClosed).toBeGreaterThan(-1)
    expect(iStatus).toBeGreaterThan(iClosed)
    expect(iHead).toBeGreaterThan(iStatus)
  })

  it("WR-02: loops over the heads and supersedes every head of a cancelled booking that is not a CANCEL/REJECT status row or a live send", () => {
    expect(flatBody).toMatch(/\bLOOP SELECT \* INTO v_head/)
    expect(flatBody).toContain("EXIT WHEN v_status IS DISTINCT FROM 'cancelled'")
    expect(flatBody).toContain("OR (v_head.kind = 'status' AND v_head.code IN ('CANCEL', 'REJECT'))")
    expect(flatBody).toContain("OR (v_head.state = 'sending' AND v_head.lease_until > now())")
    expect(flatBody).toMatch(
      /UPDATE public\.gnet_status_pushes s SET state = 'superseded', lease_until = NULL, next_attempt_at = NULL WHERE s\.id = v_head\.id; END LOOP;/,
    )
    // the busy / exhausted / refused / not_due answers come after the loop
    expect(flatBody.indexOf('END LOOP;')).toBeLessThan(flatBody.indexOf("'busy'"))
  })

  it("WR-02: a nothing_open answer inside the loop ends the claim when the superseding emptied the queue", () => {
    expect(flatBody).toMatch(/LOOP SELECT \* INTO v_head[^;]*; IF NOT FOUND THEN RETURN jsonb_build_object\('row', NULL, 'reason', 'nothing_open'/)
  })
})

describe('112 task 2: gnet_push_record (WR-01)', () => {
  const body = bodyIn(m112, 'gnet_push_record')
  const flatBody = norm(body)

  it('has the contract signature and the hardening', () => {
    expect(body.length).toBeGreaterThan(1200)
    expect(flatBody).toContain(
      'gnet_push_record( p_id uuid, p_result text, p_error text, p_retry_seconds integer, p_max_auto_retries integer, p_lease_until timestamptz DEFAULT NULL )',
    )
    expect(body).toContain('RETURNS jsonb')
    expect(body).toContain('SECURITY DEFINER')
    expect(body).toContain("SET search_path = ''")
    expect((m112.match(/CREATE OR REPLACE FUNCTION public\.gnet_push_record\(/g) ?? []).length).toBe(1)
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

  it('WR-01: a failed result behind a live CANCEL or REJECT with a higher seq is superseded, ahead of the failed branch', () => {
    expect(flatBody).toContain("IF p_result = 'failed' AND EXISTS (")
    expect(flatBody).toContain('FROM public.gnet_status_pushes t WHERE t.booking_id = v_booking_id')
    expect(flatBody).toContain("AND t.kind = 'status'")
    expect(flatBody).toContain("AND t.code IN ('CANCEL', 'REJECT')")
    expect(flatBody).toContain("AND t.state <> 'superseded'")
    expect(flatBody).toContain('AND t.seq > v_row.seq')
    const iExists = flatBody.indexOf('AND t.seq > v_row.seq')
    expect(iExists).toBeGreaterThan(flatBody.indexOf("v_row.state <> 'sending'"))
    expect(iExists).toBeLessThan(flatBody.indexOf("IF p_result = 'delivered' THEN"))
    expect(iExists).toBeLessThan(flatBody.indexOf('v_row.failed_attempts + 1'))
  })

  it("WR-01: the superseded answer keeps failed_attempts, is not exhausted, has no next attempt and skips the legacy summary", () => {
    const m = /AND t\.seq > v_row\.seq \) THEN (UPDATE[\s\S]*?END IF;)/.exec(flatBody)
    expect(m).not.toBeNull()
    const branch = (m as RegExpExecArray)[1]
    expect(branch).toContain("SET state = 'superseded', lease_until = NULL, next_attempt_at = NULL, last_error = left(p_error, 400) WHERE s.id = p_id;")
    expect(branch).toContain("'state', 'superseded'")
    expect(branch).toContain("'failed_attempts', v_row.failed_attempts")
    expect(branch).toContain("'exhausted', false")
    expect(branch).toContain("'closed', false")
    expect(branch).toContain("'next_attempt_at', NULL")
    expect(branch).not.toContain('failed_attempts = ')
    expect(branch).not.toContain('last_push_status')
  })
})

describe('112 plan 97-14: the lease fence (WR-03) and the lease check (IN-05)', () => {
  const claim = norm(bodyIn(m112, 'gnet_push_claim'))
  const record = norm(bodyIn(m112, 'gnet_push_record'))
  const fiveArg = 'public.gnet_push_record(uuid, text, text, integer, integer)'

  it('drops the five-argument record before the six-argument one is created, so exactly one gnet_push_record exists', () => {
    const drop = 'DROP FUNCTION IF EXISTS public.gnet_push_record(uuid, text, text, integer, integer);'
    expect(m112).toContain(drop)
    expect(m112.indexOf(drop)).toBeLessThan(m112.indexOf('CREATE OR REPLACE FUNCTION public.gnet_push_record('))
    expect((m112.match(/DROP FUNCTION/g) ?? []).length).toBe(1)
    expect((m112.match(/CREATE OR REPLACE FUNCTION public\.gnet_push_record\(/g) ?? []).length).toBe(1)
  })

  it('names the dropped signature in no REVOKE or GRANT line (a REVOKE on a dropped function fails at apply)', () => {
    for (const line of m112.split('\n')) {
      if (/^\s*(REVOKE|GRANT)\b/.test(line)) expect(line).not.toContain(fiveArg)
    }
    expect(m112).not.toContain(`REVOKE EXECUTE ON FUNCTION ${fiveArg}`)
    expect(m112).not.toContain(`GRANT EXECUTE ON FUNCTION ${fiveArg}`)
  })

  it('claim: computes the lease once, writes it to the row and returns it inside the row object', () => {
    expect(claim).toContain('v_lease timestamptz;')
    expect(claim).toContain('v_lease := now() + make_interval(secs => p_lease_seconds);')
    expect(claim).toContain('lease_until = v_lease')
    expect(claim).toContain("'lease_until', v_lease")
    expect(claim.indexOf('v_lease :=')).toBeLessThan(claim.indexOf("SET state = 'sending'"))
    expect((claim.match(/make_interval/g) ?? []).length).toBe(1)
  })

  it('claim IN-05: refuses a NULL or non-positive lease, after the booking lock', () => {
    expect(claim).toContain("IF p_lease_seconds IS NULL OR p_lease_seconds <= 0 THEN RAISE EXCEPTION 'gnet_push_claim: lease must be positive'; END IF;")
    expect(claim.indexOf('FOR UPDATE;')).toBeGreaterThan(-1)
    expect(claim.indexOf('p_lease_seconds IS NULL')).toBeGreaterThan(claim.indexOf('FOR UPDATE;'))
  })

  it('record: takes the token as an optional sixth parameter with DEFAULT NULL', () => {
    expect(record).toContain('p_lease_until timestamptz DEFAULT NULL )')
  })

  it('record: applies a result only while the row is sending AND its lease_until equals the token', () => {
    expect(record).toContain("IF v_row.state <> 'sending'")
    expect(record).toContain('(p_lease_until IS NOT NULL AND v_row.lease_until IS DISTINCT FROM p_lease_until)')
    // the fence sits in the same early return as the state check, before any UPDATE of the row
    const iFence = record.indexOf('v_row.lease_until IS DISTINCT FROM p_lease_until')
    expect(iFence).toBeGreaterThan(record.indexOf('SELECT * INTO v_row'))
    expect(iFence).toBeLessThan(record.indexOf('UPDATE public.gnet_status_pushes'))
  })

  it('record: a NULL token is applied only while the row\'s own lease is still running', () => {
    expect(record).toContain('(p_lease_until IS NULL AND (v_row.lease_until IS NULL OR v_row.lease_until <= now()))')
  })

  it('record: the not-applied answer carries stale true, every applied answer carries stale false', () => {
    const early = /IF v_row\.state <> 'sending'[^;]*THEN RETURN jsonb_build_object\(([^;]*)\); END IF;/.exec(record)
    expect(early).not.toBeNull()
    expect((early as RegExpExecArray)[1]).toContain("'stale', true")
    expect((record.match(/'stale', true/g) ?? []).length).toBe(1)
    // the WR-01 superseded answer and the final answer both say stale false
    expect((record.match(/'stale', false/g) ?? []).length).toBe(2)
    expect(record.lastIndexOf("'stale', false")).toBeGreaterThan(record.indexOf("'state', v_row.state, 'failed_attempts', v_row.failed_attempts, 'exhausted', v_exhausted"))
  })

  it('the fence token is a timestamptz compared as a value, never as text or a rounded value', () => {
    expect(record).not.toMatch(/p_lease_until::/)
    expect(record).not.toMatch(/date_trunc|round\(/i)
  })
})

describe('112: grants (T-97-42) and the latest definitions', () => {
  it('revokes PUBLIC, anon and authenticated and grants service_role on each function with its exact signature', () => {
    for (const sig of [
      'gnet_push_plan(uuid, text, text, jsonb)',
      'gnet_push_claim(uuid, integer)',
      'gnet_push_record(uuid, text, text, integer, integer, timestamptz)',
    ]) {
      expect(hasRevokeGrant(m112, sig), sig).toBe(true)
    }
  })

  it('is the latest definition of the three core functions', () => {
    for (const n of ['gnet_push_plan', 'gnet_push_claim', 'gnet_push_record']) {
      expect(bodyIn(m112, n).length, n).toBeGreaterThan(500)
      // Phase 98 (migration 114) re-creates gnet_push_claim with the CLOSE-correction carve-out; pinned in
      // tests/migration-114.test.ts, so 114's definition is the latest one for the claim.
      const latest = n === 'gnet_push_claim' ? bodyIn(tryLoad('114_gnet_close_lines_correction.sql'), n) : bodyIn(m112, n)
      expect(tryBody(n), n).toBe(latest)
    }
  })
})
