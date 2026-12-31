// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { haversineDistanceKm } from '@/lib/geo-distance'
import { CENTRE_RADIUS_KM, PRAGUE_CENTRE, START_LEAD_MINUTES } from '@/lib/start-gate'
import { latestCheckValues, latestFunctionDefinition, loadMigration } from './helpers/latest-migration'

// Phase 104, plans 104-03 and 104-05: comment-stripped text contract of migration 126 (the driver app's API).
// Nothing here touches a database; the live proof is plan 104-13 (apply and smoke on staging) and plan 104-14 (two
// demo sign-ins at the same moment).

const FILE = '126_driver_api.sql'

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

const norm = (t: string) => t.replace(/\s+/g, ' ').trim()

/** The text of the one definition of `name` inside a single (comment-stripped) migration file. */
function bodyIn(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  if (start < 0) return ''
  const close = sql.indexOf('\n$$;', sql.indexOf('AS $$', start))
  return close < 0 ? '' : sql.slice(start, close + 4)
}

/** The parts of a list separated by commas that are not inside brackets or quotes. */
function topLevel(list: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quoted = false
  let current = ''
  for (const ch of list) {
    if (ch === "'") quoted = !quoted
    if (!quoted && (ch === '(' || ch === '[')) depth += 1
    if (!quoted && (ch === ')' || ch === ']')) depth -= 1
    if (!quoted && depth === 0 && ch === ',') {
      parts.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  if (current.trim() !== '') parts.push(current.trim())
  return parts
}

const m126 = tryLoad(FILE)
const flat = norm(m126)
const fn = (name: string) => norm(bodyIn(m126, name))

/** The entries (columns and table constraints) of `CREATE TABLE IF NOT EXISTS public.<table> (...)`. */
function tableEntries(table: string): string[] {
  const found = new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table} \\(([\\s\\S]*?)\\n\\);`).exec(m126)
  return found ? topLevel(norm(found[1])) : []
}

const isConstraint = (entry: string) => /^(CONSTRAINT|PRIMARY KEY|UNIQUE|CHECK|FOREIGN KEY)\b/.test(entry)
const columnsOf = (table: string) =>
  tableEntries(table)
    .filter((e) => !isConstraint(e))
    .map((e) => e.split(' ')[0])
const column = (table: string, name: string) => tableEntries(table).find((e) => e.startsWith(`${name} `)) ?? ''

describe('126: the file and its header', () => {
  const header = tryRead(FILE)
    .split('\n')
    .filter((l) => /^\s*--/.test(l))
    .join('\n')

  it('exists and names the phase, the plans and the requirements', () => {
    for (const word of ['Phase 104', '104-03', '104-05', 'API-02', 'API-05', 'API-06', 'API-08']) {
      expect(header, word).toContain(word)
    }
  })

  it('says that it is a file only and when it is applied', () => {
    expect(header).toContain('Schema FILE only')
    expect(header).toContain('104-13')
    expect(header).toContain('104-15')
  })
})

describe('126: the columns added to existing tables', () => {
  it('adds exactly these and no other', () => {
    const added = [...flat.matchAll(/ALTER TABLE public\.(\w+) (ADD COLUMN [^;]+);/g)].flatMap((statement) =>
      topLevel(statement[2]).map((part) => `${statement[1]}.${part.replace(/^ADD COLUMN IF NOT EXISTS /, '')}`),
    )
    expect(added).toEqual([
      "driver_sessions.client text NOT NULL DEFAULT 'web'",
      'driver_sessions.app_version text',
      'driver_sessions.last_seen_at timestamptz',
      'drivers.is_demo boolean NOT NULL DEFAULT false',
      'bookings.is_demo boolean NOT NULL DEFAULT false',
    ])
    expect(flat.match(/\bADD COLUMN\b/g)).toHaveLength(5)
  })
})

describe('126 section 2: driver_devices', () => {
  it('has these columns and no other', () => {
    expect(columnsOf('driver_devices')).toEqual([
      'id',
      'driver_id',
      'session_id',
      'platform',
      'app_version',
      'build_number',
      'push_token',
      'created_at',
      'updated_at',
    ])
  })

  it('goes with the driver and with its session, one device per session', () => {
    expect(column('driver_devices', 'id')).toBe('id uuid PRIMARY KEY DEFAULT gen_random_uuid()')
    expect(column('driver_devices', 'driver_id')).toContain('NOT NULL REFERENCES public.drivers(id) ON DELETE CASCADE')
    expect(column('driver_devices', 'session_id')).toContain(
      'NOT NULL UNIQUE REFERENCES public.driver_sessions(id) ON DELETE CASCADE',
    )
    expect(flat).toContain('CREATE INDEX IF NOT EXISTS driver_devices_driver_idx ON public.driver_devices (driver_id);')
  })

  it('checks the platform, the version, the build and the push token', () => {
    expect(column('driver_devices', 'platform')).toContain("CHECK (platform IN ('ios', 'android'))")
    expect(column('driver_devices', 'app_version')).toContain("CHECK (app_version ~ '^[0-9.]{1,20}$')")
    expect(column('driver_devices', 'build_number')).toContain("CHECK (build_number ~ '^[0-9]{1,10}$')")
    expect(column('driver_devices', 'push_token')).toContain(
      'CHECK (push_token IS NULL OR char_length(push_token) BETWEEN 1 AND 400)',
    )
    expect(column('driver_devices', 'push_token')).not.toContain('NOT NULL')
  })
})

const KINDS = [
  'offer_accepted',
  'offer_declined',
  'step',
  'note',
  'request_no_show',
  'ack_trip_change',
  'confirm_cash',
  'stop_mark',
]

const ACTION_COLUMNS = [
  'driver_id',
  'action_id',
  'assignment_id',
  'booking_id',
  'kind',
  'detail',
  'payload_hash',
  'tapped_at',
  'received_at',
  'claimed_at',
  'http_status',
  'response',
]

/** The pattern of a `~ '...'` check of one column, as a JavaScript expression. */
function patternOf(table: string, name: string): RegExp {
  const source = new RegExp(`${name} ~ '([^']+)'`).exec(column(table, name))?.[1]
  return new RegExp(source ?? '(?!)')
}

