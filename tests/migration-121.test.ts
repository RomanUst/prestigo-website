// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { latestFunctionBody, loadMigration } from './helpers/latest-migration'

// Phase 100, plans 100-01 and 100-02: comment-stripped text contract of migration 121 (the GNet test flag).
// A reservation of a test sender is stamped in its own intake transaction (D-01, D-02, A-10), the office switch marks the
// existing ones (D-03), the evidence hold exists and is on (D-16), and the database refuses a real driver on a test trip
// and a test driver on a real one (D-08, D-09).
// The two live functions that must respect the flag are re-created, each verbatim plus one clause: stats_trips (D-06)
// and admin_search_bookings (D-13).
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

const m121 = tryLoad('121_gnet_test_flag.sql')
const flat = norm(m121)
const fn = (name: string) => norm(bodyIn(m121, name))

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

/** The full GRANT of a service_role RPC, with the same argument list as its REVOKE. */
function expectServiceRoleOnly(signature: string) {
  expect(flat).toContain(`GRANT EXECUTE ON FUNCTION public.${signature} TO service_role;`)
}

/** Quoted words of the first ARRAY[...] of a function body. */
function arrayWords(body: string): string[] {
  const list = /ARRAY\[([^\]]*)\]/.exec(body)?.[1] ?? ''
  return [...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
}

const stamp = fn('gnet_stamp_test_booking')
const preview = fn('gnet_partner_test_preview')
const setTest = fn('gnet_partner_set_test')
const rule = fn('driver_assignments_test_rule')
const restore = fn('gnet_partner_restore_real')

// Plan 100-31: which reservations a restore gives back, written once and used with this exact text by the restore (its
// lock, its test-driver count, its UPDATE) and by the two preview counts.
const CANDIDATE = [
  "b.is_test = true AND b.booking_source = 'gnet'",
  'AND b.id IN (SELECT g.booking_id FROM public.gnet_bookings g WHERE g.partner_id = p_partner_id)',
  'AND NOT EXISTS (SELECT 1 FROM public.gnet_bookings o JOIN public.gnet_partners q ON q.id = o.partner_id',
  'WHERE o.booking_id = b.id AND o.partner_id <> p_partner_id AND q.is_test = true)',
].join(' ')

const m084 = tryLoad('084_booking_statuses_status_log.sql')
const stats = bodyIn(m121, 'stats_trips')
const STATS_CLAUSE = '\n    AND b.is_test = false'

// The base is the LIVE definition, migration 120 (089 plus the pickup-time order inside a day). It is written with
// $function$ delimiters; 121 uses $$ so both text helpers can read it.
const m120 = tryLoad('120_admin_search_bookings_pickup_time_sort.sql').replace(/\$function\$/g, () => '$$')
const search = bodyIn(m121, 'admin_search_bookings')
const SEARCH_ARGUMENT = ',\n  p_test text DEFAULT NULL'
const SEARCH_CLAUSE = [
  '',
  '      AND (',
  "        (p_test IS DISTINCT FROM 'hide' OR b.is_test = false)",
  "        AND (p_test IS DISTINCT FROM 'only' OR b.is_test = true)",
  '      )',
].join('\n')
const NINE = '(text, text, text, text, text, text, integer, integer, boolean)'
const TEN = '(text, text, text, text, text, text, integer, integer, boolean, text)'

