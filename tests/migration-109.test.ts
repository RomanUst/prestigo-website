// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { latestCheckValues, latestFunctionBody, loadMigration } from './helpers/latest-migration'

// Phase 96 plan 96-01: comment-stripped text contract of migration 109 (gnet_reservation_content_writers):
// the one writer for everything a GNet partner sends with a reservation (passengers, address parts, stops, notes,
// booked minutes), the intake call into it, the new columns and CHECKs, and the extended erasure function.
// Nothing here touches a database; the live proof is the rolled-back smoke 96-01-smoke-109.sql (plan 96-06).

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

const m109 = tryLoad('109_gnet_reservation_content_writers.sql')
const flat109 = m109.replace(/\s+/g, ' ')
// 110 re-creates the writer (CR-01); the 109 pins below read the 109 text, the 110 contract lives in migration-110.test.ts.
const writer = bodyIn(m109, 'gnet_write_content')
const intake = tryBody('gnet_intake_new')

const INTAKE_SIG = 'text,text,text,jsonb,jsonb,text,text,text,text,text,boolean,text,text'

describe('109 gnet_write_content', () => {
  it('is superseded by 110 (pinned in tests/migration-110.test.ts)', () => {
    const latest = tryBody('gnet_write_content')
    expect(writer.length).toBeGreaterThan(500)
    expect(latest).not.toBe(writer)
    expect(latest).toContain('p_partner_update boolean DEFAULT false')
  })

  it('exists as SECURITY DEFINER with an empty search_path', () => {
    expect(writer.length).toBeGreaterThan(500)
    expect(writer).toContain('RETURNS void')
    expect(writer).toContain('SECURITY DEFINER')
    expect(writer).toContain("SET search_path = ''")
  })

  it('takes the per-booking advisory lock as its first statement', () => {
    expect(writer).toMatch(
      /AS \$\$\s*(?:DECLARE[\s\S]*?)?BEGIN\s+PERFORM pg_advisory_xact_lock\(hashtextextended\('gnet:content:' \|\| p_booking_id::text, 0\)\);/,
    )
  })

  it('returns early for a null or non-object content', () => {
    expect(writer).toMatch(/IF p_content IS NULL OR jsonb_typeof\(p_content\) <> 'object' THEN\s+RETURN;/)
  })

  it('writes passengers and stops from WITH ORDINALITY, capped at 50 and 20, never from the payload', () => {
    expect(flat109).toMatch(/jsonb_array_elements\(p_content->'passengers'\) WITH ORDINALITY/)
    expect(flat109).toMatch(/jsonb_array_elements\(p_content->'stops'\) WITH ORDINALITY/)
    expect(writer).toMatch(/t\.ord <= 50/)
    expect(writer).toMatch(/t\.ord <= 20/)
    expect(writer).toMatch(/t\.ord::smallint/)
    expect(writer).not.toMatch(/->>\s*'position'/)
  })

  it('replaces passengers, address parts and stops (delete, then insert)', () => {
    for (const table of ['booking_passengers', 'booking_location_parts', 'booking_stops']) {
      const del = writer.indexOf(`DELETE FROM public.${table} WHERE booking_id = p_booking_id;`)
      const ins = writer.indexOf(`INSERT INTO public.${table}`)
      expect(del).toBeGreaterThan(-1)
      expect(ins).toBeGreaterThan(del)
    }
  })

  it('clamps every text to the migration 106 limits with left()', () => {
    const expectations: Array<[string, number]> = [
      ['first_name', 100],
      ['middle_name', 100],
      ['last_name', 100],
      ['email', 200],
      ['phone', 50],
      ['line', 500],
      ['landmark', 500],
      ['city', 200],
      ['state', 200],
      ['postcode', 40],
      ['country', 100],
      ['airline_code', 10],
      ['flight_number', 20],
      ['address', 500],
      ['body', 2000],
      ['context', 200],
    ]
    for (const [key, n] of expectations) {
      expect(writer).toMatch(new RegExp(`left\\(btrim\\(t\\.e->>'${key}'\\), ${n}\\)`))
    }
  })

  it('stores an airport code only when it is three capital letters after trim and upper-casing', () => {
    expect(writer).toContain("'^[A-Z]{3}$'")
    expect(writer).toMatch(/upper\(btrim\(t\.e->>'airport_iata'\)\)/)
  })

  it('keeps the first element per role in the parts table', () => {
    expect(writer).toMatch(/SELECT DISTINCT ON \(s\.role\)/)
    expect(writer).toMatch(/s\.role IN \('pickup', 'dropoff'\)/)
  })

  it('writes stops with no waiting fee: wait 0, free 0, blocks 0, no per-block fee, fee 0', () => {
    const stops = writer.slice(writer.indexOf('INSERT INTO public.booking_stops'))
    const cols = stops.match(/INSERT INTO public\.booking_stops\s*\(([\s\S]*?)\)\s*SELECT/)
    expect(cols).not.toBeNull()
    const list = cols![1].split(',').map((c) => c.trim())
    const at = list.indexOf('wait_minutes')
    expect(list.slice(at, at + 5)).toEqual(['wait_minutes', 'free_minutes', 'blocks', 'fee_per_block_eur', 'fee_eur'])
    expect(stops).toMatch(/\b0, 0, 0, NULL, 0,/)
    expect(stops).toContain("jsonb_typeof(t.e->'lat') = 'number'")
    expect(stops).toContain("jsonb_typeof(t.e->'lng') = 'number'")
  })

  it('never casts a payload value without a jsonb_typeof guard', () => {
    // every ::numeric / ::integer cast of a payload value sits inside a CASE branch that checked the type first
    const casts = writer.match(/\(p_content->'booked_minutes'\)::numeric|\(t\.e->'(lat|lng|stop_position)'\)::numeric/g) ?? []
    expect(casts.length).toBeGreaterThan(0)
    expect(writer).not.toMatch(/\(t\.e->>'[a-z_]+'\)::(integer|smallint|numeric|double precision|boolean)/)
    expect(writer).not.toMatch(/jsonb_to_record|jsonb_populate_record/)
  })

  it('upserts notes on the unique index and never assigns visible_to_driver on conflict', () => {
    expect(writer).toMatch(/ON CONFLICT \(booking_id, scope, COALESCE\(stop_position, 0\)\) DO UPDATE SET/)
    const upd = writer.slice(writer.indexOf('DO UPDATE SET'))
    const clause = upd.slice(0, upd.indexOf(';'))
    expect(clause.replace(/\s+/g, ' ')).toBe('DO UPDATE SET body = EXCLUDED.body, context = EXCLUDED.context')
    expect(clause).not.toContain('visible_to_driver')
  })

  it('forces affiliate notes invisible, accepts only a json boolean elsewhere, writes context only for other', () => {
    expect(writer).toMatch(/WHEN r\.scope = 'affiliate' THEN false/)
    expect(writer).toMatch(/jsonb_typeof\(t\.e->'visible_to_driver'\) = 'boolean'/)
    expect(writer).toMatch(/WHEN r\.scope = 'other' THEN/)
  })

  it('removes notes the partner no longer sends and writes booked minutes from the json number', () => {
    expect(writer).toMatch(/DELETE FROM public\.booking_notes bn\s+WHERE bn\.booking_id = p_booking_id\s+AND NOT EXISTS/)
    expect(writer).toMatch(/IF p_content \? 'booked_minutes' THEN/)
    expect(writer).toMatch(/trunc\(\(p_content->'booked_minutes'\)::numeric\) BETWEEN 1 AND 10080/)
    expect(writer).toMatch(/UPDATE public\.bookings b\s+SET booked_minutes =/)
  })

  it('is executable by service_role only', () => {
    expect(m109).toContain('REVOKE EXECUTE ON FUNCTION public.gnet_write_content(uuid, jsonb) FROM PUBLIC, anon, authenticated;')
    expect(m109).toContain('GRANT EXECUTE ON FUNCTION public.gnet_write_content(uuid, jsonb) TO service_role;')
  })
})

