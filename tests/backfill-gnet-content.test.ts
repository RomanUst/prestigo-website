// @vitest-environment node
// Phase 96 plan 96-09: the D-11 statement generator (scripts/backfill-gnet-content.ts).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  BACKFILL_SELECT_SQL,
  CLOSED_STATUS_SQL,
  planBackfill,
  sqlLiteral,
} from '../scripts/backfill-gnet-content'
import { buildReservationContent } from '@/lib/gnet-reservation-content'
import { GnetPayloadSchema } from '@/lib/gnet-farmin-schema'
import { isClosedBookingStatus } from '@/lib/gnet-intake'
import { reservationPayload } from './helpers/gnet-reservation-payload'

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
