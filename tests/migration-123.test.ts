// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { latestFunctionDefinition, loadMigration } from './helpers/latest-migration'

// Phase 101, plan 101-01: comment-stripped text contract of migration 123 (driver position to GNet, STAT-08).
// The file adds ten delivery-fact columns to the driver's assignment (D-26, A-07: no coordinate is kept anywhere) and
// the one function that decides whether a position may be sent (D-13): identity, source, window and pacing in one call.
// Nothing here touches a database; the live proof is the rolled-back smoke of plan 101-02 (run by plan 101-11).

const FILE = '123_driver_position.sql'

// A missing file yields '' so every assertion fails on its expectation instead of crashing the suite.
function tryLoad(name: string): string {
  try {
    return loadMigration(name)
  } catch {
    return ''
  }
}

function tryRead(name: string): string {
  try {
    return readFileSync(join(process.cwd(), 'supabase', 'migrations', name), 'utf8')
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

/** Every part is present, in this order. */
function expectInOrder(text: string, parts: string[]) {
  const at = positions(text, parts)
  expect(at.filter((i) => i < 0), `missing or out of order: ${parts[at.indexOf(-1)]}`).toEqual([])
}

const m123 = tryLoad(FILE)
const flat = norm(m123)
const fn = (name: string) => norm(bodyIn(m123, name))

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

const report = fn('driver_position_report')

const COLUMNS: Array<[string, string]> = [
  ['gps_last_received_at', 'timestamptz'],
  ['gps_last_delivered_at', 'timestamptz'],
  ['gps_first_delivered_at', 'timestamptz'],
  ['gps_delivered_count', 'integer NOT NULL DEFAULT 0'],
  ['gps_last_error', 'text'],
  ['gps_last_error_at', 'timestamptz'],
  ['gps_first_refused_at', 'timestamptz'],
  ['gps_phone_state', 'text'],
  ['gps_phone_state_at', 'timestamptz'],
  // plan 101-15: the renewal pause has a column of its own, so that the last error is always the newest code
  ['gps_renew_paused_until', 'timestamptz'],
]

/** Every `ADD COLUMN` of the file: name and the rest of its definition. */
const addedColumns = [...flat.matchAll(/ADD COLUMN IF NOT EXISTS (\w+) ([^,;]+)/g)].map(
  (m): [string, string] => [m[1], m[2].trim()],
)

describe('123: the file and its header', () => {
  const raw = tryRead(FILE)
  const header = raw.split('\n').filter((l) => /^\s*--/.test(l)).join('\n')

  it('exists and names the phase, the plan, the requirement and the decisions', () => {
    for (const word of ['Phase 101', '101-01', 'STAT-08', 'D-13', 'D-26', 'D-34']) {
      expect(header, word).toContain(word)
    }
  })

  it('says that it is a file only and when it is applied', () => {
    expect(header).toContain('Schema FILE only')
    expect(header).toContain('plan 101-11')
    expect(header).toContain('116, 117, 121 and 122')
  })
})

describe('123: the ten delivery-fact columns (D-26, A-07)', () => {
  it('adds exactly these ten to driver_assignments in one ALTER TABLE', () => {
    expect(addedColumns).toEqual(COLUMNS)
    const statement = /ALTER TABLE public\.driver_assignments ADD COLUMN [^;]+;/.exec(flat)?.[0] ?? ''
    expect(statement.match(/ADD COLUMN IF NOT EXISTS gps_/g)).toHaveLength(10)
    expect(flat.match(/\bADD COLUMN\b/g)).toHaveLength(10)
  })

  it.each([
    ['driver_assignments_gps_delivered_count_check', 'gps_delivered_count >= 0'],
    ['driver_assignments_gps_last_error_check', "gps_last_error IS NULL OR gps_last_error ~ '^[a-z0-9_]{1,40}$'"],
    [
      'driver_assignments_gps_phone_state_check',
      "gps_phone_state IS NULL OR gps_phone_state IN ('sharing', 'denied', 'unavailable')",
    ],
  ])('drops %s if it exists and adds it again', (name, check) => {
    expectInOrder(flat, [
      `ALTER TABLE public.driver_assignments DROP CONSTRAINT IF EXISTS ${name};`,
      `ALTER TABLE public.driver_assignments ADD CONSTRAINT ${name} CHECK (${check});`,
    ])
  })

  it('creates no table, key, index or trigger', () => {
    expect(flat).not.toBe('')
    expect(flat).not.toMatch(/\bCREATE\s+(UNLOGGED\s+)?TABLE\b/i)
    expect(flat).not.toMatch(/\bREFERENCES\b/i)
    expect(flat).not.toMatch(/\bCREATE\s+(UNIQUE\s+)?INDEX\b/i)
    expect(flat).not.toMatch(/\bCREATE\s+(OR\s+REPLACE\s+)?(CONSTRAINT\s+)?TRIGGER\b/i)
  })

  it('has no place that could hold a position', () => {
    expect(flat).not.toBe('')
    expect(flat).not.toMatch(/\b(numeric|decimal|real|float4|float8|double precision|point|geography|geometry)\b/i)
    const words = addedColumns.flatMap(([name]) => name.split('_'))
    for (const word of ['lat', 'lng', 'lon', 'latitude', 'longitude', 'accuracy']) {
      expect(words, word).not.toContain(word)
    }
  })
})

describe('123: driver_position_report, the spine', () => {
  it('takes the trip token and a kind and runs with an empty search path and a one second lock timeout', () => {
    expect(report).toContain(
      'CREATE OR REPLACE FUNCTION public.driver_position_report(p_trip_token uuid, p_kind text) ' +
        "RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '1s' AS $$",
    )
  })

  it('refuses an unknown kind first', () => {
    expectInOrder(report, [
      "IF p_kind IS NULL OR p_kind NOT IN ('position', 'denied', 'unavailable') THEN",
      "RETURN jsonb_build_object('status', 'refused', 'reason', 'bad_kind');",
      'FROM public.driver_assignments a',
    ])
  })

  it('finds the assignment by its trip token and reads the renewal pause with it, no error column (A-01)', () => {
    expectInOrder(report, [
      'SELECT a.id, a.booking_id, a.driver_id, a.status, a.released_at, a.gps_renew_paused_until ' +
        'INTO v_assignment, v_booking, v_a_driver, v_a_status, v_a_released, v_paused_until ' +
        'FROM public.driver_assignments a WHERE a.trip_token = p_trip_token;',
      "IF NOT FOUND THEN RETURN jsonb_build_object('status', 'refused', 'reason', 'not_driver');",
    ])
    expect(report).toContain('v_paused_until timestamptz;')
    // the two error columns are for dispatch only; the gate never decides on them and never sets the pause
    expect(report).not.toContain('gps_last_error')
    expect(report).not.toContain('15 minutes')
    expect(report).not.toMatch(/gps_renew_paused_until =/)
  })

  it('reads the booking without a lock and refuses when there is none', () => {
    expectInOrder(report, [
      'SELECT b.status, b.driver_id, b.booking_source INTO v_status, v_b_driver, v_source ' +
        'FROM public.bookings b WHERE b.id = v_booking;',
      "IF NOT FOUND THEN RETURN jsonb_build_object('status', 'refused', 'reason', 'not_driver');",
    ])
    expect(report).not.toContain('FOR UPDATE')
    expect(report).not.toContain('FOR SHARE')
  })

  it('applies the identity rule of migration 115 with the same answer as an unknown token', () => {
    expect(report).toContain(
      "IF v_a_status IS NOT DISTINCT FROM 'declined' OR v_a_released IS NOT NULL OR v_a_driver IS NULL " +
        'OR v_a_driver IS DISTINCT FROM v_b_driver THEN ' +
        "RETURN jsonb_build_object('status', 'refused', 'reason', 'not_driver');",
    )
    expect(report.match(/'refused'/g)).toHaveLength(4)
    expect(report.match(/'not_driver'/g)).toHaveLength(3)
  })

  it('paces with one compare-and-set on the assignment row, ten seconds', () => {
    expectInOrder(report, [
      'UPDATE public.driver_assignments a SET gps_last_received_at = now()',
      'WHERE a.id = v_assignment AND (a.gps_last_received_at IS NULL ' +
        "OR a.gps_last_received_at <= now() - interval '10 seconds');",
      'GET DIAGNOSTICS v_n = ROW_COUNT;',
      "IF v_n = 0 THEN RETURN jsonb_build_object('status', 'wait', 'reason', 'paced');",
    ])
    expect(report.match(/SET gps_last_received_at/g)).toHaveLength(1)
  })

  it('answers accepted with the ids and allows a renewal exactly while no pause runs (A-01)', () => {
    expect(report).toContain(
      "RETURN jsonb_build_object( 'status', 'accepted', 'reason', NULL, 'assignment_id', v_assignment, " +
        "'booking_id', v_booking, 'transaction_id', v_tx, " +
        "'renew_allowed', NOT COALESCE(v_paused_until > now(), false) );",
    )
    expect(report).toContain('v_tx text;')
  })

  it('is executable by the service role only', () => {
    expectHardened('driver_position_report', 'driver_position_report(uuid, text)')
    expectServiceRoleOnly('driver_position_report(uuid, text)')
  })

  it('names every table with its schema', () => {
    const tables = [...report.matchAll(/(?<!DISTINCT )\b(?:FROM|JOIN|UPDATE)\s+([^\s(;]+)/g)].map((m) => m[1])
    expect(tables.length).toBeGreaterThan(0)
    expect(tables.filter((t) => !t.startsWith('public.'))).toEqual([])
  })
})

// -- the window (plan 101-01, task 2) ---------------------------------------------------------------------------------

describe('123: the window of driver_position_report (D-10, D-11, A-10)', () => {
  it('checks in the order: identity, source, one open GNet row, status, nothing later, phone state, EN_ROUTE, pacing', () => {
    expectInOrder(report, [
      "'bad_kind'",
      "'not_driver'",
      "'not_gnet'",
      "'exchange_closed'",
      "'outside_window'",
      "'later_planned'",
      "'noted'",
      "'en_route_pending'",
      "'paced'",
      "'accepted'",
    ])
  })

  it('answers closed for a booking that did not come from GNet (D-33)', () => {
    expect(report).toContain(
      "IF v_source IS DISTINCT FROM 'gnet' THEN RETURN jsonb_build_object('status', 'closed', 'reason', 'not_gnet');",
    )
  })

  it('wants exactly one GNet row with the exchange open, read in one aggregate', () => {
    expectInOrder(report, [
      'SELECT count(*), min(g.transaction_id), bool_or(g.exchange_closed_at IS NOT NULL) INTO v_rows, v_tx, v_closed ' +
        'FROM public.gnet_bookings g WHERE g.booking_id = v_booking;',
      'IF v_rows <> 1 OR v_closed THEN ' +
        "RETURN jsonb_build_object('status', 'closed', 'reason', 'exchange_closed');",
    ])
  })

  it('wants the booking to be en_route or on_location', () => {
    expect(report).toContain(
      "IF v_status IS NULL OR v_status NOT IN ('en_route', 'on_location') THEN " +
        "RETURN jsonb_build_object('status', 'closed', 'reason', 'outside_window');",
    )
  })

  it('closes on any later status code, with no state condition (D-11)', () => {
    const check =
      "IF EXISTS ( SELECT 1 FROM public.gnet_status_pushes s WHERE s.booking_id = v_booking AND s.kind = 'status' " +
      "AND s.code NOT IN ('CONFIRMED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION') ) THEN " +
      "RETURN jsonb_build_object('status', 'closed', 'reason', 'later_planned');"
    expect(report).toContain(check)
    expect(check).not.toContain('state')
  })

  it('waits until EN_ROUTE is delivered', () => {
    expect(report).toContain(
      "IF NOT EXISTS ( SELECT 1 FROM public.gnet_status_pushes s WHERE s.booking_id = v_booking AND s.kind = 'status' " +
        "AND s.code = 'EN_ROUTE' AND s.state = 'delivered' ) THEN " +
        "RETURN jsonb_build_object('status', 'wait', 'reason', 'en_route_pending');",
    )
  })

  it('notes a phone state only when it changes, and never as a position (D-28)', () => {
    const noted =
      "IF p_kind <> 'position' THEN UPDATE public.driver_assignments a " +
      'SET gps_phone_state = p_kind, gps_phone_state_at = now() ' +
      'WHERE a.id = v_assignment AND a.gps_phone_state IS DISTINCT FROM p_kind; ' +
      "RETURN jsonb_build_object('status', 'noted'); END IF;"
    expect(report).toContain(noted)
    expect(noted).not.toContain('gps_last_received_at')
    expectInOrder(report, ["'later_planned'", noted, "'en_route_pending'"])
  })

  it('records sharing with the accepted position, with a new time only on a change', () => {
    expect(report).toContain(
      "SET gps_last_received_at = now(), gps_phone_state = 'sharing', " +
        "gps_phone_state_at = CASE WHEN a.gps_phone_state IS DISTINCT FROM 'sharing' THEN now() " +
        'ELSE a.gps_phone_state_at END WHERE a.id = v_assignment',
    )
  })

  it('takes the transaction id of the accepted answer from the one GNet row', () => {
    expect(report.match(/\bv_tx\b/g)).toHaveLength(3)
    expectInOrder(report, ['INTO v_rows, v_tx, v_closed', "'transaction_id', v_tx"])
  })

  it('reads four tables and writes one, without FOR UPDATE, INSERT or DELETE (D-23)', () => {
    const read = [...report.matchAll(/(?<!DISTINCT )\b(?:FROM|JOIN)\s+([^\s(;]+)/g)].map((m) => m[1])
    expect([...new Set(read)].sort()).toEqual([
      'public.bookings',
      'public.driver_assignments',
      'public.gnet_bookings',
      'public.gnet_status_pushes',
    ])
    const written = [...report.matchAll(/\bUPDATE\s+([^\s(;]+)/g)].map((m) => m[1])
    expect(written).toEqual(['public.driver_assignments', 'public.driver_assignments'])
    expect(report).not.toMatch(/\bFOR\s+(NO\s+KEY\s+)?(UPDATE|SHARE)\b/i)
    expect(report).not.toMatch(/\bINSERT\b/i)
    expect(report).not.toMatch(/\bDELETE\b/i)
  })

  it('treats a test reservation like a real one (D-32)', () => {
    expect(report).not.toBe('')
    expect(report).not.toMatch(/is_test/i)
  })
})

// -- the outcome of one send (plan 101-02, task 1) ---------------------------------------------------------------------

const result = fn('driver_position_result')

/** The pause of A-01: it starts with a 401 when none is running, and nothing moves its end while it runs. */
const ANCHORED_PAUSE =
  "gps_renew_paused_until = CASE WHEN v_code = 'http_401' AND COALESCE(a.gps_renew_paused_until <= now(), true) " +
  "THEN now() + interval '15 minutes' ELSE a.gps_renew_paused_until END"

describe('123: driver_position_result, one send recorded (D-26, D-29, A-07)', () => {
  it('takes the assignment, the outcome and a code, and runs hardened with a one second lock timeout', () => {
    expect(result).toContain(
      'CREATE OR REPLACE FUNCTION public.driver_position_result(p_assignment_id uuid, p_delivered boolean, ' +
        "p_error text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' " +
        "SET lock_timeout = '1s' AS $$",
    )
  })

  it('has no coordinate parameter', () => {
    const args = /driver_position_result\(([^)]*)\)/.exec(result)?.[1] ?? ''
    expect(args).toBe('p_assignment_id uuid, p_delivered boolean, p_error text')
  })

  it('writes nothing without an outcome', () => {
    expectInOrder(result, [
      "IF p_delivered IS NULL THEN RETURN jsonb_build_object('status', 'invalid');",
      'FROM public.driver_assignments a',
      'UPDATE public.driver_assignments a',
    ])
  })

  it('reads its own row by primary key under a row lock and answers not_found without raising', () => {
    expectInOrder(result, [
      'SELECT a.gps_first_delivered_at, a.gps_first_refused_at INTO v_first_delivered_at, v_first_refused_at ' +
        'FROM public.driver_assignments a WHERE a.id = p_assignment_id FOR UPDATE;',
      "IF NOT FOUND THEN RETURN jsonb_build_object('status', 'not_found', 'first_delivered', false, " +
        "'first_refused', false);",
      'UPDATE public.driver_assignments a',
    ])
    expect(result).not.toMatch(/\bRAISE\b/i)
  })

  it('keeps a code of fixed shape and stores anything else, or a missing code of a failure, as unknown', () => {
    expect(result).toContain(
      "IF p_error ~ '^[a-z0-9_]{1,40}$' THEN v_code := p_error; " +
        "ELSIF p_error IS NOT NULL OR NOT p_delivered THEN v_code := 'unknown'; END IF;",
    )
    expect(result).toContain('v_code text;')
    // the parameter itself never reaches a column
    expect(result).not.toMatch(/gps_\w+ = p_error/)
  })

  it('records a delivery: both stamps, the first one kept, the count by one', () => {
    for (const part of [
      'gps_last_delivered_at = CASE WHEN p_delivered THEN now() ELSE a.gps_last_delivered_at END',
      'gps_first_delivered_at = CASE WHEN p_delivered THEN COALESCE(a.gps_first_delivered_at, now()) ' +
        'ELSE a.gps_first_delivered_at END',
      'gps_delivered_count = a.gps_delivered_count + CASE WHEN p_delivered THEN 1 ELSE 0 END',
    ]) {
      expect(result).toContain(part)
    }
  })

  it('always stores the newest code and its time, also with a delivery and inside a pause', () => {
    // one rule for every code: no list of codes, no condition on the outcome or on an earlier code
    expect(result).toContain(
      'gps_last_error = COALESCE(v_code, a.gps_last_error), ' +
        'gps_last_error_at = CASE WHEN v_code IS NULL THEN a.gps_last_error_at ELSE now() END, ',
    )
  })

  it('anchors the pause at its start: 15 minutes from a 401 when none runs, never extended (A-01)', () => {
    expect(result).toContain(`${ANCHORED_PAUSE} WHERE a.id = p_assignment_id;`)
    expect(result.match(/interval '15 minutes'/g)).toHaveLength(1)
    expect(result.match(/gps_renew_paused_until =/g)).toHaveLength(1)
    expect(result.match(/\bUPDATE public\./g)).toHaveLength(1)
  })

  it('counts only a 4xx of a failed send as a refusal', () => {
    expect(result).toContain("v_refused := NOT p_delivered AND v_code ~ '^http_4[0-9][0-9]$';")
    expect(result).toContain(
      'gps_first_refused_at = CASE WHEN v_refused THEN COALESCE(a.gps_first_refused_at, now()) ' +
        'ELSE a.gps_first_refused_at END',
    )
    expect(result.match(/SET gps_first_refused_at|, gps_first_refused_at =/g)).toHaveLength(1)
  })

  it.each([
    'slot_busy',
    'slot_unavailable',
    'token_wait',
    'late',
    'timeout',
    'network',
    'token',
    'config',
    'bad_answer',
    'redirect',
    'http_500',
    'unknown',
  ])('%s is not a refusal', (code) => {
    const pattern = /v_refused := NOT p_delivered AND v_code ~ '([^']+)';/.exec(result)?.[1]
    expect(pattern).toBeDefined()
    expect(new RegExp(pattern as string).test(code)).toBe(false)
    expect(new RegExp(pattern as string).test('http_403')).toBe(true)
  })

  it('decides first under the lock, before it writes', () => {
    expectInOrder(result, [
      'FOR UPDATE;',
      'UPDATE public.driver_assignments a',
      "RETURN jsonb_build_object( 'status', 'recorded', " +
        "'first_delivered', p_delivered AND v_first_delivered_at IS NULL, " +
        "'first_refused', v_refused AND v_first_refused_at IS NULL );",
    ])
  })

  it('writes only its assignment row and never the pacing stamp or the phone state', () => {
    expect(result).not.toBe('')
    expect([...result.matchAll(/\bUPDATE\s+(public\.\w+)/g)].map((m) => m[1])).toEqual(['public.driver_assignments'])
    expect([...result.matchAll(/\bFROM\s+(public\.\w+)/g)].map((m) => m[1])).toEqual(['public.driver_assignments'])
    expect(result).not.toMatch(/\bINSERT\b/i)
    expect(result).not.toMatch(/\bDELETE\b/i)
    expect(result).not.toContain('public.bookings')
    for (const column of ['gps_last_received_at', 'gps_phone_state', 'gps_phone_state_at']) {
      expect(result, column).not.toContain(column)
    }
  })

  it('is executable by the service role only', () => {
    expectHardened('driver_position_result', 'driver_position_result(uuid, boolean, text)')
    expectServiceRoleOnly('driver_position_result(uuid, boolean, text)')
  })
})

describe('123: guards around the new file', () => {
  const functionNames = [...flat.matchAll(/CREATE (?:OR REPLACE )?FUNCTION (?:public\.)?(\w+)\s*\(/gi)].map((m) => m[1])

  it('creates exactly the gate and the outcome function', () => {
    expect(functionNames).toEqual(['driver_position_report', 'driver_position_result'])
    expect(latestFunctionDefinition('driver_position_result').file).toBe(FILE)
  })

  it('creates only functions that no earlier migration created (D-34)', () => {
    const earlier = readdirSync(join(process.cwd(), 'supabase', 'migrations'))
      .filter((f) => f.endsWith('.sql') && f.localeCompare(FILE) < 0)
    expect(functionNames).toContain('driver_position_report')
    expect(earlier).toContain('122_gnet_purge_exchange_log.sql')
    const recreated = earlier.flatMap((file) => {
      const sql = loadMigration(file)
      return functionNames
        .filter((name) => new RegExp(`CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+(?:public\\.)?${name}\\s*\\(`, 'i').test(sql))
        .map((name) => `${name} in ${file}`)
    })
    expect(recreated).toEqual([])
  })

  it('holds the latest definition of the gate', () => {
    expect(latestFunctionDefinition('driver_position_report').file).toBe(FILE)
  })

  // A-09: the new columns are in no existing select, so deployed code keeps working before the file is applied.
  it.each([
    ['GNET_INFO_SELECT', 'lib/gnet-booking-info.ts', 'exchange_closed_at'],
    ['ASSIGNMENT_SELECT', 'lib/fleet-vehicle.ts', 'released_at'],
    ['TRIP_SELECT', 'app/(internal)/driver/trip/[token]/TripScreenForToken.tsx', 'bookings!inner'],
  ])('%s of %s asks for no gps_ column', (constant, file, known) => {
    const source = readFileSync(join(process.cwd(), file), 'utf8')
    const value = new RegExp(`const ${constant} =([\\s\\S]*?)\\n(?=\\n|\\S)`).exec(source)?.[1] ?? ''
    expect(value).toContain(known)
    expect(value).not.toContain('gps_')
  })
})
