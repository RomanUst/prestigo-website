// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { loadMigration } from './helpers/latest-migration'
import { ALLOWED_VEHICLE_CLASSES, VEHICLE_CLASSES } from '@/lib/fleet'

// Phase 99, plan 99-01: comment-stripped text contract of migration 116 (partner changes).
// A partner CANCEL becomes one locked SQL decision (D-01..D-05, D-15, D-17), and the file adds the schema the later
// Phase 99 plans build on: the partner event table, the audit `source` column, the reference-figure column (D-18), the
// class-rule mirror (D-09) and the "Reviewed" RPC (D-16).
// Nothing here touches a database; the live proof is the rolled-back smoke 99-01-smoke-116.sql (run by plan 99-11).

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

const m116 = tryLoad('116_gnet_partner_changes.sql')
const flat = norm(m116)
const fn = (name: string) => norm(bodyIn(m116, name))

const refusal = fn('gnet_partner_refusal')
const assignment = fn('gnet_current_assignment')
const cancel = fn('gnet_apply_cancel')
const allows = fn('gnet_vehicle_class_allows')
const reviewed = fn('gnet_partner_mark_reviewed')

describe('116: scope of the file', () => {
  it('exists and is not trivially small', () => {
    expect(m116.length).toBeGreaterThan(3000)
  })

  it('uses TEXT + CHECK, never an ENUM type', () => {
    expect(m116).not.toMatch(/CREATE\s+TYPE/i)
  })

  it('grants nothing to the public roles', () => {
    expect(m116).not.toMatch(/GRANT [^;]* TO (PUBLIC|anon|authenticated)/)
  })

  it('is additive: it drops nothing and re-creates no earlier function', () => {
    expect(m116).not.toMatch(/\bDROP\s+(TABLE|COLUMN|FUNCTION|TRIGGER|CONSTRAINT|INDEX|POLICY)\b/i)
    expect(m116).not.toContain('FUNCTION public.advance_booking_status(')
    expect(m116).not.toContain('FUNCTION public.gnet_mark_partner_cancel(')
    expect(m116).not.toContain('FUNCTION public.gnet_apply_update(')
  })
})

describe('116 additive columns (D-15, D-18)', () => {
  it('adds booking_edit_audit_log.source with a named lower-case CHECK', () => {
    expect(flat).toContain('ALTER TABLE public.booking_edit_audit_log ADD COLUMN IF NOT EXISTS source text;')
    expect(flat).toContain(
      "ADD CONSTRAINT booking_edit_audit_log_source_check CHECK (source IS NULL OR source ~ '^[a-z_]{1,40}$')",
    )
    expect(flat).toContain("conname = 'booking_edit_audit_log_source_check'")
  })

  it('adds gnet_bookings.reference_amount_eur, NULL or positive', () => {
    expect(flat).toContain('ALTER TABLE public.gnet_bookings ADD COLUMN IF NOT EXISTS reference_amount_eur integer')
    expect(flat).toContain('CHECK (reference_amount_eur IS NULL OR reference_amount_eur > 0)')
  })

  it('adds gnet_bookings.reference_calc_state: NULL, pending, done or failed (UWR-05)', () => {
    expect(flat).toContain(
      "ALTER TABLE public.gnet_bookings ADD COLUMN IF NOT EXISTS reference_calc_state text CONSTRAINT gnet_bookings_reference_calc_state_check CHECK (reference_calc_state IS NULL OR reference_calc_state IN ('pending', 'done', 'failed'));",
    )
  })

  it('adds gnet_bookings.reference_job_key: NULL or 1 to 120 characters (IN-02)', () => {
    expect(flat).toContain(
      'ALTER TABLE public.gnet_bookings ADD COLUMN IF NOT EXISTS reference_job_key text CONSTRAINT gnet_bookings_reference_job_key_check CHECK (reference_job_key IS NULL OR char_length(reference_job_key) BETWEEN 1 AND 120);',
    )
  })
})

