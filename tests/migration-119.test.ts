// @vitest-environment node
import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, it, expect } from 'vitest'
import { loadMigration } from './helpers/latest-migration'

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
    expect(names.sort()).toEqual([])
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
