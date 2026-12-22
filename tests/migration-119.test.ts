// @vitest-environment node
import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, it, expect } from 'vitest'
import { latestFunctionBody, loadMigration } from './helpers/latest-migration'

// Phase 100, plan 100-03: text contract of migration 119 (the exchange log: size caps, time index, erasure).
// Plan 100-04 adds the purge scan and its listing; plan 100-05 adds the delete to the same file and extends these tests.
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
    for (const id of ['D-14', 'D-15', 'D-16', 'D-17', 'D-20', 'D-23', 'D-24']) expect(header, id).toContain(id)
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
    expect(names.sort()).toEqual(['erasure_anonymise_person', 'gnet_test_purge_list', 'gnet_test_purge_scan'])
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

// -- The purge (plan 100-04): what may ever be removed -----------------------------------------------------------------
// There is no analog in the repo (no function deletes a booking with its dependants), so every guard has its own case.

const scan = bodyIn(m119, 'gnet_test_purge_scan')
const scanFlat = norm(scan)
const list = bodyIn(m119, 'gnet_test_purge_list')
const listFlat = norm(list)

const WRITE_STATEMENT = /\b(INSERT\s+INTO|UPDATE\s+[\w.]+\s|DELETE\s+FROM|TRUNCATE)\b/i

const PERSONAL = [
  'client_first_name',
  'client_last_name',
  'client_phone',
  'client_email',
  'origin_address',
  'destination_address',
  'contact_name',
  'contact_email',
  'contact_phone',
]

describe('119 gnet_test_purge_runs: the run record holds nothing personal (D-17)', () => {
  const start = m119.indexOf('CREATE TABLE IF NOT EXISTS public.gnet_test_purge_runs (')
  const table = start < 0 ? '' : m119.slice(start, m119.indexOf('\n);', start) + 3)
  const columns = [...table.matchAll(/^ {2}([a-z_]+)\s+(?:uuid|timestamptz|text|integer)/gm)].map((m) => m[1])

  it('has exactly who, when, how many, which references and the fingerprint', () => {
    expect(columns).toEqual([
      'id',
      'ran_at',
      'actor',
      'partner_ids',
      'booking_count',
      'booking_references',
      'fingerprint',
    ])
  })

  it('types and checks every column', () => {
    const t = norm(table)
    expect(t).toContain('id uuid PRIMARY KEY DEFAULT gen_random_uuid(),')
    expect(t).toContain('ran_at timestamptz NOT NULL DEFAULT now(),')
    expect(t).toContain(
      'actor text NOT NULL CONSTRAINT gnet_test_purge_runs_actor_check CHECK (char_length(actor) BETWEEN 1 AND 200),',
    )
    expect(t).toContain('partner_ids uuid[] NOT NULL,')
    expect(t).toContain(
      'booking_count integer NOT NULL CONSTRAINT gnet_test_purge_runs_booking_count_check CHECK (booking_count >= 0),',
    )
    expect(t).toContain('booking_references text[] NOT NULL,')
    expect(t).toContain('fingerprint text NOT NULL );')
  })

  it('denies every row and every public table right (the 116 form: RLS on, no policy)', () => {
    expect(flat).toContain('ALTER TABLE public.gnet_test_purge_runs ENABLE ROW LEVEL SECURITY;')
    expect(flat).toContain('REVOKE ALL ON public.gnet_test_purge_runs FROM anon, authenticated;')
    expect(m119).not.toMatch(/CREATE POLICY/i)
  })

  it('has no column the catalogue check would take for a booking id', () => {
    for (const column of columns) expect(column).not.toMatch(/(^|_)booking_ids?$/)
  })
})