describe('109 gnet_intake_new', () => {
  const body108 = bodyIn(tryLoad('108_gnet_intake_review_fixes.sql'), 'gnet_intake_new')
  const block = /\s*IF p_booking \? 'content' THEN\s+PERFORM public\.gnet_write_content\(v_booking_id, p_booking->'content'\);\s+END IF;/

  it('calls the writer for the new booking when p_booking carries a content key', () => {
    expect(m109).toContain("PERFORM public.gnet_write_content(v_booking_id, p_booking->'content')")
    expect(intake).toMatch(block)
  })

  it('places the call after the gnet_bookings insert and before the outbox job', () => {
    const gb = intake.indexOf('INSERT INTO public.gnet_bookings')
    const call = intake.indexOf('PERFORM public.gnet_write_content')
    const outbox = intake.indexOf("PERFORM public.outbox_enqueue(")
    expect(gb).toBeGreaterThan(-1)
    expect(call).toBeGreaterThan(gb)
    expect(outbox).toBeGreaterThan(call)
  })

  it('keeps no set-returning jsonb helper in the intake body', () => {
    expect(intake).not.toMatch(/jsonb_array_elements|jsonb_to_record|jsonb_populate_record/)
  })

  it('is the 108 definition verbatim plus that one block', () => {
    expect(body108.length).toBeGreaterThan(1000)
    const norm = (t: string) => t.replace(/\s+/g, ' ').trim()
    expect(norm(intake.replace(block, ''))).toBe(norm(body108))
  })

  it('keeps the 13-argument signature, SECURITY DEFINER, and the service_role only grants', () => {
    expect(intake).toContain('SECURITY DEFINER')
    expect(intake).toContain("SET search_path = ''")
    expect(m109).toContain(`REVOKE EXECUTE ON FUNCTION public.gnet_intake_new(${INTAKE_SIG}) FROM PUBLIC, anon, authenticated;`)
    expect(m109).toContain(`GRANT EXECUTE ON FUNCTION public.gnet_intake_new(${INTAKE_SIG}) TO service_role;`)
  })
})

