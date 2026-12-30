// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { latestCheckValues, loadMigration } from './helpers/latest-migration'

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

  it('leaves the test rule of migration 121 alone', () => {
    expect(flat).not.toBe('')
    expect(flat).not.toContain('driver_assignments_test_rule')
    expect(flat).not.toContain('test_driver_rule')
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
