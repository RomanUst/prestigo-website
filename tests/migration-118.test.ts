// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { loadMigration } from './helpers/latest-migration'

// Phase 100, plan 100-01: comment-stripped text contract of migration 118 (the GNet test flag).
// A reservation of a test sender is stamped in its own intake transaction (D-01, D-02, A-10), the office switch marks the
// existing ones (D-03), the evidence hold exists and is on (D-16), and the database refuses a real driver on a test trip
// and a test driver on a real one (D-08, D-09).
// Nothing here touches a database; the live proof is the rolled-back smoke of plan 100-02 (run by plan 100-26).

// A missing file yields '' so every assertion fails on its expectation instead of crashing the suite.
function tryLoad(name: string): string {
  try {
    return loadMigration(name)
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

/** Positions of `parts` in `text`, each searched after the previous one; -1 marks a part that is missing or earlier. */
function positions(text: string, parts: string[]): number[] {
  let from = 0
  return parts.map((part) => {
    const at = from < 0 ? -1 : text.indexOf(part, from)
    from = at < 0 ? -1 : at + part.length
    return at
  })
}

const m118 = tryLoad('118_gnet_test_flag.sql')
const flat = norm(m118)
const fn = (name: string) => norm(bodyIn(m118, name))

/** SECURITY DEFINER, empty search_path, and the REVOKE with the full argument list after the definition. */
function expectHardened(name: string, signature: string) {
  const body = fn(name)
  expect(body, name).toContain('SECURITY DEFINER')
  expect(body, name).toContain("SET search_path = ''")
  const created = flat.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  const revoked = flat.indexOf(`REVOKE EXECUTE ON FUNCTION public.${signature} FROM PUBLIC, anon, authenticated;`)
  expect(created, name).toBeGreaterThanOrEqual(0)
  expect(revoked, name).toBeGreaterThan(created)
}

const stamp = fn('gnet_stamp_test_booking')

describe('118: scope of the file', () => {
  it('exists and is not trivially small', () => {
    expect(m118.length).toBeGreaterThan(1500)
  })

  it('uses TEXT + CHECK, never an ENUM type', () => {
    expect(m118).not.toBe('')
    expect(m118).not.toMatch(/CREATE\s+TYPE/i)
  })

  it('grants nothing to the public roles', () => {
    expect(m118).not.toBe('')
    expect(m118).not.toMatch(/GRANT [^;]* TO (PUBLIC|anon|authenticated)/)
  })

  it('creates exactly the functions of plan 100-01', () => {
    const names = [...m118.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1])
    expect(names.sort()).toEqual(['gnet_stamp_test_booking'])
  })

  it('does not name the intake function outside comments (A-10)', () => {
    expect(m118).not.toBe('')
    expect(m118).not.toContain('gnet_intake_new')
  })

  it('drops nothing but the new triggers', () => {
    const allowed = [
      'DROP TRIGGER IF EXISTS gnet_bookings_stamp_test ON public.gnet_bookings;',
      'DROP TRIGGER IF EXISTS driver_assignments_test_rule ON public.driver_assignments;',
    ]
    const drops = [...flat.matchAll(/\bDROP\b[^;]*;/g)].map((m) => m[0])
    expect(drops.length).toBeGreaterThan(0)
    for (const drop of drops) expect(allowed).toContain(drop)
  })

  it('is additive: no column change, no row removal', () => {
    expect(m118).not.toBe('')
    expect(m118).not.toMatch(/ALTER\s+COLUMN|DELETE\s+FROM|TRUNCATE/i)
  })

  it('every UPDATE of bookings sets is_test to true, never to false (D-03)', () => {
    const updates = [...flat.matchAll(/UPDATE public\.bookings\b[^;]*;/g)].map((m) => m[0])
    expect(updates.length).toBeGreaterThan(0)
    for (const statement of updates) {
      expect(statement).toContain('SET is_test = true')
      expect(statement).not.toMatch(/SET is_test = (false|p_is_test)/)
    }
  })
})

describe('118 sections 1 and 2: columns (D-08, D-16)', () => {
  it('adds drivers.is_test, off by default', () => {
    expect(flat).toContain('ALTER TABLE public.drivers ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;')
  })

  it('adds the evidence hold, on by default, and who switched the sender last', () => {
    expect(flat).toContain('ALTER TABLE public.gnet_partners')
    expect(flat).toContain('ADD COLUMN IF NOT EXISTS evidence_hold boolean NOT NULL DEFAULT true')
    expect(flat).toContain('ADD COLUMN IF NOT EXISTS test_changed_at timestamptz')
    expect(flat).toContain('ADD COLUMN IF NOT EXISTS test_changed_by uuid')
  })

  it('never writes the evidence hold: it is named in its ADD COLUMN only (D-16)', () => {
    expect(flat.match(/evidence_hold/g)).toHaveLength(1)
  })
})

describe('118 gnet_stamp_test_booking: the intake stamp (D-02, A-10)', () => {
  it('is a hardened trigger function with no grant', () => {
    expect(stamp).toContain('RETURNS trigger')
    expectHardened('gnet_stamp_test_booking', 'gnet_stamp_test_booking()')
    expect(flat).not.toMatch(/GRANT [^;]*gnet_stamp_test_booking/)
  })

  it('reads the flag under its own FOR KEY SHARE lock on the partner row, before it writes the booking', () => {
    expect(stamp).toContain(
      'SELECT p.is_test INTO v_is_test FROM public.gnet_partners p WHERE p.id = NEW.partner_id FOR KEY SHARE;',
    )
    const at = positions(stamp, ['FOR KEY SHARE', 'IF v_is_test', 'UPDATE public.bookings', 'RETURN NEW;'])
    expect(at.every((p) => p >= 0)).toBe(true)
  })

  it('stamps only the booking of the inserted row, and only when it is not stamped yet', () => {
    expect(stamp).toContain(
      'UPDATE public.bookings b SET is_test = true WHERE b.id = NEW.booking_id AND b.is_test = false;',
    )
  })

  it('fires AFTER INSERT on gnet_bookings for each row', () => {
    expect(flat).toContain(
      'CREATE TRIGGER gnet_bookings_stamp_test AFTER INSERT ON public.gnet_bookings FOR EACH ROW EXECUTE FUNCTION public.gnet_stamp_test_booking();',
    )
  })
})
