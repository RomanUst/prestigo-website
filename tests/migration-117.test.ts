// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { loadMigration } from './helpers/latest-migration'
import { CHANGE_FIELDS, DRIVER_VISIBLE_CHANGE_FIELDS } from '@/lib/gnet-partner-change'

// Phase 99, plan 99-04: comment-stripped text contract of migration 117 (the partner UPDATE as one decision).
// gnet_apply_update keeps its signature, takes a snapshot before and after the real writer, and records what changed in
// the same transaction as the write (CHG-01, D-15, D-16).
// Nothing here touches a database; the live proof is the rolled-back smoke 99-04-smoke-117.sql (run by plan 99-11).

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

/** The quoted names of an SQL ARRAY[...] literal body. */
const quoted = (list: string) => [...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])

const m117 = tryLoad('117_gnet_partner_update.sql')
const m110 = tryLoad('110_gnet_content_review_fixes.sql')
const flat = norm(m117)
const fn = (name: string) => norm(bodyIn(m117, name))

const snapshot = fn('gnet_change_snapshot')
const diff = fn('gnet_change_diff')
const write = fn('gnet_update_write')
const update = fn('gnet_apply_update')
const writeContent110 = norm(bodyIn(m110, 'gnet_write_content'))
const update110 = norm(bodyIn(m110, 'gnet_apply_update'))

const HELPERS = [
  'public.gnet_change_snapshot(uuid)',
  'public.gnet_change_diff(jsonb, jsonb)',
  'public.gnet_update_write(uuid, jsonb, jsonb, jsonb)',
]
const APPLY = 'public.gnet_apply_update(uuid, jsonb, jsonb, jsonb, boolean)'

describe('117: scope of the file', () => {
  it('exists and is not trivially small', () => {
    expect(m117.length).toBeGreaterThan(4000)
  })

  it('defines the three helpers and re-creates gnet_apply_update, nothing else', () => {
    const names = [...m117.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1])
    expect(names.sort()).toEqual(['gnet_apply_update', 'gnet_change_diff', 'gnet_change_snapshot', 'gnet_update_write'])
  })

  it('drops nothing, creates no type and no table', () => {
    expect(m117).not.toMatch(/\bDROP\s+(TABLE|COLUMN|FUNCTION|TRIGGER|CONSTRAINT|INDEX|POLICY)\b/i)
    expect(m117).not.toMatch(/CREATE\s+(TYPE|TABLE)/i)
    expect(m117).not.toMatch(/ALTER\s+TABLE/i)
  })

  it('every function is SECURITY DEFINER with an empty search_path', () => {
    for (const body of [snapshot, diff, write, update]) {
      expect(body).toContain('SECURITY DEFINER')
      expect(body).toContain("SET search_path = ''")
    }
  })
})

describe('117 gnet_change_snapshot: the stored trip as field texts', () => {
  it('takes a booking id and answers jsonb', () => {
    expect(snapshot).toContain('public.gnet_change_snapshot(p_booking_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE')
  })

  it('names every CHANGE_FIELDS entry as a quoted key', () => {
    expect(CHANGE_FIELDS.length).toBe(19)
    for (const field of CHANGE_FIELDS) expect(snapshot, field).toContain(`'${field}', `)
  })

  it('reads the note slots from booking_notes, the name sign apart', () => {
    expect(snapshot).toContain('FROM public.booking_notes')
    expect(snapshot).toContain("'note:stop:' || n.stop_position::text ELSE 'note:' || n.scope END")
    expect(snapshot).toContain("n.scope <> 'name_sign'")
    expect(snapshot).toContain("n.scope = 'name_sign'")
  })

  it('turns every empty booking column into NULL', () => {
    for (const col of [
      'pickup_date', 'pickup_time', 'trip_type', 'hours', 'booked_minutes', 'vehicle_class', 'passengers', 'luggage',
      'flight_number', 'origin_address', 'destination_address',
    ]) {
      expect(snapshot, col).toContain(`'${col}', NULLIF(b.${col}::text, '')`)
    }
    expect(snapshot).toContain("'requested_vehicle_type', NULLIF(g.requested_vehicle_type, '')")
  })

  it('reads the route points from the stored payload: pickup, drop-off, then the stops in array order', () => {
    expect(positions(snapshot, [
      "'route_points', ",
      "concat_ws(' > '",
      "'{locations,pickup,lat}'",
      "'{locations,pickup,lon}'",
      "'{locations,dropOff,lat}'",
      "'{locations,dropOff,lon}'",
      "'{locations,stops}'",
      'WITH ORDINALITY',
    ])).not.toContain(-1)
  })

  it('lists passengers and stops by position', () => {
    expect(snapshot.match(/ORDER BY bp\.position\)/g)).toHaveLength(2)
    expect(snapshot).toContain('ORDER BY s.position)')
  })

  // A column the writer stores but the snapshot does not read could change without a history row.
  it('reads every address part, stop and passenger column the 110 writer stores', () => {
    const inserted = (table: string) =>
      (writeContent110.match(new RegExp(`INSERT INTO public\\.${table} \\(([^)]*)\\)`))?.[1] ?? '')
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean)

    const parts = inserted('booking_location_parts').filter((c) => !['booking_id', 'role'].includes(c))
    expect(parts).toContain('landmark')
    for (const col of parts) expect(snapshot, col).toContain(`lp.${col}`)

    // lat and lng are read through route_points; the waiting columns are constants at intake.
    const stops = inserted('booking_stops').filter(
      (c) => !['booking_id', 'position', 'lat', 'lng', 'wait_minutes', 'free_minutes', 'blocks', 'fee_per_block_eur', 'fee_eur'].includes(c),
    )
    expect(stops).toContain('state')
    for (const col of stops) expect(snapshot, col).toContain(`s.${col}`)

    const passengers = inserted('booking_passengers').filter((c) => !['booking_id', 'position'].includes(c))
    expect(passengers).toContain('phones')
    for (const col of passengers) expect(snapshot, col).toContain(`bp.${col}`)
  })
})