describe('126 section 3: driver_app_actions, one row per action of the app (API-05, API-06)', () => {
  const entries = tableEntries('driver_app_actions').join(' | ')

  it('has exactly these columns', () => {
    expect(columnsOf('driver_app_actions')).toEqual(ACTION_COLUMNS)
  })

  it('cannot hold a second row for the same driver and action id', () => {
    expect(tableEntries('driver_app_actions').filter((e) => e.startsWith('PRIMARY KEY'))).toEqual([
      'PRIMARY KEY (driver_id, action_id)',
    ])
    expect(column('driver_app_actions', 'action_id')).toBe('action_id uuid NOT NULL')
  })

  it.each([
    ['driver_id', 'drivers'],
    ['assignment_id', 'driver_assignments'],
    ['booking_id', 'bookings'],
  ])('%s is required and goes with its row of %s', (name, parent) => {
    expect(column('driver_app_actions', name)).toBe(
      `${name} uuid NOT NULL REFERENCES public.${parent}(id) ON DELETE CASCADE`,
    )
  })

  it('takes the eight kinds and no other, in a named check', () => {
    expect(column('driver_app_actions', 'kind')).toContain('NOT NULL CONSTRAINT driver_app_actions_kind_check CHECK')
    expect(flat).toContain('driver_app_actions_kind_check')
    expect(latestCheckValues('driver_app_actions_kind_check', 'kind')).toEqual(KINDS)
  })

  it('takes a step name or a stop event as detail, or none, and no free text', () => {
    expect(column('driver_app_actions', 'detail')).toContain('CHECK (detail IS NULL OR detail ~')
    const detail = patternOf('driver_app_actions', 'detail')
    for (const good of ['en_route', 'on_site', 'on_board', 'completed', '2:arrive', '20:leave']) {
      expect(detail.test(good), good).toBe(true)
    }
    for (const bad of ['', 'Late, traffic', 'call +420', 'a'.repeat(41)]) {
      expect(detail.test(bad), bad).toBe(false)
    }
  })

  it('keeps a hash of the request, never the request', () => {
    expect(column('driver_app_actions', 'payload_hash')).toBe(
      "payload_hash text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$')",
    )
  })

  it('holds the moment of the tap and the moment of arrival, the tap never later (API-06)', () => {
    for (const name of ['tapped_at', 'received_at', 'claimed_at']) {
      expect(column('driver_app_actions', name)).toBe(`${name} timestamptz NOT NULL`)
    }
    expect(entries).toContain('CHECK (tapped_at <= received_at)')
  })

  it('holds an answer as a whole or not at all, and no server error', () => {
    expect(column('driver_app_actions', 'http_status')).toMatch(/^http_status smallint NULL /)
    expect(column('driver_app_actions', 'http_status')).toContain('CHECK (http_status BETWEEN 200 AND 499)')
    expect(column('driver_app_actions', 'response')).toBe('response jsonb NULL')
    expect(entries).toContain('CHECK ((http_status IS NULL) = (response IS NULL))')
  })

  it('reads a booking back in the order of arrival, then of the action id', () => {
    expect(flat).toContain(
      'CREATE INDEX IF NOT EXISTS driver_app_actions_booking_idx ON public.driver_app_actions (booking_id, received_at, action_id);',
    )
    expect(flat).toContain(
      'CREATE INDEX IF NOT EXISTS driver_app_actions_assignment_idx ON public.driver_app_actions (assignment_id);',
    )
  })

  it('says in the table comment what it is for and what it never holds', () => {
    const comment = /COMMENT ON TABLE public\.driver_app_actions IS\s+'((?:[^']|'')*)';/.exec(flat)?.[1] ?? ''
    for (const word of ['passenger data', 'note', 'position', 'code', 'token', 'waiting', 'no-show', 'API-06']) {
      expect(comment, word).toContain(word)
    }
  })

  it('has no column that could hold passenger data, a note, a position, a code or a token', () => {
    const words = columnsOf('driver_app_actions').flatMap((name) => name.split('_'))
    expect(words).not.toEqual([])
    for (const word of ['name', 'phone', 'email', 'note', 'text', 'body', 'lat', 'lng', 'accuracy', 'code', 'token']) {
      expect(words, word).not.toContain(word)
    }
  })
})

