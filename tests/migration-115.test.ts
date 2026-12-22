// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { latestFunctionBody, loadMigration } from './helpers/latest-migration'

// Phase 98, plan 98-03: comment-stripped text contract of migration 115 (stop_marks).
// It adds the driver's stop marks (D-15, D-16): one table keyed by booking and stop position, one SECURITY DEFINER RPC
// that stamps the server time under the booking lock and drops a bad position instead of refusing the mark, and the
// erasure function taught to null the new location data (D-26).
// Nothing here touches a database; the live proof is the rolled-back smoke 98-03-smoke-115.sql (run by plan 98-17).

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
const m115 = tryLoad('115_stop_marks.sql')
const flat = norm(m115)
const mark = bodyIn(m115, 'driver_mark_stop')
const markFlat = norm(mark)

const SIG = 'public.driver_mark_stop(uuid, smallint, text, double precision, double precision, real)'

describe('115: scope of the file', () => {
  it('exists and is not trivially small', () => {
    expect(m115.length).toBeGreaterThan(3000)
  })

  it('uses TEXT + CHECK, never an ENUM type', () => {
    expect(m115).not.toMatch(/CREATE\s+TYPE/i)
  })

  it('creates exactly driver_mark_stop and re-creates erasure_anonymise_person', () => {
    const names = [...m115.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1])
    expect(names.sort()).toEqual(['driver_mark_stop', 'erasure_anonymise_person'])
  })

  it('grants nothing to the public roles', () => {
    expect(m115).not.toMatch(/GRANT [^;]* TO (PUBLIC|anon|authenticated)/)
  })

  it('has no automatic purge of marks or positions (D-26: only an erasure request nulls them)', () => {
    expect(m115).not.toMatch(/DELETE FROM public\.booking_stop_marks/)
    expect(m115).not.toMatch(/TRUNCATE/i)
    expect(m115).not.toMatch(/cron\./i)
    expect(m115).not.toMatch(/interval\s+'/i)
  })
})

describe('115 booking_stop_marks table', () => {
  const start = flat.indexOf('CREATE TABLE IF NOT EXISTS public.booking_stop_marks')
  const table = start < 0 ? '' : flat.slice(start, flat.indexOf(');', start) + 2)

  it('is created once with the columns of the contract', () => {
    expect(table).not.toBe('')
    for (const col of [
      'id uuid PRIMARY KEY DEFAULT gen_random_uuid()',
      'booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE',
      'stop_position smallint NOT NULL CHECK (stop_position BETWEEN 1 AND 20)',
      'assignment_id uuid REFERENCES public.driver_assignments(id) ON DELETE SET NULL',
      'arrived_at timestamptz NOT NULL',
      'arrived_lat double precision',
      'arrived_lng double precision',
      'arrived_accuracy_m real',
      'left_at timestamptz',
      'left_lat double precision',
      'left_lng double precision',
      'left_accuracy_m real',
      'created_at timestamptz NOT NULL DEFAULT now()',
    ]) {
      expect(table, col).toContain(col)
    }
  })

  it('keeps one row per booking and stop position', () => {
    expect(table).toContain('CONSTRAINT booking_stop_marks_booking_stop_key UNIQUE (booking_id, stop_position)')
  })

  it('has NO foreign key to booking_stops (the partner writers delete and re-insert stop rows)', () => {
    expect(m115).not.toContain('REFERENCES public.booking_stops')
  })

  it('checks the ranges, the lat/lng pairs and the order of the two times', () => {
    for (const col of ['arrived_lat', 'left_lat']) {
      expect(table, col).toContain(`${col} IS NULL OR ${col} BETWEEN -90 AND 90`)
    }
    for (const col of ['arrived_lng', 'left_lng']) {
      expect(table, col).toContain(`${col} IS NULL OR ${col} BETWEEN -180 AND 180`)
    }
    for (const col of ['arrived_accuracy_m', 'left_accuracy_m']) {
      expect(table, col).toContain(`${col} IS NULL OR ${col} BETWEEN 0 AND 100000`)
    }
    expect(table).toContain('CHECK ((arrived_lat IS NULL) = (arrived_lng IS NULL))')
    expect(table).toContain('CHECK ((left_lat IS NULL) = (left_lng IS NULL))')
    expect(table).toContain('CHECK (left_at IS NULL OR left_at >= arrived_at)')
  })

  it('has an index on booking_id', () => {
    expect(flat).toContain('CREATE INDEX IF NOT EXISTS booking_stop_marks_booking_idx ON public.booking_stop_marks (booking_id);')
  })

  it('is deny-all: RLS on, four deny policies, no rights for anon and authenticated', () => {
    expect(flat).toContain('ALTER TABLE public.booking_stop_marks ENABLE ROW LEVEL SECURITY;')
    expect(flat).toContain('REVOKE ALL ON public.booking_stop_marks FROM anon, authenticated;')
    for (const [op, clause] of [
      ['read', 'FOR SELECT USING (false)'],
      ['insert', 'FOR INSERT WITH CHECK (false)'],
      ['update', 'FOR UPDATE USING (false)'],
      ['delete', 'FOR DELETE USING (false)'],
    ]) {
      expect(flat, op).toContain(`CREATE POLICY booking_stop_marks_no_public_${op} ON public.booking_stop_marks ${clause};`)
    }
  })
})

