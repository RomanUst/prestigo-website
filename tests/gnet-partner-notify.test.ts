// @vitest-environment node
/**
 * Phase 99, plan 99-05: the notices of a partner CANCEL (lib/gnet-partner-notify.ts) and the email text they use.
 * Supabase, push, the email log and the senders are doubles; there is no network, no database and no real mail.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { PartnerCancelOutcome } from '@/lib/gnet-partner-change'

const { mockFrom, mockPush, mockLogEmail, mockDriverEmail, mockOfficeAlert, sendStub } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockPush: vi.fn(),
  mockLogEmail: vi.fn(),
  mockDriverEmail: vi.fn(),
  mockOfficeAlert: vi.fn(),
  sendStub: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom }) }))
vi.mock('@/lib/driver-cabinet/push', () => ({ sendDriverPush: mockPush }))
vi.mock('@/lib/email-log', () => ({ logEmail: mockLogEmail }))
vi.mock('@/lib/email', () => ({ sendDriverCancelledEmail: mockDriverEmail, sendGnetPartnerChangeAlert: mockOfficeAlert }))
vi.mock('resend', () => ({
  Resend: function MockResend() {
    return { emails: { send: sendStub } }
  },
}))

process.env.RESEND_API_KEY = 're_test_key'

import { notifyPartnerCancel } from '@/lib/gnet-partner-notify'

type Cancelled = Extract<PartnerCancelOutcome, { status: 'cancelled' }>

const cancelled = (over: Partial<Cancelled> = {}): Cancelled => ({
  status: 'cancelled',
  reference: 'PRG-C-1',
  previousStatus: 'assigned',
  eventId: 'ev-1',
  pickupDate: '2099-05-10',
  pickupTime: '14:30',
  assignment: { assignmentId: 'as-1', driverId: 'd-1', assignmentStatus: 'accepted' },
  ...over,
})

const refused: Extract<PartnerCancelOutcome, { status: 'refused' }> = {
  status: 'refused',
  reason: 'too_close',
  reference: 'PRG-C-1',
  bookingStatus: 'confirmed',
  eventId: 'ev-2',
  pickupDate: '2099-05-10',
  pickupTime: '14:30',
}

interface World {
  drivers?: { email: string | null; name: string | null } | null
  assignments?: { trip_token: string | null } | null
  driversError?: boolean
  assignmentsError?: boolean
}

/** drivers and driver_assignments, each read as select(...).eq('id', x).maybeSingle(). */
function serve(world: World = {}) {
  const reads: Array<{ table: string; column: string; value: string }> = []
  mockFrom.mockImplementation((table: string) => ({
    select: () => ({
      eq: (column: string, value: string) => ({
        maybeSingle: async () => {
          reads.push({ table, column, value })
          if (table === 'drivers') {
            if (world.driversError) return { data: null, error: { code: 'XX001', message: 'secret row text' } }
            return { data: world.drivers === undefined ? { email: 'driver@example.com', name: 'Jan' } : world.drivers, error: null }
          }
          if (world.assignmentsError) return { data: null, error: { code: 'XX002', message: 'secret row text' } }
          return { data: world.assignments === undefined ? { trip_token: 'tok-1' } : world.assignments, error: null }
        },
      }),
    }),
  }))
  return { reads }
}

const driverLogs = () => mockLogEmail.mock.calls.filter((c) => c[0].emailType === 'driver_cancelled')

const savedSite = process.env.NEXT_PUBLIC_SITE_URL
const savedManager = process.env.MANAGER_EMAIL
let errSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  mockFrom.mockReset()
  mockPush.mockReset()
  mockPush.mockResolvedValue({ sent: 1, pruned: 0 })
  mockLogEmail.mockReset()
  mockLogEmail.mockResolvedValue(true)
  mockDriverEmail.mockReset()
  mockDriverEmail.mockResolvedValue(true)
  mockOfficeAlert.mockReset()
  mockOfficeAlert.mockResolvedValue(true)
  sendStub.mockReset()
  sendStub.mockResolvedValue({ data: { id: 'e1' }, error: null })
  delete process.env.NEXT_PUBLIC_SITE_URL
  process.env.MANAGER_EMAIL = 'office@example.com'
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  serve()
})