describe.each(['driver_devices', 'driver_app_actions'])('126: %s is closed to the public keys', (table) => {
  it('revokes the privileges, turns row security on and adds the two deny policies', () => {
    for (const statement of [
      `REVOKE ALL ON public.${table} FROM anon, authenticated;`,
      `ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`,
      `DROP POLICY IF EXISTS ${table}_no_public_read ON public.${table};`,
      `CREATE POLICY ${table}_no_public_read ON public.${table} FOR SELECT USING (false);`,
      `DROP POLICY IF EXISTS ${table}_no_public_insert ON public.${table};`,
      `CREATE POLICY ${table}_no_public_insert ON public.${table} FOR INSERT WITH CHECK (false);`,
    ]) {
      expect(flat).toContain(statement)
    }
  })

  it('grants nothing on it to anyone', () => {
    expect(flat).not.toMatch(new RegExp(`GRANT [^;]*ON (TABLE )?public\\.${table}\\b`))
  })
})

describe('126: the tables of the file', () => {
  it('creates these two and no other, and uses no enum', () => {
    expect([...flat.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?public\.(\w+)/g)].map((m) => m[1])).toEqual([
      'driver_devices',
      'driver_app_actions',
    ])
    expect(flat).not.toMatch(/CREATE TYPE|AS ENUM/i)
  })
})

describe('126 section 4: the demo flags (API-08, O-2)', () => {
  it.each([
    ['drivers', 'drivers_demo_is_test_check'],
    ['bookings', 'bookings_demo_is_test_check'],
  ])('a demo row of %s is always a test row', (table, name) => {
    const drop = `ALTER TABLE public.${table} DROP CONSTRAINT IF EXISTS ${name};`
    const add = `ALTER TABLE public.${table} ADD CONSTRAINT ${name} CHECK (NOT is_demo OR is_test);`
    expect(flat).toContain(drop)
    expect(flat.indexOf(add)).toBeGreaterThan(flat.indexOf(drop))
  })

  it('allows one demo driver at most', () => {
    expect(flat).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS drivers_one_demo_idx ON public.drivers ((true)) WHERE is_demo;',
    )
  })
})

describe('126 section 5: the demo driver and the demo rides only with each other', () => {
  const rule = fn('driver_assignments_demo_rule')

  it('reads both flags and refuses when they differ, with a message of its own', () => {
    expect(rule).toContain('SELECT b.is_demo INTO v_booking_demo FROM public.bookings b WHERE b.id = NEW.booking_id;')
    expect(rule).toContain('SELECT d.is_demo INTO v_driver_demo FROM public.drivers d WHERE d.id = NEW.driver_id;')
    expect(rule).toContain(
      "IF v_booking_demo <> v_driver_demo THEN RAISE EXCEPTION 'demo_driver_rule' USING ERRCODE = '23514'; END IF; RETURN NEW;",
    )
  })

  it('runs before every insert and every change of the driver or the booking of an assignment', () => {
    expect(flat).toContain('DROP TRIGGER IF EXISTS driver_assignments_demo_rule ON public.driver_assignments;')
    expect(flat).toContain(
      'CREATE TRIGGER driver_assignments_demo_rule BEFORE INSERT OR UPDATE OF driver_id, booking_id ' +
        'ON public.driver_assignments FOR EACH ROW EXECUTE FUNCTION public.driver_assignments_demo_rule();',
    )
  })

  it('can be called by nobody: a trigger needs no EXECUTE to fire', () => {
    expect(flat).toContain(
      'REVOKE EXECUTE ON FUNCTION public.driver_assignments_demo_rule() FROM PUBLIC, anon, authenticated, service_role;',
    )
  })

  it('leaves the test rule of migration 121 alone', () => {
    expect(flat).not.toBe('')
    expect(flat).not.toContain('driver_assignments_test_rule')
    expect(flat).not.toContain('test_driver_rule')
  })
})