describe('121: scope of the file', () => {
  it('exists and is not trivially small', () => {
    expect(m121.length).toBeGreaterThan(3000)
  })

  it('uses TEXT + CHECK, never an ENUM type', () => {
    expect(m121).not.toBe('')
    expect(m121).not.toMatch(/CREATE\s+TYPE/i)
  })

  it('grants nothing to the public roles', () => {
    expect(m121).not.toBe('')
    expect(m121).not.toMatch(/GRANT [^;]* TO (PUBLIC|anon|authenticated)/)
  })

  it('creates exactly the functions of plans 100-01, 100-02 and 100-31', () => {
    const names = [...m121.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1])
    expect(names.sort()).toEqual([
      'admin_search_bookings',
      'driver_assignments_test_rule',
      'gnet_partner_restore_real',
      'gnet_partner_set_test',
      'gnet_partner_test_preview',
      'gnet_stamp_test_booking',
      'stats_trips',
    ])
  })

  it('does not name the intake function outside comments (A-10)', () => {
    expect(m121).not.toBe('')
    expect(m121).not.toContain('gnet_intake_new')
  })

  it('drops nothing but the new triggers and the nine-argument admin_search_bookings', () => {
    const allowed = [
      `DROP FUNCTION IF EXISTS public.admin_search_bookings${NINE};`,
      'DROP TRIGGER IF EXISTS gnet_bookings_stamp_test ON public.gnet_bookings;',
      'DROP TRIGGER IF EXISTS driver_assignments_test_rule ON public.driver_assignments;',
    ]
    const drops = [...flat.matchAll(/\bDROP\b[^;]*;/g)].map((m) => m[0])
    expect(drops.length).toBeGreaterThan(0)
    for (const drop of drops) expect(allowed).toContain(drop)
  })

  it('is additive: no column change, no row removal', () => {
    expect(m121).not.toBe('')
    expect(m121).not.toMatch(/ALTER\s+COLUMN|DELETE\s+FROM|TRUNCATE/i)
  })

  it('sets is_test to false in one statement only, inside the restore: stamp and switch only set true (D-03)', () => {
    const updates = [...flat.matchAll(/UPDATE public\.bookings\b[^;]*;/g)].map((m) => m[0])
    const back = updates.filter((statement) => statement.includes('SET is_test = false'))
    expect(back).toHaveLength(1)
    expect(restore).toContain(back[0])
    const others = updates.filter((statement) => statement !== back[0])
    expect(others).toHaveLength(2)
    for (const statement of others) {
      expect(statement).toContain('SET is_test = true')
      expect(statement).not.toMatch(/SET is_test = (false|p_is_test)/)
    }
    expect(stamp).not.toContain('SET is_test = false')
    expect(setTest).not.toContain('SET is_test = false')
    expect(flat.match(/SET is_test = false/g)).toHaveLength(1)
  })
})

