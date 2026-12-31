// @vitest-environment node
/**
 * Phase 99, plan 99-16: notifyReleasedDrivers (lib/fleet-release-notify.ts) answers whether its "Trip removed" e-mails
 * went through, because the partner notice module stamps its event only then (CR-01, D-09). Supabase, push, the email
 * log and the sender are doubles; no network, no database and no real mail.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { emailLogDouble } from './helpers/email-log-double'

const { mockFrom, mockPush, mockLogEmail, mockRemovedEmail } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockPush: vi.fn(),
  mockLogEmail: vi.fn(),
  mockRemovedEmail: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom }) }))
vi.mock('@/lib/driver-cabinet/push', () => ({ sendDriverPush: mockPush }))
vi.mock('@/lib/email-log', () => ({ logEmail: mockLogEmail }))
vi.mock('@/lib/email', () => ({ sendDriverTripRemovedEmail: mockRemovedEmail }))

import { notifyReleasedDrivers, type ReleasedTrip } from '@/lib/fleet-release-notify'

const trip = (n: number, over: Partial<ReleasedTrip> = {}): ReleasedTrip => ({
  bookingId: `b-${n}`,
  reference: `PRG-${n}`,
  assignmentId: `as-${n}`,
  driverId: `d-${n}`,
  previousStatus: 'assigned',
  pickupDate: '2099-05-10',
  pickupTime: '14:30',
  ...over,
})

interface World {
  drivers?: Array<{ id: string; email: string | null }>
  driversError?: boolean
  auditError?: boolean
  // Phase 100 (D-09): the ids whose is_test flag is true, and a flag read that fails.
  testBookings?: string[]
  testDrivers?: string[]
  flagError?: boolean
}

/** The one-column is_test reads of lib/gnet-test-flag-read.ts, in order, as [table, id]. */
let flagReads: Array<[string, string]>

function serve(world: World = {}) {
  mockFrom.mockImplementation((table: string) => table === 'email_log' ? emailLog.table() : ({
    insert: async () => ({ error: world.auditError ? { code: 'XX010', message: 'secret row text' } : null }),
    select: () => ({
      in: async (_column: string, ids: string[]) =>
        world.driversError
          ? { data: null, error: { code: 'XX011', message: 'secret row text' } }
          : { data: world.drivers ?? ids.map((id) => ({ id, email: `${id}@example.com` })), error: null },
      eq: (_column: string, id: string) => ({
        maybeSingle: async () => {
          flagReads.push([table, id])
          if (world.flagError) return { data: null, error: { code: '42703', message: 'secret row text' } }
          const testIds = table === 'bookings' ? world.testBookings : world.testDrivers
          return { data: { is_test: (testIds ?? []).includes(id) }, error: null }
        },
      }),
    }),
  }))
}

let errSpy: ReturnType<typeof vi.spyOn>
let emailLog: ReturnType<typeof emailLogDouble>

beforeEach(() => {
  emailLog = emailLogDouble()
  mockFrom.mockReset()
  mockPush.mockReset()
  mockPush.mockResolvedValue({ sent: 1, pruned: 0 })
  mockLogEmail.mockReset()
  mockLogEmail.mockResolvedValue(true)
  mockRemovedEmail.mockReset()
  mockRemovedEmail.mockResolvedValue(true)
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  flagReads = []
  serve()
})

afterEach(() => {
  errSpy.mockRestore()
})

describe('notifyReleasedDrivers: complete', () => {
  it('every e-mail accepted', async () => {
    await expect(notifyReleasedDrivers([trip(1), trip(2)])).resolves.toEqual({ complete: true })
    expect(mockRemovedEmail).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['an empty list', [], {}],
    ['a trip without a driver', [trip(1, { driverId: null })], {}],
    ['a driver without an e-mail', [trip(1)], { drivers: [{ id: 'd-1', email: null }] }],
    ['a missing driver', [trip(1)], { drivers: [] }],
    ['a failed audit row, which is not a notice', [trip(1)], { auditError: true }],
  ] as Array<[string, ReleasedTrip[], World]>)('%s is complete', async (_name, released, world) => {
    serve(world)
    await expect(notifyReleasedDrivers(released)).resolves.toEqual({ complete: true })
  })

  it('a send suppressed by the email log is complete', async () => {
    mockLogEmail.mockResolvedValue(false)
    await expect(notifyReleasedDrivers([trip(1)])).resolves.toEqual({ complete: true })
    expect(mockRemovedEmail).not.toHaveBeenCalled()
  })

  it('a failing push alone does not make it incomplete', async () => {
    mockPush.mockRejectedValue(new Error('x'))
    await expect(notifyReleasedDrivers([trip(1)])).resolves.toEqual({ complete: true })
    expect(mockRemovedEmail).toHaveBeenCalledTimes(1)
  })
})