const DEMO = fn('driver_demo_ensure')

/** The statements of the demo function, without the plpgsql frame around them. */
const demoStatements = DEMO.split(';').map((s) => s.trim())

/** One row of the slot list of the demo function, by the column names of its alias. */
function demoSlots(): Array<Record<string, string>> {
  const found = /FROM \(VALUES ([\s\S]*?)\) AS s\(([^)]*)\) LOOP/.exec(DEMO)
  if (!found) return []
  const names = found[2].split(',').map((n) => n.trim())
  return topLevel(found[1]).map((row) => {
    const fields = topLevel(row.replace(/^\(/, '').replace(/\)$/, ''))
    return Object.fromEntries(names.map((name, i) => [name, fields[i] ?? '']))
  })
}

const text = (value = '') => value.replace(/^'/, '').replace(/'(::\w+)?$/, '')
const slot = (name: string) => demoSlots().find((s) => text(s.slot) === name) ?? {}

describe('126 section 6: driver_demo_ensure, who may call it (API-08)', () => {
  it('is a definer function with an empty search path and a two second lock timeout', () => {
    expect(DEMO).toContain(
      'CREATE OR REPLACE FUNCTION public.driver_demo_ensure(p_full boolean) RETURNS jsonb LANGUAGE plpgsql ' +
        "SECURITY DEFINER SET search_path = '' SET lock_timeout = '2s' AS $$",
    )
  })

  it('is executable by service_role only', () => {
    const revoke = 'REVOKE EXECUTE ON FUNCTION public.driver_demo_ensure(boolean) FROM PUBLIC, anon, authenticated;'
    const grant = 'GRANT EXECUTE ON FUNCTION public.driver_demo_ensure(boolean) TO service_role;'
    expect(flat).toContain(revoke)
    expect(flat.indexOf(grant)).toBeGreaterThan(flat.indexOf(revoke))
    expect(flat.match(/GRANT [^;]*driver_demo_ensure[^;]*;/g)).toEqual([grant])
  })

  it('takes the advisory lock before any read', () => {
    const lock = DEMO.indexOf("PERFORM pg_advisory_xact_lock(hashtextextended('driver:demo-rides', 0));")
    expect(lock).toBeGreaterThan(0)
    expect(DEMO.indexOf('SELECT')).toBeGreaterThan(lock)
    expect(DEMO.indexOf('public.', DEMO.indexOf('AS $$'))).toBeGreaterThan(lock)
  })

  it('answers no_driver when there is no usable demo driver', () => {
    expect(DEMO).toContain(
      'SELECT d.id, d.default_vehicle_id INTO v_driver, v_vehicle FROM public.drivers d ' +
        'WHERE d.is_demo AND d.is_test AND d.cabinet_enabled; ' +
        "IF NOT FOUND THEN RETURN jsonb_build_object('status', 'no_driver'); END IF;",
    )
  })

  it('returns the number of renewed rides', () => {
    expect(DEMO).toContain('v_renewed := v_renewed + 1; END LOOP;')
    expect(DEMO).toContain("RETURN jsonb_build_object('status', 'ok', 'renewed', v_renewed);")
  })
})