describe('119 gnet_test_purge_scan: the five-part match and the hold (D-14, D-16)', () => {
  it('is the latest definition, internal, SECURITY DEFINER, empty search_path and STABLE (it cannot write)', () => {
    expect(scan).not.toBe('')
    expect(latestFunctionBody('gnet_test_purge_scan')).toBe(scan)
    expect(scanFlat).toContain(
      "CREATE OR REPLACE FUNCTION public.gnet_test_purge_scan() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''",
    )
    expect(scan).not.toMatch(WRITE_STATEMENT)
  })

  it('1: the booking is a test booking', () => {
    expect(scanFlat).toContain('WHERE b.is_test = true ')
  })

  it('2: the booking came from GNet', () => {
    expect(scanFlat).toContain("AND b.booking_source = 'gnet' ")
  })

  it('3: it has a gnet_bookings row, by an inner join', () => {
    expect(scanFlat).toContain('FROM public.bookings b JOIN public.gnet_bookings g ON g.booking_id = b.id ')
    expect(scanFlat).not.toContain('LEFT JOIN public.gnet_bookings')
  })

  it('4: the sender of that row is a test sender now', () => {
    expect(scanFlat).toContain('JOIN public.gnet_partners p ON p.id = g.partner_id ')
    expect(scanFlat).toContain('AND p.is_test = true ')
  })

  it('4, fail closed: a booking with a second GNet row of another kind of sender is not a candidate', () => {
    expect(scanFlat).toContain(
      'AND NOT EXISTS ( SELECT 1 FROM public.gnet_bookings g2 LEFT JOIN public.gnet_partners p2 ON p2.id = g2.partner_id WHERE g2.booking_id = b.id AND p2.is_test IS NOT TRUE )',
    )
  })

  it('5: only a sender with the hold off releases; a held sender wins when a booking has two rows', () => {
    expect(scanFlat).toContain('(c.evidence_hold = false) AS released')
    expect(scanFlat).toContain('SELECT DISTINCT ON (b.id) ')
    expect(scanFlat).toContain('ORDER BY b.id, p.evidence_hold DESC')
  })

  it('splits the candidates: released ones are removable, every other one is kept as evidence', () => {
    expect(scanFlat).toMatch(
      /COALESCE\(jsonb_agg\(b\.entry ORDER BY b\.id\) FILTER \(WHERE b\.released[^)]*\), '\[\]'::jsonb\),/,
    )
    expect(scanFlat).toContain(
      "COALESCE(jsonb_agg(b.entry ORDER BY b.id) FILTER (WHERE b.released IS NOT TRUE), '[]'::jsonb),",
    )
  })

  it('lists a reference, the account number, the status and two days - nothing else', () => {
    expect(scanFlat).toContain(
      "jsonb_build_object( 'reference', c.booking_reference, 'partner', c.account_number, 'status', c.status, 'pickup_date', c.pickup_date, 'created_on', c.created_at::date ) AS entry",
    )
  })

  it('counts the removable bookings and fingerprints their ids in id order, empty text when there is none', () => {
    expect(scanFlat).toMatch(/\(count\(\*\) FILTER \(WHERE b\.released[^)]*\)\)::integer,/)
    expect(scanFlat).toMatch(
      /md5\(COALESCE\(string_agg\(b\.id::text, ',' ORDER BY b\.id\) FILTER \(WHERE b\.released[^)]*\), ''\)\)/,
    )
    expect(scan).not.toMatch(/ORDER BY[^)\n]*created_at/)
  })

  it('returns ids and partner ids of the removable bookings for the delete', () => {
    expect(scanFlat).toMatch(/array_agg\(b\.id ORDER BY b\.id\) FILTER \(WHERE b\.released[^)]*\)/)
    expect(scanFlat).toMatch(/array_agg\(DISTINCT b\.partner_id\) FILTER \(WHERE b\.released[^)]*\)/)
    expect(scanFlat).toContain("'ids', to_jsonb(v_ids), 'partner_ids', to_jsonb(v_partner_ids)")
  })

  it('answers status, reason, detail, the three lists, count and fingerprint', () => {
    expect(scanFlat).toContain(
      "RETURN jsonb_build_object( 'status', v_status, 'reason', v_reason, 'detail', v_detail, 'removable', v_removable, 'kept_as_evidence', v_kept, 'blocked', v_blocked, 'count', v_count, 'fingerprint', v_fingerprint,",
    )
  })

  it('names no personal column', () => {
    expect(scan).not.toBe('')
    for (const column of PERSONAL) expect(scan, column).not.toContain(column)
  })

  it('is the only place the hold is read, and nothing in the file writes it (D-16)', () => {
    const uses = (t: string) => t.match(/evidence_hold/g)?.length ?? 0
    expect(uses(scan)).toBeGreaterThan(0)
    expect(uses(m119)).toBe(uses(scan))
    expect(m119).not.toMatch(/UPDATE\s+public\.gnet_partners/i)
    expect(m119).not.toMatch(/INSERT\s+INTO\s+public\.gnet_partners/i)
  })

  it('is callable by nobody but definer functions: revoked from service_role too, no GRANT', () => {
    const revoke =
      'REVOKE EXECUTE ON FUNCTION public.gnet_test_purge_scan() FROM PUBLIC, anon, authenticated, service_role;'
    expect(m119).toContain(revoke)
    expect(m119.indexOf(revoke)).toBeGreaterThan(m119.indexOf('CREATE OR REPLACE FUNCTION public.gnet_test_purge_scan('))
    expect(m119).not.toMatch(/GRANT [^;]*gnet_test_purge_scan/)
  })
})

