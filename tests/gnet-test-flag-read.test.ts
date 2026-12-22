import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest'

/**
 * Phase 100 plan 100-09 (D-09 second guard): the tolerant readers of the two test flags and the send-time guard.
 * The flags are read by separate one-column selects, because drivers.is_test exists only after migration 118 and a
 * select that names a missing column fails as a whole. A failed read allows the notice.
 */

import { loadBookingIsTest, loadDriverIsTest, mayNotifyDriver } from '@/lib/gnet-test-flag-read'

const BOOKING_ID = 'a0000001-0000-4000-8000-000000000001'
const DRIVER_ID = 'a0000002-0000-4000-8000-000000000002'

type Result = { data: unknown; error: unknown }
type Table = 'bookings' | 'drivers'
type Read = { table: string; columns: string; column: string; value: unknown }

const row = (isTest: unknown): Result => ({ data: { is_test: isTest }, error: null })
const failed = (code: string): Result => ({
  data: null,
  error: { code, message: 'column drivers.is_test does not exist SECRET-DB-TEXT' },
})
const missing: Result = { data: null, error: null }

/** Serves one answer per table and records what was selected. */
function double(answers: Partial<Record<Table, Result | (() => never)>>) {
  const reads: Read[] = []
  const from = vi.fn((table: string) => ({
    select: (columns: string) => ({
      eq: (column: string, value: unknown) => ({
        maybeSingle: async () => {
          reads.push({ table, columns, column, value })
          const answer = answers[table as Table]
          if (typeof answer === 'function') return answer()
          if (!answer) throw new Error(`unexpected read of ${table}`)
          return answer
        },
      }),
    }),
  }))
  return { client: { from }, reads }
}

let errorSpy: MockInstance
const logged = () => errorSpy.mock.calls.map((call) => call.join(' '))

beforeEach(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  errorSpy.mockRestore()
})

describe.each([
  ['loadDriverIsTest', loadDriverIsTest, 'drivers', DRIVER_ID],
  ['loadBookingIsTest', loadBookingIsTest, 'bookings', BOOKING_ID],
] as const)('%s', (_name, load, table, id) => {
  it('reads the single column is_test of the row by id', async () => {
    const db = double({ [table]: row(true) })
    await expect(load(db.client, id)).resolves.toEqual({ isTest: true, ok: true })
    expect(db.reads).toEqual([{ table, columns: 'is_test', column: 'id', value: id }])
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it.each([false, null, undefined, 'true', 1])('is_test %s is not test, and the read is ok', async (value) => {
    const db = double({ [table]: row(value) })
    await expect(load(db.client, id)).resolves.toEqual({ isTest: false, ok: true })
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('a missing column: not test, not ok, one log line with the tag, the id and the code only', async () => {
    const db = double({ [table]: failed('42703') })
    await expect(load(db.client, id)).resolves.toEqual({ isTest: false, ok: false })
    expect(logged()).toHaveLength(1)
    expect(logged()[0]).toContain('[gnet-test-flag]')
    expect(logged()[0]).toContain(id)
    expect(logged()[0]).toContain('code=42703')
    expect(logged()[0]).not.toContain('SECRET-DB-TEXT')
  })

  it('a missing row: not test, not ok, one log line', async () => {
    const db = double({ [table]: missing })
    await expect(load(db.client, id)).resolves.toEqual({ isTest: false, ok: false })
    expect(logged()).toHaveLength(1)
    expect(logged()[0]).toContain(id)
    expect(logged()[0]).toContain('code=no_row')
  })

  it('a client that throws: not test, not ok, never rejects, nothing of the message is logged', async () => {
    const db = double({
      [table]: () => {
        throw new Error('SECRET-DB-TEXT')
      },
    })
    await expect(load(db.client, id)).resolves.toEqual({ isTest: false, ok: false })
    expect(logged()).toHaveLength(1)
    expect(logged()[0]).toContain('code=exception')
    expect(logged()[0]).not.toContain('SECRET-DB-TEXT')
  })
})

describe('mayNotifyDriver', () => {
  const ids = { bookingId: BOOKING_ID, driverId: DRIVER_ID }

  it.each([
    ['test booking, real driver', true, false, false],
    ['test booking, test driver (D-08)', true, true, true],
    ['real booking, real driver', false, false, true],
    ['real booking, test driver', false, true, true],
  ])('%s', async (_label, bookingIsTest, driverIsTest, expected) => {
    const db = double({ bookings: row(bookingIsTest), drivers: row(driverIsTest) })
    await expect(mayNotifyDriver(db.client, ids)).resolves.toBe(expected)
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('a test booking whose driver read failed: the notice is allowed and a code is logged', async () => {
    const db = double({ bookings: row(true), drivers: failed('42703') })
    await expect(mayNotifyDriver(db.client, ids)).resolves.toBe(true)
    expect(logged()).toHaveLength(1)
    expect(logged()[0]).toContain('code=42703')
  })

  it('a booking whose read failed: the notice is allowed and a code is logged', async () => {
    const db = double({ bookings: failed('57014'), drivers: row(false) })
    await expect(mayNotifyDriver(db.client, ids)).resolves.toBe(true)
    expect(logged()).toHaveLength(1)
    expect(logged()[0]).toContain('code=57014')
  })

  it('uses the bookingIsTest the caller holds and reads only the driver', async () => {
    const db = double({ drivers: row(false) })
    await expect(mayNotifyDriver(db.client, { ...ids, bookingIsTest: true })).resolves.toBe(false)
    expect(db.reads).toEqual([{ table: 'drivers', columns: 'is_test', column: 'id', value: DRIVER_ID }])
  })

  it('a booking that is not test needs no driver read', async () => {
    const held = double({})
    await expect(mayNotifyDriver(held.client, { ...ids, bookingIsTest: false })).resolves.toBe(true)
    expect(held.reads).toEqual([])

    const read = double({ bookings: row(false) })
    await expect(mayNotifyDriver(read.client, ids)).resolves.toBe(true)
    expect(read.reads.map((r) => r.table)).toEqual(['bookings'])
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('never rejects when the client throws', async () => {
    const client = {
      from: () => {
        throw new Error('boom')
      },
    }
    await expect(mayNotifyDriver(client, ids)).resolves.toBe(true)
  })
})