describe('126 section 6: the demo reset reaches the three demo bookings and nothing else (T-104-17)', () => {
  const ids = () => demoSlots().map((s) => text(s.id))
  const references = () => demoSlots().map((s) => text(s.reference))

  it('has three slots with literal ids and references, each written once', () => {
    expect(demoSlots().map((s) => text(s.slot))).toEqual(['offer', 'upcoming', 'ready'])
    expect(references()).toEqual(['PRG-DEMO-OFFER', 'PRG-DEMO-NEXT', 'PRG-DEMO-READY'])
    expect(new Set(ids()).size).toBe(3)
    for (const id of ids()) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
    for (const literal of [...ids(), ...references()]) {
      expect(DEMO.split(literal).length - 1, literal).toBe(1)
    }
    expect(DEMO.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g)).toHaveLength(3)
    expect(DEMO.match(/\bFOR r IN\b/g)).toHaveLength(1)
    expect(DEMO).not.toMatch(/\br\.id :?=/)
  })

  it('limits every update, delete and row lock to the booking of the slot', () => {
    const writes = demoStatements.filter((s) => /(^|\s)(UPDATE public\.|DELETE FROM public\.)/.test(s))
    expect(writes).toHaveLength(4)
    for (const statement of writes) expect(statement, statement).toMatch(/ WHERE \w\.(id|booking_id) = r\.id$/)
    for (const statement of demoStatements.filter((s) => / FOR UPDATE$/.test(s))) {
      expect(statement).toMatch(/ WHERE b\.id = r\.id FOR UPDATE$/)
    }
  })

  it('writes four tables and calls one function, and builds no statement from text', () => {
    const written = [...DEMO.matchAll(/\b(?:INSERT INTO|DELETE FROM|UPDATE) public\.(\w+)/g)].map((m) => m[1])
    expect([...new Set(written)].sort()).toEqual([
      'booking_status_log',
      'booking_stop_marks',
      'bookings',
      'driver_assignments',
    ])
    expect(DEMO.match(/public\.\w+\(/g)).toEqual(['public.driver_demo_ensure(', 'public.advance_booking_status('])
    expect(DEMO).not.toMatch(/\b(EXECUTE|TRUNCATE)\b/)
  })

  it('inserts with the slot id only', () => {
    expect(DEMO).toContain('INSERT INTO public.bookings ( id, booking_reference,')
    expect(DEMO).toContain(') VALUES ( r.id, r.reference,')
    expect(DEMO).toContain('ON CONFLICT (id) DO NOTHING;')
    expect(DEMO).toContain(
      'INSERT INTO public.driver_assignments (booking_id, driver_id, status, vehicle_id, token_used_at) ' +
        "VALUES (r.id, v_driver, r.assignment_status, v_vehicle, CASE WHEN r.assignment_status = 'accepted' THEN v_now END);",
    )
  })
})

describe('126 section 6: when a ride is renewed (API-08, O-3)', () => {
  it('reads the newest assignment of the slot', () => {
    expect(DEMO).toContain(
      'SELECT a.status, a.driver_id, a.created_at INTO v_assignment_status, v_assignment_driver, v_assignment_created ' +
        'FROM public.driver_assignments a WHERE a.booking_id = r.id ORDER BY a.created_at DESC, a.id DESC LIMIT 1; ' +
        'v_has_assignment := FOUND;',
    )
  })

  it('calls a slot fresh only as the demo driver can use it, the pickup read from pickup_utc', () => {
    expect(DEMO).toContain(
      'SELECT b.status, b.driver_id, b.pickup_utc INTO v_status, v_booking_driver, v_pickup_utc ' +
        'FROM public.bookings b WHERE b.id = r.id FOR UPDATE;',
    )
    expect(DEMO).toContain(
      'v_fresh := v_has_assignment AND v_assignment_status = r.assignment_status ' +
        "AND v_status = 'assigned' AND v_assignment_driver = v_driver AND v_booking_driver = v_driver " +
        'AND v_pickup_utc >= v_now + r.min_ahead AND (r.max_ahead IS NULL OR v_pickup_utc <= v_now + r.max_ahead); ' +
        'IF COALESCE(v_fresh, false) THEN CONTINUE; END IF;',
    )
  })

  it('leaves a slot alone on a list read while its assignment is younger than 12 hours', () => {
    expect(DEMO).toContain(
      'IF NOT COALESCE(p_full, false) AND v_has_assignment ' +
        "AND v_assignment_created > v_now - interval '12 hours' THEN CONTINUE; END IF;",
    )
  })

  it('asks for a pending offer and two accepted rides, at least 12 hours and 15 minutes to 2 hours ahead', () => {
    expect(
      demoSlots().map((s) => [text(s.slot), text(s.assignment_status), s.min_ahead, s.max_ahead]),
    ).toEqual([
      ['offer', 'pending', "interval '12 hours'", 'NULL::interval'],
      ['upcoming', 'accepted', "interval '12 hours'", 'NULL::interval'],
      ['ready', 'accepted', "interval '15 minutes'", "interval '2 hours'"],
    ])
  })
})

