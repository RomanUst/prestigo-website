// @vitest-environment node
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { describe, it, expect } from 'vitest'
import { latestFunctionBody, latestFunctionDefinition, loadMigration } from './helpers/latest-migration'

// Phase 100, plan 100-03: text contract of migration 122 (the exchange log: size caps, time index, erasure).
// Plan 100-04 adds the purge scan and its listing; plan 100-05 adds the delete to the same file (the last block here).
// Nothing here touches a database; the live proof is the rolled-back smoke of plan 100-05.

const FILE = '122_gnet_purge_exchange_log.sql'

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

const m122 = tryLoad(FILE)
const flat = norm(m122)
const raw = tryRaw(FILE)
// The header is the leading comment block, joined into one line so a sentence may wrap.
const header = norm(
  raw
    .split('\n\n')[0]
    .split('\n')
    .map((l) => l.replace(/^--\s?/, ''))
    .join(' '),
)

describe('122: header', () => {
  it('names the migration, its plans, requirements and decisions', () => {
    expect(header).toContain('Migration 122: gnet_purge_exchange_log')
    expect(header).toContain('plans 100-03, 100-04 and 100-05')
    expect(header).toContain('CERT-01 and CERT-02')
    expect(header).toContain('Decisions:')
    for (const id of ['D-14', 'D-15', 'D-16', 'D-17', 'D-20', 'D-23', 'D-24']) expect(header, id).toContain(id)
  })

  it('says it is a schema file only, applied after 116, 117 and 121', () => {
    expect(header).toContain('Schema FILE only')
    expect(header).toContain('applied after 116, 117 and 121')
  })

  it('numbers what the file adds and states the rules', () => {
    expect(header).toContain('What this file adds:')
    expect(header).toMatch(/1\. /)
    expect(header).toContain('public.gnet_test_purge_delete(integer, text, text)')
    expect(header).toContain('Rules kept here:')
  })
})

describe('122: scope of the file', () => {
  it('exists and is not trivially small', () => {
    expect(m122.length).toBeGreaterThan(500)
  })

  it('uses TEXT + CHECK, never an ENUM type', () => {
    expect(m122).not.toMatch(/CREATE\s+TYPE/i)
  })

  it('grants nothing to the public roles', () => {
    expect(m122).not.toMatch(/GRANT [^;]* TO (PUBLIC|anon|authenticated)/)
  })

  it('has no DROP statement at all', () => {
    expect(m122).not.toMatch(/^\s*DROP\b/im)
    expect(m122).not.toMatch(/\bDROP\s+(TABLE|COLUMN|FUNCTION|TRIGGER|CONSTRAINT|INDEX|POLICY|TYPE|VIEW|SCHEMA)\b/i)
  })

  it('creates exactly the functions of this file', () => {
    const names = [...m122.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1])
    expect(names.sort()).toEqual([
      'erasure_anonymise_person',
      'gnet_test_purge_delete',
      'gnet_test_purge_list',
      'gnet_test_purge_scan',
    ])
  })
})

describe('122 gnet_exchange_log: size caps and time index (D-20)', () => {
  for (const column of ['request_body', 'response_body']) {
    const name = `gnet_exchange_log_${column}_size_check`

    it(`caps ${column} at 131072 bytes of its text form under ${name}`, () => {
      expect(flat).toContain(
        `ALTER TABLE public.gnet_exchange_log ADD CONSTRAINT ${name} CHECK (${column} IS NULL OR octet_length(${column}::text) <= 131072) NOT VALID;`,
      )
    })

    it(`validates ${name} in a block of its own, so one oversized row cannot abort the file (IN-07)`, () => {
      expect(flat).toContain(
        `<= 131072) NOT VALID; END IF; BEGIN ALTER TABLE public.gnet_exchange_log VALIDATE CONSTRAINT ${name}; EXCEPTION WHEN check_violation THEN NULL; END; END $$;`,
      )
      expect(m122).not.toMatch(/WHEN\s+OTHERS/i)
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
    expect(m122).not.toMatch(/CREATE POLICY/i)
    expect(m122).not.toMatch(/DROP POLICY/i)
    expect(m122).not.toMatch(/ROW LEVEL SECURITY[^;]*gnet_exchange_log|gnet_exchange_log[^;]*ROW LEVEL SECURITY/i)
  })
})

describe('122 erasure_anonymise_person reaches the exchange log (D-24)', () => {
  const body122 = bodyIn(m122, 'erasure_anonymise_person')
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
    let reverted = body122
    for (const piece of ADDED) {
      expect(reverted, piece).toContain(piece)
      reverted = reverted.replace(piece, '')
    }
    expect(reverted).toBe(body115)
  })

  it('is the latest definition of the function', () => {
    expect(body122).not.toBe('')
    expect(latestFunctionBody('erasure_anonymise_person')).toBe(body122)
  })

  it('declares the counter beside the other counters', () => {
    expect(norm(body122)).toContain('n_gnet integer := 0; n_xlog integer := 0;')
  })

  it('blanks the log rows by booking id and by transaction id, right after the stored payload', () => {
    expect(norm(body122)).toContain(norm(STATEMENT))
    expect(norm(body122)).toContain(`GET DIAGNOSTICS n_gnet = ROW_COUNT; ${norm(STATEMENT)}`)
  })

  it('sets the two bodies and the message and nothing else: time, direction, kind and status stay', () => {
    const set = norm(STATEMENT).split(' SET ')[1].split(' WHERE ')[0]
    expect(set.split(', ').map((a) => a.split(' = ')[0])).toEqual(['request_body', 'response_body', 'message'])
    expect(norm(body122).match(/UPDATE public\.gnet_exchange_log/g)).toHaveLength(1)
    expect(body122).not.toContain('DELETE FROM public.gnet_exchange_log')
  })

  it('reports the count as exchange_log_scrubbed, in the object it returns and records', () => {
    const at = body122.indexOf(REPORT)
    expect(at).toBeGreaterThan(body122.indexOf('v_counts := jsonb_build_object('))
    expect(at).toBeLessThan(body122.indexOf('UPDATE public.erasure_requests e'))
  })

  it('keeps the first counter statement of 115 verbatim', () => {
    const start = body115.indexOf('  v_counts := jsonb_build_object(')
    expect(start).toBeGreaterThan(0)
    const first = body115.slice(start, body115.indexOf(');', start) + 2)
    expect(first).toContain("'identity_deleted', n_ident")
    expect(body122).toContain(first)
  })

  it('stays SECURITY DEFINER and service_role only after re-creation', () => {
    expect(body122).toContain('SECURITY DEFINER')
    expect(body122).toContain("SET search_path = ''")
    const revoke = 'REVOKE EXECUTE ON FUNCTION public.erasure_anonymise_person(uuid) FROM PUBLIC, anon, authenticated;'
    expect(m122).toContain(revoke)
    expect(m122).toContain('GRANT EXECUTE ON FUNCTION public.erasure_anonymise_person(uuid) TO service_role;')
    expect(m122.indexOf(revoke)).toBeGreaterThan(m122.indexOf('CREATE OR REPLACE FUNCTION public.erasure_anonymise_person('))
  })
})