describe('116 gnet_partner_events table', () => {
  const start = flat.indexOf('CREATE TABLE IF NOT EXISTS public.gnet_partner_events')
  const table = start < 0 ? '' : flat.slice(start, flat.indexOf(');', start) + 2)

  it('is created with every column of the contract', () => {
    expect(table).not.toBe('')
    for (const col of [
      'id uuid PRIMARY KEY DEFAULT gen_random_uuid()',
      'booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE',
      'kind text NOT NULL',
      'outcome text NOT NULL',
      'reason_code text,',
      "fields text[] NOT NULL DEFAULT '{}'",
      'driver_notice boolean NOT NULL DEFAULT false',
      'assignment_id uuid REFERENCES public.driver_assignments(id) ON DELETE SET NULL',
      'driver_id uuid REFERENCES public.drivers(id) ON DELETE SET NULL',
      'assignment_removed boolean NOT NULL DEFAULT false',
      'price_check boolean NOT NULL DEFAULT false',
      'pickup_moved_inside_hour boolean NOT NULL DEFAULT false',
      'previous_status text,',
      'created_at timestamptz NOT NULL DEFAULT now()',
      'reviewed_at timestamptz,',
      'reviewed_by uuid,',
      'driver_seen_at timestamptz,',
      'notified_at timestamptz,',
    ]) {
      expect(table).toContain(col)
    }
  })

  it('carries the CHECKs of the contract', () => {
    expect(table).toContain("CHECK (kind IN ('update', 'cancel'))")
    expect(table).toContain("CHECK (outcome IN ('applied', 'refused', 'cancelled'))")
    expect(table).toContain("CHECK (reason_code IS NULL OR reason_code IN ('too_close', 'in_progress'))")
    expect(table).toContain("CHECK ((outcome = 'refused') = (reason_code IS NOT NULL))")
    expect(table).toContain("CHECK (NOT (kind = 'update' AND outcome = 'cancelled'))")
    expect(table).toContain("CHECK (NOT (kind = 'cancel' AND outcome = 'applied'))")
  })

  it('stores field names and flags only: no jsonb and no old or new value column', () => {
    expect(table).not.toBe('')
    expect(table).not.toMatch(/\bjsonb?\b/)
    expect(table).not.toMatch(/\b(old|new)_value\b/)
  })

  it('has the two indexes', () => {
    expect(flat).toContain(
      'CREATE INDEX IF NOT EXISTS gnet_partner_events_booking_idx ON public.gnet_partner_events (booking_id, created_at DESC);',
    )
    expect(flat).toContain(
      'CREATE INDEX IF NOT EXISTS gnet_partner_events_unreviewed_idx ON public.gnet_partner_events (booking_id) WHERE reviewed_at IS NULL;',
    )
  })

  it('indexes the events whose notices are not all sent yet (CR-01)', () => {
    expect(flat).toContain(
      'CREATE INDEX IF NOT EXISTS gnet_partner_events_unnotified_idx ON public.gnet_partner_events (booking_id) WHERE notified_at IS NULL;',
    )
  })

  it('leaves notified_at to the notice code: no function of the file touches it', () => {
    expect(table).toContain('notified_at timestamptz')
    for (const body of [refusal, assignment, cancel, allows, reviewed]) {
      expect(body).not.toBe('')
      expect(body).not.toContain('notified_at')
    }
  })

  it('is closed to the public roles: RLS on, no policy, no table rights', () => {
    expect(flat).toContain('ALTER TABLE public.gnet_partner_events ENABLE ROW LEVEL SECURITY;')
    expect(flat).toContain('REVOKE ALL ON public.gnet_partner_events FROM anon, authenticated;')
    expect(flat).not.toMatch(/CREATE POLICY [^;]* ON public\.gnet_partner_events/)
  })
})