afterEach(() => {
  errSpy.mockRestore()
  if (savedSite === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
  else process.env.NEXT_PUBLIC_SITE_URL = savedSite
  if (savedManager === undefined) delete process.env.MANAGER_EMAIL
  else process.env.MANAGER_EMAIL = savedManager
})

describe('notifyPartnerCancel: the assigned driver (D-11, D-14, CHG-03)', () => {
  it('an accepted driver gets one push with reference, date and time only', async () => {
    const { reads } = serve()
    await notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() })
    expect(mockPush).toHaveBeenCalledTimes(1)
    expect(mockPush).toHaveBeenCalledWith(expect.anything(), 'd-1', {
      title: 'Trip cancelled',
      body: 'PRG-C-1 on 2099-05-10 at 14:30 was cancelled by the partner. You do not need to go.',
      url: '/driver/rides',
      tag: 'partner-cancel-b-1',
    })
    expect(reads).toContainEqual({ table: 'drivers', column: 'id', value: 'd-1' })
    expect(reads).toContainEqual({ table: 'driver_assignments', column: 'id', value: 'as-1' })
  })

  it('the same driver gets the "Trip cancelled" email once, deduplicated through the email log', async () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://rideprestigo.com/\n'
    await notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() })
    expect(driverLogs()).toEqual([[{ bookingId: 'b-1', emailType: 'driver_cancelled', recipient: 'driver@example.com' }]])
    expect(mockDriverEmail).toHaveBeenCalledTimes(1)
    expect(mockDriverEmail).toHaveBeenCalledWith({
      driverEmail: 'driver@example.com',
      bookingReference: 'PRG-C-1',
      pickupDate: '2099-05-10',
      pickupTime: '14:30',
      tripUrl: 'https://rideprestigo.com/driver/trip/tok-1',
      cancelledBy: 'partner',
    })
    const logged = mockLogEmail.mock.calls.findIndex((c) => c[0].emailType === 'driver_cancelled')
    expect(mockLogEmail.mock.invocationCallOrder[logged]).toBeLessThan(mockDriverEmail.mock.invocationCallOrder[0])
  })

  it('an assignment without a trip link sends the email without the button', async () => {
    serve({ assignments: { trip_token: null } })
    await notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() })
    expect(mockDriverEmail).toHaveBeenCalledWith(expect.objectContaining({ tripUrl: null }))
  })

  const silent: Array<[string, PartnerCancelOutcome]> = [
    ['a pending (offered, not accepted) assignment', cancelled({ assignment: { assignmentId: 'as-1', driverId: 'd-1', assignmentStatus: 'pending' } })],
    ['no assignment', cancelled({ assignment: null })],
    ['an accepted assignment without a driver', cancelled({ assignment: { assignmentId: 'as-1', driverId: null, assignmentStatus: 'accepted' } })],
    ['a refused cancel (D-05)', refused],
    ['a replay', { status: 'replay', reference: 'PRG-C-1' }],
    ['a finished trip', { status: 'finished', reference: 'PRG-C-1' }],
    ['not a GNet booking', { status: 'not_gnet' }],
  ]
  for (const [name, outcome] of silent) {
    it(`${name}: no push and no driver email`, async () => {
      await notifyPartnerCancel({ bookingId: 'b-1', outcome })
      expect(mockPush).not.toHaveBeenCalled()
      expect(mockDriverEmail).not.toHaveBeenCalled()
      expect(driverLogs()).toEqual([])
    })
  }

  it('a suppressed duplicate (logEmail false) sends no driver email', async () => {
    mockLogEmail.mockResolvedValue(false)
    await notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() })
    expect(mockDriverEmail).not.toHaveBeenCalled()
  })

  it('a rejected push does not stop the email and nothing is thrown', async () => {
    mockPush.mockRejectedValue(new Error('secret endpoint'))
    await expect(notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() })).resolves.toBeUndefined()
    expect(mockDriverEmail).toHaveBeenCalledTimes(1)
  })

  it('an unreadable driver row: the push still goes, no email, only the code is logged', async () => {
    serve({ driversError: true })
    await notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() })
    expect(mockPush).toHaveBeenCalledTimes(1)
    expect(mockDriverEmail).not.toHaveBeenCalled()
    const logged = JSON.stringify(errSpy.mock.calls)
    expect(logged).toContain('XX001')
    expect(logged).not.toContain('secret row text')
  })

  it('a client that throws, a failing log and a failing sender never escape, and the logs carry no addresses', async () => {
    mockFrom.mockImplementation(() => {
      throw new Error('secret driver@example.com')
    })
    await expect(notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() })).resolves.toBeUndefined()
    serve()
    mockLogEmail.mockRejectedValue(new Error('secret driver@example.com'))
    await expect(notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() })).resolves.toBeUndefined()
    mockLogEmail.mockResolvedValue(true)
    mockDriverEmail.mockRejectedValue(new Error('secret driver@example.com'))
    await expect(notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() })).resolves.toBeUndefined()
    const logged = JSON.stringify(errSpy.mock.calls)
    expect(errSpy.mock.calls.length).toBeGreaterThan(0)
    expect(logged).not.toContain('secret')
    expect(logged).not.toContain('driver@example.com')
    expect(logged).not.toContain('Jan')
  })
})

describe('the "Trip cancelled" driver email for a partner cancel (D-11)', () => {
  it('says the partner cancelled and carries no client data', async () => {
    const { buildDriverCancelledEmailHtml } = await vi.importActual<typeof import('@/lib/email')>('@/lib/email')
    const data = { driverEmail: 'driver@example.com', bookingReference: 'PRG-C-1', pickupDate: '2099-05-10', pickupTime: '14:30' }
    const html = buildDriverCancelledEmailHtml({ ...data, cancelledBy: 'partner' })
    expect(html).toContain('The partner cancelled this trip.')
    expect(html).toContain('You do not need to go.')
    expect(html).not.toContain('driver@example.com')
    expect(buildDriverCancelledEmailHtml({ ...data, cancelledBy: 'client' })).toContain('The client cancelled this trip.')
    expect(buildDriverCancelledEmailHtml({ ...data, cancelledBy: 'prestigo' })).toContain('Prestigo cancelled this trip.')
  })
})