describe('119 gnet_test_purge_list: the listing (D-15)', () => {
  it('is the scan answer without ids and partner_ids, and writes nothing', () => {
    expect(list).not.toBe('')
    expect(listFlat).toContain("AS $$ SELECT public.gnet_test_purge_scan() - 'ids' - 'partner_ids'; $$;")
    expect(listFlat).toContain(
      "CREATE OR REPLACE FUNCTION public.gnet_test_purge_list() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''",
    )
    expect(list).not.toMatch(WRITE_STATEMENT)
  })

  it('is callable by the service role only', () => {
    const revoke = 'REVOKE EXECUTE ON FUNCTION public.gnet_test_purge_list() FROM PUBLIC, anon, authenticated;'
    expect(m119).toContain(revoke)
    expect(m119.indexOf(revoke)).toBeGreaterThan(m119.indexOf('CREATE OR REPLACE FUNCTION public.gnet_test_purge_list('))
    expect(m119).toContain('GRANT EXECUTE ON FUNCTION public.gnet_test_purge_list() TO service_role;')
  })
})

// -- Money trace and references from elsewhere: one such row stops the whole run (D-14) ---------------------------------

const MONEY_TABLES = [
  'booking_payment_events',
  'booking_payment_consents',
  'booking_extra_charges',
  'booking_fee_cases',
  'booking_payment_notes',
]

// The column and the exact condition on it. The last one is the quote the booking was converted from.
const MONEY_COLUMNS: [string, string][] = [
  ['payment_intent_id', 'bk.payment_intent_id IS NOT NULL'],
  ['stripe_customer_id', 'bk.stripe_customer_id IS NOT NULL'],
  ['stripe_payment_method_id', 'bk.stripe_payment_method_id IS NOT NULL'],
  ['setup_intent_id', 'bk.setup_intent_id IS NOT NULL'],
  ['hold_payment_intent_id', 'bk.hold_payment_intent_id IS NOT NULL'],
  ['payment_link_id', 'bk.payment_link_id IS NOT NULL'],
  ['recovery_link_id', 'bk.recovery_link_id IS NOT NULL'],
  ['payment_state', "bk.payment_state IS DISTINCT FROM 'none'"],
  ['captured_amount_minor', 'bk.captured_amount_minor > 0'],
  ['paid_at', 'bk.paid_at IS NOT NULL'],
  ['invoice_number', 'bk.invoice_number IS NOT NULL'],
  ['quote_id', 'bk.quote_id IS NOT NULL'],
]

const MONEY_CONDITIONS = [
  ...MONEY_TABLES.map((t) => `EXISTS (SELECT 1 FROM public.${t} x WHERE x.booking_id = c.id)`),
  ...MONEY_COLUMNS.map(([, condition]) => condition),
]