describe('115 driver_mark_stop', () => {
  it('is defined once with the six-argument signature, SECURITY DEFINER and an empty search_path', () => {
    expect(mark).not.toBe('')
    expect(markFlat).toContain(
      'CREATE OR REPLACE FUNCTION public.driver_mark_stop( p_assignment_id uuid, p_stop smallint, p_event text, p_lat double precision, p_lng double precision, p_accuracy real ) RETURNS jsonb',
    )
    expect(markFlat).toContain('SECURITY DEFINER')
    expect(markFlat).toContain("SET search_path = ''")
  })

  it('has no time parameter: the time of a mark is now() in SQL only', () => {
    const args = markFlat.slice(markFlat.indexOf('driver_mark_stop(') + 17, markFlat.indexOf(') RETURNS'))
    expect(args).not.toMatch(/timestamp|_at\b|time/i)
    expect(markFlat).toContain('now()')
    expect(markFlat).not.toMatch(/clock_timestamp|statement_timestamp/)
  })

  it('refuses an event other than arrive or leave (bad_event)', () => {
    expect(markFlat).toContain("p_event IS NULL OR p_event NOT IN ('arrive', 'leave')")
    expect(markFlat).toContain("'bad_event'")
  })

  it('locks the bookings row FOR UPDATE and reads status and driver_id from it', () => {
    expect(markFlat).toMatch(/SELECT b\.status, b\.driver_id INTO [^;]* FROM public\.bookings b WHERE b\.id = [^;]* FOR UPDATE;/)
  })

  it('checks the identity: assignment exists, not declined, not released, driver_id = bookings.driver_id (not_driver)', () => {
    expect(markFlat).toContain('FROM public.driver_assignments a')
    expect(markFlat).toContain("'declined'")
    expect(markFlat).toContain('released_at')
    expect(markFlat).toMatch(/v_a_driver IS DISTINCT FROM v_b_driver|v_b_driver IS DISTINCT FROM v_a_driver/)
    expect(markFlat).toContain("'not_driver'")
  })

  it('works only while the booking is on_board (not_on_board)', () => {
    expect(markFlat).toMatch(/v_status IS DISTINCT FROM 'on_board'/)
    expect(markFlat).toContain("'not_on_board'")
  })

  it('works only for a stop position that exists in booking_stops (unknown_stop)', () => {
    expect(markFlat).toMatch(
      /NOT EXISTS \( SELECT 1 FROM public\.booking_stops bs WHERE bs\.booking_id = v_booking AND bs\.position = p_stop \)/,
    )
    expect(markFlat).toContain("'unknown_stop'")
  })

  it('turns an invalid or partial position into NULL coordinates and never refuses the mark (D-16)', () => {
    expect(markFlat).toContain(
      'v_ok := p_lat IS NOT NULL AND p_lng IS NOT NULL AND p_lat BETWEEN -90 AND 90 AND p_lng BETWEEN -180 AND 180;',
    )
    expect(markFlat).toContain('v_acc := CASE WHEN v_ok AND p_accuracy IS NOT NULL AND p_accuracy BETWEEN 0 AND 100000 THEN p_accuracy END;')
    // The position never decides the answer: no refusal mentions it.
    expect(markFlat).not.toMatch(/bad_position|bad_geo|invalid_position/)
    expect(markFlat).not.toMatch(/IF NOT v_ok THEN RETURN/)
  })

  it('arrive is INSERT ... ON CONFLICT (booking_id, stop_position) DO NOTHING and answers replay on a second tap', () => {
    expect(markFlat).toContain('INSERT INTO public.booking_stop_marks')
    expect(markFlat).toContain('ON CONFLICT (booking_id, stop_position) DO NOTHING')
    expect(markFlat).toContain("'replay'")
    expect(markFlat).toContain("'saved'")
  })

  it('leave needs an arrive (not_arrived), is idempotent once set and updates only while left_at IS NULL', () => {
    expect(markFlat).toMatch(/FROM public\.booking_stop_marks m WHERE m\.booking_id = v_booking AND m\.stop_position = p_stop FOR UPDATE;/)
    expect(markFlat).toContain("'not_arrived'")
    expect(markFlat).toMatch(/UPDATE public\.booking_stop_marks m SET left_at = now\(\)/)
    expect(markFlat).toMatch(/AND m\.left_at IS NULL/)
  })

  it('every answer carries the shared keys and never a coordinate key (the driver gets no position back)', () => {
    const keys = new Set<string>()
    for (const call of markFlat.matchAll(/jsonb_build_object\(([^;]*?)\)(?=;| \|\| )/g)) {
      for (const k of call[1].matchAll(/'([a-z_]+)'\s*,/g)) keys.add(k[1])
    }
    for (const k of ['status', 'reason', 'stop', 'arrived_at', 'left_at', 'arrived_has_position', 'left_has_position']) {
      expect(keys.has(k), k).toBe(true)
    }
    for (const bad of ['lat', 'lng', 'accuracy', 'arrived_lat', 'arrived_lng', 'left_lat', 'left_lng', 'arrived_accuracy_m', 'left_accuracy_m']) {
      expect(keys.has(bad), bad).toBe(false)
    }
    expect(markFlat).toContain('arrived_lat IS NOT NULL')
    expect(markFlat).toContain('left_lat IS NOT NULL')
  })

  it('is locked down: REVOKE from PUBLIC/anon/authenticated, GRANT to service_role (the app calls it through the service client)', () => {
    expect(m115).toContain(`REVOKE EXECUTE ON FUNCTION ${SIG} FROM PUBLIC, anon, authenticated;`)
    expect(m115).toContain(`GRANT EXECUTE ON FUNCTION ${SIG} TO service_role;`)
    expect(m115.indexOf(`REVOKE EXECUTE ON FUNCTION ${SIG}`)).toBeGreaterThan(m115.indexOf('CREATE OR REPLACE FUNCTION public.driver_mark_stop('))
  })
})

