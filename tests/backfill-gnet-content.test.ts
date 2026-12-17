// @vitest-environment node
// Phase 96 plan 96-09: the D-11 statement generator (scripts/backfill-gnet-content.ts).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BACKFILL_SELECT_SQL,
  CLOSED_STATUS_SQL,
  POST_DEPLOY_SELECT_SQL,
  clearLegacyForRows,
  clearLegacyStatement,
  main,
  planBackfill,
  sqlLiteral,
} from '../scripts/backfill-gnet-content'
import { buildReservationContent } from '@/lib/gnet-reservation-content'
import { GnetPayloadSchema } from '@/lib/gnet-farmin-schema'
import { isClosedBookingStatus } from '@/lib/gnet-intake'
import { payloadWith, reservationPayload } from './helpers/gnet-reservation-payload'

const ID = '3f1c2b4a-5d6e-4f70-8a91-b2c3d4e5f607'

function row(overrides: Record<string, unknown> = {}) {
  return { booking_id: ID, status: 'pending', raw_payload: reservationPayload(), ...overrides }
}

/** The jsonb literal of a statement, decoded back into an object (doubled quotes undone). */
function decodeLiteral(statement: string): unknown {
  const head = `SELECT public.gnet_write_content('${ID}'::uuid, '`
  expect(statement.startsWith(head)).toBe(true)
  const end = statement.indexOf(`'::jsonb)`)
  expect(end).toBeGreaterThan(head.length - 1)
  return JSON.parse(statement.slice(head.length, end).replace(/''/g, "'"))
}