describe('notifyReleasedDrivers: not complete', () => {
  it('an e-mail the sender did not accept, and the next driver is still told', async () => {
    mockRemovedEmail.mockResolvedValueOnce(false)
    await expect(notifyReleasedDrivers([trip(1), trip(2)])).resolves.toEqual({ complete: false })
    expect(mockRemovedEmail).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['the sender throws', () => mockRemovedEmail.mockRejectedValue(new Error('secret d-1@example.com'))],
    ['the email log throws', () => mockLogEmail.mockRejectedValue(new Error('secret d-1@example.com'))],
    ['the drivers cannot be read', () => serve({ driversError: true })],
    [
      'the client throws',
      () =>
        mockFrom.mockImplementation(() => {
          throw new Error('secret d-1@example.com')
        }),
    ],
  ])('%s: never throws and logs no partner or database text', async (_name, arrange) => {
    arrange()
    await expect(notifyReleasedDrivers([trip(1)], null, { writeAudit: false })).resolves.toEqual({ complete: false })
    expect(JSON.stringify(errSpy.mock.calls)).not.toContain('secret')
  })
})

describe('notifyReleasedDrivers: no notice to a real driver about a test booking (D-09)', () => {
  const pushedTo = () => mockPush.mock.calls.map((call) => call[1])
  const mailedTo = () => mockRemovedEmail.mock.calls.map((call) => call[0].driverEmail)

  it('asks the rule once per released trip, with that trip and that driver', async () => {
    serve({ testBookings: ['b-1', 'b-2'], testDrivers: ['d-1', 'd-2'] })
    await notifyReleasedDrivers([trip(1), trip(2)])
    expect(flagReads).toEqual([['bookings', 'b-1'], ['drivers', 'd-1'], ['bookings', 'b-2'], ['drivers', 'd-2']])
  })

  it.each(['vehicle_off', 'partner_class_change', 'reassigned'] as const)(
    '%s: a test booking with a real driver gets no push and no e-mail, the other trip is told, and it is complete',
    async (reason) => {
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
      serve({ testBookings: ['b-1'] })
      await expect(notifyReleasedDrivers([trip(1), trip(2)], null, { reason, writeAudit: false })).resolves.toEqual({
        complete: true,
      })
      expect(pushedTo()).toEqual(['d-2'])
      expect(mailedTo()).toEqual(['d-2@example.com'])
      // A notice that was never sent leaves no e-mail log row.
      expect(JSON.stringify([mockLogEmail.mock.calls, emailLog.rows])).not.toContain('as-1')
      expect(logSpy.mock.calls).toEqual([['[fleet-release] notice skipped booking=b-1 code=test_booking_real_driver']])
      logSpy.mockRestore()
    },
  )

  it('a test booking with a test driver: the push and the e-mail are sent as before (D-08)', async () => {
    serve({ testBookings: ['b-1'], testDrivers: ['d-1'] })
    await expect(notifyReleasedDrivers([trip(1)])).resolves.toEqual({ complete: true })
    expect(pushedTo()).toEqual(['d-1'])
    expect(mailedTo()).toEqual(['d-1@example.com'])
  })

  it('a real booking with a real driver: both are sent and the driver flag is not read', async () => {
    await notifyReleasedDrivers([trip(1)])
    expect(pushedTo()).toEqual(['d-1'])
    expect(mailedTo()).toEqual(['d-1@example.com'])
    expect(flagReads).toEqual([['bookings', 'b-1']])
  })

  it('the flag cannot be read: both are sent', async () => {
    serve({ testBookings: ['b-1'], flagError: true })
    await expect(notifyReleasedDrivers([trip(1)])).resolves.toEqual({ complete: true })
    expect(pushedTo()).toEqual(['d-1'])
    expect(mailedTo()).toEqual(['d-1@example.com'])
    expect(JSON.stringify(errSpy.mock.calls)).not.toContain('secret')
  })
})

describe('notifyReleasedDrivers: a failed e-mail and the email log', () => {
  const partner = { reason: 'partner_class_change', writeAudit: false } as const

  beforeEach(async () => {
    const actual = await vi.importActual<typeof import('@/lib/email-log')>('@/lib/email-log')
    mockLogEmail.mockImplementation(actual.logEmail)
  })

  it('partner class change: a failed send does not block the repeat, an accepted one is not doubled (CR-01)', async () => {
    mockRemovedEmail.mockResolvedValueOnce(false)
    await expect(notifyReleasedDrivers([trip(1)], null, partner)).resolves.toEqual({ complete: false })
    await expect(notifyReleasedDrivers([trip(1)], null, partner)).resolves.toEqual({ complete: true })
    await expect(notifyReleasedDrivers([trip(1)], null, partner)).resolves.toEqual({ complete: true })
    expect(mockRemovedEmail).toHaveBeenCalledTimes(2)
  })

  it('vehicle switch-off is not a partner notice: the log works as before and its row stays', async () => {
    mockRemovedEmail.mockResolvedValueOnce(false)
    await expect(notifyReleasedDrivers([trip(1)], null, { writeAudit: false })).resolves.toEqual({ complete: false })
    await expect(notifyReleasedDrivers([trip(1)], null, { writeAudit: false })).resolves.toEqual({ complete: true })
    expect(mockRemovedEmail).toHaveBeenCalledTimes(1)
    expect(emailLog.rows.map((row) => row.email_type)).toEqual(['fleet_release:as-1'])
  })
})
