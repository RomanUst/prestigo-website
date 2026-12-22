// @vitest-environment node
import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, it, expect } from 'vitest'
import { latestFunctionBody, loadMigration } from './helpers/latest-migration'

// Phase 100, plan 100-03: text contract of migration 119 (the exchange log: size caps, time index, erasure).
// Plans 100-04 and 100-05 add the purge to the same file and extend these tests.
// Nothing here touches a database; the live proof is the rolled-back smoke of plan 100-05.

const FILE = '119_gnet_purge_exchange_log.sql'

// A missing file yields '' so every assertion fails on its expectation instead of crashing the suite.
function tryLoad(name: string): string {
  try {
    return loadMigration(name)
  } catch {
    return ''
  }
}

/** The file with its comments, for the header contract (loadMigration strips whole-line comments). */
function tryRaw(name: string): string {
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

const m119 = tryLoad(FILE)
const flat = norm(m119)
const raw = tryRaw(FILE)
// The header is the leading comment block, joined into one line so a sentence may wrap.
const header = norm(
  raw
    .split('\n\n')[0]
    .split('\n')
    .map((l) => l.replace(/^--\s?/, ''))
    .join(' '),
)

describe('119: header', () => {
  it('names the migration, its plans, requirements and decisions', () => {
    expect(header).toContain('Migration 119: gnet_purge_exchange_log')
    expect(header).toContain('plans 100-03, 100-04 and 100-05')
    expect(header).toContain('CERT-01 and CERT-02')
    expect(header).toContain('Decisions:')
    for (const id of ['D-20', 'D-23', 'D-24']) expect(header, id).toContain(id)
  })

  it('says it is a schema file only, applied after 116, 117 and 118', () => {
    expect(header).toContain('Schema FILE only')
    expect(header).toContain('applied after 116, 117 and 118')
  })

  it('numbers what the file adds and states the rules', () => {
    expect(header).toContain('What this file adds:')
    expect(header).toMatch(/1\. /)
    expect(header).toContain('Rules kept here:')
  })
})

describe('119: scope of the file', () => {
  it('exists and is not trivially small', () => {
    expect(m119.length).toBeGreaterThan(500)
  })

  it('uses TEXT + CHECK, never an ENUM type', () => {
    expect(m119).not.toMatch(/CREATE\s+TYPE/i)
  })

  it('grants nothing to the public roles', () => {
    expect(m119).not.toMatch(/GRANT [^;]* TO (PUBLIC|anon|authenticated)/)
  })

  it('has no DROP statement at all', () => {
    expect(m119).not.toMatch(/^\s*DROP\b/im)
    expect(m119).not.toMatch(/\bDROP\s+(TABLE|COLUMN|FUNCTION|TRIGGER|CONSTRAINT|INDEX|POLICY|TYPE|VIEW|SCHEMA)\b/i)
  })

  it('creates exactly the functions of this file', () => {
    const names = [...m119.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1])
    expect(names.sort()).toEqual(['erasure_anonymise_person'])
  })
})

describe('119 gnet_exchange_log: size caps and time index (D-20)', () => {
  for (const column of ['request_body', 'response_body']) {
    const name = `gnet_exchange_log_${column}_size_check`

    it(`caps ${column} at 131072 bytes of its text form under ${name}`, () => {
      expect(flat).toContain(
        `ALTER TABLE public.gnet_exchange_log ADD CONSTRAINT ${name} CHECK (${column} IS NULL OR octet_length(${column}::text) <= 131072);`,
      )
    })

    it(`adds ${name} only after looking it up in pg_constraint`, () => {
      expect(flat).toContain(
        `DO $$ BEGIN IF NOT EXISTS ( SELECT 1 FROM pg_constraint c WHERE c.conname = '${name}' AND c.conrelid = 'public.gnet_exchange_log'::regclass ) THEN ALTER TABLE public.gnet_exchange_log ADD CONSTRAINT ${name} `,
      )
    })
  }

  it('indexes the log by time for the log tab', () => {
    expect(flat).toContain(
      'CREATE INDEX IF NOT EXISTS gnet_exchange_log_created_idx ON public.gnet_exchange_log (created_at DESC, id DESC);',
    )
  })

  it('leaves the deny-all policies of migration 107 alone', () => {
    expect(m119).not.toMatch(/CREATE POLICY/i)
    expect(m119).not.toMatch(/DROP POLICY/i)
    expect(m119).not.toMatch(/ROW LEVEL SECURITY[^;]*gnet_exchange_log|gnet_exchange_log[^;]*ROW LEVEL SECURITY/i)
  })
})