describe('116 gnet_partner_refusal: the one threshold rule (D-01..D-04)', () => {
  it('takes the clock as a parameter and answers text', () => {
    expect(refusal).toContain('p_now timestamptz')
    expect(refusal).toContain('RETURNS text')
  })

  it('accepts pending and unpaid at any time (D-03)', () => {
    expect(refusal).toContain("IF p_status IN ('pending', 'unpaid') THEN RETURN NULL;")
  })

  it('refuses a driver who has left at any time (D-02)', () => {
    expect(refusal).toContain("IF p_status IN ('en_route', 'on_location', 'on_board') THEN RETURN 'in_progress';")
  })

  it('reads the pickup in its own zone, falling back to Europe/Prague', () => {
    expect(refusal).toContain("v_tz text := 'Europe/Prague';")
    expect(refusal).toContain(
      "IF NULLIF(btrim(p_pickup_tz), '') IS NOT NULL THEN BEGIN PERFORM now() AT TIME ZONE p_pickup_tz; v_tz := p_pickup_tz; EXCEPTION WHEN others THEN NULL; END; END IF;",
    )
    expect(refusal).toContain('AT TIME ZONE v_tz')
  })

  it('tests the zone with that one call and reads no catalogue view (IN-05)', () => {
    expect(refusal).not.toBe('')
    expect(refusal).not.toContain('pg_timezone_names')
    expect(refusal).not.toContain('pg_catalog.')
    expect(refusal).not.toMatch(/\bSELECT\b/)
    expect(refusal.match(/AT TIME ZONE p_pickup_tz/g)).toHaveLength(1)
  })

  it('refuses confirmed and assigned from exactly one hour before pickup (D-01)', () => {
    expect(refusal).toContain("IF p_status IN ('confirmed', 'assigned') THEN")
    expect(refusal).toContain("p_now >= v_pickup - interval '1 hour'")
  })

  it('fails closed and never raises on a pickup it cannot read', () => {
    expect(refusal).toContain("EXCEPTION WHEN others THEN RETURN 'too_close';")
    // A NULL date or time does not raise on the cast, so the NULL instant needs its own arm.
    expect(refusal).toContain('IF v_pickup IS NULL OR')
    expect(refusal).not.toMatch(/RAISE\b/)
  })

  it('answers in_progress for a status it does not know', () => {
    expect(refusal).toMatch(/END IF; RETURN 'in_progress'; END; \$\$;$/)
  })
})

describe('116 gnet_current_assignment: the pickTripAssignment rule of lib/fleet.ts', () => {
  it('returns the four columns', () => {
    expect(assignment).toContain(
      'RETURNS TABLE ( assignment_id uuid, driver_id uuid, assignment_status text, vehicle_id uuid )',
    )
  })

  it("with a booking driver takes that driver's newest live row", () => {
    expect(assignment).toContain('IF v_driver IS NOT NULL THEN')
    expect(assignment).toContain(
      "AND a.driver_id = v_driver AND a.status <> 'declined' AND a.released_at IS NULL ORDER BY a.created_at DESC, a.id DESC LIMIT 1;",
    )
  })

  it('without a driver takes the newest row of the booking only when that row is live', () => {
    const driverless = assignment.slice(assignment.indexOf(' ELSE '))
    expect(driverless).toContain('WHERE a.booking_id = p_booking_id ORDER BY a.created_at DESC, a.id DESC LIMIT 1 ) n')
    expect(driverless).toContain("WHERE n.status <> 'declined' AND n.released_at IS NULL;")
  })
})