describe('117 gnet_change_diff: only what differs, in a fixed order', () => {
  const arrays = [...diff.matchAll(/ARRAY\[([^\]]*)\]/g)].map((m) => quoted(m[1]))

  it('takes two objects and answers jsonb', () => {
    expect(diff).toContain('public.gnet_change_diff(p_before jsonb, p_after jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE')
  })

  it('keeps only the keys whose values differ, over the union of both key sets', () => {
    expect(diff).toContain('jsonb_object_keys(COALESCE(p_before')
    expect(diff).toContain('UNION SELECT jsonb_object_keys(COALESCE(p_after')
    expect(diff).toContain('(p_before -> k.field) IS DISTINCT FROM (p_after -> k.field)')
    expect(diff).toContain("'[]'::jsonb")
  })

  it('orders by the 19 CHANGE_FIELDS names, then by key', () => {
    expect(diff).toMatch(/ORDER BY array_position\(ARRAY\[[^\]]*\], k\.field\), k\.field/)
    const order = arrays.find((a) => a.length === CHANGE_FIELDS.length)
    expect(order).toEqual([...CHANGE_FIELDS])
  })

  it('clamps old and new to 1000 characters', () => {
    expect(diff).toContain("'old', left(p_before ->> k.field, 1000)")
    expect(diff).toContain("'new', left(p_after ->> k.field, 1000)")
  })

  it('sets driver_visible from the list of lib/gnet-partner-change.ts (D-12)', () => {
    const literal = diff.match(/'driver_visible', k\.field = ANY \(ARRAY\[([^\]]*)\]\)/)?.[1] ?? ''
    const visible = quoted(literal)
    expect(visible).toHaveLength(DRIVER_VISIBLE_CHANGE_FIELDS.length)
    expect(new Set(visible)).toEqual(new Set(DRIVER_VISIBLE_CHANGE_FIELDS))
  })
})

describe('117 gnet_update_write: the 110 writes, without a price or status decision', () => {
  const bookingsSet = (body: string) =>
    body.match(/UPDATE public\.bookings b SET (.*?) WHERE b\.id = p_booking_id/)?.[1] ?? ''

  it('takes the booking, content and snapshot and returns nothing', () => {
    expect(write).toContain(
      'public.gnet_update_write( p_booking_id uuid, p_booking jsonb, p_content jsonb, p_snapshot jsonb ) RETURNS void',
    )
  })

  it('writes exactly the bookings columns of the 110 UPDATE, special_requests NULL', () => {
    expect(bookingsSet(update110)).toContain('special_requests = NULL')
    expect(bookingsSet(write)).toBe(bookingsSet(update110))
  })

  it('writes the content through the 110 writer as a partner update (rule R5)', () => {
    expect(write).toContain('PERFORM public.gnet_write_content(p_booking_id, p_content, true);')
  })

  it('refreshes the partner snapshot with the 110 column expressions', () => {
    const column = (body: string, name: string) =>
      body.match(new RegExp(`${name} = (.*?)(?=, \\w+ = | WHERE g\\.booking_id)`))?.[1]?.trim() ?? ''
    for (const name of [
      'raw_payload', 'requested_vehicle_type', 'mapped_vehicle_class', 'mapping_exact', 'pickup_tz', 'pickup_tz_source',
    ]) {
      expect(column(update110, name), name).not.toBe('')
      expect(column(write, name), name).toBe(column(update110, name))
    }
  })

  it('leaves price state, amounts and the status guard to gnet_apply_update', () => {
    expect(write).not.toBe('')
    expect(write).not.toContain('price_calc_state')
    expect(write).not.toContain('amount_eur')
    expect(write).not.toContain('b.status')
  })
})