describe('119 erasure_anonymise_person reaches the exchange log (D-24)', () => {
  const body119 = bodyIn(m119, 'erasure_anonymise_person')
  const body115 = bodyIn(tryLoad('115_stop_marks.sql'), 'erasure_anonymise_person')

  const COUNTER = '  n_xlog    integer := 0;\n'

  // The one new statement inside a function that is live today. plpgsql binds names only when the statement first runs,
  // so every name here was checked against 107:78-90 and 039:22-24; the smoke of plan 100-05 runs the same text.
  const STATEMENT =
    '  UPDATE public.gnet_exchange_log x\n' +
    '     SET request_body = NULL, response_body = NULL, message = NULL\n' +
    '   WHERE (x.booking_id = ANY (v_ids)\n' +
    '          OR x.transaction_id IN (SELECT g.transaction_id FROM public.gnet_bookings g WHERE g.booking_id = ANY (v_ids)))\n' +
    '     AND (x.request_body IS NOT NULL OR x.response_body IS NOT NULL OR x.message IS NOT NULL);\n' +
    '  GET DIAGNOSTICS n_xlog = ROW_COUNT;\n'

  // The counter key goes in a statement of its own, after the quote counters (as 089 and 091 added theirs):
  // the older erasure tests require every statement of the earlier bodies to stay verbatim in the latest one.
  const REPORT =
    '  v_counts := v_counts || jsonb_build_object(\n' + "    'exchange_log_scrubbed', n_xlog\n" + '  );\n'

  // Comment lines are stripped by loadMigration, so each added statement is followed by one blank line.
  const ADDED = [COUNTER, `${STATEMENT}\n`, `${REPORT}\n`]

  it('is the 115 definition verbatim plus exactly three insertions', () => {
    expect(body115).not.toBe('')
    let reverted = body119
    for (const piece of ADDED) {
      expect(reverted, piece).toContain(piece)
      reverted = reverted.replace(piece, '')
    }
    expect(reverted).toBe(body115)
  })

  it('is the latest definition of the function', () => {
    expect(body119).not.toBe('')
    expect(latestFunctionBody('erasure_anonymise_person')).toBe(body119)
  })

  it('declares the counter beside the other counters', () => {
    expect(norm(body119)).toContain('n_gnet integer := 0; n_xlog integer := 0;')
  })

  it('blanks the log rows by booking id and by transaction id, right after the stored payload', () => {
    expect(norm(body119)).toContain(norm(STATEMENT))
    expect(norm(body119)).toContain(`GET DIAGNOSTICS n_gnet = ROW_COUNT; ${norm(STATEMENT)}`)
  })

  it('sets the two bodies and the message and nothing else: time, direction, kind and status stay', () => {
    const set = norm(STATEMENT).split(' SET ')[1].split(' WHERE ')[0]
    expect(set.split(', ').map((a) => a.split(' = ')[0])).toEqual(['request_body', 'response_body', 'message'])
    expect(norm(body119).match(/UPDATE public\.gnet_exchange_log/g)).toHaveLength(1)
    expect(body119).not.toContain('DELETE FROM public.gnet_exchange_log')
  })

  it('reports the count as exchange_log_scrubbed, in the object it returns and records', () => {
    const at = body119.indexOf(REPORT)
    expect(at).toBeGreaterThan(body119.indexOf('v_counts := jsonb_build_object('))
    expect(at).toBeLessThan(body119.indexOf('UPDATE public.erasure_requests e'))
  })

  it('keeps the first counter statement of 115 verbatim', () => {
    const start = body115.indexOf('  v_counts := jsonb_build_object(')
    expect(start).toBeGreaterThan(0)
    const first = body115.slice(start, body115.indexOf(');', start) + 2)
    expect(first).toContain("'identity_deleted', n_ident")
    expect(body119).toContain(first)
  })

  it('stays SECURITY DEFINER and service_role only after re-creation', () => {
    expect(body119).toContain('SECURITY DEFINER')
    expect(body119).toContain("SET search_path = ''")
    const revoke = 'REVOKE EXECUTE ON FUNCTION public.erasure_anonymise_person(uuid) FROM PUBLIC, anon, authenticated;'
    expect(m119).toContain(revoke)
    expect(m119).toContain('GRANT EXECUTE ON FUNCTION public.erasure_anonymise_person(uuid) TO service_role;')
    expect(m119.indexOf(revoke)).toBeGreaterThan(m119.indexOf('CREATE OR REPLACE FUNCTION public.erasure_anonymise_person('))
  })
})