describe('116 gnet_apply_cancel: one locked decision (CHG-02)', () => {
  it('takes the advisory lock, then gnet_bookings, then bookings, before deciding', () => {
    const at = positions(cancel, [
      "pg_advisory_xact_lock(hashtextextended('gnet:content:' || p_booking_id::text, 0))",
      'FROM public.gnet_bookings g',
      'FOR UPDATE',
      'FROM public.bookings b',
      'FOR UPDATE',
      'public.gnet_partner_refusal(',
      'public.gnet_current_assignment(p_booking_id)',
    ])
    expect(at).not.toContain(-1)
  })

  it('answers not_gnet, finished and replay without writing a history row (D-04)', () => {
    const early = cancel.slice(0, cancel.indexOf('public.gnet_partner_refusal('))
    expect(early).toContain("'status', 'not_gnet'")
    expect(early).toContain("IF v_status IN ('completed', 'no_show') THEN")
    expect(early).toContain("'status', 'finished'")
    expect(early).toContain("IF v_status = 'cancelled' THEN PERFORM public.gnet_mark_partner_cancel(p_booking_id);")
    expect(early).toContain("'status', 'replay'")
    expect(early).not.toMatch(/INSERT INTO/)
  })

  it('judges the stored pickup in its own zone with the database clock', () => {
    expect(cancel).toContain('public.gnet_partner_refusal(v_status, v_date, v_time, v_tz, now())')
    expect(cancel).toContain('SELECT g.pickup_tz INTO v_tz')
    expect(cancel).not.toContain('pickup_utc')
  })

  /** The refused branch: from its IF up to the first statement of the accepted path. */
  const refusedStart = cancel.indexOf('IF v_reason IS NOT NULL THEN')
  const refusedBranch = cancel.slice(refusedStart, cancel.indexOf('v_adv := public.advance_booking_status(', refusedStart))

  it('a refusal writes one event and one audit row and leaves the status alone (D-05)', () => {
    const start = refusedStart
    const branch = refusedBranch
    expect(start).toBeGreaterThan(0)
    expect(positions(branch, [
      'INSERT INTO public.gnet_partner_events',
      "'cancel', 'refused', v_reason",
      'INSERT INTO public.booking_edit_audit_log',
      "'partner_cancel_refused', v_status",
      "'refused: pickup less than 1 hour away'",
      "'refused: driver on the way or trip in progress'",
      "'gnet_partner'",
      "'status', 'refused'",
    ])).not.toContain(-1)
    expect(branch).not.toContain('advance_booking_status')
    expect(branch).not.toContain('gnet_mark_partner_cancel')
  })

  it('reads the newest refused cancel event of the booking before it writes (WR-06)', () => {
    expect(refusedBranch).toContain(
      "SELECT e.id, e.reason_code, e.reviewed_at, e.created_at INTO v_last_id, v_last_reason, v_last_reviewed_at, v_last_created_at FROM public.gnet_partner_events e WHERE e.booking_id = p_booking_id AND e.kind = 'cancel' AND e.outcome = 'refused' ORDER BY e.created_at DESC, e.id DESC LIMIT 1;",
    )
  })

  it('reuses that event for the same reason while it is unreviewed and younger than 10 minutes, else writes both rows', () => {
    const at = positions(refusedBranch, [
      'ORDER BY e.created_at DESC, e.id DESC LIMIT 1;',
      "IF v_last_id IS NOT NULL AND v_last_reason = v_reason AND v_last_reviewed_at IS NULL AND v_last_created_at > now() - interval '10 minutes' THEN",
      'v_event_id := v_last_id;',
      'ELSE',
      'INSERT INTO public.gnet_partner_events',
      'RETURNING id INTO v_event_id;',
      'INSERT INTO public.booking_edit_audit_log',
      'END IF;',
      "RETURN jsonb_build_object( 'status', 'refused',",
    ])
    expect(at).not.toContain(-1)
    expect(refusedBranch.match(/INSERT INTO/g)).toHaveLength(2)
  })

  it('answers a refusal with the same keys whether the event is new or reused', () => {
    expect(refusedBranch.match(/RETURN jsonb_build_object\(/g)).toHaveLength(1)
    expect(refusedBranch).toContain(
      "RETURN jsonb_build_object( 'status', 'refused', 'reason', v_reason, 'booking_reference', v_ref, 'booking_status', v_status, 'event_id', v_event_id, 'pickup_date', v_date, 'pickup_time', v_time );",
    )
  })

  it('an accepted cancel goes through the single writer, closes the exchange and records it, in that order', () => {
    const at = positions(cancel, [
      'IF v_reason IS NOT NULL THEN',
      "public.advance_booking_status( p_booking_id, v_status, 'cancelled', 'system', NULL, 'gnet_partner_cancel', '{}'::jsonb )",
      "IF COALESCE((v_adv ->> 'applied')::boolean, false) IS NOT TRUE THEN",
      "RAISE EXCEPTION 'gnet_apply_cancel: booking % changed', p_booking_id;",
      'PERFORM public.gnet_mark_partner_cancel(p_booking_id);',
      'INSERT INTO public.booking_edit_audit_log',
      "'partner_cancel', v_status, 'cancelled', NULL, 'gnet_partner'",
      'INSERT INTO public.gnet_partner_events',
      "'cancel', 'cancelled'",
      "'status', 'cancelled'",
    ])
    expect(at).not.toContain(-1)
  })

  it('reads the assignment before the status write and answers with it', () => {
    expect(cancel.indexOf('public.gnet_current_assignment(')).toBeGreaterThan(0)
    expect(cancel.indexOf('public.gnet_current_assignment(')).toBeLessThan(
      cancel.indexOf('public.advance_booking_status('),
    )
    expect(cancel).toContain(
      "jsonb_build_object( 'assignment_id', v_assignment_id, 'driver_id', v_driver_id, 'assignment_status', v_assignment_status )",
    )
  })

  it('never writes bookings.status itself', () => {
    expect(cancel).not.toBe('')
    expect(cancel).not.toContain('UPDATE public.bookings')
  })

  it('plans and sends nothing to GNet and touches no money (97 D-17)', () => {
    expect(cancel).not.toBe('')
    expect(cancel).not.toContain('gnet_push_plan')
    expect(cancel).not.toContain('gnet_status_pushes')
    expect(cancel).not.toMatch(/amount_|price|payment|refund|fee\b/i)
  })

  it('uses a status-log source the log accepts', () => {
    const source = cancel.match(/'system', NULL, '([^']+)'/)?.[1] ?? ''
    expect(source).toBe('gnet_partner_cancel')
    expect(source).toMatch(/^[a-z_]{1,40}$/)
  })
})

