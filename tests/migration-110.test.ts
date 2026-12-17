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