describe('planBackfill: one exported row becomes one guarded statement (D-11)', () => {
  it('plans a pending booking with the gnet, open-status and no-content guards', () => {
    const plan = planBackfill([row()])
    expect(plan.skipped).toEqual([])
    expect(plan.touched).toEqual([ID])
    expect(plan.statements).toHaveLength(1)
    const [statement] = plan.statements
    expect(statement.startsWith(`SELECT public.gnet_write_content('${ID}'::uuid, '`)).toBe(true)
    expect(statement.endsWith(';')).toBe(true)
    expect(statement).toContain(`b.booking_source = 'gnet'`)
    expect(statement).toContain(`b.status NOT IN (${CLOSED_STATUS_SQL})`)
    expect(statement).toContain('NOT EXISTS (SELECT 1 FROM public.booking_passengers')
    expect(statement).toContain('NOT EXISTS (SELECT 1 FROM public.booking_notes')
  })

  it('the literal decodes to exactly what the production mapper builds', () => {
    const [statement] = planBackfill([row()]).statements
    const expected = buildReservationContent(GnetPayloadSchema.parse(reservationPayload()))
    expect(decodeLiteral(statement)).toEqual(expected)
  })

  it('planning the same input twice gives identical output', () => {
    expect(planBackfill([row()])).toEqual(planBackfill([row()]))
  })

  it('the closed-status list in the SQL matches isClosedBookingStatus', () => {
    const listed = CLOSED_STATUS_SQL.split(',').map((item) => item.trim().replace(/'/g, ''))
    for (const status of listed) expect(isClosedBookingStatus(status)).toBe(true)
    expect(listed).toHaveLength(3)
    for (const status of ['pending', 'confirmed', 'accepted']) expect(isClosedBookingStatus(status)).toBe(false)
  })

  it('BACKFILL_SELECT_SQL selects open gnet bookings without content rows', () => {
    expect(BACKFILL_SELECT_SQL).toContain('b.id AS booking_id, b.status, g.raw_payload')
    expect(BACKFILL_SELECT_SQL).toContain(`booking_source = 'gnet'`)
    expect(BACKFILL_SELECT_SQL).toContain(`NOT IN (${CLOSED_STATUS_SQL})`)
    expect(BACKFILL_SELECT_SQL).toContain('NOT EXISTS (SELECT 1 FROM public.booking_passengers')
    expect(BACKFILL_SELECT_SQL).toContain('NOT EXISTS (SELECT 1 FROM public.booking_notes')
    expect(BACKFILL_SELECT_SQL).toContain('ORDER BY b.pickup_date, b.pickup_time')
  })

  it('the script never touches a database client or an environment file', () => {
    const source = readFileSync('scripts/backfill-gnet-content.ts', 'utf8')
    expect(source).not.toMatch(/from ['"](@|\.\.)\/lib\/supabase['"]/)
    expect(source).not.toMatch(/process\.env/)
    expect(source).not.toMatch(/\.env/)
  })
})

describe('sqlLiteral', () => {
  it('wraps in single quotes and doubles every quote', () => {
    expect(sqlLiteral(`it's`)).toBe(`'it''s'`)
    expect(sqlLiteral(`''`)).toBe(`''''''`)
  })

  it('refuses NUL', () => {
    expect(() => sqlLiteral('a\u0000b')).toThrow()
  })
})

const ID2 = '9a8b7c6d-1e2f-4a3b-9c4d-5e6f7a8b9c0d'

describe('hostile partner text cannot end the literal (T-96-27)', () => {
  const hostile = payloadWith((p) => {
    p.passengers[0].firstName = `O'Brien'); DROP TABLE bookings; --`
    p.specialInstructions = 'cost $$ and $tag$ \\ backslash\nnew line -- /* comment */ ; \' end'
  })

  it('no single quote remains between the delimiters once the doubled pairs are removed', () => {
    const [statement] = planBackfill([row({ raw_payload: hostile })]).statements
    const head = `SELECT public.gnet_write_content('${ID}'::uuid, '`
    const end = statement.indexOf(`'::jsonb)`)
    const literal = statement.slice(head.length, end)
    expect(literal.replace(/''/g, '')).not.toContain(`'`)
    // the statement still has exactly one jsonb cast: nothing escaped the literal
    expect(statement.split(`'::jsonb)`)).toHaveLength(2)
    expect(statement).not.toContain('\n')
  })

  it('the decoded JSON equals the mapper output', () => {
    const [statement] = planBackfill([row({ raw_payload: hostile })]).statements
    const expected = buildReservationContent(GnetPayloadSchema.parse(hostile))
    expect(decodeLiteral(statement)).toEqual(expected)
    const decoded = decodeLiteral(statement) as { passengers: Array<{ first_name: string }> }
    expect(decoded.passengers[0].first_name).toBe(`O'Brien'); DROP TABLE bookings; --`)
  })

  it('a hostile id never reaches SQL', () => {
    const plan = planBackfill([row({ booking_id: `${ID}'; DROP TABLE bookings; --` })])
    expect(plan.statements).toEqual([])
    expect(plan.skipped).toEqual([{ id: null, reason: 'bad_id' }])
  })
})

describe('skipped rows (nothing is guessed)', () => {
  it('skips a bad id, a closed status and invalid payloads with a reason, and plans no statement', () => {
    const noTransaction = reservationPayload() as unknown as Record<string, unknown>
    delete noTransaction.transactionId
    const plan = planBackfill([
      row({ booking_id: 'not-a-uuid' }),
      row({ booking_id: ID2, status: 'completed' }),
      row({ raw_payload: null }),
      row({ raw_payload: 'a string' }),
      row({ raw_payload: noTransaction }),
      null,
      'junk',
    ])
    expect(plan.statements).toEqual([])
    expect(plan.touched).toEqual([])
    expect(plan.skipped).toEqual([
      { id: null, reason: 'bad_id' },
      { id: ID2, reason: 'closed' },
      { id: ID, reason: 'payload_invalid' },
      { id: ID, reason: 'payload_invalid' },
      { id: ID, reason: 'payload_invalid' },
      { id: null, reason: 'bad_id' },
      { id: null, reason: 'bad_id' },
    ])
  })

  it('never throws on rows of the wrong shape', () => {
    expect(() => planBackfill([undefined, 5, [], {}] as unknown[])).not.toThrow()
    expect(() => planBackfill(null as unknown as unknown[])).not.toThrow()
  })

  it('one bad row does not stop the good ones; touched lists each planned id once', () => {
    const plan = planBackfill([row({ booking_id: 'x' }), row(), row({ booking_id: ID2 }), row()])
    expect(plan.touched).toEqual([ID, ID2])
    expect(plan.skipped).toEqual([{ id: null, reason: 'bad_id' }])
  })
})

describe('clearLegacyStatement and clearLegacyForRows', () => {
  it('builds one UPDATE limited to the ids, gnet, open statuses and existing content rows', () => {
    const sql = clearLegacyStatement([ID, ID2]) as string
    expect(sql.startsWith('UPDATE public.bookings SET special_requests = NULL')).toBe(true)
    expect(sql).toContain(`'${ID}'::uuid, '${ID2}'::uuid`)
    expect(sql).toContain(`booking_source = 'gnet'`)
    expect(sql).toContain(`status NOT IN (${CLOSED_STATUS_SQL})`)
    expect(sql).toContain('public.booking_passengers')
    expect(sql).toContain('public.booking_notes')
    expect(sql).toContain('public.booking_location_parts')
    expect(sql.match(/UPDATE/g)).toHaveLength(1)
  })

  it('returns null for an empty list and throws on an invalid id', () => {
    expect(clearLegacyStatement([])).toBeNull()
    expect(() => clearLegacyStatement([ID, `${ID2}'; --`])).toThrow('invalid booking id')
  })

  it('names only the planned rows; a skipped booking is never cleared', () => {
    const sql = clearLegacyForRows([row(), row({ booking_id: ID2, raw_payload: null })]) as string
    expect(sql).toContain(ID)
    expect(sql).not.toContain(ID2)
  })

  it('returns null when every row was skipped', () => {
    expect(clearLegacyForRows([row({ raw_payload: null }), row({ booking_id: 'bad' })])).toBeNull()
  })
})

describe('refresh mode (post-deploy, T-96-52)', () => {
  it('has the same head and literal as the default mode', () => {
    const [normal] = planBackfill([row()]).statements
    const [refresh] = planBackfill([row()], { mode: 'refresh' }).statements
    const cut = (statement: string) => statement.slice(0, statement.indexOf(`'::jsonb)`))
    expect(cut(refresh)).toBe(cut(normal))
    expect(refresh).not.toBe(normal)
    expect(decodeLiteral(refresh)).toEqual(decodeLiteral(normal))
  })

  it('admits a booking that still carries the old text OR has no content rows', () => {
    const [refresh] = planBackfill([row()], { mode: 'refresh' }).statements
    expect(refresh).toContain('b.special_requests IS NOT NULL OR (NOT EXISTS (SELECT 1 FROM public.booking_passengers')
    expect(refresh).toContain('NOT EXISTS (SELECT 1 FROM public.booking_notes')
    expect(refresh).toContain(`b.booking_source = 'gnet'`)
    expect(refresh).toContain(`b.status NOT IN (${CLOSED_STATUS_SQL})`)
  })

  it('the default-mode guard does not mention special_requests', () => {
    const [normal] = planBackfill([row()]).statements
    expect(normal).not.toContain('special_requests')
  })

  it('applies the same skips and is repeatable', () => {
    const rows = [row({ booking_id: 'nope' }), row({ booking_id: ID2, status: 'no_show' }), row({ raw_payload: null }), row()]
    const first = planBackfill(rows, { mode: 'refresh' })
    expect(first.skipped.map((s) => s.reason)).toEqual(['bad_id', 'closed', 'payload_invalid'])
    expect(first.statements).toHaveLength(1)
    expect(planBackfill(rows, { mode: 'refresh' })).toEqual(first)
  })
})

describe('POST_DEPLOY_SELECT_SQL', () => {
  it('selects open gnet bookings with old text or without content rows, same columns and order', () => {
    expect(POST_DEPLOY_SELECT_SQL).toContain('b.id AS booking_id, b.status, g.raw_payload')
    expect(POST_DEPLOY_SELECT_SQL).toContain(`booking_source = 'gnet'`)
    expect(POST_DEPLOY_SELECT_SQL).toContain(`NOT IN (${CLOSED_STATUS_SQL})`)
    expect(POST_DEPLOY_SELECT_SQL).toContain('special_requests IS NOT NULL')
    expect(POST_DEPLOY_SELECT_SQL).toContain('NOT EXISTS (SELECT 1 FROM public.booking_passengers')
    expect(POST_DEPLOY_SELECT_SQL).toContain('NOT EXISTS (SELECT 1 FROM public.booking_notes')
    expect(POST_DEPLOY_SELECT_SQL).toContain('ORDER BY b.pickup_date, b.pickup_time')
    expect(BACKFILL_SELECT_SQL).not.toContain('special_requests')
  })
})

describe('statement shape', () => {
  it('guards are balanced and each statement is a single SELECT ending in one semicolon', () => {
    for (const mode of ['backfill', 'refresh'] as const) {
      const [statement] = planBackfill([row()], { mode }).statements
      const guard = statement.slice(statement.indexOf(`'::jsonb)`) + `'::jsonb)`.length)
      expect(guard.split('(').length).toBe(guard.split(')').length)
      expect(guard.trim().startsWith('WHERE EXISTS (')).toBe(true)
      expect(guard.endsWith(';')).toBe(true)
      expect(guard.match(/;/g)).toHaveLength(1)
    }
  })
})

describe('CLI flags', () => {
  afterEach(() => vi.restoreAllMocks())

  function run(args: string[]) {
    let out = ''
    let err = ''
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => ((out += String(chunk)), true))
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => ((err += String(chunk)), true))
    const code = main(args)
    return { code, out, err }
  }

  function withFile(rows: unknown, check: (file: string) => void) {
    const dir = mkdtempSync(join(tmpdir(), 'backfill-test-'))
    const file = join(dir, 'rows.json')
    writeFileSync(file, JSON.stringify(rows))
    try {
      check(file)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  it('--print-select and --print-post-deploy-select print the two SELECTs', () => {
    expect(run(['--print-select']).out).toContain(BACKFILL_SELECT_SQL)
    expect(run(['--print-post-deploy-select']).out).toContain(POST_DEPLOY_SELECT_SQL)
  })

  it('the default is a dry run: summary with ids and reasons on stderr, no SQL', () => {
    withFile([row(), row({ booking_id: 'x' })], (file) => {
      const { code, out, err } = run(['--input', file])
      expect(code).toBe(0)
      expect(out).toBe('')
      expect(err).toContain('statements=1 skipped=1')
      expect(err).toContain('reason=bad_id')
      expect(err).toContain(ID)
      expect(err).not.toContain('Novak')
      expect(err).not.toContain('+420')
    })
  })

  it('--emit-sql prints the statements; --refresh changes the guard', () => {
    withFile({ rows: [row()] }, (file) => {
      const normal = run(['--input', file, '--emit-sql']).out
      const refresh = run(['--input', file, '--refresh', '--emit-sql']).out
      expect(normal).toContain('SELECT public.gnet_write_content(')
      expect(normal).not.toContain('special_requests')
      expect(refresh).toContain('special_requests IS NOT NULL')
    })
  })

  it('--clear-legacy prints the UPDATE for the planned ids, or says nothing to clear', () => {
    withFile([row(), row({ booking_id: ID2, raw_payload: null })], (file) => {
      const { out } = run(['--clear-legacy', '--input', file])
      expect(out).toContain('UPDATE public.bookings SET special_requests = NULL')
      expect(out).toContain(ID)
      expect(out).not.toContain(ID2)
    })
    withFile([row({ raw_payload: null })], (file) => {
      const { out, err } = run(['--clear-legacy', '--input', file])
      expect(out).toBe('')
      expect(err).toContain('nothing to clear')
    })
  })

  it('without --input it prints usage and exits 2', () => {
    const { code, err } = run([])
    expect(code).toBe(2)
    expect(err).toContain('usage')
  })
})