describe('121 sections 1 and 2: columns (D-08, D-16)', () => {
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

describe('121 gnet_stamp_test_booking: the intake stamp (D-02, A-10)', () => {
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

describe('121 gnet_partner_test_preview: what the confirm step shows (D-03)', () => {
  it('is a hardened jsonb function for service_role only', () => {
    expect(preview).toContain('public.gnet_partner_test_preview(p_partner_id uuid) RETURNS jsonb')
    expect(preview).toContain('STABLE')
    expectHardened('gnet_partner_test_preview', 'gnet_partner_test_preview(uuid)')
    expectServiceRoleOnly('gnet_partner_test_preview(uuid)')
  })

  it('is read-only', () => {
    expect(preview).not.toBe('')
    expect(preview).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/)
    expect(preview).not.toContain('PERFORM')
  })

  it('answers not_found for an unknown id and the counts otherwise', () => {
    expect(preview).toContain("RETURN jsonb_build_object('status', 'not_found');")
    for (const key of [
      "'status', 'ok'",
      "'is_service_record', v_account IS NULL",
      "'is_test', v_is_test",
      "'reservations_total', v_total",
      "'reservations_to_mark', v_to_mark",
      "'with_real_driver_count', v_real",
      "'with_real_driver', v_list",
      "'reservations_to_restore', v_to_restore",
      "'with_test_driver_count', v_with_test_driver",
    ]) {
      expect(preview, key).toContain(key)
    }
    expect(preview).toContain('count(*) FILTER (WHERE b.is_test = false)')
  })

  it('counts only bookings of source gnet, in the totals and in the list with a real driver (IN-05)', () => {
    const own = 'b.id IN (SELECT g.booking_id FROM public.gnet_bookings g WHERE g.partner_id = p_partner_id)'
    expect(preview).toContain(
      `SELECT count(*), count(*) FILTER (WHERE b.is_test = false) INTO v_total, v_to_mark FROM public.bookings b WHERE b.booking_source = 'gnet' AND ${own};`,
    )
    expect(preview).toContain(`WHERE b.booking_source = 'gnet' AND ${own} AND d.is_test = false ) h;`)
  })

  it('counts what a restore would un-mark, with the candidate rule of the restore', () => {
    expect(preview).toContain(`SELECT count(*) INTO v_to_restore FROM public.bookings b WHERE ${CANDIDATE};`)
  })

  it('counts the candidates that would block a restore: the current assignment is a test driver', () => {
    expect(preview).toContain(
      `SELECT count(*) INTO v_with_test_driver FROM public.bookings b CROSS JOIN LATERAL public.gnet_current_assignment(b.id) c JOIN public.drivers d ON d.id = c.driver_id WHERE ${CANDIDATE} AND d.is_test = true;`,
    )
  })

  it('takes "live assignment" from gnet_current_assignment of 116, for a driver who is not a test driver', () => {
    expect(preview).toContain('CROSS JOIN LATERAL public.gnet_current_assignment(b.id) c')
    expect(preview).toContain('JOIN public.drivers d ON d.id = c.driver_id')
    expect(preview).toContain('d.is_test = false')
    expect(preview).not.toContain('driver_assignments')
    expect(preview).not.toContain('released_at')
  })

  it('lists at most 200 entries of reference, status and pickup date, by reference', () => {
    expect(preview).toContain(
      "jsonb_build_object('reference', h.booking_reference, 'status', h.status, 'pickup_date', h.pickup_date) ORDER BY h.booking_reference",
    )
    expect(preview).toContain('FILTER (WHERE h.rn <= 200)')
  })

  it('names no personal data column', () => {
    expect(preview).not.toBe('')
    for (const column of [
      'client_first_name',
      'client_last_name',
      'client_phone',
      'client_email',
      'origin_address',
      'destination_address',
    ]) {
      expect(preview, column).not.toContain(column)
    }
  })
})

describe('121 gnet_partner_set_test: the sender switch (D-03, D-07)', () => {
  it('is a hardened jsonb function for service_role only', () => {
    expect(setTest).toContain(
      'public.gnet_partner_set_test( p_partner_id uuid, p_is_test boolean, p_actor uuid ) RETURNS jsonb',
    )
    expectHardened('gnet_partner_set_test', 'gnet_partner_set_test(uuid, boolean, uuid)')
    expectServiceRoleOnly('gnet_partner_set_test(uuid, boolean, uuid)')
  })

  it('answers invalid for a NULL flag or actor before any read', () => {
    const at = positions(setTest, [
      "IF p_is_test IS NULL OR p_actor IS NULL THEN RETURN jsonb_build_object('status', 'invalid', 'marked', 0);",
      'FROM public.gnet_partners',
    ])
    expect(at.every((p) => p >= 0)).toBe(true)
  })

  it('locks the partner row FOR UPDATE before it writes anything', () => {
    expect(setTest).toContain('FROM public.gnet_partners p WHERE p.id = p_partner_id FOR UPDATE;')
    const at = positions(setTest, ['FOR UPDATE;', 'UPDATE public.gnet_partners', 'UPDATE public.bookings'])
    expect(at.every((p) => p >= 0)).toBe(true)
  })

  it('refuses an unknown id and the service record without a write', () => {
    const at = positions(setTest, [
      "RETURN jsonb_build_object('status', 'not_found', 'marked', 0);",
      "IF v_account IS NULL THEN RETURN jsonb_build_object('status', 'service_record', 'marked', 0);",
      'UPDATE public.gnet_partners',
    ])
    expect(at.every((p) => p >= 0)).toBe(true)
  })

  it('writes the partner row with who switched it and when', () => {
    expect(setTest).toContain(
      'UPDATE public.gnet_partners p SET is_test = p_is_test, test_changed_at = now(), test_changed_by = p_actor WHERE p.id = p_partner_id;',
    )
  })

  it('OFF answers before any statement on bookings', () => {
    const at = positions(setTest, [
      'UPDATE public.gnet_partners',
      "IF NOT p_is_test THEN RETURN jsonb_build_object('status', 'off', 'marked', 0); END IF;",
      'UPDATE public.bookings',
    ])
    expect(at.every((p) => p >= 0)).toBe(true)
    expect(setTest.slice(0, at[1])).not.toContain('public.bookings')
  })

  const OWN = 'b.id IN (SELECT g.booking_id FROM public.gnet_bookings g WHERE g.partner_id = p_partner_id)'
  const TO_MARK = `b.is_test = false AND b.booking_source = 'gnet' AND ${OWN}`

  it('ON locks the bookings it will mark in id order, after the partner write and before the UPDATE (IN-05)', () => {
    const lock = `PERFORM b.id FROM public.bookings b WHERE ${TO_MARK} ORDER BY b.id FOR UPDATE;`
    expect(setTest).toContain(lock)
    const at = positions(setTest, [
      'UPDATE public.gnet_partners',
      'IF NOT p_is_test THEN',
      lock,
      'UPDATE public.bookings',
    ])
    expect(at.every((p) => p >= 0)).toBe(true)
  })

  it('ON marks the unmarked GNet reservations of this partner, no booking of another source, and counts them', () => {
    expect(setTest).toContain(`UPDATE public.bookings b SET is_test = true WHERE ${TO_MARK} RETURNING b.id, b.status`)
    expect(setTest).toContain('v_marked := v_marked + 1;')
  })

  it('ON answers the true number of test reservations of the sender next to marked (SIN-09)', () => {
    const at = positions(setTest, [
      'END LOOP;',
      `SELECT count(*) INTO v_test_total FROM public.bookings b WHERE b.is_test = true AND b.booking_source = 'gnet' AND ${OWN};`,
      "RETURN jsonb_build_object('status', 'on', 'marked', v_marked, 'test_total', v_test_total);",
    ])
    expect(at.every((p) => p >= 0)).toBe(true)
    // the ON answer only
    expect(setTest.match(/'test_total'/g)).toHaveLength(1)
  })

  it('queues one calendar re-sync per marked calendar-active reservation (D-07)', () => {
    expect(setTest).toContain('IF r.status = ANY (active) THEN PERFORM public.gcal_sync_post(r.id); END IF;')
  })

  it('uses the calendar-active list of the live booking trigger', () => {
    const live = arrayWords(latestFunctionBody('notify_booking_gcal_sync'))
    expect(live).toContain('confirmed')
    expect(arrayWords(setTest)).toEqual(live)
  })

  it('never writes the evidence hold', () => {
    expect(setTest).not.toBe('')
    expect(setTest).not.toContain('evidence_hold')
  })
})

describe('121 gnet_partner_restore_real: the way back for a sender marked test by mistake (WR-02)', () => {
  const LOCK = `PERFORM b.id FROM public.bookings b WHERE ${CANDIDATE} ORDER BY b.id FOR UPDATE;`
  const refusal = (status: string) => `RETURN jsonb_build_object('status', '${status}', 'restored', 0);`

  it('is a hardened plpgsql jsonb function for service_role only, granted after its definition', () => {
    expect(restore).toContain(
      'public.gnet_partner_restore_real( p_partner_id uuid, p_actor uuid ) RETURNS jsonb LANGUAGE plpgsql',
    )
    expectHardened('gnet_partner_restore_real', 'gnet_partner_restore_real(uuid, uuid)')
    expectServiceRoleOnly('gnet_partner_restore_real(uuid, uuid)')
    expect(flat.indexOf('GRANT EXECUTE ON FUNCTION public.gnet_partner_restore_real(uuid, uuid)')).toBeGreaterThan(
      flat.indexOf('CREATE OR REPLACE FUNCTION public.gnet_partner_restore_real('),
    )
  })

  it('answers invalid for a NULL actor before any read', () => {
    const at = positions(restore, [`IF p_actor IS NULL THEN ${refusal('invalid')} END IF;`, 'FROM public.gnet_partners'])
    expect(at.every((p) => p >= 0)).toBe(true)
  })

  it('reads the partner row FOR UPDATE and refuses an unknown id, the service record and a sender still on', () => {
    const at = positions(restore, [
      'SELECT p.account_number, p.is_test INTO v_account, v_is_test FROM public.gnet_partners p WHERE p.id = p_partner_id FOR UPDATE;',
      `IF NOT FOUND THEN ${refusal('not_found')} END IF;`,
      `IF v_account IS NULL THEN ${refusal('service_record')} END IF;`,
      `IF v_is_test IS DISTINCT FROM false THEN ${refusal('still_test')} END IF;`,
      'public.bookings',
    ])
    expect(at.every((p) => p >= 0)).toBe(true)
    // none of the three refusals is preceded by a statement on bookings
    expect(restore.indexOf('public.bookings')).toBe(at[4])
  })

  it('locks the candidate reservations in id order', () => {
    expect(restore).toContain(LOCK)
  })

  it('refuses the whole call while one of them has a current assignment to a test driver (D-09)', () => {
    expect(restore).toContain(
      `SELECT count(*) INTO v_with_test_driver FROM public.bookings b CROSS JOIN LATERAL public.gnet_current_assignment(b.id) c JOIN public.drivers d ON d.id = c.driver_id WHERE ${CANDIDATE} AND d.is_test = true;`,
    )
    expect(restore).toContain(
      "IF v_with_test_driver > 0 THEN RETURN jsonb_build_object('status', 'test_driver_assigned', 'restored', 0, 'with_test_driver', v_with_test_driver); END IF;",
    )
  })

  it('un-marks exactly the candidates in one statement and returns their id and status', () => {
    expect(restore).toContain(
      `UPDATE public.bookings b SET is_test = false WHERE ${CANDIDATE} RETURNING b.id, b.status`,
    )
    expect(restore).toContain('v_restored := v_restored + 1;')
    expect(restore.match(/UPDATE public\.bookings/g)).toHaveLength(1)
  })

  it('queues one calendar re-sync per restored calendar-active reservation, with the list of the switch', () => {
    expect(restore).toContain('IF r.status = ANY (active) THEN PERFORM public.gcal_sync_post(r.id); END IF;')
    expect(arrayWords(restore)).toEqual(arrayWords(setTest))
    expect(arrayWords(restore)).toEqual(arrayWords(latestFunctionBody('notify_booking_gcal_sync')))
  })

  it('writes who restored and when only if a row was restored, and neither is_test nor the hold', () => {
    expect(restore).toContain(
      'IF v_restored > 0 THEN UPDATE public.gnet_partners p SET test_changed_at = now(), test_changed_by = p_actor WHERE p.id = p_partner_id; END IF;',
    )
    const partnerWrites = [...restore.matchAll(/UPDATE public\.gnet_partners\b[^;]*;/g)].map((m) => m[0])
    expect(partnerWrites).toHaveLength(1)
    expect(partnerWrites[0]).not.toContain('is_test')
    expect(restore).not.toContain('evidence_hold')
  })

  it('answers restored with the count', () => {
    expect(restore).toContain("RETURN jsonb_build_object('status', 'restored', 'restored', v_restored);")
  })

  it('keeps the order: partner lock, three refusals, booking lock, test-driver count, bookings, partner', () => {
    const at = positions(restore, [
      'FOR UPDATE;',
      refusal('not_found'),
      refusal('service_record'),
      refusal('still_test'),
      LOCK,
      'SELECT count(*) INTO v_with_test_driver',
      "'test_driver_assigned'",
      'UPDATE public.bookings',
      'UPDATE public.gnet_partners',
      "'status', 'restored'",
    ])
    expect(at.every((p) => p >= 0)).toBe(true)
  })
})

describe('121 driver_assignments_test_rule: both directions (D-08, D-09)', () => {
  it('is a hardened trigger function with no grant', () => {
    expect(rule).toContain('public.driver_assignments_test_rule() RETURNS trigger')
    expectHardened('driver_assignments_test_rule', 'driver_assignments_test_rule()')
    expect(flat).not.toMatch(/GRANT [^;]*driver_assignments_test_rule/)
  })

  it('compares the flag of the booking with the flag of the driver', () => {
    expect(rule).toContain('SELECT b.is_test INTO v_booking_test FROM public.bookings b WHERE b.id = NEW.booking_id;')
    expect(rule).toContain('SELECT d.is_test INTO v_driver_test FROM public.drivers d WHERE d.id = NEW.driver_id;')
    const at = positions(rule, [
      'SELECT b.is_test',
      'SELECT d.is_test',
      'IF v_booking_test <> v_driver_test THEN',
      "RAISE EXCEPTION 'test_driver_rule' USING ERRCODE = '23514';",
      'END IF;',
      'RETURN NEW;',
    ])
    expect(at.every((p) => p >= 0)).toBe(true)
  })

  it('refuses in both directions with one comparison: a missing link or row is NULL and passes', () => {
    expect(rule).not.toBe('')
    expect(rule).not.toContain('IS DISTINCT FROM')
    expect(rule).not.toMatch(/COALESCE/i)
    expect(rule.match(/RAISE/g)).toHaveLength(1)
  })

  it('raises a fixed message that carries no row value', () => {
    const raise = /RAISE [^;]*;/.exec(rule)?.[0] ?? ''
    expect(raise).toBe("RAISE EXCEPTION 'test_driver_rule' USING ERRCODE = '23514';")
    expect(raise).not.toContain('%')
  })

  it('fires before an insert and before a change of driver_id or booking_id', () => {
    expect(flat).toContain(
      'CREATE TRIGGER driver_assignments_test_rule BEFORE INSERT OR UPDATE OF driver_id, booking_id ON public.driver_assignments FOR EACH ROW EXECUTE FUNCTION public.driver_assignments_test_rule();',
    )
  })

  it('re-creates neither calendar trigger', () => {
    const triggers = [...flat.matchAll(/CREATE TRIGGER (\w+)/g)].map((m) => m[1])
    expect(triggers.sort()).toEqual(['driver_assignments_test_rule', 'gnet_bookings_stamp_test'])
  })
})

describe('121 stats_trips: no test reservation in the statistics (D-06)', () => {
  it('is the 084 definition verbatim plus exactly one clause', () => {
    const before = bodyIn(m084, 'stats_trips')
    expect(before).not.toBe('')
    expect(stats.split(STATS_CLAUSE)).toHaveLength(2)
    expect(stats.replace(STATS_CLAUSE, '')).toBe(before)
  })

  it('puts the clause after the status list', () => {
    const at = positions(norm(stats), ["b.status IN ('confirmed'", "'completed')", 'AND b.is_test = false;'])
    expect(at.every((p) => p >= 0)).toBe(true)
  })

  it('keeps LANGUAGE sql, STABLE, SECURITY DEFINER and the empty search_path', () => {
    expect(norm(stats)).toContain("LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''")
  })

  it('revokes the public roles and grants service_role again, after the definition', () => {
    expectHardened('stats_trips', 'stats_trips()')
    expectServiceRoleOnly('stats_trips()')
    expect(flat.indexOf('GRANT EXECUTE ON FUNCTION public.stats_trips() TO service_role;')).toBeGreaterThan(
      flat.indexOf('CREATE OR REPLACE FUNCTION public.stats_trips('),
    )
  })

  it('does not re-create the three statistics RPCs that read it', () => {
    expect(m121).not.toBe('')
    for (const name of ['stats_conversion', 'stats_customers', 'stats_b2b']) {
      expect(m121, name).not.toContain(`FUNCTION public.${name}(`)
    }
  })
})

describe('121 admin_search_bookings: the test filter of the admin list (D-13, A-01)', () => {
  const body = norm(search)
  /** The lines between the opening and closing parenthesis of the argument list. */
  const args = (definition: string) =>
    definition.slice(definition.indexOf('(') + 1, definition.indexOf('\n)')).trim().split(/,\n\s*/).map(norm)

  it('drops the nine-argument form before the new definition, so a call is never ambiguous', () => {
    const at = positions(flat, [
      `DROP FUNCTION IF EXISTS public.admin_search_bookings${NINE};`,
      'CREATE OR REPLACE FUNCTION public.admin_search_bookings(',
    ])
    expect(at.every((p) => p >= 0)).toBe(true)
  })

  it('takes the nine arguments of 120 with their defaults, then p_test text DEFAULT NULL', () => {
    const before = args(bodyIn(m120, 'admin_search_bookings'))
    expect(before).toHaveLength(9)
    expect(args(search)).toEqual([...before, 'p_test text DEFAULT NULL'])
    // every argument has a default: a call that names eight or nine of them still resolves
    for (const argument of args(search)) expect(argument).toContain(' DEFAULT ')
  })

  it('is the 120 body verbatim plus one clause, delimiter normalised', () => {
    const before = bodyIn(m120, 'admin_search_bookings')
    expect(before).toContain('AS $$')
    expect(search.split(SEARCH_ARGUMENT)).toHaveLength(2)
    expect(search.split(SEARCH_CLAUSE)).toHaveLength(2)
    expect(search.replace(SEARCH_ARGUMENT, '').replace(SEARCH_CLAUSE, '')).toBe(before)
  })

  it('keeps the pickup-time order of migration 120 where the page is cut and where it is returned', () => {
    const order = (from: string) =>
      [
        `CASE WHEN p_sort = 'pickup_asc' THEN ${from}pickup_date END ASC,`,
        `CASE WHEN p_sort = 'pickup_asc' THEN ${from}pickup_time END ASC,`,
        `CASE WHEN p_sort = 'pickup_desc' THEN ${from}pickup_date END DESC,`,
        `CASE WHEN p_sort = 'pickup_desc' THEN ${from}pickup_time END DESC,`,
        `${from}created_at DESC`,
      ].join(' ')
    expect(body).toContain(`ORDER BY ${order('')} OFFSET p_offset`)
    expect(body).toContain(`jsonb_agg(to_jsonb(paged.*) ORDER BY ${order('paged.')} )`)
    expect(m121.split('\n').filter((line) => line.includes('pickup_time'))).toHaveLength(4)
  })

  it('filters beside the hide-cancelled group, in the one WHERE that counts and pages', () => {
    const at = positions(body, [
      'WITH filtered AS (',
      "OR b.fee_case_status = 'pending' )",
      "AND ( (p_test IS DISTINCT FROM 'hide' OR b.is_test = false) AND (p_test IS DISTINCT FROM 'only' OR b.is_test = true) )",
      'AND ( v_like IS NULL',
      'counted AS (',
    ])
    expect(at.every((p) => p >= 0)).toBe(true)
    // the argument and the two comparisons: any other value filters nothing
    expect(body.match(/p_test\b/g)).toHaveLength(3)
  })

  it('keeps the e-mail clause, the hide-cancelled group and the return shape', () => {
    expect(search.match(/OR b\.client_email ILIKE v_like/g)).toHaveLength(1)
    expect(body).toContain(
      "NOT COALESCE(p_hide_cancelled, false) OR b.status <> 'cancelled' OR b.fee_case_status = 'pending'",
    )
    expect(body).toContain('RETURNS TABLE(rows jsonb, total_count bigint)')
  })

  it('stays SECURITY DEFINER with the search_path of 120, the one exception to the empty one', () => {
    expect(body).toContain('SECURITY DEFINER')
    expect(body).toContain("SET search_path TO 'public', 'pg_temp'")
  })

  it('revokes the public roles and grants service_role under the ten argument types', () => {
    const at = positions(flat, [
      'CREATE OR REPLACE FUNCTION public.admin_search_bookings(',
      `REVOKE EXECUTE ON FUNCTION public.admin_search_bookings${TEN} FROM PUBLIC, anon, authenticated;`,
    ])
    expect(at.every((p) => p >= 0)).toBe(true)
    expectServiceRoleOnly(`admin_search_bookings${TEN}`)
  })

  it('is the last function of the file and uses the $$ delimiter', () => {
    const names = [...m121.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1])
    expect(names.at(-1)).toBe('admin_search_bookings')
    expect(m121).not.toContain('$function$')
    expect(norm(latestFunctionBody('admin_search_bookings'))).toBe(body)
  })
})