describe('109 new columns and constraints', () => {
  it('adds visible_to_driver (NOT NULL DEFAULT false) and the capped context to booking_notes', () => {
    expect(flat109).toContain('ADD COLUMN IF NOT EXISTS visible_to_driver boolean NOT NULL DEFAULT false')
    expect(flat109).toContain('ADD COLUMN IF NOT EXISTS context text CHECK (context IS NULL OR char_length(context) <= 200)')
  })

  it("widens the scope list with 'other'", () => {
    expect(latestCheckValues('booking_notes_scope_check', 'scope')).toEqual([
      'trip',
      'pickup',
      'dropoff',
      'stop',
      'name_sign',
      'driver',
      'affiliate',
      'other',
    ])
    expect(flat109.indexOf('DROP CONSTRAINT IF EXISTS booking_notes_scope_check')).toBeGreaterThan(-1)
    expect(flat109.indexOf('DROP CONSTRAINT IF EXISTS booking_notes_scope_check')).toBeLessThan(
      flat109.indexOf('ADD CONSTRAINT booking_notes_scope_check'),
    )
  })

  it('keeps every affiliate note invisible to the driver with a CHECK', () => {
    expect(flat109).toContain(
      "ADD CONSTRAINT booking_notes_affiliate_hidden_check CHECK (scope <> 'affiliate' OR visible_to_driver = false)",
    )
  })

  it('adds bookings.booked_minutes capped at one week', () => {
    expect(flat109).toContain(
      'ADD COLUMN IF NOT EXISTS booked_minutes integer CHECK (booked_minutes IS NULL OR booked_minutes BETWEEN 1 AND 10080)',
    )
  })

  it('uses TEXT + CHECK, never an ENUM, and grants nothing to the public roles', () => {
    expect(m109).not.toMatch(/CREATE TYPE/i)
    expect(m109).not.toMatch(/GRANT [^;]* TO (PUBLIC|anon|authenticated)/)
  })
})