describe('126 section 6: the renewal of one slot', () => {
  it('goes in this order, the log last so that a ride can be completed again', () => {
    const steps = [
      'INSERT INTO public.bookings',
      "IF v_status <> 'assigned' THEN PERFORM public.advance_booking_status(",
      'UPDATE public.bookings b SET',
      'DELETE FROM public.booking_stop_marks m',
      'DELETE FROM public.driver_assignments a',
      'DELETE FROM public.booking_status_log l',
      'INSERT INTO public.driver_assignments',
    ]
    const at = steps.map((s) => DEMO.indexOf(s))
    expect(at.every((i) => i >= 0), JSON.stringify(at)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })

  it('changes a status only through the one status writer', () => {
    expect(DEMO).toContain(
      "PERFORM public.advance_booking_status(r.id, v_status, 'assigned', 'system', 'driver_demo', 'demo_reset');",
    )
    expect(DEMO.match(/advance_booking_status\(/g)).toHaveLength(1)
    const updates = demoStatements.filter((s) => s.includes('UPDATE public.bookings'))
    expect(updates).toHaveLength(1)
    expect(updates[0]).not.toMatch(/\bstatus\b/)
  })

  it('writes the fixed row values again, so that an edit in the admin is undone', () => {
    const update = demoStatements.find((s) => s.includes('UPDATE public.bookings')) ?? ''
    for (const assignment of [
      'pickup_date = v_date',
      'pickup_time = v_time',
      'driver_id = v_driver',
      'completed_at = NULL',
      'no_show_requested_at = NULL',
      'operator_notes = NULL',
      "booking_type = 'confirmed'",
      "leg = 'outbound'",
      "trip_type = 'transfer'",
      "booking_source = 'manual'",
      'is_test = true',
      'is_demo = true',
      "vehicle_class = 'business'",
      'passengers = 2',
      'luggage = 2',
      'amount_czk = 0',
      'amount_eur = NULL',
      'driver_price_czk = NULL',
      'flight_number = NULL',
      'origin_address = r.origin',
      'destination_address = r.destination',
      'client_first_name = r.first_name',
      'client_last_name = r.last_name',
      'client_email = r.email',
      'client_phone = r.phone',
    ]) {
      expect(update, assignment).toContain(assignment)
    }
  })

  it('inserts a new row as an assigned test and demo booking of the office', () => {
    const columns = /INSERT INTO public\.bookings \(([^)]*)\) VALUES \(/.exec(DEMO)?.[1] ?? ''
    const values = DEMO.slice(DEMO.indexOf(') VALUES ( r.id') + ') VALUES ('.length, DEMO.indexOf(') ON CONFLICT (id)'))
    const names = topLevel(columns)
    const given = topLevel(values)
    expect(given).toHaveLength(names.length)
    const row = Object.fromEntries(names.map((name, i) => [name, given[i]]))
    expect(row).toMatchObject({
      id: 'r.id',
      booking_reference: 'r.reference',
      booking_type: "'confirmed'",
      status: "'assigned'",
      leg: "'outbound'",
      trip_type: "'transfer'",
      booking_source: "'manual'",
      is_test: 'true',
      is_demo: 'true',
      vehicle_class: "'business'",
      passengers: '2',
      luggage: '2',
      amount_czk: '0',
      pickup_date: 'v_date',
      pickup_time: 'v_time',
    })
  })

  it('names no payment column, so the defaults pay_now and none stay', () => {
    expect(DEMO).not.toBe('')
    expect(DEMO).not.toMatch(/payment|stripe|recovery_link|setup_intent|hold_|paid_at|invoice|quote_id|captured|fee_case/i)
  })

  it('writes the pickup as the Prague wall clock of an instant', () => {
    expect(DEMO).toContain(
      "v_local := r.pickup AT TIME ZONE 'Europe/Prague'; v_date := to_char(v_local, 'YYYY-MM-DD'); " +
        "v_time := to_char(v_local, 'HH24:MI');",
    )
    expect(DEMO).not.toContain("date_trunc('day'")
    expect(DEMO).not.toMatch(/'\d{1,2}:\d{2}'|current_date|\btime '/i)
  })
})

describe('126 section 6: the people and places of the demo rides', () => {
  const kmFromCentre = (lat: number, lng: number) =>
    haversineDistanceKm(PRAGUE_CENTRE.lat, PRAGUE_CENTRE.lng, lat, lng)

  it('uses addresses that can never receive a message and numbers reserved for fiction', () => {
    expect(demoSlots()).toHaveLength(3)
    for (const s of demoSlots()) {
      expect(text(s.email)).toMatch(/^[a-z.-]+@[a-z.-]+\.invalid$/)
      expect(text(s.phone)).toMatch(/^\+447700900\d{3}$/)
      expect(text(s.first_name)).not.toBe('')
      expect(text(s.last_name)).not.toBe('')
    }
  })

  it('picks up in central Prague, so the start gate needs no map request', () => {
    expect(demoSlots()).toHaveLength(3)
    for (const s of demoSlots()) {
      expect(kmFromCentre(Number(s.origin_lat), Number(s.origin_lng)), s.origin).toBeLessThan(CENTRE_RADIUS_KM)
    }
  })

  it('takes the ready ride to the airport', () => {
    expect(text(slot('ready').destination)).toContain('Airport')
    expect(new Set(demoSlots().map((s) => text(s.destination))).size).toBe(3)
  })
})

describe('126 section 6: a ride is fresh right after it is renewed, at any time (no database)', () => {
  const MINUTE = 60_000
  const UNIT: Record<string, number> = { minutes: MINUTE, hours: 60 * MINUTE }
  const prague = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Prague',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })

  /** The Prague wall clock of an instant, written as if it were UTC, to the minute. */
  function wallOf(instant: number): number {
    const p = Object.fromEntries(prague.formatToParts(instant).map((x) => [x.type, x.value]))
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute))
  }

  /** What Postgres makes of that wall clock in Prague: of two instants with the same clock, the later one. */
  function instantOf(wall: number): number {
    const same = [wall - 60 * MINUTE, wall - 120 * MINUTE].filter((i) => wallOf(i) === wall)
    expect(same.length, new Date(wall).toISOString()).toBeGreaterThan(0)
    return Math.max(...same)
  }

  const ms = (value: string) => {
    const found = /interval '(\d+) (minutes|hours)'/.exec(value)
    return found ? Number(found[1]) * UNIT[found[2]] : null
  }

  /** The pickup expression of a slot, evaluated as the SQL does. */
  function pickupAt(expression: string, now: number): number {
    const found =
      /^date_trunc\('(hour|minute)', v_now \+ interval '(\d+) (minutes|hours)'\)( \+ interval '1 hour')?$/.exec(expression)
    if (!found) throw new Error(`not a pickup counted from now: ${expression}`)
    const step = found[1] === 'hour' ? 60 * MINUTE : MINUTE
    return Math.floor((now + Number(found[2]) * UNIT[found[3]]) / step) * step + (found[4] ? 60 * MINUTE : 0)
  }

  // A plain winter day, both clock-change days of 2027, and the two days before each, from which the offer and the
  // upcoming ride land on the change day.
  const DAYS = [
    '2027-01-15',
    '2027-03-26',
    '2027-03-27',
    '2027-03-28',
    '2027-10-29',
    '2027-10-30',
    '2027-10-31',
  ]

  it('computes the three pickups from now', () => {
    expect(demoSlots().map((s) => s.pickup)).toEqual([
      "date_trunc('hour', v_now + interval '48 hours') + interval '1 hour'",
      "date_trunc('hour', v_now + interval '24 hours') + interval '1 hour'",
      "date_trunc('minute', v_now + interval '45 minutes')",
    ])
  })

  it.each(['offer', 'upcoming', 'ready'])(
    'the %s slot is inside its own window for every minute of those days',
    (name) => {
      const s = slot(name)
      const min = ms(s.min_ahead ?? '')
      const max = ms(s.max_ahead ?? '')
      expect(min).not.toBeNull()
      const outside: string[] = []
      for (const day of DAYS) {
        for (let minute = 0; minute < 24 * 60; minute += 1) {
          for (const rest of [0, MINUTE - 1]) {
            const now = Date.parse(`${day}T00:00:00Z`) + minute * MINUTE + rest
            const stored = instantOf(wallOf(pickupAt(s.pickup, now)))
            const ahead = stored - now
            if (ahead < (min as number) || (max !== null && ahead > max)) {
              outside.push(`${new Date(now).toISOString()} ${ahead / MINUTE} min`)
            }
          }
        }
      }
      expect(outside.slice(0, 5)).toEqual([])
    },
    60_000,
  )

  it('leaves the ready ride open for "On my way" at once', () => {
    const now = Date.parse('2027-01-15T10:00:00Z')
    expect(pickupAt(slot('ready').pickup ?? "date_trunc('minute', v_now + interval '999 hours')", now) - now).toBeLessThan(
      START_LEAD_MINUTES * MINUTE,
    )
  })
})

describe('126 section 7: the purge of GNet test reservations knows the new table (T-104-18)', () => {
  const PURGE = '122_gnet_purge_exchange_log.sql'
  const before = (name: string) => norm(bodyIn(tryLoad(PURGE), name))
  const scan = () => norm(latestFunctionDefinition('gnet_test_purge_scan').text)
  const remove = () => norm(latestFunctionDefinition('gnet_test_purge_delete').text)

  /** `text` without one occurrence of each addition, which must be there exactly once. */
  function without(text: string, additions: Array<[string, string]>): string {
    return additions.reduce((rest, [added, instead]) => {
      expect(rest.split(added).length - 1, added).toBe(1)
      return rest.replace(added, instead)
    }, text)
  }

  const DELETE = 'DELETE FROM public.driver_app_actions aa WHERE aa.booking_id = ANY (v_ids);'

  it('lists the table among the children of a booking and of an assignment, and its booking column', () => {
    const list = (variable: string) =>
      new RegExp(`${variable} text\\[\\] := ARRAY\\[([^\\]]*)\\]`).exec(scan())?.[1] ?? ''
    expect(list('v_booking_children')).toContain("'driver_app_actions'")
    expect(list('v_assignment_children')).toContain("'driver_app_actions'")
    expect(list('v_booking_columns')).toContain("'driver_app_actions.booking_id'")
    expect(list('v_gnet_children')).not.toContain('driver_app_actions')
  })

  it('removes its rows by booking before the assignments they point at', () => {
    const text = remove()
    expect(text).toContain(`${DELETE} DELETE FROM public.driver_assignments d WHERE d.booking_id = ANY (v_ids);`)
  })

  it('changes nothing else in the scan of migration 122', () => {
    expect(before('gnet_test_purge_scan')).not.toBe('')
    expect(
      without(fn('gnet_test_purge_scan'), [
        ["'gnet_partner_events', 'driver_app_actions' ]; v_assignment_children", "'gnet_partner_events' ]; v_assignment_children"],
        ["ARRAY['booking_stop_marks', 'gnet_partner_events', 'driver_app_actions'];", "ARRAY['booking_stop_marks', 'gnet_partner_events'];"],
        ["'gnet_partner_events.booking_id', 'driver_app_actions.booking_id' ];", "'gnet_partner_events.booking_id' ];"],
      ]),
    ).toBe(before('gnet_test_purge_scan'))
  })

  it('changes nothing else in the removal of migration 122', () => {
    expect(before('gnet_test_purge_delete')).not.toBe('')
    expect(without(fn('gnet_test_purge_delete'), [[`${DELETE} `, '']])).toBe(before('gnet_test_purge_delete'))
  })

  it('keeps the scan from service_role and the removal for it', () => {
    expect(flat).toContain(
      'REVOKE EXECUTE ON FUNCTION public.gnet_test_purge_scan() FROM PUBLIC, anon, authenticated, service_role;',
    )
    expect(flat).not.toMatch(/GRANT [^;]*gnet_test_purge_scan/)
    expect(flat).toContain(
      'REVOKE EXECUTE ON FUNCTION public.gnet_test_purge_delete(integer, text, text) FROM PUBLIC, anon, authenticated; ' +
        'GRANT EXECUTE ON FUNCTION public.gnet_test_purge_delete(integer, text, text) TO service_role;',
    )
  })

  it('says why in the file', () => {
    expect(tryRead(FILE)).toMatch(/^--.*refuses every (purge|run)/m)
  })
})

describe('126: every function of the file is closed to the public', () => {
  const names = [...flat.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1])

  it('defines at least the demo rule', () => {
    expect(names).toContain('driver_assignments_demo_rule')
  })

  it('writes no function without OR REPLACE, so the loop below misses none', () => {
    expect(flat).not.toMatch(/CREATE FUNCTION/i)
  })

  it('runs each with owner rights and an empty search path, and revokes it before the next definition', () => {
    for (const name of names) {
      const body = fn(name)
      expect(body, name).toContain('SECURITY DEFINER')
      expect(body, name).toContain("SET search_path = ''")
      const created = flat.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
      const next = flat.indexOf('CREATE OR REPLACE FUNCTION', created + 1)
      const after = flat.slice(created, next < 0 ? undefined : next)
      expect(after, name).toMatch(
        new RegExp(`\\$\\$; REVOKE EXECUTE ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC, anon, authenticated\\b`),
      )
    }
  })

  it('is the only file with its number', () => {
    const files = readdirSync(join(process.cwd(), 'supabase', 'migrations')).filter((f) => f.startsWith('126_'))
    expect(files).toEqual([FILE])
  })
})