// -- The purge (plan 100-04): what may ever be removed -----------------------------------------------------------------
// There is no analog in the repo (no function deletes a booking with its dependants), so every guard has its own case.

const scan = bodyIn(m122, 'gnet_test_purge_scan')
const scanFlat = norm(scan)
const list = bodyIn(m122, 'gnet_test_purge_list')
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

describe('122 gnet_test_purge_runs: the run record holds nothing personal (D-17)', () => {
  const start = m122.indexOf('CREATE TABLE IF NOT EXISTS public.gnet_test_purge_runs (')
  const table = start < 0 ? '' : m122.slice(start, m122.indexOf('\n);', start) + 3)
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
    expect(m122).not.toMatch(/CREATE POLICY/i)
  })

  it('has no column the catalogue check would take for a booking id', () => {
    for (const column of columns) expect(column).not.toMatch(/(^|_)booking_ids?$/)
  })
})

describe('122 gnet_test_purge_scan: the five-part match and the hold (D-14, D-16)', () => {
  it('is the base of the latest definition, internal, SECURITY DEFINER, empty search_path and STABLE (it cannot write)', () => {
    expect(scan).not.toBe('')
    // Migrations 126 and 127 re-created it for the records of the driver app: tests/migration-126.test.ts and
    // tests/migration-127.test.ts hold that the live text is this one plus those additions and nothing else.
    expect(latestFunctionDefinition('gnet_test_purge_scan').file).toBe('127_driver_alerts.sql')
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
      "RETURN jsonb_build_object( 'status', v_status, 'reason', v_reason, 'detail', v_detail, 'removable', v_removable, 'kept_as_evidence', v_kept, 'blocked', v_blocked, 'count', v_count, 'sender_off_count', v_sender_off, 'fingerprint', v_fingerprint,",
    )
  })

  it('names no personal column', () => {
    expect(scan).not.toBe('')
    for (const column of PERSONAL) expect(scan, column).not.toContain(column)
  })

  it('is read only by the scan and by the locks of the delete, and nothing in the file writes it (D-16)', () => {
    const uses = (t: string) => t.match(/evidence_hold/g)?.length ?? 0
    const del = bodyIn(m122, 'gnet_test_purge_delete')
    expect(uses(scan)).toBeGreaterThan(0)
    expect(uses(m122)).toBe(uses(scan) + uses(del))
    // In the delete the hold only ever narrows a lock to the released senders.
    expect(uses(del)).toBe(del.match(/p\.evidence_hold = false/g)?.length ?? 0)
    expect(m122).not.toMatch(/UPDATE\s+public\.gnet_partners/i)
    expect(m122).not.toMatch(/INSERT\s+INTO\s+public\.gnet_partners/i)
  })

  it('is callable by nobody but definer functions: revoked from service_role too, no GRANT', () => {
    const revoke =
      'REVOKE EXECUTE ON FUNCTION public.gnet_test_purge_scan() FROM PUBLIC, anon, authenticated, service_role;'
    expect(m122).toContain(revoke)
    expect(m122.indexOf(revoke)).toBeGreaterThan(m122.indexOf('CREATE OR REPLACE FUNCTION public.gnet_test_purge_scan('))
    expect(m122).not.toMatch(/GRANT [^;]*gnet_test_purge_scan/)
  })
})

describe('122 scan: test reservations of a switched-off sender are counted (IN-04)', () => {
  const COUNT =
    "SELECT (count(*))::integer INTO v_sender_off FROM public.bookings b WHERE b.is_test = true AND b.booking_source = 'gnet' AND EXISTS ( SELECT 1 FROM public.gnet_bookings g LEFT JOIN public.gnet_partners p ON p.id = g.partner_id WHERE g.booking_id = b.id AND p.is_test IS NOT TRUE );"

  it('counts, in one statement, the test GNet bookings with a row of a sender that is not a test sender now', () => {
    expect(scanFlat).toContain(COUNT)
    expect(scanFlat).toContain('v_sender_off integer;')
  })

  it('answers the count as sender_off_count, and 0 where the catalogue checks stopped before any row', () => {
    expect(scanFlat).toContain(
      "'count', v_count, 'sender_off_count', v_sender_off, 'fingerprint', v_fingerprint,",
    )
    expect(scanFlat).toContain("'count', 0, 'sender_off_count', 0, 'fingerprint', md5(''),")
    expect(scan.match(/'sender_off_count'/g)).toHaveLength(2)
  })

  it('travels through the listing, and the delete does not read it', () => {
    expect(listFlat).toContain("SELECT public.gnet_test_purge_scan() - 'ids' - 'partner_ids';")
    const del = bodyIn(m122, 'gnet_test_purge_delete')
    expect(del).not.toBe('')
    expect(del).not.toContain('sender_off')
  })
})