const REFERENCE_CONDITIONS = [
  'EXISTS (SELECT 1 FROM public.chat_leads l WHERE l.converted_booking_id = c.id)',
  "EXISTS (SELECT 1 FROM public.erasure_requests e WHERE c.id = ANY (e.booking_ids) AND e.status <> 'completed')",
  'bk.linked_booking_id IS NOT NULL',
  'EXISTS (SELECT 1 FROM public.bookings o WHERE o.linked_booking_id = c.id)',
]

/** The text between two markers of the scan, both excluded. */
function between(text: string, from: string, to: string): string {
  const a = text.indexOf(from)
  const b = text.indexOf(to, a + from.length)
  return a < 0 || b < 0 ? '' : text.slice(a + from.length, b).trim()
}

const HELD_GUARD = 'CASE WHEN c.evidence_hold IS NOT FALSE THEN NULL'
const moneyBlock = between(scanFlat, HELD_GUARD, "THEN 'money_trace'")
const referenceBlock = between(scanFlat, "THEN 'money_trace'", "THEN 'referenced_elsewhere'")

describe('119 scan: money trace (D-14)', () => {
  it('judges only a released candidate: a held one stays kept as evidence whatever hangs on it', () => {
    expect(scanFlat).toContain(HELD_GUARD)
    expect(scanFlat).toContain('FROM candidate c JOIN public.bookings bk ON bk.id = c.id )')
  })

  for (const [i, table] of MONEY_TABLES.entries()) {
    it(`a row in ${table} is a money trace`, () => {
      expect(moneyBlock).toContain(MONEY_CONDITIONS[i])
    })
  }

  for (const [column, condition] of MONEY_COLUMNS) {
    it(`${column} is a money trace`, () => {
      expect(moneyBlock).toContain(condition)
    })
  }

  it('is exactly these conditions, any one of which is enough', () => {
    expect(moneyBlock).toBe(`WHEN ( ${MONEY_CONDITIONS.join(' OR ')} )`)
  })

  it('does not treat the partner price as money: a robot run always has one', () => {
    expect(scan).not.toBe('')
    for (const column of ['amount_eur', 'agreed_amount_eur', 'closed_total_eur']) {
      expect(scan, column).not.toContain(column)
    }
  })
})

describe('119 scan: references from elsewhere (D-14, D-17)', () => {
  it('a chat lead, an unfinished erasure request and a linked booking in either direction each block', () => {
    expect(referenceBlock).toBe(`WHEN ( ${REFERENCE_CONDITIONS.join(' OR ')} )`)
  })
})

describe('119 scan: a blocked row stops the whole run, and the run is bounded', () => {
  it('takes a blocked candidate out of the removable set, the ids, the count and the fingerprint', () => {
    const removable = 'FILTER (WHERE b.released AND b.block_reason IS NULL)'
    expect(scanFlat.split(removable).length - 1).toBe(5)
    // Besides them only the kept list and the blocked list filter the candidates.
    expect((scanFlat.match(/FILTER \(WHERE [^)]*\)/g) ?? []).filter((f) => f !== removable)).toEqual([
      'FILTER (WHERE b.released IS NOT TRUE)',
      'FILTER (WHERE b.block_reason IS NOT NULL)',
    ])
  })

  it('lists a blocked booking by reference and reason only, in id order', () => {
    expect(scanFlat).toContain(
      "COALESCE(jsonb_agg(jsonb_build_object('reference', b.reference, 'reason', b.block_reason) ORDER BY b.id) FILTER (WHERE b.block_reason IS NOT NULL), '[]'::jsonb),",
    )
  })

  it('answers blocked with the reason of the first blocked row', () => {
    expect(scanFlat).toContain(
      "IF jsonb_array_length(v_blocked) > 0 THEN v_status := 'blocked'; v_reason := v_blocked -> 0 ->> 'reason';",
    )
  })

  it('answers blocked too_many above 500 removable bookings: no partial batch', () => {
    expect(scanFlat).toContain("ELSIF v_count > 500 THEN v_status := 'blocked'; v_reason := 'too_many'; END IF;")
    expect(scanFlat).not.toMatch(/\bLIMIT 500\b/)
  })
})
