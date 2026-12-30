// @vitest-environment node
import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { DEMO_DRIVER_RULE_MESSAGE, loadBookingIsDemo, loadDriverIsDemo } from '@/lib/driver-demo-flag'

/**
 * Phase 104 plan 104-08 (API-08, API-09, O-2, O-4): the tolerant readers of the two demo marks (migration 126).
 * A mark that cannot be read means "not demo": a needless notice to the office is better than a missed one.
 */

const ID = 'b0000001-0000-4000-8000-000000000001'

type Answer = { data: unknown; error: { code?: string; message: string } | null }

function client(answer: () => Promise<Answer>) {
  const reads: Array<{ table: string; columns: string; column: string; value: unknown }> = []
  return {
    reads,
    db: {
      from: (table: string) => ({
        select: (columns: string) => ({
          eq: (column: string, value: unknown) => {
            reads.push({ table, columns, column, value })
            return { maybeSingle: answer }
          },
        }),
      }),
    },
  }
}

const READERS = [
  ['loadBookingIsDemo', loadBookingIsDemo, 'bookings', 'booking'],
  ['loadDriverIsDemo', loadDriverIsDemo, 'drivers', 'driver'],
] as const

afterEach(() => {
  vi.restoreAllMocks()
})

describe.each(READERS)('%s', (_name, load, table, label) => {
  it('reads the one column of its row by id and logs nothing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const c = client(async () => ({ data: { is_demo: true }, error: null }))
    await expect(load(c.db, ID)).resolves.toBe(true)
    expect(c.reads).toEqual([{ table, columns: 'is_demo', column: 'id', value: ID }])
    expect(log).not.toHaveBeenCalled()
  })

  it.each([
    ['true', true, true],
    ['false', false, false],
    ['null', null, false],
    ["the string 'true'", 'true', false],
    ['the number 1', 1, false],
    ['a missing field', undefined, false],
  ])('a stored %s', async (_label, stored, expected) => {
    const c = client(async () => ({ data: { is_demo: stored }, error: null }))
    await expect(load(c.db, ID)).resolves.toBe(expected)
  })

  it.each<[string, () => Promise<Answer>, string]>([
    [
      'a returned error (the column is not there yet)',
      async () => ({ data: null, error: { code: '42703', message: 'column is_demo does not exist secret@example.com' } }),
      '42703',
    ],
    [
      'an error that comes with a row',
      async () => ({ data: { is_demo: true }, error: { code: 'XX000', message: 'boom secret@example.com' } }),
      'XX000',
    ],
    ['an error without a code', async () => ({ data: null, error: { message: 'secret@example.com' } }), 'unknown'],
    ['a missing row', async () => ({ data: null, error: null }), 'no_row'],
    [
      'an exception',
      async () => {
        throw new Error('network down secret@example.com')
      },
      'exception',
    ],
  ])('%s: false and one log line with tag, id and code', async (_label, answer, code) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const c = client(answer)
    await expect(load(c.db, ID)).resolves.toBe(false)
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0]).toEqual([`[driver-demo-flag] ${label} flag read failed ${label}=${ID} code=${code}`])
  })

  it('a client that throws on from() is false as well', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const db = {
      from: (): never => {
        throw new Error('no client')
      },
    }
    await expect(load(db, ID)).resolves.toBe(false)
  })
})

describe('the sentence for the office', () => {
  it('says what the demo driver takes and what to do', () => {
    expect(DEMO_DRIVER_RULE_MESSAGE).toBe(
      'The demo driver takes only the three demo rides for store review, and no other driver takes them. Choose another driver.',
    )
  })
})

// Deploy order: is_demo does not exist on the live database until migration 126 is applied, and a select that names a
// missing column fails as a whole. The two senders read the mark only through this module.
describe('the two office senders', () => {
  const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8')
  const selects = (source: string) => [...source.matchAll(/\.select\(\s*(['"`])([\s\S]*?)\1/g)].map((m) => m[2])

  it.each(['lib/driver-offer.ts', 'lib/no-show.ts'])('no select in %s names is_demo', (file) => {
    const found = selects(read(file))
    expect(found.length).toBeGreaterThan(2) // the scan itself still sees the selects
    expect(found.filter((columns) => columns.includes('is_demo'))).toEqual([])
  })
})