describe('117 gnet_apply_update v2: one locked decision (CHG-01)', () => {
  it('keeps the signature of 110', () => {
    const signature =
      'public.gnet_apply_update( p_booking_id uuid, p_booking jsonb, p_content jsonb, p_snapshot jsonb, p_needs_price boolean ) RETURNS jsonb'
    expect(update110).toContain(signature)
    expect(update).toContain(signature)
  })

  it('takes the advisory lock, then gnet_bookings, then bookings', () => {
    expect(positions(update, [
      "pg_advisory_xact_lock(hashtextextended('gnet:content:' || p_booking_id::text, 0))",
      'SELECT g.pickup_tz, g.agreed_amount_eur',
      'FROM public.gnet_bookings g',
      'FOR UPDATE',
      'FROM public.bookings b',
      'FOR UPDATE',
      'public.gnet_change_snapshot(p_booking_id)',
    ])).not.toContain(-1)
  })

  it('answers closed for a missing row or a finished or cancelled booking', () => {
    expect(update).toContain("IF NOT FOUND THEN RETURN jsonb_build_object('status', 'closed');")
    expect(update).toContain(
      "IF NOT FOUND OR v_status IN ('cancelled', 'completed', 'no_show') THEN RETURN jsonb_build_object('status', 'closed');",
    )
  })

  it('takes a snapshot, writes, takes a snapshot again and diffs them', () => {
    const applied = update.slice(update.lastIndexOf('v_before := public.gnet_change_snapshot(p_booking_id);'))
    expect(positions(applied, [
      'v_before := public.gnet_change_snapshot(p_booking_id);',
      'PERFORM public.gnet_update_write(p_booking_id, p_booking, p_content, p_snapshot);',
      'v_after := public.gnet_change_snapshot(p_booking_id);',
      'v_changes := public.gnet_change_diff(v_before, v_after);',
    ])).not.toContain(-1)
  })

  it("answers 'unchanged' for an empty diff without inserting anything", () => {
    const start = update.indexOf('IF jsonb_array_length(v_changes) = 0 THEN')
    const branch = update.slice(start, update.indexOf('END IF;', start))
    expect(start).toBeGreaterThan(0)
    expect(branch).toContain("'status', 'unchanged', 'booking_reference', v_ref, 'booking_status', v_status")
    expect(branch).not.toContain('INSERT')
    expect(start).toBeLessThan(update.indexOf('INSERT INTO'))
  })

  it('records one history row per change and one applied event, then answers', () => {
    expect(positions(update, [
      'IF jsonb_array_length(v_changes) = 0 THEN',
      'INSERT INTO public.booking_edit_audit_log (booking_id, field, old_value, new_value, operator_id, changed_at, source)',
      "SELECT p_booking_id, c.e ->> 'field', c.e ->> 'old', c.e ->> 'new', NULL, now(), 'gnet_partner' FROM jsonb_array_elements(v_changes)",
      'public.gnet_current_assignment(p_booking_id)',
      'INSERT INTO public.gnet_partner_events',
      "'update', 'applied', v_fields, v_driver_notice",
      'RETURNING id INTO v_event_id',
      "'status', 'updated'",
    ])).not.toContain(-1)
    expect(update).toContain(
      'INSERT INTO public.gnet_partner_events ( booking_id, kind, outcome, fields, driver_notice, assignment_id, driver_id, previous_status',
    )
  })

  it('tells the driver only about a visible change on an accepted assignment (D-12)', () => {
    expect(update).toContain("v_assignment_status = 'accepted'")
    expect(update).toContain("(c.e ->> 'driver_visible')::boolean")
  })

  it('answers every key parseUpdateAnswer reads', () => {
    const answer = update.slice(update.lastIndexOf("'status', 'updated'"))
    for (const key of [
      'booking_reference', 'booking_status', 'event_id', 'changes', 'assignment', 'driver_notice', 'release', 'price_job',
      'price_check', 'pickup_moved_inside_hour',
    ]) {
      expect(answer, key).toContain(`'${key}', `)
    }
    expect(update).toContain(
      "jsonb_build_object( 'assignment_id', v_assignment_id, 'driver_id', v_driver_id, 'assignment_status', v_assignment_status )",
    )
  })

  it('plans nothing for GNet', () => {
    expect(update).not.toBe('')
    expect(update).not.toContain('gnet_push_plan')
  })

  it('uses no exception handler that could swallow a failed write', () => {
    expect(update).not.toMatch(/WHEN others/i)
  })
})

describe('117 grants', () => {
  it('gnet_apply_update is revoked from the public roles and granted to service_role only', () => {
    expect(flat).toContain(`REVOKE EXECUTE ON FUNCTION ${APPLY} FROM PUBLIC, anon, authenticated;`)
    expect(flat).toContain(`GRANT EXECUTE ON FUNCTION ${APPLY} TO service_role;`)
    expect(flat.indexOf(`REVOKE EXECUTE ON FUNCTION ${APPLY}`)).toBeGreaterThan(
      flat.indexOf('CREATE OR REPLACE FUNCTION public.gnet_apply_update('),
    )
  })

  it('the helpers are callable by nobody but their owner', () => {
    for (const sig of HELPERS) {
      expect(flat).toContain(`REVOKE EXECUTE ON FUNCTION ${sig} FROM PUBLIC, anon, authenticated, service_role;`)
      expect(flat).not.toContain(`GRANT EXECUTE ON FUNCTION ${sig}`)
    }
  })

  it('grants nothing to the public roles', () => {
    expect(flat).not.toBe('')
    expect(flat).not.toMatch(/GRANT [^;]* TO (PUBLIC|anon|authenticated)/)
  })
})
