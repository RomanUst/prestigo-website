// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { latestFunctionDefinition, loadMigration } from './helpers/latest-migration'

// Phase 100, plan 100-43 (code review CR-01). Migrations re-create functions with CREATE OR REPLACE, so a later file
// that starts from an older body silently undoes what an earlier one added: no error, and every test pinned to a file
// name stays green. This guard reads the LAST definition of each function this phase re-creates, in file order and
// with any dollar tag, and fails when one of the additions is gone.

/** What the latest definition of each function must still hold (compared with whitespace collapsed). */
const ADDITIONS: Record<string, string[]> = {
  // migration 121 (the test filter) on top of migration 120 (the pickup-time order)
  admin_search_bookings: [
    'p_test text',
    "p_test IS DISTINCT FROM 'hide' OR b.is_test = false",
    "p_test IS DISTINCT FROM 'only' OR b.is_test = true",
    "CASE WHEN p_sort = 'pickup_asc' THEN pickup_time END ASC",
    "CASE WHEN p_sort = 'pickup_desc' THEN pickup_time END DESC",
    "CASE WHEN p_sort = 'pickup_asc' THEN paged.pickup_time END ASC",
    "CASE WHEN p_sort = 'pickup_desc' THEN paged.pickup_time END DESC",
  ],
  // migration 121: no test reservation in the statistics
  stats_trips: ['AND b.is_test = false'],
  // migration 122: the erasure reaches the exchange log
  erasure_anonymise_person: ['UPDATE public.gnet_exchange_log', "'exchange_log_scrubbed'"],
  // migration 126 (Phase 104): the purge knows the action record of the driver app
  gnet_test_purge_scan: [
    "'gnet_partner_events', 'driver_app_actions'",
    "ARRAY['booking_stop_marks', 'gnet_partner_events', 'driver_app_actions'",
    "'driver_app_actions.booking_id'",
    "'driver_app_actions', 'driver_alerts'",
    "'driver_alerts.booking_id'",
  ],
  // migration 127 (Phase 106): and the alerts to drivers
  gnet_test_purge_delete: ['DELETE FROM public.driver_app_actions', 'DELETE FROM public.driver_alerts'],
}

const norm = (t: string) => t.replace(/\s+/g, ' ').trim()

type Later = Parameters<typeof latestFunctionDefinition>[1]

/** The additions that the last definition of `name` no longer holds, and the file of that definition. */
function missingAdditions(name: string, later?: Later): { file: string; missing: string[] } {
  const { file, text } = latestFunctionDefinition(name, later)
  const flat = norm(text)
  return { file, missing: ADDITIONS[name].filter((addition) => !flat.includes(norm(addition))) }
}

const advice = (name: string, file: string, missing: string[]) =>
  `${file} re-creates public.${name} without: ${missing.join(' | ')}. A migration that re-creates this function ` +
  'must start from its latest definition and keep the additions listed here.'

describe('the functions this phase re-creates keep its additions in their latest definition', () => {
  for (const name of Object.keys(ADDITIONS)) {
    it(`public.${name}`, () => {
      const { file, missing } = missingAdditions(name)
      expect(missing, advice(name, file, missing)).toEqual([])
    })
  }
})

describe('the guard bites on a later migration without the additions', () => {
  // Each synthetic later migration is the real text of the older base, which is exactly the defect of CR-01.
  const staleBases: Record<string, { base: string; lost: string[] }> = {
    admin_search_bookings: {
      base: '120_admin_search_bookings_pickup_time_sort.sql',
      lost: ADDITIONS.admin_search_bookings.slice(0, 3),
    },
    stats_trips: { base: '084_booking_statuses_status_log.sql', lost: ADDITIONS.stats_trips },
    erasure_anonymise_person: { base: '115_stop_marks.sql', lost: ADDITIONS.erasure_anonymise_person },
    gnet_test_purge_scan: { base: '122_gnet_purge_exchange_log.sql', lost: ADDITIONS.gnet_test_purge_scan },
    gnet_test_purge_delete: { base: '122_gnet_purge_exchange_log.sql', lost: ADDITIONS.gnet_test_purge_delete },
  }

  for (const [name, { base, lost }] of Object.entries(staleBases)) {
    it(`reports public.${name} re-created from ${base}`, () => {
      const found = missingAdditions(name, [{ file: '999_later.sql', sql: loadMigration(base) }])
      expect(found).toEqual({ file: '999_later.sql', missing: lost })
    })
  }

  it('reads a named dollar tag and a definition written without OR REPLACE', () => {
    const sql = [
      'DROP FUNCTION IF EXISTS public.stats_trips();',
      'create function stats_trips()',
      'returns void language plpgsql',
      'as $later$',
      'begin',
      'end;',
      '$later$;',
    ].join('\n')
    const found = missingAdditions('stats_trips', [{ file: '999_later.sql', sql }])
    expect(found).toEqual({ file: '999_later.sql', missing: ADDITIONS.stats_trips })
  })

  it('refuses a definition whose body it cannot read, rather than skipping it', () => {
    const sql = "CREATE OR REPLACE FUNCTION public.stats_trips() RETURNS void LANGUAGE sql AS 'SELECT';"
    expect(() => missingAdditions('stats_trips', [{ file: '999_later.sql', sql }])).toThrow(/999_later\.sql/)
  })
})

describe('latestFunctionDefinition', () => {
  it('returns one whole definition for a body with a named dollar tag', () => {
    const { file, text } = latestFunctionDefinition('quote_versions_guard')
    expect(file).toBe('099_quote_send_tbc.sql')
    expect(text.startsWith('CREATE OR REPLACE FUNCTION public.quote_versions_guard(')).toBe(true)
    expect(text.endsWith('$function$;')).toBe(true)
    expect(text.match(/CREATE OR REPLACE FUNCTION/g)).toHaveLength(1)
  })

  it('throws when no migration defines the function', () => {
    expect(() => latestFunctionDefinition('no_such_function')).toThrow(/not defined in any migration/)
  })
})

describe('file order equals apply order', () => {
  it('sorts both migrations of this phase after the live migration 120', () => {
    const files = readdirSync(join(process.cwd(), 'supabase', 'migrations'))
      .filter((f) => f.endsWith('.sql'))
      .sort()
    const at = [
      '120_admin_search_bookings_pickup_time_sort.sql',
      '121_gnet_test_flag.sql',
      '122_gnet_purge_exchange_log.sql',
    ].map((f) => files.indexOf(f))
    expect(at[0]).toBeGreaterThanOrEqual(0)
    expect(at[1]).toBeGreaterThan(at[0])
    expect(at[2]).toBeGreaterThan(at[1])
  })
})
