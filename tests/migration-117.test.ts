// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { loadMigration } from './helpers/latest-migration'
import { CHANGE_FIELDS, DRIVER_VISIBLE_CHANGE_FIELDS } from '@/lib/gnet-partner-change'

// Phase 99, plan 99-04: comment-stripped text contract of migration 117 (the partner UPDATE as one decision).
// gnet_apply_update keeps its signature, takes a snapshot before and after the real writer, and records what changed in
// the same transaction as the write (CHG-01, D-15, D-16). It also refuses a closed trip with nothing kept (D-06, D-07),
// releases an assignment the new class no longer fits (D-09) and never re-prices a locked price (D-18).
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
const price = fn('gnet_apply_price')
const writeContent110 = norm(bodyIn(m110, 'gnet_write_content'))
const update110 = norm(bodyIn(m110, 'gnet_apply_update'))

// The refused branch ends where the applied path takes its own first snapshot (the last one in the body).
const appliedAt = update.lastIndexOf('v_before := public.gnet_change_snapshot(p_booking_id);')
const applied = update.slice(Math.max(appliedAt, 0))
const refusedAt = update.indexOf('IF v_reason IS NOT NULL THEN')
const refused = refusedAt < 0 ? '' : update.slice(refusedAt, appliedAt)

const PRICE_FIELDS = [
  'pickup_date', 'pickup_time', 'trip_type', 'hours', 'booked_minutes', 'vehicle_class', 'origin_address',
  'destination_address', 'pickup_parts', 'dropoff_parts', 'stops', 'route_points',
]
const CHECK_FIELDS = PRICE_FIELDS.filter((f) => f !== 'pickup_date' && f !== 'pickup_time')

const HELPERS = [
  'public.gnet_change_snapshot(uuid)',
  'public.gnet_change_diff(jsonb, jsonb)',
  'public.gnet_update_write(uuid, jsonb, jsonb, jsonb)',
]
const APPLY = 'public.gnet_apply_update(uuid, jsonb, jsonb, jsonb, boolean)'
const PRICE_WRITE = 'public.gnet_apply_price(uuid, double precision, integer, integer)'

