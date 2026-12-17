// @vitest-environment node
// Phase 96 (plan 96-07): the contract between the TypeScript mapper, the display helpers and the SQL writer of
// migration 109. The mapper (lib/gnet-reservation-content.ts) emits a content object, gnet_write_content reads it,
// lib/reservation-display.ts shows it. Any one of the three drifting from the others fails here, not in production.

import { describe, it, expect } from 'vitest'
import { readdirSync } from 'node:fs'
import { latestCheckValues, latestFunctionBody, loadMigration } from './helpers/latest-migration'
import { reservationPayload } from './helpers/gnet-reservation-payload'
import { buildReservationContent, CONTENT_LIMITS, NOTE_SCOPES } from '@/lib/gnet-reservation-content'
import { DISPLAY_NOTE_SCOPES, NOTE_DISPLAY_ORDER } from '@/lib/reservation-display'

const writer = latestFunctionBody('gnet_write_content')

function migrationNamed(prefix: string): string {
  const file = readdirSync(`${process.cwd()}/supabase/migrations`).find((f) => f.startsWith(prefix) && f.endsWith('.sql'))
  if (!file) throw new Error(`no migration starts with ${prefix}`)
  return loadMigration(file)
}

describe('note scopes (NOTE-01)', () => {
  it('NOTE_SCOPES equals the live booking_notes_scope_check list', () => {
    expect([...NOTE_SCOPES].sort()).toEqual([...latestCheckValues('booking_notes_scope_check', 'scope')].sort())
  })

  it('the display scopes of lib/reservation-display.ts equal NOTE_SCOPES', () => {
    expect([...DISPLAY_NOTE_SCOPES].sort()).toEqual([...NOTE_SCOPES].sort())
  })

  it('every scope the display order names is a real scope', () => {
    for (const scope of NOTE_DISPLAY_ORDER) expect(NOTE_SCOPES as ReadonlyArray<string>).toContain(scope)
  })
})

describe('text limits: mapper clamp = SQL clamp = column CHECK', () => {
  // [CONTENT_LIMITS key, content key read by gnet_write_content]
  const clamped: Array<[keyof typeof CONTENT_LIMITS, string[]]> = [
    ['name', ['first_name', 'middle_name', 'last_name']],
    ['email', ['email']],
    ['phone', ['phone']],
    ['line', ['line', 'address']],
    ['city', ['city']],
    ['state', ['state']],
    ['postcode', ['postcode']],
    ['country', ['country']],
    ['airlineCode', ['airline_code']],
    ['flightNumber', ['flight_number']],
    ['landmark', ['landmark']],
    ['noteBody', ['body']],
    ['context', ['context']],
  ]

  it.each(clamped)('CONTENT_LIMITS.%s is clamped with left(..., N) in gnet_write_content', (limit, keys) => {
    const n = CONTENT_LIMITS[limit]
    for (const key of keys) {
      expect(writer, `${key} should be clamped to ${n}`).toMatch(
        new RegExp(`left\\(btrim\\(t\\.e->>'${key}'\\),\\s*${n}\\)`),
      )
    }
  })

  it('the counted limits (passengers 50, stops 20, booked minutes 10080) appear in the writer', () => {
    expect(writer).toMatch(new RegExp(`t\\.ord <= ${CONTENT_LIMITS.passengers}\\b`))
    expect(writer).toMatch(new RegExp(`t\\.ord <= ${CONTENT_LIMITS.stops}\\b`))
    expect(writer).toMatch(new RegExp(`BETWEEN 1 AND ${CONTENT_LIMITS.bookedMinutesMax}\\b`))
  })

  it('the column CHECKs of migration 106 allow every CONTENT_LIMITS text length', () => {
    const sql106 = migrationNamed('106_')
    const columns: Array<[string, keyof typeof CONTENT_LIMITS]> = [
      ['first_name', 'name'],
      ['middle_name', 'name'],
      ['last_name', 'name'],
      ['email', 'email'],
      ['phone', 'phone'],
      ['line', 'line'],
      ['city', 'city'],
      ['state', 'state'],
      ['postcode', 'postcode'],
      ['country', 'country'],
      ['airline_code', 'airlineCode'],
      ['flight_number', 'flightNumber'],
      ['landmark', 'landmark'],
    ]
    for (const [column, limit] of columns) {
      const m = sql106.match(new RegExp(`char_length\\(${column}\\)\\s*<=\\s*(\\d+)`))
      expect(m, `migration 106 limits ${column}`).not.toBeNull()
      expect(CONTENT_LIMITS[limit]).toBeLessThanOrEqual(Number(m![1]))
    }
    const body = sql106.match(/char_length\(body\) BETWEEN 1 AND (\d+)/)
    expect(body).not.toBeNull()
    expect(CONTENT_LIMITS.noteBody).toBeLessThanOrEqual(Number(body![1]))
  })

  it('the context column limit of migration 109 matches CONTENT_LIMITS.context', () => {
    const sql109 = migrationNamed('109_')
    const m = sql109.match(/char_length\(context\)\s*<=\s*(\d+)/)
    expect(m).not.toBeNull()
    expect(CONTENT_LIMITS.context).toBeLessThanOrEqual(Number(m![1]))
  })
})

describe('content keys: every key the mapper emits is read by gnet_write_content', () => {
  const content = buildReservationContent(reservationPayload())

  const keysOf = (items: Array<Record<string, unknown>>): string[] => [...new Set(items.flatMap((i) => Object.keys(i)))]

  const reads = (key: string) => new RegExp(`->>?'${key}'`).test(writer)

  it('the fixture exercises every kind of content', () => {
    expect(content.passengers.length).toBeGreaterThan(0)
    expect(content.parts.length).toBeGreaterThan(0)
    expect(content.stops.length).toBeGreaterThan(0)
    expect(content.notes.length).toBeGreaterThan(0)
    expect(content.booked_minutes).not.toBeNull()
  })

  it('top-level keys', () => {
    for (const key of Object.keys(content)) expect(reads(key), `top-level key ${key}`).toBe(true)
  })

  it('passenger keys', () => {
    for (const key of keysOf(content.passengers)) expect(reads(key), `passenger key ${key}`).toBe(true)
  })

  it('part keys', () => {
    for (const key of keysOf(content.parts)) expect(reads(key), `part key ${key}`).toBe(true)
  })

  it('stop keys', () => {
    for (const key of keysOf(content.stops)) expect(reads(key), `stop key ${key}`).toBe(true)
  })

  it('note keys', () => {
    for (const key of keysOf(content.notes)) expect(reads(key), `note key ${key}`).toBe(true)
  })

  it('every note scope the mapper emits is a scope the table accepts', () => {
    const accepted = latestCheckValues('booking_notes_scope_check', 'scope')
    for (const note of content.notes) expect(accepted).toContain(note.scope)
  })
})