describe('109 erasure_anonymise_person', () => {
  const m096 = tryLoad('096_quote_tour_lines.sql')
  // Migration 115 (Phase 98, plan 98-03) re-creates this function with one more statement (tests/migration-115.test.ts), so
  // these tests pin the 109 definition itself, not the live one.
  const latest = bodyIn(m109, 'erasure_anonymise_person')
  const latestFlat = latest.replace(/\s+/g, ' ')

  // Comment lines are stripped by loadMigration, so each added statement is followed by one blank line.
  const ADDED = [
    '  DELETE FROM public.booking_passengers bp WHERE bp.booking_id = ANY (v_ids);\n\n',
    '  DELETE FROM public.booking_location_parts lp WHERE lp.booking_id = ANY (v_ids);\n\n',
    '  DELETE FROM public.booking_notes bn WHERE bn.booking_id = ANY (v_ids);\n\n',
    '  UPDATE public.booking_stops bs\n' +
      '     SET line = NULL, city = NULL, state = NULL, postcode = NULL, country = NULL,\n' +
      '         airport_iata = NULL, airline_code = NULL, flight_number = NULL, landmark = NULL, note = NULL\n' +
      '   WHERE bs.booking_id = ANY (v_ids)\n' +
      '     AND (bs.line IS NOT NULL OR bs.city IS NOT NULL OR bs.state IS NOT NULL OR bs.postcode IS NOT NULL\n' +
      '          OR bs.country IS NOT NULL OR bs.airport_iata IS NOT NULL OR bs.airline_code IS NOT NULL\n' +
      '          OR bs.flight_number IS NOT NULL OR bs.landmark IS NOT NULL OR bs.note IS NOT NULL);\n\n',
  ]

  it('the 109 definition is not the 096 one and is superseded by 115 (pinned in tests/migration-115.test.ts)', () => {
    expect(latest).not.toBe(bodyIn(m096, 'erasure_anonymise_person'))
    expect(tryBody('erasure_anonymise_person')).not.toBe(latest)
  })

  it('is the 096 definition verbatim plus four statements (every 096 statement kept whole)', () => {
    let reverted = latest
    for (const stmt of ADDED) {
      expect(reverted).toContain(stmt)
      reverted = reverted.replace(stmt, '')
    }
    expect(reverted).toBe(bodyIn(m096, 'erasure_anonymise_person'))
  })

  it('deletes passengers, address parts and notes of the erased bookings and nulls the stop parts', () => {
    expect(latestFlat).toContain('DELETE FROM public.booking_passengers bp WHERE bp.booking_id = ANY (v_ids);')
    expect(latestFlat).toContain('DELETE FROM public.booking_location_parts lp WHERE lp.booking_id = ANY (v_ids);')
    expect(latestFlat).toContain('DELETE FROM public.booking_notes bn WHERE bn.booking_id = ANY (v_ids);')
    for (const col of ['line', 'city', 'state', 'postcode', 'country', 'airport_iata', 'airline_code', 'flight_number', 'landmark', 'note']) {
      expect(latestFlat).toContain(`${col} = NULL`)
    }
  })

  it('goes after the booking_stops address statement and keeps the returned counters unchanged', () => {
    expect(latest.indexOf('GET DIAGNOSTICS n_stops = ROW_COUNT;')).toBeLessThan(latest.indexOf('DELETE FROM public.booking_passengers'))
    expect(latest.indexOf('DELETE FROM public.booking_notes')).toBeLessThan(latest.indexOf('UPDATE public.booking_extra_charges'))
    expect(latest).not.toMatch(/'passengers_deleted'|'notes_deleted'|'parts_deleted'/)
  })

  it('stays SECURITY DEFINER and service_role only after re-creation', () => {
    expect(latest).toContain('SECURITY DEFINER')
    expect(latest).toContain("SET search_path = ''")
    expect(m109).toContain('REVOKE EXECUTE ON FUNCTION public.erasure_anonymise_person(uuid) FROM PUBLIC, anon, authenticated;')
    expect(m109).toContain('GRANT EXECUTE ON FUNCTION public.erasure_anonymise_person(uuid) TO service_role;')
  })
})

describe('109 every SECURITY DEFINER function is locked down', () => {
  it('has three functions, each with search_path, REVOKE and GRANT', () => {
    expect((m109.match(/CREATE OR REPLACE FUNCTION public\.\w+\(/g) ?? []).length).toBe(3)
    expect((m109.match(/SECURITY DEFINER/g) ?? []).length).toBe(3)
    expect((m109.match(/SET search_path = ''/g) ?? []).length).toBe(3)
    expect((m109.match(/REVOKE EXECUTE ON FUNCTION/g) ?? []).length).toBe(3)
    expect((m109.match(/GRANT EXECUTE ON FUNCTION/g) ?? []).length).toBe(3)
  })
})