describe('116 gnet_vehicle_class_allows: the SQL mirror of lib/fleet.ts (D-09, 98 D-07)', () => {
  /** booked class -> the quoted vehicle classes of its WHEN arm */
  const arms = new Map(
    [...allows.matchAll(/WHEN '([a-z_]+)' THEN COALESCE\(p_vehicle_class IN \(([^)]*)\), false\)/g)].map(
      (m): [string, string[]] => [m[1], [...m[2].matchAll(/'([a-z_]+)'/g)].map((x) => x[1])],
    ),
  )

  it('is one immutable CASE over the booking class that answers boolean', () => {
    expect(allows).toContain('RETURNS boolean LANGUAGE sql IMMUTABLE')
    expect(allows).toContain('CASE p_booking_class')
    expect(allows).toContain('ELSE false END')
  })

  it('allows exactly the classes of ALLOWED_VEHICLE_CLASSES, and has no fourth arm', () => {
    expect([...arms.keys()].sort()).toEqual([...VEHICLE_CLASSES].sort())
    expect(allows.match(/\bWHEN\b/g)).toHaveLength(VEHICLE_CLASSES.length)
    for (const cls of VEHICLE_CLASSES) {
      expect([...(arms.get(cls) ?? [])].sort(), cls).toEqual([...ALLOWED_VEHICLE_CLASSES[cls]].sort())
    }
  })

  it('answers false for a NULL or unknown class on either side', () => {
    // A NULL or unknown booking class matches no arm; a NULL vehicle class is coalesced to false inside each arm.
    expect(allows).toContain('ELSE false END')
    expect(arms.size).toBe(VEHICLE_CLASSES.length)
  })
})