describe('117: scope of the file', () => {
  it('exists and is not trivially small', () => {
    expect(m117.length).toBeGreaterThan(4000)
  })

  it('defines the three helpers and re-creates gnet_apply_update and gnet_apply_price, nothing else', () => {
    const names = [...m117.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1])
    expect(names.sort()).toEqual([
      'gnet_apply_price', 'gnet_apply_update', 'gnet_change_diff', 'gnet_change_snapshot', 'gnet_update_write',
    ])
  })

  it('drops nothing, creates no type and no table', () => {
    expect(m117).not.toMatch(/\bDROP\s+(TABLE|COLUMN|FUNCTION|TRIGGER|CONSTRAINT|INDEX|POLICY)\b/i)
    expect(m117).not.toMatch(/CREATE\s+(TYPE|TABLE)/i)
    expect(m117).not.toMatch(/ALTER\s+TABLE/i)
  })

  it('every function is SECURITY DEFINER with an empty search_path', () => {
    for (const body of [snapshot, diff, write, update, price]) {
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
    expect(CHANGE_FIELDS.length).toBe(20)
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

  it('reads the pickup zone from the partner row, so a change of zone alone is recorded (IN-01)', () => {
    expect(snapshot).toContain("'pickup_time', NULLIF(b.pickup_time::text, ''), 'pickup_tz', NULLIF(g.pickup_tz, ''),")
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

  it('orders by the 20 CHANGE_FIELDS names, then by key', () => {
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

  it('counts the pickup zone as driver visible, so a change of zone alone tells the driver (owner choice 17)', () => {
    const literal = diff.match(/'driver_visible', k\.field = ANY \(ARRAY\[([^\]]*)\]\)/)?.[1] ?? ''
    expect(quoted(literal)).toContain('pickup_tz')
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
    expect(positions(applied, [
      'v_before := public.gnet_change_snapshot(p_booking_id);',
      'PERFORM public.gnet_update_write(p_booking_id, p_booking, p_content, p_snapshot);',
      'v_after := public.gnet_change_snapshot(p_booking_id);',
      'v_changes := public.gnet_change_diff(v_before, v_after);',
    ])).not.toContain(-1)
  })

  it("answers 'unchanged' for an empty diff without inserting anything", () => {
    const start = applied.indexOf('IF jsonb_array_length(v_changes) = 0 THEN')
    const branch = applied.slice(start, applied.indexOf('END IF;', start))
    expect(start).toBeGreaterThan(0)
    expect(branch).toContain("'status', 'unchanged', 'booking_reference', v_ref, 'booking_status', v_status")
    expect(branch).not.toContain('INSERT')
    expect(start).toBeLessThan(applied.indexOf('INSERT INTO'))
  })

  it('records one history row per change and one applied event, then answers', () => {
    expect(positions(applied, [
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

describe('117 threshold: judged under the locks, before any write (D-06)', () => {
  it('asks gnet_partner_refusal about the stored status and pickup with the database clock', () => {
    expect(update).toContain('SELECT b.status, b.booking_reference, b.pickup_date::text, b.pickup_time::text')
    expect(positions(update, [
      "IF NOT FOUND OR v_status IN ('cancelled', 'completed', 'no_show') THEN",
      'v_reason := public.gnet_partner_refusal(v_status, v_date, v_time, v_tz, now());',
      'IF v_reason IS NOT NULL THEN',
    ])).not.toContain(-1)
    const firstWrite = update.indexOf('public.gnet_update_write(')
    expect(update.indexOf('public.gnet_partner_refusal(')).toBeGreaterThan(0)
    expect(update.indexOf('public.gnet_partner_refusal(')).toBeLessThan(firstWrite)
    expect(update.slice(0, firstWrite)).not.toMatch(/INSERT INTO|UPDATE public\./)
    expect(update).not.toContain('pickup_utc')
  })
})

describe('117 a pickup in the past: answered after the refusal rule, before the write (WR-01, D-06, D-07)', () => {
  const pastBlock =
    "IF p_snapshot -> 'pickup_in_past' = 'true'::jsonb THEN " +
    "RETURN jsonb_build_object('status', 'past', 'booking_reference', v_ref, 'booking_status', v_status); END IF;"
  const refusalEnd = "'event_id', v_event_id, 'changes', v_changes ); END IF;"

  it('answers past with exactly three keys when the flag is the JSON true', () => {
    expect(update).toContain(pastBlock)
    expect(update.match(/'status', 'past'/g)).toHaveLength(1)
  })

  it('compares jsonb with jsonb, so no value of the key can raise and a missing key continues', () => {
    expect(update).toContain("p_snapshot -> 'pickup_in_past' = 'true'::jsonb")
    expect(update.match(/pickup_in_past/g)).toHaveLength(1)
  })

  it('comes after the closed answer and the whole refusal branch, and before the first statement of the applied one', () => {
    expect(positions(update, [
      "IF NOT FOUND OR v_status IN ('cancelled', 'completed', 'no_show') THEN",
      'IF v_reason IS NOT NULL THEN',
      "RETURN jsonb_build_object( 'status', 'refused'",
      pastBlock,
      'v_before := public.gnet_change_snapshot(p_booking_id);',
      'PERFORM public.gnet_update_write(',
    ])).not.toContain(-1)
    // Nothing else stands between the end of the refusal branch and the applied branch, so no row is written before it.
    const end = update.indexOf(refusalEnd)
    expect(end).toBeGreaterThan(0)
    expect(update.slice(end + refusalEnd.length, appliedAt).trim()).toBe(pastBlock)
  })

  it('is read by the decision only: the writer and the snapshot do not name the key', () => {
    for (const body of [snapshot, write]) {
      expect(body).not.toBe('')
      expect(body).not.toContain('pickup_in_past')
    }
  })
})

describe('117 refused UPDATE: dry run, nothing applied, the request stored (D-06, D-07)', () => {
  it('runs the writer and the after-snapshot in a sub-transaction rolled back by its own SQLSTATE', () => {
    expect(refused).toContain(
      "BEGIN PERFORM public.gnet_update_write(p_booking_id, p_booking, p_content, p_snapshot); " +
        'v_after := public.gnet_change_snapshot(p_booking_id); ' +
        "RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = 'gnet_dry_run'; " +
        "EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL; END;",
    )
    expect(refused.indexOf('v_before := public.gnet_change_snapshot(p_booking_id);')).toBeLessThan(
      refused.indexOf('BEGIN PERFORM public.gnet_update_write('),
    )
  })

  it('catches nothing else, so any other error propagates', () => {
    expect(update.match(/EXCEPTION WHEN/g)).toHaveLength(1)
    expect(update).toContain("EXCEPTION WHEN SQLSTATE 'P0099' THEN")
    expect(update).not.toMatch(/WHEN others/i)
  })

  it("answers 'unchanged' for an empty diff before any insert", () => {
    const start = refused.indexOf('IF jsonb_array_length(v_changes) = 0 THEN')
    expect(start).toBeGreaterThan(refused.indexOf('public.gnet_change_diff(v_before, v_after)'))
    expect(refused.slice(start, refused.indexOf('END IF;', start))).toContain("'status', 'unchanged'")
    expect(start).toBeLessThan(refused.indexOf('INSERT INTO'))
  })

  it('stores each asked field as partner_request:<field> and one refused event, then answers refused', () => {
    expect(positions(refused, [
      'INSERT INTO public.booking_edit_audit_log (booking_id, field, old_value, new_value, operator_id, changed_at, source)',
      "SELECT p_booking_id, 'partner_request:' || (c.e ->> 'field'), c.e ->> 'old', c.e ->> 'new', NULL, now(), 'gnet_partner' FROM jsonb_array_elements(v_changes)",
      'INSERT INTO public.gnet_partner_events ( booking_id, kind, outcome, reason_code, fields, previous_status, assignment_id, driver_id',
      "'update', 'refused', v_reason, v_fields, v_status",
      'RETURNING id INTO v_event_id',
      "RETURN jsonb_build_object( 'status', 'refused', 'reason', v_reason, 'booking_reference', v_ref, 'booking_status', v_status, 'event_id', v_event_id, 'changes', v_changes )",
    ])).not.toContain(-1)
  })

  it('touches no status, assignment or price', () => {
    expect(refused).not.toBe('')
    // Its unchanged answer hands back the open job's key (CR-01): a value read before the branch, not a price write.
    const branch = refused.replace("'price_key', v_open_key", '')
    for (const banned of [
      'advance_booking_status', 'UPDATE public.', 'DELETE FROM', 'gnet_status_pushes', 'amount_', 'price_', 'release',
      'outbox_enqueue',
    ]) {
      expect(branch, banned).not.toContain(banned)
    }
  })
})

describe('117 a repeated refused UPDATE is one event (WR-06)', () => {
  it('reads the newest refused update event of the booking once the asked fields are known', () => {
    expect(positions(refused, [
      'IF jsonb_array_length(v_changes) = 0 THEN',
      'v_fields := ARRAY(',
      'SELECT e.id, e.reason_code, e.fields, e.reviewed_at, e.created_at ' +
        'INTO v_last_id, v_last_reason, v_last_fields, v_last_reviewed_at, v_last_created_at ' +
        'FROM public.gnet_partner_events e ' +
        "WHERE e.booking_id = p_booking_id AND e.kind = 'update' AND e.outcome = 'refused' " +
        'ORDER BY e.created_at DESC, e.id DESC LIMIT 1;',
    ])).not.toContain(-1)
  })

  it('reuses it only for the same reason and fields, unreviewed and younger than 10 minutes', () => {
    expect(refused).toContain(
      'IF v_last_id IS NOT NULL AND v_last_reason = v_reason AND v_last_fields = v_fields ' +
        "AND v_last_reviewed_at IS NULL AND v_last_created_at > now() - interval '10 minutes' AND NOT EXISTS (",
    )
  })

  // Another asked value is another request: the office enters a refused change by hand from these values (D-07).
  it('compares every asked value with the history rows of that event, found by the shared instant', () => {
    expect(refused).toContain(
      'AND NOT EXISTS ( SELECT 1 FROM jsonb_array_elements(v_changes) AS c(e) WHERE NOT EXISTS ( ' +
        'SELECT 1 FROM public.booking_edit_audit_log h ' +
        "WHERE h.booking_id = p_booking_id AND h.source = 'gnet_partner' " +
        "AND h.field = 'partner_request:' || (c.e ->> 'field') AND h.changed_at = v_last_created_at " +
        "AND h.new_value IS NOT DISTINCT FROM (c.e ->> 'new') ) ) THEN v_event_id := v_last_id; ELSE ",
    )
  })

  it('writes neither rows nor an event for a reused one, and answers with its id and the current changes', () => {
    expect(positions(refused, [
      'THEN v_event_id := v_last_id; ELSE ',
      'INSERT INTO public.booking_edit_audit_log',
      'INSERT INTO public.gnet_partner_events',
      'RETURNING id INTO v_event_id; END IF; RETURN jsonb_build_object(',
      "'event_id', v_event_id, 'changes', v_changes",
    ])).not.toContain(-1)
    expect(refused.match(/INSERT INTO/g)).toHaveLength(2)
  })
})

// The reuse rule above and the notice catch-up find the history rows of an event by changed_at = the event's created_at.
// The rolled-back smoke cannot prove it (one transaction has one now()), so the text is the proof.
describe('117 an event and its history rows carry the same instant', () => {
  /** The comma-separated parts of an SQL list, not splitting inside brackets or quotes. */
  const topLevel = (list: string) => {
    const parts: string[] = []
    let depth = 0
    let quote = false
    let current = ''
    for (const ch of list) {
      if (ch === "'") quote = !quote
      if (!quote) {
        if (ch === '(') depth++
        if (ch === ')') depth--
        if (ch === ',' && depth === 0) {
          parts.push(current.trim())
          current = ''
          continue
        }
      }
      current += ch
    }
    return [...parts, current.trim()]
  }
  const inserts = (table: string) => [
    ...update.matchAll(new RegExp(`INSERT INTO public\\.${table} \\(([^)]*)\\) (.*?);`, 'g')),
  ]

  it('names changed_at in every history insert and passes now() for it', () => {
    const rows = inserts('booking_edit_audit_log')
    expect(rows).toHaveLength(3)
    expect(update.match(/INSERT INTO public\.booking_edit_audit_log/g)).toHaveLength(rows.length)
    for (const [statement, columns, rest] of rows) {
      const names = topLevel(columns)
      const values = topLevel(
        rest.startsWith('VALUES (')
          ? rest.slice('VALUES ('.length, rest.lastIndexOf(')'))
          : rest.slice('SELECT '.length, rest.indexOf(' FROM ')),
      )
      expect(values, statement).toHaveLength(names.length)
      expect(values[names.indexOf('changed_at')], statement).toBe('now()')
    }
  })

  it('names no created_at in an event insert, so the column default now() applies', () => {
    const rows = inserts('gnet_partner_events')
    expect(rows).toHaveLength(2)
    expect(update.match(/INSERT INTO public\.gnet_partner_events/g)).toHaveLength(rows.length)
    for (const [statement, columns] of rows) expect(columns, statement).not.toContain('created_at')
    expect(norm(tryLoad('116_gnet_partner_changes.sql'))).toContain('created_at timestamptz NOT NULL DEFAULT now(),')
  })

  it('reads the clock once in the whole file, for the second of the price key; every other instant is now()', () => {
    expect(m117.match(/clock_timestamp\(\)/g)).toHaveLength(1)
    expect(update).toContain('v_price_sec := floor(extract(epoch FROM clock_timestamp()))::bigint;')
    expect(update).not.toMatch(/statement_timestamp|transaction_timestamp|timeofday|current_timestamp/i)
  })
})

describe('117 D-09: a class the assigned vehicle no longer satisfies releases driver and vehicle', () => {
  const start = applied.indexOf("'vehicle_class' = ANY (v_fields)")
  const release = start < 0 ? '' : applied.slice(start, applied.indexOf('v_driver_notice :='))

  it('runs only for a changed class on a current assignment with a vehicle that fails the class rule', () => {
    expect(applied).toContain(
      "IF v_assignment_id IS NOT NULL AND v_vehicle_id IS NOT NULL AND 'vehicle_class' = ANY (v_fields) THEN",
    )
    expect(release).toContain('SELECT v.vehicle_class INTO v_vehicle_class FROM public.fleet_vehicles v WHERE v.id = v_vehicle_id;')
    expect(release).toContain("IF NOT public.gnet_vehicle_class_allows(v_after ->> 'vehicle_class', v_vehicle_class) THEN")
  })

  it('steps assigned back to confirmed through the single writer and raises on a miss', () => {
    expect(positions(release, [
      "IF v_status = 'assigned' THEN",
      "public.advance_booking_status( p_booking_id, 'assigned', 'confirmed', 'system', NULL, 'gnet_partner_update', jsonb_build_object('driver_id', NULL) )",
      "IF COALESCE((v_adv ->> 'applied')::boolean, false) IS NOT TRUE THEN",
      "RAISE EXCEPTION 'gnet_apply_update: booking % changed', p_booking_id;",
      "v_booking_status := 'confirmed';",
      'ELSE',
      'UPDATE public.bookings SET driver_id = NULL WHERE id = p_booking_id AND driver_id IS NOT NULL;',
    ])).not.toContain(-1)
    expect(update).not.toMatch(/SET status = 'confirmed'/)
  })

  it('declines and releases the assignment and writes one fleet_release history row', () => {
    expect(release).toContain(
      "UPDATE public.driver_assignments SET status = 'declined', released_at = now() WHERE id = v_assignment_id;",
    )
    expect(release).toContain(
      "VALUES (p_booking_id, 'fleet_release', v_status, 'Driver and vehicle removed: vehicle class changed by the partner', NULL, now(), 'gnet_partner');",
    )
    expect(release.match(/INSERT INTO/g)).toHaveLength(1)
  })

  it('answers the release, no assignment and no driver notice, and marks the event', () => {
    expect(release).toContain(
      "v_release := jsonb_build_object( 'booking_id', p_booking_id, 'booking_reference', v_ref, 'assignment_id', v_assignment_id, " +
        "'driver_id', v_driver_id, 'previous_status', v_status, 'pickup_date', v_date, 'pickup_time', v_time );",
    )
    expect(applied).toContain("v_driver_notice := v_release IS NULL AND COALESCE(v_assignment_status = 'accepted', false)")
    expect(applied).toContain(
      "'assignment', CASE WHEN v_assignment_id IS NULL OR v_release IS NOT NULL THEN NULL ELSE",
    )
    expect(applied).toContain("'release', v_release")
    expect(applied).toContain("'booking_status', v_booking_status")
    expect(applied).toContain('assignment_removed, price_check, pickup_moved_inside_hour ) VALUES')
    expect(applied).toContain('v_release IS NOT NULL, v_price_check, v_moved_inside_hour')
  })
})

describe('117 the price of an UPDATE: locked once confirmed, its job queued in the transaction (D-18, CR-01)', () => {
  const lists = [...applied.matchAll(/v_fields && ARRAY\[([^\]]*)\]/g)].map((m) => quoted(m[1]))
  const lockAt = applied.indexOf('IF v_locked THEN')
  const referenceAt = applied.indexOf("v_price_job := 'reference';")
  const repriceAt = applied.indexOf("ELSE v_price_job := 'reprice';")
  const jobAt = applied.indexOf('IF v_price_job IS NOT NULL THEN')
  const movedAt = applied.indexOf('v_moved_inside_hour := COALESCE(')
  const jobBlock = jobAt < 0 ? '' : applied.slice(jobAt, movedAt)

  const openStart = update.indexOf('SELECT o.idempotency_key INTO v_open_key')
  const openRead = openStart < 0 ? '' : update.slice(openStart, update.indexOf(';', openStart) + 1)

  it('reads the open price job once, under the locks and after the closed answer', () => {
    expect(positions(update, [
      'FOR UPDATE',
      'FOR UPDATE',
      "IF NOT FOUND OR v_status IN ('cancelled', 'completed', 'no_show') THEN",
      'SELECT o.idempotency_key INTO v_open_key FROM public.integration_outbox o',
      'v_reason := public.gnet_partner_refusal(',
    ])).not.toContain(-1)
    expect(openRead).toContain("o.aggregate_type = 'booking' AND o.aggregate_id = p_booking_id")
    expect(openRead).toContain("o.status IN ('pending', 'processing')")
    expect(update.match(/FROM public\.integration_outbox/g)).toHaveLength(1)
  })

  it('takes only price jobs: the event-type filter', () => {
    expect(openRead).toContain("WHERE o.event_type = 'gnet.price' AND ")
  })

  it('takes the newest, the key breaking the tie of rows written in one transaction', () => {
    expect(openRead).toContain('ORDER BY o.created_at DESC, o.idempotency_key DESC LIMIT 1;')
  })

  it('carries that key as price_key in both unchanged answers', () => {
    const unchanged = update.match(
      /jsonb_build_object\('status', 'unchanged', 'booking_reference', v_ref, 'booking_status', v_status, 'price_key', v_open_key\)/g,
    )
    expect(unchanged).toHaveLength(2)
    expect(update.match(/'status', 'unchanged'/g)).toHaveLength(2)
  })

  it('takes the price-relevant and check-relevant field lists of the plan', () => {
    expect(lists).toContainEqual(PRICE_FIELDS)
    expect(lists).toContainEqual(CHECK_FIELDS)
    for (const field of PRICE_FIELDS) expect(CHANGE_FIELDS as readonly string[]).toContain(field)
  })

  it('locks on an agreed amount, on any status after pending and unpaid, or on a delivered CONFIRMED', () => {
    expect(applied).toContain(
      "v_locked := COALESCE(v_agreed, 0) > 0 OR v_status NOT IN ('pending', 'unpaid') OR EXISTS ( " +
        'SELECT 1 FROM public.gnet_status_pushes p ' +
        "WHERE p.booking_id = p_booking_id AND p.code = 'CONFIRMED' AND p.state = 'delivered' );",
    )
  })

  it('gives a locked booking a reference job for a route, class or duration change only, and writes no amount', () => {
    expect(lockAt).toBeGreaterThan(-1)
    expect(referenceAt).toBeGreaterThan(lockAt)
    const branch = applied.slice(lockAt, repriceAt)
    expect(branch).toBe(
      'IF v_locked THEN IF v_fields && ARRAY[' +
        CHECK_FIELDS.map((f) => `'${f}'`).join(', ') +
        "] THEN v_price_job := 'reference'; v_price_check := true; END IF; ",
    )
  })

  it('re-prices every unlocked booking, clearing the amount only while pending', () => {
    expect(repriceAt).toBeGreaterThan(referenceAt)
    expect(positions(applied.slice(repriceAt), [
      "UPDATE public.bookings SET amount_eur = NULL, amount_czk = 0, distance_km = NULL WHERE id = p_booking_id AND status = 'pending';",
      "UPDATE public.gnet_bookings SET price_calc_state = 'pending' WHERE booking_id = p_booking_id;",
      'END IF;',
      'IF v_price_job IS NOT NULL THEN',
    ])).not.toContain(-1)
    expect(update.match(/price_calc_state/g)).toHaveLength(1)
    expect(update.match(/amount_czk/g)).toHaveLength(1)
  })

  it('queues the job itself, tries ten seconds and raises when none is free', () => {
    expect(jobBlock).toContain('FOR i IN 0..9 LOOP')
    expect(positions(jobBlock, [
      'v_price_sec := floor(extract(epoch FROM clock_timestamp()))::bigint;',
      'FOR i IN 0..9 LOOP',
      "v_price_key := 'gnet.price:' || p_booking_id::text || CASE WHEN v_price_job = 'reference' THEN ':c' ELSE ':u' END || (v_price_sec + i)::text;",
      "EXIT WHEN public.outbox_enqueue('gnet.price', 'booking', p_booking_id, v_price_key, now());",
      'v_price_key := NULL;',
      'END LOOP;',
      "IF v_price_key IS NULL THEN RAISE EXCEPTION 'gnet_apply_update: price job of booking % not queued', p_booking_id;",
    ])).not.toContain(-1)
    expect(update.match(/outbox_enqueue\(/g)).toHaveLength(1)
  })

  it('writes the state of a reference run in one statement, after the job is queued', () => {
    expect(positions(jobBlock, [
      'public.outbox_enqueue(',
      'END LOOP;',
      "IF v_price_job = 'reference' THEN UPDATE public.gnet_bookings " +
        "SET reference_amount_eur = NULL, reference_calc_state = 'pending', reference_job_key = v_price_key " +
        'WHERE booking_id = p_booking_id;',
    ])).not.toContain(-1)
    expect(update.match(/reference_amount_eur/g)).toHaveLength(1)
  })

  it('answers price_key next to price_job, never writes the agreed price and never reads p_needs_price', () => {
    expect(applied).toContain("'price_job', v_price_job, 'price_key', v_price_key, 'price_check', v_price_check")
    expect(flat).not.toBe('')
    expect(flat).not.toMatch(/agreed_amount_eur\s*=/)
    // The one mention left is the parameter itself, kept for the signature.
    expect(update.match(/p_needs_price/g)).toHaveLength(1)
  })
})

describe('117 a pickup moved inside the last hour is flagged (applied, the stored trip was open)', () => {
  it('judges the new pickup as a confirmed trip in its new zone, also when only the zone changed', () => {
    expect(applied).toContain(
      "IF v_fields && ARRAY['pickup_date', 'pickup_time', 'pickup_tz'] THEN v_moved_inside_hour := COALESCE(public.gnet_partner_refusal(" +
        "'confirmed', v_after ->> 'pickup_date', v_after ->> 'pickup_time', p_snapshot ->> 'pickup_tz', now()) = 'too_close', false);",
    )
    expect(applied).toContain("'pickup_moved_inside_hour', v_moved_inside_hour")
  })

  it('keeps the pickup zone out of the price-relevant field lists', () => {
    expect(PRICE_FIELDS).not.toContain('pickup_tz')
    const priceLists = [...applied.matchAll(/v_fields && ARRAY\[([^\]]*)\]/g)]
      .map((m) => quoted(m[1]))
      .filter((list) => list.includes('vehicle_class'))
    expect(priceLists).toHaveLength(2)
    for (const list of priceLists) expect(list).not.toContain('pickup_tz')
  })
})

describe('117 gnet_apply_price: the price write, locked like every GNet function (WR-02, WR-03)', () => {
  const lockAt = price.indexOf('SELECT g.booking_id INTO v_booking_id')
  const writeAt = price.indexOf('UPDATE public.bookings b')
  const write105 = price.slice(Math.max(writeAt, 0), price.indexOf('GET DIAGNOSTICS'))
  const after = price.slice(price.indexOf("RETURN 'applied';"))

  it('keeps the signature of 105 and answers text', () => {
    expect(price).toContain(
      'public.gnet_apply_price( p_booking_id uuid, p_distance_km double precision, p_amount_eur integer, ' +
        'p_amount_czk integer ) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = \'\'',
    )
  })

  it('refuses a zero or negative amount before it locks or writes', () => {
    expect(positions(price, [
      "IF p_amount_eur IS NULL OR p_amount_eur <= 0 THEN RAISE EXCEPTION 'gnet_apply_price: amount_eur must be positive';",
      "IF p_amount_czk IS NULL OR p_amount_czk <= 0 THEN RAISE EXCEPTION 'gnet_apply_price: amount_czk must be positive';",
      'FOR UPDATE',
      'UPDATE public.bookings b',
    ])).not.toContain(-1)
  })

  it('locks the gnet_bookings row before any statement names public.bookings', () => {
    expect(positions(price, [
      'SELECT g.booking_id INTO v_booking_id FROM public.gnet_bookings g WHERE g.booking_id = p_booking_id FOR UPDATE;',
      'UPDATE public.bookings b',
    ])).not.toContain(-1)
    expect(lockAt).toBeGreaterThan(-1)
    expect(price.indexOf('public.bookings')).toBeGreaterThan(lockAt)
    expect(price.match(/FOR UPDATE/g)).toHaveLength(1)
  })

  it('writes only while the three conditions of 105 hold, the booking is pending or unpaid and nothing was delivered', () => {
    expect(write105).toBe(
      'UPDATE public.bookings b SET distance_km = p_distance_km, amount_eur = p_amount_eur, amount_czk = p_amount_czk ' +
        "WHERE b.id = p_booking_id AND b.status NOT IN ('cancelled', 'completed', 'no_show') " +
        'AND EXISTS ( SELECT 1 FROM public.gnet_bookings g WHERE g.booking_id = b.id AND g.agreed_amount_eur IS NULL ) ' +
        "AND b.status IN ('pending', 'unpaid') " +
        'AND NOT EXISTS ( SELECT 1 FROM public.gnet_status_pushes p ' +
        "WHERE p.booking_id = b.id AND p.code = 'CONFIRMED' AND p.state = 'delivered' ); ",
    )
  })

  it('marks the price state done and answers applied only for a written row', () => {
    expect(positions(price, [
      'GET DIAGNOSTICS v_rows = ROW_COUNT;',
      "IF v_rows > 0 THEN UPDATE public.gnet_bookings SET price_calc_state = 'done' WHERE booking_id = p_booking_id;",
      "RETURN 'applied';",
    ])).not.toContain(-1)
    expect(price.match(/price_calc_state/g)).toHaveLength(1)
  })

  it('answers locked for a confirmed or later booking or a delivered CONFIRMED, otherwise skipped', () => {
    expect(positions(after, [
      'IF EXISTS ( SELECT 1 FROM public.bookings b WHERE b.id = p_booking_id ' +
        "AND b.status NOT IN ('pending', 'unpaid', 'cancelled', 'completed', 'no_show') ) " +
        'OR EXISTS ( SELECT 1 FROM public.gnet_status_pushes p ' +
        "WHERE p.booking_id = p_booking_id AND p.code = 'CONFIRMED' AND p.state = 'delivered' ) THEN",
      "RETURN 'locked';",
      "RETURN 'skipped';",
    ])).not.toContain(-1)
    expect(after).not.toMatch(/UPDATE public\./)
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

  it('the re-created gnet_apply_price is revoked from the public roles and granted to service_role only', () => {
    expect(flat).toContain(`REVOKE EXECUTE ON FUNCTION ${PRICE_WRITE} FROM PUBLIC, anon, authenticated;`)
    expect(flat).toContain(`GRANT EXECUTE ON FUNCTION ${PRICE_WRITE} TO service_role;`)
    expect(flat.indexOf(`REVOKE EXECUTE ON FUNCTION ${PRICE_WRITE}`)).toBeGreaterThan(
      flat.indexOf('CREATE OR REPLACE FUNCTION public.gnet_apply_price('),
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