describe('122 gnet_test_purge_list: the listing (D-15)', () => {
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
    expect(m122).toContain(revoke)
    expect(m122.indexOf(revoke)).toBeGreaterThan(m122.indexOf('CREATE OR REPLACE FUNCTION public.gnet_test_purge_list('))
    expect(m122).toContain('GRANT EXECUTE ON FUNCTION public.gnet_test_purge_list() TO service_role;')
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

describe('122 scan: money trace (D-14)', () => {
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

describe('122 scan: references from elsewhere (D-14, D-17)', () => {
  it('a chat lead, an unfinished erasure request and a linked booking in either direction each block', () => {
    expect(referenceBlock).toBe(`WHEN ( ${REFERENCE_CONDITIONS.join(' OR ')} )`)
  })
})

describe('122 scan: a blocked row stops the whole run, and the run is bounded', () => {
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

// -- The catalogue checks: a database whose shape the scan does not fully know is refused (D-17) -----------------------
// The lists below are the facts the scan was built on. Plan 100-05 checks DELETED_BY_PURGE against its delete body.
// The guard at the end of the parity cases reads every later migration, so these lists cannot fall behind unseen.

// Tables with a foreign key to public.bookings: production, read 2026-12-22, plus gnet_partner_events of migration 116.
const BOOKING_FK_CHILDREN = [
  'booking_change_requests', // live on production; this branch has no migration for it
  'booking_edit_audit_log',
  'booking_extra_charges',
  'booking_fee_cases',
  'booking_identity',
  'booking_location_parts',
  'booking_manage_tokens',
  'booking_notes',
  'booking_passengers',
  'booking_payment_consents',
  'booking_payment_events',
  'booking_payment_notes',
  'booking_status_log',
  'booking_stop_marks',
  'booking_stops',
  'bookings', // linked_booking_id
  'driver_assignments',
  'email_log',
  'gnet_bookings',
  'gnet_close_versions',
  'gnet_exchange_log',
  'gnet_status_pushes',
  'gnet_partner_events',
]
const ASSIGNMENT_FK_CHILDREN = ['booking_stop_marks', 'gnet_partner_events']
const GNET_BOOKINGS_FK_CHILDREN: string[] = []

// Columns named like a booking id: the 24 of production (read 2026-12-22) ...
const BOOKING_ID_COLUMNS_PRODUCTION = [
  'booking_change_requests.booking_id',
  'booking_edit_audit_log.booking_id',
  'booking_extra_charges.booking_id',
  'booking_fee_cases.booking_id',
  'booking_identity.booking_id',
  'booking_location_parts.booking_id',
  'booking_manage_tokens.booking_id',
  'booking_notes.booking_id',
  'booking_passengers.booking_id',
  'booking_payment_consents.booking_id',
  'booking_payment_events.booking_id',
  'booking_payment_notes.booking_id',
  'booking_status_log.booking_id',
  'booking_stop_marks.booking_id',
  'booking_stops.booking_id',
  'bookings.linked_booking_id',
  'chat_leads.converted_booking_id',
  'driver_assignments.booking_id',
  'email_log.booking_id',
  'erasure_requests.booking_ids',
  'gnet_bookings.booking_id',
  'gnet_close_versions.booking_id',
  'gnet_exchange_log.booking_id',
  'gnet_status_pushes.booking_id',
]
// ... plus what the migrations that are not applied yet (116, 117, 121 and 122) add.
const BOOKING_ID_COLUMNS_ADDED = ['gnet_partner_events.booking_id']

// Treatment of every allow-listed table. Blocks: the scan stops the run when a row is there.
const BLOCKS_THE_RUN = [...MONEY_TABLES, 'chat_leads', 'erasure_requests', 'bookings']
// Deleted by plan 100-05, in this order. integration_outbox has no booking id column (aggregate_id), so no check of the
// catalogue can see it: the delete has to name it. bookings is in both lists: a linked booking blocks, the purged
// booking itself is deleted.
const DELETED_BY_PURGE = [
  'gnet_exchange_log',
  'integration_outbox',
  'email_log',
  'gnet_partner_events',
  'booking_stop_marks',
  'driver_assignments',
  'gnet_close_versions',
  'gnet_status_pushes',
  'booking_passengers',
  'booking_location_parts',
  'booking_notes',
  'booking_stops',
  'booking_status_log',
  'booking_edit_audit_log',
  'booking_identity',
  'booking_manage_tokens',
  'booking_change_requests',
  'gnet_bookings',
  'bookings',
]

/** The quoted items of the literal array the scan assigns to `variable`; undefined when it declares none. */
function literalArray(variable: string): string[] | undefined {
  const found = new RegExp(`${variable} text\\[\\] := ARRAY\\[([^\\]]*)\\]`).exec(scanFlat)
  return found ? [...found[1].matchAll(/'([a-z_.]+)'/g)].map((m) => m[1]) : undefined
}

const sorted = (values: string[] | undefined) => [...(values ?? [])].sort()

describe('122 scan: allow-list parity (D-17)', () => {
  for (const [variable, expected] of [
    ['v_booking_children', BOOKING_FK_CHILDREN],
    ['v_assignment_children', ASSIGNMENT_FK_CHILDREN],
    ['v_gnet_children', GNET_BOOKINGS_FK_CHILDREN],
    ['v_booking_columns', [...BOOKING_ID_COLUMNS_PRODUCTION, ...BOOKING_ID_COLUMNS_ADDED]],
  ] as const) {
    it(`${variable} is exactly its list here, without repeats`, () => {
      const inSql = literalArray(variable)
      expect(inSql).toBeDefined()
      expect(sorted(inSql)).toEqual(sorted([...expected]))
      expect(new Set(inSql).size).toBe(inSql?.length)
    })
  }

  it('holds the 24 production pairs', () => {
    expect(new Set(BOOKING_ID_COLUMNS_PRODUCTION).size).toBe(24)
  })

  it('gives every allow-listed table a treatment: it blocks or plan 100-05 deletes it', () => {
    const allowed = new Set([
      ...(literalArray('v_booking_children') ?? []),
      ...(literalArray('v_assignment_children') ?? []),
      ...(literalArray('v_booking_columns') ?? []).map((c) => c.split('.')[0]),
    ])
    expect(allowed.size).toBe(25)
    for (const table of allowed) {
      expect(BLOCKS_THE_RUN.includes(table) || DELETED_BY_PURGE.includes(table), table).toBe(true)
    }
    expect(BLOCKS_THE_RUN.filter((t) => DELETED_BY_PURGE.includes(t))).toEqual(['bookings'])
    for (const table of BLOCKS_THE_RUN) {
      expect(`${moneyBlock} ${referenceBlock}`, table).toContain(`FROM public.${table} `)
    }
  })

  it('names each of the three columns that no cascade or delete handles in the reference block', () => {
    expect(referenceBlock).toContain('FROM public.chat_leads l WHERE l.converted_booking_id = c.id')
    expect(referenceBlock).toContain('FROM public.erasure_requests e WHERE c.id = ANY (e.booking_ids)')
    expect(referenceBlock).toContain('FROM public.bookings o WHERE o.linked_booking_id = c.id')
  })
})

// -- The guard over later migrations (WR-01) ---------------------------------------------------------------------------
// The scan refuses a database with a booking reference it does not know. These cases make the migration that creates
// such a reference fail here, on the day it is written, and not on the day the owner runs the purge.

type BookingReferences = { columns: string[]; foreignKeys: { child: string; parent: string }[] }

/** SQL without its comments; a '--' inside a quoted text stays. */
function withoutComments(sql: string): string {
  return sql.replace(/('(?:[^']|'')*')|--[^\n]*|\/\*[\s\S]*?\*\//g, (_all, quoted) => quoted ?? ' ')
}

/** The parts of `text` from `from` on, split at commas outside brackets and quotes, up to `end` outside brackets. */
function partsFrom(text: string, from: number, end: ')' | ';'): string[] {
  const parts: string[] = []
  let depth = 0
  let start = from
  for (let i = from; i < text.length; i++) {
    const c = text[i]
    if (c === "'") {
      const close = text.indexOf("'", i + 1)
      i = close < 0 ? text.length : close
    } else if (c === '(') depth++
    else if (c === ')' && depth > 0) depth--
    else if (depth === 0 && (c === ',' || c === end)) {
      parts.push(text.slice(start, i).trim())
      if (c === end) return parts
      start = i + 1
    }
  }
  parts.push(text.slice(start).trim())
  return parts
}

const TABLE_CONSTRAINT_WORDS = ['constraint', 'foreign', 'primary', 'unique', 'check', 'exclude', 'like']

/**
 * What a migration text creates that the scan has to know. It reads CREATE TABLE and ALTER TABLE ... ADD, also inside a
 * DO block or a quoted statement, and nothing else: not RENAME, not CREATE TABLE ... AS, not a name built at run time.
 */
function bookingReferencesIn(sql: string): BookingReferences {
  const text = withoutComments(sql)
  const columns = new Set<string>()
  const foreignKeys = new Map<string, { child: string; parent: string }>()

  const read = (statement: RegExp, end: ')' | ';', definition: RegExp) => {
    for (const match of text.matchAll(statement)) {
      const table = match[1].replace(/"/g, '').toLowerCase().replace(/^public\./, '')
      for (const part of partsFrom(text, match.index + match[0].length, end)) {
        const column = definition.exec(part)?.[1].toLowerCase()
        // The scan reads columns of the public schema only; a foreign key it reads from every schema.
        if (column && !TABLE_CONSTRAINT_WORDS.includes(column) && !table.includes('.')) {
          if (/(^|_)booking_ids?$/.test(column)) columns.add(`${table}.${column}`)
        }
        for (const [, parent] of part.matchAll(
          /\bREFERENCES\s+(?:"?public"?\s*\.\s*)?"?(bookings|gnet_bookings|driver_assignments)\b"?(?!\s*\.)/gi,
        )) {
          foreignKeys.set(`${table} ${parent.toLowerCase()}`, { child: table, parent: parent.toLowerCase() })
        }
      }
    }
  }

  read(/\bCREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([\w."]+)\s*\(/gi, ')', /^"?(\w+)"?\s/)
  read(
    /\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?([\w."]+)\s+/gi,
    ';',
    /^ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?"?(\w+)"?\s/i,
  )

  return { columns: [...columns], foreignKeys: [...foreignKeys.values()] }
}

describe('the detector of new booking references', () => {
  const nothing = { columns: [], foreignKeys: [] }

  it('reports a column named like a booking id, with or without a foreign key', () => {
    expect(
      bookingReferencesIn(`CREATE TABLE IF NOT EXISTS public.gps_points (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        trip_booking_id uuid NOT NULL, -- a comment, with a comma and a ) bracket
        lat numeric(9, 6)
      );`),
    ).toEqual({ columns: ['gps_points.trip_booking_id'], foreignKeys: [] })
  })

  it('reports a foreign key to bookings whatever the column is called', () => {
    expect(
      bookingReferencesIn(`CREATE TABLE public.rides (
        id uuid PRIMARY KEY,
        ride uuid REFERENCES public.bookings(id) ON DELETE CASCADE
      );`),
    ).toEqual({ columns: [], foreignKeys: [{ child: 'rides', parent: 'bookings' }] })
  })

  it('reports a column added by ALTER TABLE as both', () => {
    expect(
      bookingReferencesIn(`ALTER TABLE public.driver_positions
        ADD COLUMN IF NOT EXISTS speed integer,
        ADD COLUMN IF NOT EXISTS booking_id uuid REFERENCES public.bookings(id);`),
    ).toEqual({
      columns: ['driver_positions.booking_id'],
      foreignKeys: [{ child: 'driver_positions', parent: 'bookings' }],
    })
  })

  it('reports a reference to an assignment or a GNet row under that parent, also as a table constraint', () => {
    expect(
      bookingReferencesIn(`CREATE TABLE public.gps_tracks (
        id uuid PRIMARY KEY,
        leg uuid REFERENCES public.driver_assignments(id),
        partner_row uuid,
        CONSTRAINT gps_tracks_partner_fk FOREIGN KEY (partner_row) REFERENCES public.gnet_bookings(id)
      );
      DO $$ BEGIN
        ALTER TABLE public.gps_alerts
          ADD CONSTRAINT gps_alerts_trip_fk FOREIGN KEY (trip) REFERENCES public.bookings (id);
      END $$;`).foreignKeys,
    ).toEqual([
      { child: 'gps_tracks', parent: 'driver_assignments' },
      { child: 'gps_tracks', parent: 'gnet_bookings' },
      { child: 'gps_alerts', parent: 'bookings' },
    ])
  })

  it('reports nothing for a table without either, and nothing from a comment or a function signature', () => {
    expect(
      bookingReferencesIn(`-- CREATE TABLE public.old (booking_id uuid REFERENCES public.bookings(id));
      /* ALTER TABLE public.old ADD COLUMN booking_id uuid; */
      CREATE TABLE public.settings (
        key text PRIMARY KEY CHECK (key <> 'booking_id'),
        booking_count integer,
        driver uuid REFERENCES public.drivers(id)
      );
      ALTER TABLE public.settings ADD CONSTRAINT settings_key_check CHECK (key <> '');
      CREATE OR REPLACE FUNCTION public.f() RETURNS TABLE (booking_id uuid) LANGUAGE sql AS $$ SELECT NULL::uuid $$;`),
    ).toEqual(nothing)
  })
})

describe('122 scan: the allow-list guard reads every migration from 116 on (WR-01)', () => {
  // Booking id columns that a migration written AFTER the apply of 122 creates. Such a migration re-creates the scan
  // with a longer list; the parity cases above stay on the text of 122.
  // driver_app_actions.booking_id: migration 126 (the action record of the driver app).
  // driver_alerts.booking_id: migration 127 (the alerts to drivers).
  const BOOKING_ID_COLUMNS_AFTER_APPLY: string[] = ['driver_app_actions.booking_id', 'driver_alerts.booking_id']

  const files = readdirSync(join(process.cwd(), 'supabase', 'migrations'))
    .filter((f) => f.endsWith('.sql') && Number(f.split('_')[0]) >= 116)
    .sort()
  const found = files.map((file) => ({ file, ...bookingReferencesIn(loadMigration(file)) }))
  const columns = found.flatMap((f) => f.columns.map((column) => ({ file: f.file, column })))
  const foreignKeys = found.flatMap((f) => f.foreignKeys.map((key) => ({ file: f.file, ...key })))

  // The lists of the LAST definition of the scan, so that a migration written after the apply can extend them.
  const listed = (variable: string): string[] => {
    const text = norm(latestFunctionDefinition('gnet_test_purge_scan').text)
    const array = new RegExp(`${variable} text\\[\\] := ARRAY\\[([^\\]]*)\\]`).exec(text)
    return array ? [...array[1].matchAll(/'([a-z0-9_.]+)'/g)].map((m) => m[1]) : []
  }

  const whatToDo = (name: string, file: string) =>
    `${file} creates a booking reference the purge does not know: ${name}. Add it to the lists of gnet_test_purge_scan ` +
    'and give it a treatment (it blocks a run, or gnet_test_purge_delete removes it): in migration 122 while that is a ' +
    'file, in a new migration after the apply. Until then every purge run is refused.'

  it('reads the files, so that it cannot pass by reading nothing', () => {
    const numbers = files.map((f) => Number(f.split('_')[0]))
    expect(numbers).toEqual(expect.arrayContaining([116, 117, 120, 121, 122]))
    expect(Math.min(...numbers)).toBe(116)
  })

  it('knows every booking id column those files create', () => {
    const list = listed('v_booking_columns')
    for (const { file, column } of columns) expect(list, whatToDo(column, file)).toContain(column)
  })

  it('knows every child of bookings, of an assignment and of a GNet row those files create', () => {
    const lists: Record<string, string[]> = {
      bookings: listed('v_booking_children'),
      driver_assignments: listed('v_assignment_children'),
      gnet_bookings: listed('v_gnet_children'),
    }
    for (const { file, child, parent } of foreignKeys) {
      expect(lists[parent], whatToDo(`${child} (foreign key to ${parent})`, file)).toContain(child)
    }
    // The one table of these files that the detector must see today (116 section 3).
    expect(foreignKeys.map((k) => `${k.child} -> ${k.parent}`)).toEqual(
      expect.arrayContaining(['gnet_partner_events -> bookings', 'gnet_partner_events -> driver_assignments']),
    )
  })

  it('gives each of those tables a treatment in the last definitions: the scan or the delete reads it', () => {
    // Being listed is not enough: a listed table that nothing blocks on or removes would be left behind or cascaded.
    const bodies = norm(
      `${latestFunctionDefinition('gnet_test_purge_scan').text} ${latestFunctionDefinition('gnet_test_purge_delete').text}`,
    )
    for (const { file, child } of foreignKeys) {
      expect(bodies, whatToDo(child, file)).toContain(`FROM public.${child} `)
    }
    for (const { file, column } of columns) {
      expect(bodies, whatToDo(column, file)).toContain(`FROM public.${column.split('.')[0]} `)
    }
  })

  it('finds exactly the columns added on top of the production list, so a removed one is noticed too', () => {
    expect([...new Set(columns.map((c) => c.column))].sort()).toEqual(
      sorted([...BOOKING_ID_COLUMNS_ADDED, ...BOOKING_ID_COLUMNS_AFTER_APPLY]),
    )
  })
})

describe('122 scan: the three catalogue checks fail closed (D-17)', () => {
  const refusal = (reason: string) =>
    `IF v_detail IS NOT NULL THEN RETURN v_refused || jsonb_build_object('reason', '${reason}', 'detail', v_detail); END IF;`

  it('refuses with the shape of the answer and nothing removable', () => {
    expect(scanFlat).toContain(
      "v_refused := jsonb_build_object( 'status', 'blocked', 'removable', '[]'::jsonb, 'kept_as_evidence', '[]'::jsonb, 'blocked', '[]'::jsonb, 'count', 0, 'sender_off_count', 0, 'fingerprint', md5(''), 'ids', '[]'::jsonb, 'partner_ids', '[]'::jsonb );",
    )
  })

  it('a: a foreign key to the three parents from a table outside the list of that parent is unknown_dependent', () => {
    expect(scanFlat).toContain(
      "FROM pg_catalog.pg_constraint f JOIN pg_catalog.pg_class child ON child.oid = f.conrelid JOIN pg_catalog.pg_namespace n ON n.oid = child.relnamespace WHERE f.contype = 'f' AND (",
    )
    for (const [parent, variable] of [
      ['bookings', 'v_booking_children'],
      ['driver_assignments', 'v_assignment_children'],
      ['gnet_bookings', 'v_gnet_children'],
    ]) {
      expect(scanFlat, parent).toContain(
        `(f.confrelid = 'public.${parent}'::regclass AND NOT (n.nspname = 'public' AND child.relname::text = ANY (${variable})))`,
      )
    }
    expect(scanFlat).toContain(refusal('unknown_dependent'))
  })

  it('a: the detail is the table name, with its schema when it is not public', () => {
    expect(scanFlat).toContain(
      "SELECT CASE WHEN n.nspname = 'public' THEN child.relname::text ELSE n.nspname::text || '.' || child.relname::text END INTO v_detail",
    )
  })

  it('b: a column named like a booking id outside the list is unknown_booking_column', () => {
    expect(scanFlat).toContain(
      "SELECT c.relname::text || '.' || a.attname::text INTO v_detail FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid = a.attrelid JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped AND a.attname::text ~ '(^|_)booking_ids?$' AND NOT ((c.relname::text || '.' || a.attname::text) = ANY (v_booking_columns))",
    )
    expect(scanFlat).toContain(refusal('unknown_booking_column'))
  })

  it('b: the name pattern is booking_id, booking_ids or anything ending in them', () => {
    const pattern = /a\.attname::text ~ '([^']+)'/.exec(scanFlat)?.[1]
    expect(pattern).toBeDefined()
    const re = new RegExp(pattern as string)
    for (const name of ['booking_id', 'booking_ids', 'linked_booking_id', 'x_booking_ids']) {
      expect(re.test(name), name).toBe(true)
    }
    for (const name of ['rebooking_id', 'booking_count', 'booking_references', 'booking_identity']) {
      expect(re.test(name), name).toBe(false)
    }
  })

  it('c: a trigger that is not internal and fires on DELETE on one of the three tables is unknown_delete_trigger', () => {
    expect(scanFlat).toContain(
      "SELECT t.tgname::text INTO v_detail FROM pg_catalog.pg_trigger t WHERE NOT t.tgisinternal AND (t.tgtype::integer & 8) <> 0 AND (t.tgrelid = 'public.bookings'::regclass OR t.tgrelid = 'public.gnet_bookings'::regclass OR t.tgrelid = 'public.driver_assignments'::regclass)",
    )
    expect(scanFlat).toContain(refusal('unknown_delete_trigger'))
  })

  it('runs all three, in order, before the first read of any row', () => {
    const at = [
      'pg_catalog.pg_constraint',
      "'unknown_dependent'",
      'pg_catalog.pg_attribute',
      "'unknown_booking_column'",
      'pg_catalog.pg_trigger',
      "'unknown_delete_trigger'",
      'INTO v_sender_off',
      'WITH candidate AS (',
    ].map((marker) => scanFlat.indexOf(marker))
    expect(at.every((position) => position >= 0)).toBe(true)
    expect(at).toEqual([...at].sort((a, b) => a - b))
    // Up to the last refusal no public table is read.
    expect(scanFlat.slice(0, at[5])).not.toMatch(/(FROM|JOIN) public\./)
  })

  it('raises nothing: an answer carries catalogue names, references and reasons only', () => {
    expect(scan).not.toBe('')
    expect(scan).not.toContain('RAISE')
  })
})

// -- The delete (plan 100-05): tied to the listing, limited to the scanned ids ------------------------------------------

const del = bodyIn(m122, 'gnet_test_purge_delete')
const delFlat = norm(del)

/** Every marker is in the text, and they appear in this order. */
function expectInOrder(text: string, markers: string[]) {
  const at = markers.map((marker) => text.indexOf(marker))
  for (const [i, marker] of markers.entries()) expect(at[i], marker).toBeGreaterThanOrEqual(0)
  expect(at).toEqual([...at].sort((a, b) => a - b))
}

const ADVISORY = "PERFORM pg_advisory_xact_lock(hashtextextended('gnet:test-purge', 0));"
const PARTNER_LOCK =
  'PERFORM p.id FROM public.gnet_partners p WHERE p.is_test = true AND p.evidence_hold = false ORDER BY p.id FOR UPDATE;'
const GNET_LOCK =
  'PERFORM g.id FROM public.gnet_bookings g JOIN public.gnet_partners p ON p.id = g.partner_id WHERE p.is_test = true AND p.evidence_hold = false ORDER BY g.booking_id FOR UPDATE OF g;'
const BOOKING_LOCK =
  'PERFORM b.id FROM public.bookings b WHERE b.is_test = true AND b.id IN (SELECT g.booking_id FROM public.gnet_bookings g JOIN public.gnet_partners p ON p.id = g.partner_id WHERE p.is_test = true AND p.evidence_hold = false) ORDER BY b.id FOR UPDATE;'
const SCAN_CALL = 'v_scan := public.gnet_test_purge_scan();'

const INVALID =
  "IF p_expected_count IS NULL OR p_fingerprint IS NULL OR p_actor IS NULL OR btrim(p_actor) = '' OR char_length(p_actor) > 200 THEN RETURN jsonb_build_object('status', 'invalid'); END IF;"
const BLOCKED =
  "IF v_scan ->> 'status' IS DISTINCT FROM 'ok' THEN RETURN jsonb_build_object('status', 'blocked', 'reason', v_scan ->> 'reason', 'detail', v_scan ->> 'detail'); END IF;"
const NOTHING = "IF v_count = 0 THEN RETURN jsonb_build_object('status', 'nothing'); END IF;"
const MISMATCH =
  "IF v_count IS DISTINCT FROM p_expected_count OR (v_scan ->> 'fingerprint') IS DISTINCT FROM p_fingerprint THEN RETURN jsonb_build_object('status', 'mismatch', 'count', v_count); END IF;"

const byBooking = (table: string, alias: string) =>
  `DELETE FROM public.${table} ${alias} WHERE ${alias}.booking_id = ANY (v_ids);`

// Every DELETE statement of the function, word for word and in order. A statement that is wider than the scanned ids, a
// new one or a moved one fails here.
const DELETE_STATEMENTS = [
  'DELETE FROM public.gnet_exchange_log x WHERE x.booking_id = ANY (v_ids) OR (x.booking_id IS NULL AND x.transaction_id = ANY (v_tx));',
  "DELETE FROM public.integration_outbox o WHERE o.aggregate_type = 'booking' AND o.aggregate_id = ANY (v_ids);",
  byBooking('email_log', 'l'),
  byBooking('gnet_partner_events', 'pe'),
  byBooking('booking_stop_marks', 'm'),
  byBooking('driver_assignments', 'd'),
  byBooking('gnet_close_versions', 'cv'),
  byBooking('gnet_status_pushes', 'sp'),
  byBooking('booking_passengers', 'bp'),
  byBooking('booking_location_parts', 'lp'),
  byBooking('booking_notes', 'bn'),
  byBooking('booking_stops', 'bs'),
  byBooking('booking_status_log', 'sl'),
  byBooking('booking_edit_audit_log', 'a'),
  byBooking('booking_identity', 'bi'),
  byBooking('booking_manage_tokens', 'mt'),
  "DELETE FROM public.booking_change_requests r WHERE r.booking_id = ANY ($1)' USING v_ids;",
  byBooking('gnet_bookings', 'g'),
  'DELETE FROM public.bookings b WHERE b.id = ANY (v_ids);',
]

const deletes = delFlat.match(/DELETE FROM [^;]*;/g) ?? []
const firstDelete = () => delFlat.indexOf('DELETE FROM ')

describe('122 gnet_test_purge_delete: locked, re-scanned and tied to the listing (D-14)', () => {
  it('is the base of the latest definition: plpgsql, SECURITY DEFINER, empty search_path, three arguments', () => {
    expect(del).not.toBe('')
    // Re-created by migrations 126 and 127, like the scan.
    expect(latestFunctionDefinition('gnet_test_purge_delete').file).toBe('127_driver_alerts.sql')
    expect(delFlat).toContain(
      "CREATE OR REPLACE FUNCTION public.gnet_test_purge_delete( p_expected_count integer, p_fingerprint text, p_actor text ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''",
    )
  })

  it('answers invalid for a NULL argument or a blank or over-long actor, before any lock', () => {
    expectInOrder(delFlat, [INVALID, ADVISORY])
    expect(delFlat.slice(0, delFlat.indexOf(INVALID))).not.toContain('public.gnet_partners')
  })

  it('locks in order: one fixed key, released test senders, their GNet rows, their test bookings by id; then scans', () => {
    expectInOrder(delFlat, [ADVISORY, PARTNER_LOCK, GNET_LOCK, BOOKING_LOCK, SCAN_CALL])
  })

  it('reads the scan once, and the count, the ids and the partner ids from that one answer', () => {
    expect(delFlat.match(/gnet_test_purge_scan\(\)/g)).toHaveLength(1)
    expect(delFlat).toContain("v_count := (v_scan ->> 'count')::integer;")
    expect(delFlat).toContain("v_ids := ARRAY(SELECT x.id::uuid FROM jsonb_array_elements_text(v_scan -> 'ids') AS x(id));")
    expect(delFlat).toContain(
      "v_partner_ids := ARRAY(SELECT x.id::uuid FROM jsonb_array_elements_text(v_scan -> 'partner_ids') AS x(id));",
    )
    expect(delFlat).toContain(
      "v_refs := ARRAY(SELECT e.entry ->> 'reference' FROM jsonb_array_elements(v_scan -> 'removable') AS e(entry));",
    )
  })

  it('removes nothing unless the scan is ok, has something, and matches the count and the fingerprint passed in', () => {
    expectInOrder(delFlat, [SCAN_CALL, BLOCKED, NOTHING, MISMATCH, 'DELETE FROM '])
    const before = delFlat.slice(0, firstDelete())
    expect(before).not.toMatch(/\b(INSERT INTO|DELETE FROM|TRUNCATE)\b|UPDATE public\.|gcal_sync_post/)
  })
})

describe('122 gnet_test_purge_delete: one ordered delete, only the scanned ids (D-17, D-23)', () => {
  it('holds exactly these DELETE statements, in this order', () => {
    expect(deletes).toEqual(DELETE_STATEMENTS)
  })

  it('restricts every one of them by the scanned ids', () => {
    expect(deletes.length).toBe(19)
    for (const statement of deletes) {
      expect(statement, statement).toMatch(/= ANY \((v_ids|v_tx)\)|= ANY \(\$1\)' USING v_ids;$/)
    }
  })

  it('deletes exactly the tables of DELETED_BY_PURGE, in that order', () => {
    expect(deletes.map((statement) => /^DELETE FROM public\.(\w+) /.exec(statement)?.[1])).toEqual(DELETED_BY_PURGE)
  })

  it('writes nothing else than those deletes and the run record', () => {
    expect(del).not.toBe('')
    expect(delFlat).not.toMatch(/UPDATE public\.|TRUNCATE/)
    expect(delFlat.match(/INSERT INTO [\w.]+/g)).toEqual(['INSERT INTO public.gnet_test_purge_runs'])
  })

  it('reads the transaction ids of the bookings before any delete', () => {
    expectInOrder(delFlat, [
      'v_tx := ARRAY(SELECT g.transaction_id FROM public.gnet_bookings g WHERE g.booking_id = ANY (v_ids));',
      'DELETE FROM public.gnet_exchange_log ',
      'DELETE FROM public.gnet_bookings ',
    ])
  })

  it('reaches booking_change_requests only where the table exists', () => {
    expect(delFlat).toContain(
      "IF to_regclass('public.booking_change_requests') IS NOT NULL THEN EXECUTE 'DELETE FROM public.booking_change_requests r WHERE r.booking_id = ANY ($1)' USING v_ids; END IF;",
    )
    expect(delFlat.match(/booking_change_requests/g)).toHaveLength(2)
  })

  it('never deletes from a money table, an identity, a chat lead or a partner (A-05)', () => {
    expect(del).not.toBe('')
    for (const table of [...MONEY_TABLES, 'contact_identities', 'chat_leads', 'gnet_partners']) {
      expect(delFlat, table).not.toContain(`DELETE FROM public.${table} `)
    }
  })
})

describe('122 gnet_test_purge_delete: drift, run record, calendar and grants (D-17)', () => {
  it('raises purge_count_drift right after the bookings delete when the number differs, and catches nothing', () => {
    expect(delFlat).toContain(
      "DELETE FROM public.bookings b WHERE b.id = ANY (v_ids); GET DIAGNOSTICS v_deleted = ROW_COUNT; IF v_deleted IS DISTINCT FROM v_count THEN RAISE EXCEPTION 'purge_count_drift'; END IF;",
    )
    expect(delFlat.match(/RAISE /g)).toHaveLength(1)
    expect(delFlat).not.toContain('EXCEPTION WHEN')
  })

  it('writes one run record, queues one calendar call per removed booking and answers purged', () => {
    expectInOrder(delFlat, [
      "RAISE EXCEPTION 'purge_count_drift';",
      "INSERT INTO public.gnet_test_purge_runs (actor, partner_ids, booking_count, booking_references, fingerprint) VALUES (p_actor, v_partner_ids, v_count, v_refs, v_scan ->> 'fingerprint') RETURNING id INTO v_run_id;",
      'FOREACH v_id IN ARRAY v_ids LOOP PERFORM public.gcal_sync_post(v_id); END LOOP;',
      "RETURN jsonb_build_object('status', 'purged', 'count', v_count, 'run_id', v_run_id);",
    ])
  })

  it('is callable by the service role only', () => {
    const revoke =
      'REVOKE EXECUTE ON FUNCTION public.gnet_test_purge_delete(integer, text, text) FROM PUBLIC, anon, authenticated;'
    expect(m122).toContain(revoke)
    expect(m122.indexOf(revoke)).toBeGreaterThan(
      m122.indexOf('CREATE OR REPLACE FUNCTION public.gnet_test_purge_delete('),
    )
    expect(m122).toContain(
      'GRANT EXECUTE ON FUNCTION public.gnet_test_purge_delete(integer, text, text) TO service_role;',
    )
  })
})