describe('115 erasure_anonymise_person', () => {
  const body115 = bodyIn(m115, 'erasure_anonymise_person')
  const body109 = bodyIn(m109, 'erasure_anonymise_person')

  // Comment lines are stripped by loadMigration, so the added statement is followed by one blank line.
  const ADDED =
    '  UPDATE public.booking_stop_marks m\n' +
    '     SET arrived_lat = NULL, arrived_lng = NULL, arrived_accuracy_m = NULL,\n' +
    '         left_lat = NULL, left_lng = NULL, left_accuracy_m = NULL\n' +
    '   WHERE m.booking_id = ANY (v_ids)\n' +
    '     AND (m.arrived_lat IS NOT NULL OR m.left_lat IS NOT NULL);\n\n'

  // Migration 119 (Phase 100, plan 100-03) re-creates this function so that erasure reaches the GNet exchange log
  // (tests/migration-119.test.ts), so these tests pin the 115 definition itself, not the live one.
  it('the 115 definition is not the 109 one and is superseded by 119 (pinned in tests/migration-119.test.ts)', () => {
    expect(body115).not.toBe('')
    expect(body115).not.toBe(body109)
    expect(tryBody('erasure_anonymise_person')).not.toBe(body115)
  })

  it('is the 109 definition verbatim plus exactly one statement', () => {
    expect(body115).toContain(ADDED)
    expect(body115.replace(ADDED, '')).toBe(body109)
  })

  it('nulls the six coordinate columns for v_ids and leaves the times alone', () => {
    const f = norm(body115)
    expect(f).toContain(
      'UPDATE public.booking_stop_marks m SET arrived_lat = NULL, arrived_lng = NULL, arrived_accuracy_m = NULL, left_lat = NULL, left_lng = NULL, left_accuracy_m = NULL WHERE m.booking_id = ANY (v_ids) AND (m.arrived_lat IS NOT NULL OR m.left_lat IS NOT NULL);',
    )
    expect(f).not.toMatch(/arrived_at\s*=\s*NULL|left_at\s*=\s*NULL/)
    expect(f).not.toContain('DELETE FROM public.booking_stop_marks')
  })

  it('goes right after the booking_stops address statement, before the passengers delete', () => {
    const at = body115.indexOf('UPDATE public.booking_stop_marks')
    expect(body115.indexOf('GET DIAGNOSTICS n_stops = ROW_COUNT;')).toBeLessThan(at)
    expect(at).toBeLessThan(body115.indexOf('DELETE FROM public.booking_passengers'))
  })

  it('keeps the returned keys unchanged (no new counter)', () => {
    expect(body115).not.toMatch(/n_marks|'marks_scrubbed'|'stop_marks/)
    const keys = (b: string) => [...b.matchAll(/'([a-z_]+)',\s*n_[a-z_]+/g)].map((m) => m[1])
    expect(keys(body115)).toEqual(keys(body109))
  })

  it('stays SECURITY DEFINER and service_role only after re-creation', () => {
    expect(body115).toContain('SECURITY DEFINER')
    expect(body115).toContain("SET search_path = ''")
    expect(m115).toContain('REVOKE EXECUTE ON FUNCTION public.erasure_anonymise_person(uuid) FROM PUBLIC, anon, authenticated;')
    expect(m115).toContain('GRANT EXECUTE ON FUNCTION public.erasure_anonymise_person(uuid) TO service_role;')
  })
})