describe('116 gnet_partner_mark_reviewed: one press, one audited transaction (D-16)', () => {
  it('takes the ids of the events that were on screen', () => {
    expect(reviewed).toContain(
      'public.gnet_partner_mark_reviewed( p_booking_id uuid, p_operator_id uuid, p_event_ids uuid[] ) RETURNS jsonb',
    )
  })

  it('stamps only the listed unreviewed events of that booking', () => {
    expect(reviewed).toContain(
      'UPDATE public.gnet_partner_events e SET reviewed_at = now(), reviewed_by = p_operator_id WHERE e.booking_id = p_booking_id AND e.reviewed_at IS NULL AND e.id = ANY (p_event_ids);',
    )
    expect(reviewed.match(/UPDATE /g)).toHaveLength(1)
    expect(reviewed).toContain('GET DIAGNOSTICS v_count = ROW_COUNT;')
  })

  it('answers nothing for a NULL or empty array before any write', () => {
    const at = positions(reviewed, [
      'BEGIN',
      "IF p_event_ids IS NULL OR cardinality(p_event_ids) = 0 THEN RETURN jsonb_build_object('status', 'nothing', 'count', 0); END IF;",
      'UPDATE public.gnet_partner_events',
      'INSERT INTO public.booking_edit_audit_log',
    ])
    expect(at).not.toContain(-1)
  })

  it('writes one audit row only when something was stamped, with no source', () => {
    const start = reviewed.indexOf('IF v_count = 0 THEN')
    expect(start).toBeGreaterThan(0)
    expect(positions(reviewed, [
      'IF v_count = 0 THEN',
      "RETURN jsonb_build_object('status', 'nothing', 'count', 0);",
      'INSERT INTO public.booking_edit_audit_log (booking_id, field, old_value, new_value, operator_id, source)',
      "VALUES (p_booking_id, 'partner_reviewed', NULL, v_count::text, p_operator_id, NULL);",
      "RETURN jsonb_build_object('status', 'reviewed', 'count', v_count);",
    ])).not.toContain(-1)
    expect(reviewed.match(/INSERT INTO/g)).toHaveLength(1)
  })

  it("leaves the driver's own Seen state alone and never swallows a failed audit insert", () => {
    expect(reviewed).not.toBe('')
    expect(reviewed).not.toContain('driver_seen_at')
    expect(reviewed).not.toContain('EXCEPTION')
  })

  it('is callable by the service role only, under the three-argument signature', () => {
    expect(flat).toContain(
      'REVOKE EXECUTE ON FUNCTION public.gnet_partner_mark_reviewed(uuid, uuid, uuid[]) FROM PUBLIC, anon, authenticated;',
    )
    expect(flat).toContain(
      'GRANT EXECUTE ON FUNCTION public.gnet_partner_mark_reviewed(uuid, uuid, uuid[]) TO service_role;',
    )
  })

  it('leaves no line for a two-argument version', () => {
    expect(flat).not.toContain('gnet_partner_mark_reviewed(uuid, uuid)')
    expect(flat.match(/CREATE OR REPLACE FUNCTION public\.gnet_partner_mark_reviewed\(/g)).toHaveLength(1)
  })
})

describe('116 functions: owner rights, empty search_path and grants', () => {
  const names = [...m116.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1])

  it('every new function is SECURITY DEFINER with an empty search_path', () => {
    expect([...names].sort()).toEqual([
      'gnet_apply_cancel',
      'gnet_current_assignment',
      'gnet_partner_mark_reviewed',
      'gnet_partner_refusal',
      'gnet_vehicle_class_allows',
    ])
    for (const name of names) {
      expect(fn(name), name).toContain('SECURITY DEFINER')
      expect(fn(name), name).toContain("SET search_path = ''")
    }
  })

  it('every new function revokes PUBLIC, anon and authenticated', () => {
    for (const name of names) {
      expect(flat, name).toMatch(
        new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC, anon, authenticated[;,]`),
      )
    }
  })

  it('gnet_partner_mark_reviewed is granted to the service role and to no other role', () => {
    const grants = flat.match(/GRANT EXECUTE ON FUNCTION public\.gnet_partner_mark_reviewed\([^)]*\) TO [^;]+;/g)
    expect(grants).toEqual([
      'GRANT EXECUTE ON FUNCTION public.gnet_partner_mark_reviewed(uuid, uuid, uuid[]) TO service_role;',
    ])
  })

  it('gnet_apply_cancel is callable by the service role only', () => {
    expect(flat).toContain('REVOKE EXECUTE ON FUNCTION public.gnet_apply_cancel(uuid) FROM PUBLIC, anon, authenticated;')
    expect(flat).toContain('GRANT EXECUTE ON FUNCTION public.gnet_apply_cancel(uuid) TO service_role;')
  })

  it('the internal helpers are callable by nobody but their owner', () => {
    for (const sig of [
      'public.gnet_partner_refusal(text, text, text, text, timestamptz)',
      'public.gnet_current_assignment(uuid)',
      'public.gnet_vehicle_class_allows(text, text)',
    ]) {
      expect(flat).toContain(`REVOKE EXECUTE ON FUNCTION ${sig} FROM PUBLIC, anon, authenticated, service_role;`)
      expect(flat).not.toContain(`GRANT EXECUTE ON FUNCTION ${sig}`)
    }
  })
})
