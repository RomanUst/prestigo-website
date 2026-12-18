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

describe('112: grants (T-97-42) and the latest definitions', () => {
  it('revokes PUBLIC, anon and authenticated and grants service_role on each function with its exact signature', () => {
    for (const sig of ['gnet_push_plan(uuid, text, text, jsonb)']) {
      expect(hasRevokeGrant(m112, sig), sig).toBe(true)
    }
  })

  it('is the latest definition of gnet_push_plan', () => {
    for (const n of ['gnet_push_plan']) {
      expect(bodyIn(m112, n).length, n).toBeGreaterThan(500)
      expect(tryBody(n), n).toBe(bodyIn(m112, n))
    }
  })
})
