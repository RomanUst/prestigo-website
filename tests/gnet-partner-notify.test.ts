// @vitest-environment node
/**
 * Phase 99, plans 99-05 and 99-09: the notices of a partner CANCEL and UPDATE (lib/gnet-partner-notify.ts) and the email
 * text they use.
 * Supabase, push, the email log and the senders are doubles; there is no network, no database and no real mail.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { PartnerCancelOutcome, PartnerUpdateOutcome } from '@/lib/gnet-partner-change'
import { emailLogDouble } from './helpers/email-log-double'

const { mockFrom, mockPush, mockLogEmail, mockDriverEmail, mockOfficeAlert, sendStub, mockChangeEmail, mockLoadStops, mockRemovedEmail } = vi.hoisted(() => ({
  mockRemovedEmail: vi.fn(),
  mockChangeEmail: vi.fn(),
  mockLoadStops: vi.fn(),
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
vi.mock('@/lib/email', () => ({
  sendDriverCancelledEmail: mockDriverEmail,
  sendGnetPartnerChangeAlert: mockOfficeAlert,
  sendDriverPartnerChangeEmail: mockChangeEmail,
  sendDriverTripRemovedEmail: mockRemovedEmail,
}))
vi.mock('@/lib/booking-stops', () => ({ loadStopsByBookingIds: mockLoadStops, loadStopsSafe: vi.fn(async () => []) }))
vi.mock('resend', () => ({
  Resend: function MockResend() {
    return { emails: { send: sendStub } }
  },
}))

process.env.RESEND_API_KEY = 're_test_key'

import { notifyPartnerCancel, notifyPartnerUpdate } from '@/lib/gnet-partner-notify'
import { notifyReleasedDrivers } from '@/lib/fleet-release-notify'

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
  booking?: Record<string, unknown> | null
  bookingError?: boolean
  /** The address of the drivers read with .in() (the removed driver); null is a driver without one. */
  releaseEmail?: string | null
  releaseReadError?: boolean
  stampError?: 'answer' | 'throw'
  /** Phase 100: bookings.is_test and drivers.is_test, each read by its own one-column select. */
  bookingIsTest?: boolean
  driverIsTest?: boolean
  flagError?: 'bookings' | 'drivers'
}

const BOOKING = {
  pickup_date: '2099-05-10',
  pickup_time: '15:00',
  origin_address: 'Prague Airport (PRG)',
  destination_address: 'Dresden, Germany',
}

/**
 * drivers, driver_assignments and bookings, each read as select(...).eq('id', x).maybeSingle(); drivers also as
 * select(...).in('id', ids); inserts are recorded, and so is the notified_at stamp of gnet_partner_events
 * (update(...).eq('id', x).is('notified_at', null)).
 */
function serve(world: World = {}) {
  const reads: Array<{ table: string; column: string; value: string }> = []
  const inserts: Array<{ table: string; rows: unknown }> = []
  const stamps: Array<{ table: string; values: unknown; filters: unknown[][] }> = []
  mockFrom.mockImplementation((table: string) => table === 'email_log' ? emailLog.table() : ({
    update: (values: unknown) => ({
      eq: (column: string, value: unknown) => ({
        is: async (nullColumn: string, nullValue: unknown) => {
          mockStamp()
          if (world.stampError === 'throw') throw new Error('secret row text')
          stamps.push({ table, values, filters: [['eq', column, value], ['is', nullColumn, nullValue]] })
          return { error: world.stampError ? { code: 'XX009', message: 'secret row text' } : null }
        },
      }),
    }),
    insert: async (rows: unknown) => {
      inserts.push({ table, rows })
      return { error: null }
    },
    select: (columns: string) => ({
      in: async (_column: string, ids: string[]) => {
        if (world.releaseReadError) return { data: null, error: { code: 'XX004', message: 'secret row text' } }
        const email = world.releaseEmail === undefined ? 'driver@example.com' : world.releaseEmail
        return { data: ids.map((id) => ({ id, email, name: 'Jan' })), error: null }
      },
      eq: (column: string, value: string) => ({
        maybeSingle: async () => {
          if (columns === 'is_test') {
            if (world.flagError === table) return { data: null, error: { code: 'XX005', message: 'secret row text' } }
            return { data: { is_test: (table === 'bookings' ? world.bookingIsTest : world.driverIsTest) === true }, error: null }
          }
          reads.push({ table, column, value })
          if (table === 'bookings') {
            if (world.bookingError) return { data: null, error: { code: 'XX003', message: 'secret row text' } }
            return { data: world.booking === undefined ? BOOKING : world.booking, error: null }
          }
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
  return { reads, inserts, stamps }
}

/** Called for every notified_at stamp, so its order against the senders can be asserted. */
const mockStamp = vi.fn()

/** The email_log rows the sender helper reads and writes; logEmail itself is a mock unless a test hands it the real one. */
let emailLog: ReturnType<typeof emailLogDouble>

const driverLogs = () => mockLogEmail.mock.calls.filter((c) => c[0].emailType === 'driver_cancelled')

const savedSite = process.env.NEXT_PUBLIC_SITE_URL
const savedManager = process.env.MANAGER_EMAIL
let errSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  emailLog = emailLogDouble()
  mockStamp.mockReset()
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
  mockChangeEmail.mockReset()
  mockChangeEmail.mockResolvedValue(true)
  mockRemovedEmail.mockReset()
  mockRemovedEmail.mockResolvedValue(true)
  mockLoadStops.mockReset()
  mockLoadStops.mockResolvedValue(new Map())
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
      alert: { kind: 'trip_cancelled', bookingId: 'b-1', assignmentId: 'as-1', eventKey: 'cancel:as-1' },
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
    await expect(notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() })).resolves.toEqual({ complete: false })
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
    await expect(notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() })).resolves.toEqual({ complete: false })
    serve()
    mockLogEmail.mockRejectedValue(new Error('secret driver@example.com'))
    await expect(notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() })).resolves.toEqual({ complete: false })
    mockLogEmail.mockResolvedValue(true)
    mockDriverEmail.mockRejectedValue(new Error('secret driver@example.com'))
    await expect(notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() })).resolves.toEqual({ complete: false })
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

// ── Plan 99-05, task 2: the office emails ─────────────────────────────────────────────────────────────────────────

const officeLogs = () => mockLogEmail.mock.calls.filter((c) => c[0].emailType !== 'driver_cancelled')

describe('notifyPartnerCancel: the office (D-05, D-17)', () => {
  it('a refused cancel sends the urgent alert once, deduplicated as partner_cancel_refused', async () => {
    await notifyPartnerCancel({ bookingId: 'b-1', outcome: refused })
    expect(officeLogs()).toEqual([[{ bookingId: 'b-1', emailType: 'partner_cancel_refused', recipient: 'office@example.com' }]])
    expect(mockOfficeAlert).toHaveBeenCalledTimes(1)
    expect(mockOfficeAlert).toHaveBeenCalledWith({
      kind: 'cancel_refused',
      bookingReference: 'PRG-C-1',
      reason: 'too_close',
      bookingStatus: 'confirmed',
      pickupDate: '2099-05-10',
      pickupTime: '14:30',
    })
    expect(mockLogEmail.mock.invocationCallOrder[0]).toBeLessThan(mockOfficeAlert.mock.invocationCallOrder[0])
  })

  it('a second refused cancel inside the window sends nothing', async () => {
    mockLogEmail.mockResolvedValueOnce(true).mockResolvedValue(false)
    await notifyPartnerCancel({ bookingId: 'b-1', outcome: refused })
    await notifyPartnerCancel({ bookingId: 'b-1', outcome: refused })
    expect(mockOfficeAlert).toHaveBeenCalledTimes(1)
  })

  it('an accepted cancel names the assigned driver and is deduplicated as partner_cancelled', async () => {
    await notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() })
    expect(officeLogs()).toEqual([[{ bookingId: 'b-1', emailType: 'partner_cancelled', recipient: 'office@example.com' }]])
    expect(mockOfficeAlert).toHaveBeenCalledWith({
      kind: 'cancelled',
      bookingReference: 'PRG-C-1',
      driverName: 'Jan',
      previousStatus: 'assigned',
      pickupDate: '2099-05-10',
      pickupTime: '14:30',
    })
  })

  it('an offered, not accepted, driver is named to the office although he is not told', async () => {
    await notifyPartnerCancel({
      bookingId: 'b-1',
      outcome: cancelled({ assignment: { assignmentId: 'as-1', driverId: 'd-1', assignmentStatus: 'pending' } }),
    })
    expect(mockPush).not.toHaveBeenCalled()
    expect(mockOfficeAlert).toHaveBeenCalledWith(expect.objectContaining({ kind: 'cancelled', driverName: 'Jan' }))
  })

  it('without an assignment the driver name is null', async () => {
    await notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled({ assignment: null }) })
    expect(mockOfficeAlert).toHaveBeenCalledWith(expect.objectContaining({ kind: 'cancelled', driverName: null }))
  })

  it('a driver whose name cannot be read is never reported as "no driver"', async () => {
    serve({ driversError: true })
    await notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() })
    expect(mockOfficeAlert).toHaveBeenCalledWith(
      expect.objectContaining({ driverName: 'name not available, open the booking' }),
    )
    mockOfficeAlert.mockClear()
    mockFrom.mockImplementation(() => {
      throw new Error('secret')
    })
    await notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() })
    expect(mockOfficeAlert).toHaveBeenCalledWith(
      expect.objectContaining({ driverName: 'name not available, open the booking' }),
    )
  })

  it('a replay, a finished trip and a foreign booking send the office nothing', async () => {
    for (const outcome of [
      { status: 'replay', reference: 'PRG-C-1' },
      { status: 'finished', reference: 'PRG-C-1' },
      { status: 'not_gnet' },
    ] as PartnerCancelOutcome[]) {
      await notifyPartnerCancel({ bookingId: 'b-1', outcome })
    }
    expect(mockOfficeAlert).not.toHaveBeenCalled()
    expect(mockLogEmail).not.toHaveBeenCalled()
  })

  it('without MANAGER_EMAIL nothing is logged as sent and the sender reports it', async () => {
    delete process.env.MANAGER_EMAIL
    await notifyPartnerCancel({ bookingId: 'b-1', outcome: refused })
    expect(mockLogEmail).not.toHaveBeenCalled()
    expect(mockOfficeAlert).toHaveBeenCalledTimes(1)
  })

  it('a failing driver part does not stop the office mail, and a failing office mail never escapes', async () => {
    mockPush.mockRejectedValue(new Error('x'))
    mockDriverEmail.mockRejectedValue(new Error('x'))
    await notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() })
    expect(mockOfficeAlert).toHaveBeenCalledTimes(1)
    mockOfficeAlert.mockRejectedValue(new Error('secret office@example.com'))
    await expect(notifyPartnerCancel({ bookingId: 'b-1', outcome: refused })).resolves.toEqual({ complete: false })
    expect(JSON.stringify(errSpy.mock.calls)).not.toContain('secret')
  })
})

describe('sendGnetPartnerChangeAlert (D-05, D-07, D-09, D-16, D-17, D-18)', () => {
  type Email = typeof import('@/lib/email')
  type Alert = Parameters<Email['sendGnetPartnerChangeAlert']>[0]

  const actual = () => vi.importActual<Email>('@/lib/email')
  const send = async (data: Alert) => (await actual()).sendGnetPartnerChangeAlert(data)
  const mail = () => sendStub.mock.calls[0][0] as { from: string; to: string[]; replyTo: string; subject: string; text: string; html?: string }
  const lines = () => mail().text.split('\n')

  const cancelRefused: Alert = {
    kind: 'cancel_refused',
    bookingReference: 'PRG-1',
    reason: 'too_close',
    bookingStatus: 'confirmed',
    pickupDate: '2099-05-10',
    pickupTime: '14:30',
  }
  const partnerCancelled: Alert = {
    kind: 'cancelled',
    bookingReference: 'PRG-1',
    driverName: 'Jan',
    previousStatus: 'assigned',
    pickupDate: '2099-05-10',
    pickupTime: '14:30',
  }
  const updated: Extract<Alert, { kind: 'updated' }> = {
    kind: 'updated',
    bookingReference: 'PRG-1',
    changes: [
      { label: 'Pickup time', old: '14:30', new: '15:00' },
      { label: 'Flight number', old: null, new: 'OK123' },
      { label: 'Name sign', old: 'Smith', new: '' },
    ],
    driverName: 'Jan',
    driverNotified: true,
    assignmentRemoved: false,
    priceCheck: false,
    pickupMovedInsideHour: false,
  }

  it('a refused cancel is urgent: reason, pickup, both sides live and the three choices', async () => {
    await expect(send(cancelRefused)).resolves.toBe(true)
    expect(sendStub).toHaveBeenCalledTimes(1)
    expect(mail().from).toBe('PRESTIGO System <bookings@rideprestigo.com>')
    expect(mail().to).toEqual(['office@example.com'])
    expect(mail().replyTo).toBe('office@example.com')
    expect(mail().subject).toBe('URGENT: partner asked to cancel, refused — PRG-1')
    expect(mail().html).toBeUndefined()
    const text = mail().text
    expect(text).toContain('pickup less than 1 hour away')
    expect(text).toContain('Pickup: 2099-05-10 at 14:30')
    expect(text).toContain('stays live on both sides')
    expect(text).toContain('Run the trip')
    expect(text).toContain('Cancel booking sends CANCEL to GNet')
    expect(text).toContain('Mark a no-show')
    expect(text).toContain('https://rideprestigo.com/admin/bookings?search=PRG-1')
  })

  it('an accepted cancel names the driver and says the calendar follows by itself', async () => {
    await send(partnerCancelled)
    expect(mail().subject).toBe('Cancelled by partner — PRG-1')
    expect(lines()).toContain('Assigned driver: Jan')
    expect(lines()).toContain('Previous status: assigned')
    expect(mail().text).toContain('calendar event is removed automatically')
    sendStub.mockClear()
    await send({ ...partnerCancelled, driverName: null })
    expect(mail().text).toContain('No driver was assigned')
    expect(mail().text).not.toContain('Assigned driver:')
  })

  it('a refused update lists what was asked for and says nothing was changed', async () => {
    await send({
      kind: 'update_refused',
      bookingReference: 'PRG-1',
      reason: 'in_progress',
      bookingStatus: 'en_route',
      changes: [
        { label: 'Pickup time', old: '14:30', new: '15:00' },
        { label: 'Flight number', old: null, new: null },
      ],
    })
    expect(mail().subject).toBe('Partner asked for a change, refused — PRG-1')
    expect(mail().text).toContain('driver on the way or trip in progress')
    expect(mail().text).toContain('Nothing was changed')
    expect(lines()).toContain('Pickup time: was 14:30 -> asked for 15:00')
    expect(lines()).toContain('Flight number: was — -> asked for —')
  })

  it('an applied update lists the changes and the driver, without the optional lines', async () => {
    await send(updated)
    expect(mail().subject).toBe('Changed by partner — PRG-1')
    expect(lines()).toContain('Pickup time: 14:30 -> 15:00')
    expect(lines()).toContain('Flight number: — -> OK123')
    expect(lines()).toContain('Name sign: Smith -> —')
    expect(lines()).toContain('Assigned driver: Jan')
    for (const absent of ['were removed', 'Check the price', 'less than 1 hour']) expect(mail().text).not.toContain(absent)
  })

  it('an applied update adds the removed assignment, the price check and the less-than-1-hour lines', async () => {
    await send({ ...updated, driverName: null, assignmentRemoved: true, priceCheck: true, pickupMovedInsideHour: true })
    const text = mail().text
    expect(text).toContain('No driver was assigned')
    expect(text).toContain('The driver and vehicle were removed')
    expect(text).toContain('Check the price')
    expect(text).toContain('agreed price was not changed')
    expect(text).toContain('less than 1 hour from now')
  })

  it('partner values are flattened to one line, also in the subject', async () => {
    await send({ ...partnerCancelled, bookingReference: 'PRG-1\r\nBcc: evil@example.com', driverName: 'Jan\nX: y\u2028Z' })
    expect(mail().subject).toBe('Cancelled by partner — PRG-1 Bcc: evil@example.com')
    expect(lines()).toContain('Assigned driver: Jan X: y Z')
    expect(lines().some((l) => l.startsWith('Bcc:') || l.startsWith('X:'))).toBe(false)
  })

  it('a long value is clamped to 200 characters', async () => {
    await send({ ...updated, changes: [{ label: 'From', old: 'a'.repeat(500), new: 'b'.repeat(500) }] })
    expect(lines()).toContain(`From: ${'a'.repeat(200)} -> ${'b'.repeat(200)}`)
    sendStub.mockClear()
    await send({ ...partnerCancelled, bookingReference: 'R'.repeat(500) })
    expect(mail().subject).toBe(`Cancelled by partner — ${'R'.repeat(200)}`)
  })

  it('prints at most 40 change lines and counts the rest', async () => {
    const changes = Array.from({ length: 45 }, (_, i) => ({ label: `Field ${i}`, old: 'a', new: 'b' }))
    await send({ ...updated, changes })
    expect(lines().filter((l) => l.startsWith('Field '))).toHaveLength(40)
    expect(lines()).toContain('… and 5 more')
    sendStub.mockClear()
    await send({ ...updated, changes: changes.slice(0, 40) })
    expect(mail().text).not.toContain('more')
  })

  it('MANAGER_EMAIL unset resolves false and logs the kind only', async () => {
    delete process.env.MANAGER_EMAIL
    await expect(send(cancelRefused)).resolves.toBe(false)
    expect(sendStub).not.toHaveBeenCalled()
    expect(errSpy.mock.calls).toEqual([['[email] MANAGER_EMAIL not set, partner alert not sent kind=cancel_refused']])
  })

  it('a Resend error or exception resolves false, never throws and logs the error name only', async () => {
    sendStub.mockResolvedValue({ data: null, error: { name: 'rate_limit_exceeded', message: 'secret Jan' } })
    await expect(send(partnerCancelled)).resolves.toBe(false)
    sendStub.mockRejectedValue(new Error('secret Jan'))
    await expect(send(partnerCancelled)).resolves.toBe(false)
    const logged = JSON.stringify(errSpy.mock.calls)
    expect(logged).toContain('rate_limit_exceeded')
    expect(logged).not.toContain('Jan')
  })
})

// ── Plan 99-09, task 1: the driver is told what changed ───────────────────────────────────────────────────────────

type Updated = Extract<PartnerUpdateOutcome, { status: 'updated' }>

const change = (field: string, before: string | null, after: string | null, driverVisible: boolean) => ({
  field,
  old: before,
  new: after,
  driverVisible,
})

const updatedOutcome = (over: Partial<Updated> = {}): Updated => ({
  status: 'updated',
  reference: 'PRG-U-1',
  bookingStatus: 'assigned',
  eventId: 'ev-u-1',
  changes: [change('pickup_time', '14:30', '15:00', true), change('luggage', '1', '3', false)],
  assignment: { assignmentId: 'as-1', driverId: 'd-1', assignmentStatus: 'accepted' },
  driverNotice: true,
  release: null,
  priceJob: null,
  priceKey: null,
  priceCheck: false,
  pickupMovedInsideHour: false,
  ...over,
})

const changeLogs = () => mockLogEmail.mock.calls.filter((c) => String(c[0].emailType).startsWith('driver_partner_change'))

const stop = (position: number, address: string | null, parts: Record<string, string | null> | null = null) => ({
  position,
  address,
  parts,
})

describe('notifyPartnerUpdate: the assigned driver (D-08, D-11, D-12)', () => {
  it('one push that names the driver-visible changes only', async () => {
    const { reads } = serve()
    await notifyPartnerUpdate({ bookingId: 'b-1', outcome: updatedOutcome() })
    expect(mockPush).toHaveBeenCalledTimes(1)
    expect(mockPush).toHaveBeenCalledWith(expect.anything(), 'd-1', {
      title: 'Trip changed',
      body: 'PRG-U-1: Pickup time changed. Open the trip.',
      url: '/driver/rides/as-1',
      tag: 'partner-change-ev-u-1',
      alert: { kind: 'trip_changed', bookingId: 'b-1', assignmentId: 'as-1', eventKey: 'partner-change:ev-u-1' },
    })
    expect(reads).toContainEqual({ table: 'drivers', column: 'id', value: 'd-1' })
    expect(reads).toContainEqual({ table: 'driver_assignments', column: 'id', value: 'as-1' })
    expect(reads).toContainEqual({ table: 'bookings', column: 'id', value: 'b-1' })
  })

  it('a change of the pickup zone alone: "Pickup time changed", with the trip as stored and no zone anywhere', async () => {
    const outcome = updatedOutcome({ changes: [change('pickup_tz', 'Europe/Prague', 'Europe/London', true)] })
    await notifyPartnerUpdate({ bookingId: 'b-1', outcome })
    expect(mockPush).toHaveBeenCalledWith(
      expect.anything(),
      'd-1',
      expect.objectContaining({ body: 'PRG-U-1: Pickup time changed. Open the trip.' }),
    )
    expect(mockChangeEmail).toHaveBeenCalledWith(
      expect.objectContaining({ changed: ['Pickup time'], pickupDate: '2099-05-10', pickupTime: '15:00' }),
    )
    expect(JSON.stringify([mockPush.mock.calls.map((c) => c[2]), mockChangeEmail.mock.calls])).not.toMatch(/Europe|zone/i)
  })

  it('the "Trip changed" email carries date, time, pickup, drop-off, stops, the labels and the trip link', async () => {
    mockLoadStops.mockResolvedValue(
      new Map([['b-1', [stop(1, 'Teplice'), stop(2, null, { line: null, landmark: 'Castle', city: 'Pirna' })]]]),
    )
    await notifyPartnerUpdate({ bookingId: 'b-1', outcome: updatedOutcome() })
    expect(changeLogs()).toEqual([
      [{ bookingId: 'b-1', emailType: 'driver_partner_change:ev-u-1', recipient: 'driver@example.com' }],
    ])
    expect(mockLoadStops).toHaveBeenCalledWith(['b-1'])
    expect(mockChangeEmail).toHaveBeenCalledTimes(1)
    expect(mockChangeEmail).toHaveBeenCalledWith({
      driverEmail: 'driver@example.com',
      bookingReference: 'PRG-U-1',
      pickupDate: '2099-05-10',
      pickupTime: '15:00',
      originAddress: 'Prague Airport (PRG)',
      destinationAddress: 'Dresden, Germany',
      stops: ['Teplice', 'Castle, Pirna'],
      changed: ['Pickup time'],
      tripUrl: 'https://rideprestigo.com/driver/trip/tok-1',
    })
    expect(mockDriverEmail).not.toHaveBeenCalled()
    const logged = mockLogEmail.mock.calls.findIndex((c) => String(c[0].emailType).startsWith('driver_partner_change'))
    expect(mockLogEmail.mock.invocationCallOrder[logged]).toBeLessThan(mockChangeEmail.mock.invocationCallOrder[0])
  })

  it('a changed phone number or e-mail is in neither the push nor the driver email (D-14)', async () => {
    await notifyPartnerUpdate({
      bookingId: 'b-1',
      outcome: updatedOutcome({
        changes: [
          change('pickup_time', '14:30', '15:00', true),
          change('passenger_contacts', '1. old@example.com +420111222333', '1. new@example.com +420999888777', false),
          change('note:trip', null, 'call +420 999 888 777', false),
          change('passenger_names', '1. Anna Novak', '1. Anna Smith', true),
        ],
      }),
    })
    const sent = JSON.stringify([mockPush.mock.calls.map((c) => c[2]), mockChangeEmail.mock.calls])
    expect(sent).toContain('Pickup time, Passengers')
    for (const secret of ['new@example.com', 'old@example.com', '999888777', '999 888 777', 'Anna', 'Smith', 'call']) {
      expect(sent).not.toContain(secret)
    }
  })

  const silent: Array<[string, Partial<Updated>]> = [
    ['nothing he can see changed (driverNotice false)', { driverNotice: false }],
    ['a pending (offered, not accepted) assignment', { assignment: { assignmentId: 'as-1', driverId: 'd-1', assignmentStatus: 'pending' } }],
    ['no assignment', { assignment: null }],
    ['an accepted assignment without a driver', { assignment: { assignmentId: 'as-1', driverId: null, assignmentStatus: 'accepted' } }],
    ['only office-only changes, whatever the flag says', { changes: [change('luggage', '1', '3', false)] }],
  ]
  for (const [name, over] of silent) {
    it(`${name}: no push and no driver email`, async () => {
      await notifyPartnerUpdate({ bookingId: 'b-1', outcome: updatedOutcome(over) })
      expect(mockPush).not.toHaveBeenCalled()
      expect(mockChangeEmail).not.toHaveBeenCalled()
      expect(changeLogs()).toEqual([])
    })
  }

  it('a refused update and the answers that changed nothing tell the driver nothing', async () => {
    const outcomes: PartnerUpdateOutcome[] = [
      { status: 'refused', reason: 'too_close', reference: 'PRG-U-1', bookingStatus: 'assigned', eventId: 'ev-u-2', changes: [change('pickup_time', '14:30', '15:00', true)] },
      { status: 'unchanged', reference: 'PRG-U-1', bookingStatus: 'assigned', priceKey: null },
      { status: 'closed' },
    ]
    for (const outcome of outcomes) await notifyPartnerUpdate({ bookingId: 'b-1', outcome })
    expect(mockPush).not.toHaveBeenCalled()
    expect(mockChangeEmail).not.toHaveBeenCalled()
  })

  it('a suppressed duplicate (logEmail false) sends no driver email', async () => {
    mockLogEmail.mockResolvedValue(false)
    await notifyPartnerUpdate({ bookingId: 'b-1', outcome: updatedOutcome() })
    expect(mockChangeEmail).not.toHaveBeenCalled()
  })

  it('unreadable stops are said so, never silently left out', async () => {
    mockLoadStops.mockRejectedValue(new Error('booking stops read failed'))
    await notifyPartnerUpdate({ bookingId: 'b-1', outcome: updatedOutcome() })
    expect(mockChangeEmail).toHaveBeenCalledWith(expect.objectContaining({ stops: ['Open the trip to see the stops'] }))
  })

  it('an unreadable booking: the push still goes, no email with empty details, only the code is logged', async () => {
    serve({ bookingError: true })
    await notifyPartnerUpdate({ bookingId: 'b-1', outcome: updatedOutcome() })
    expect(mockPush).toHaveBeenCalledTimes(1)
    expect(mockChangeEmail).not.toHaveBeenCalled()
    const logged = JSON.stringify(errSpy.mock.calls)
    expect(logged).toContain('XX003')
    expect(logged).not.toContain('secret row text')
  })

  it('a rejected push does not stop the email; failing reads and senders never escape and log no partner text', async () => {
    mockPush.mockRejectedValue(new Error('secret endpoint'))
    await expect(notifyPartnerUpdate({ bookingId: 'b-1', outcome: updatedOutcome() })).resolves.toEqual({ complete: false })
    expect(mockChangeEmail).toHaveBeenCalledTimes(1)
    mockChangeEmail.mockRejectedValue(new Error('secret driver@example.com'))
    await expect(notifyPartnerUpdate({ bookingId: 'b-1', outcome: updatedOutcome() })).resolves.toEqual({ complete: false })
    mockFrom.mockImplementation(() => {
      throw new Error('secret driver@example.com')
    })
    await expect(notifyPartnerUpdate({ bookingId: 'b-1', outcome: updatedOutcome() })).resolves.toEqual({ complete: false })
    const logged = JSON.stringify(errSpy.mock.calls)
    expect(errSpy.mock.calls.length).toBeGreaterThan(0)
    for (const secret of ['secret', 'driver@example.com', 'Jan', 'Dresden']) expect(logged).not.toContain(secret)
  })
})

describe('the "Trip changed" driver email (D-11)', () => {
  type Email = typeof import('@/lib/email')
  const actual = () => vi.importActual<Email>('@/lib/email')
  const data = {
    driverEmail: 'driver@example.com',
    bookingReference: 'PRG-U-1',
    pickupDate: '2099-05-10',
    pickupTime: '15:00',
    originAddress: 'Airport <script>"x"</script>',
    destinationAddress: 'Dresden & Pirna',
    stops: ['Teplice <b>'],
    changed: ['Pickup time', 'Stops'],
    tripUrl: 'https://rideprestigo.com/driver/trip/tok-1',
  }

  it('says what changed, shows the new details, escapes every value and links the trip', async () => {
    const html = (await actual()).buildDriverPartnerChangeEmailHtml(data)
    expect(html).toContain('Trip changed')
    expect(html).toContain('The partner changed this trip: Pickup time, Stops.')
    expect(html).toContain('You still have this trip; the details below are the new ones.')
    for (const label of ['Booking Reference', 'Pickup', 'From', 'To', 'Stops', 'OPEN TRIP']) expect(html).toContain(label)
    expect(html).toContain('10 May 2099 at 15:00')
    expect(html).not.toContain('(Prague)')
    expect(html).not.toContain('<script>')
    expect(html).toContain('Airport &lt;script&gt;&quot;x&quot;&lt;/script&gt;')
    expect(html).toContain('Dresden &amp; Pirna')
    expect(html).toContain('Teplice &lt;b&gt;')
    expect(html).not.toMatch(/passenger|phone|note|name sign|driver@example\.com/i)
  })

  it('leaves out the empty rows and a link that is not https', async () => {
    const html = (await actual()).buildDriverPartnerChangeEmailHtml({
      ...data,
      destinationAddress: null,
      stops: [],
      changed: ['Duration'],
      tripUrl: 'javascript:alert(1)',
    })
    expect(html).not.toContain('>To<')
    expect(html).not.toContain('>Stops<')
    expect(html).not.toContain('OPEN TRIP')
    expect(html).not.toContain('javascript:')
  })

  it('is sent to the driver with the reference in the subject and never throws', async () => {
    const { sendDriverPartnerChangeEmail } = await actual()
    await expect(sendDriverPartnerChangeEmail(data)).resolves.toBe(true)
    expect(sendStub.mock.calls[0][0]).toMatchObject({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: ['driver@example.com'],
      subject: 'Trip changed — PRG-U-1',
    })
    sendStub.mockResolvedValue({ data: null, error: { name: 'rate_limit_exceeded', message: 'secret driver@example.com' } })
    await expect(sendDriverPartnerChangeEmail(data)).resolves.toBe(false)
    sendStub.mockRejectedValue(new Error('secret driver@example.com'))
    await expect(sendDriverPartnerChangeEmail(data)).resolves.toBe(false)
    expect(JSON.stringify(errSpy.mock.calls)).not.toContain('secret')
  })
})

// ── Plan 99-09, task 2: the office and the removed driver ─────────────────────────────────────────────────────────

const RELEASE = {
  bookingId: 'b-1',
  reference: 'PRG-U-1',
  assignmentId: 'as-9',
  driverId: 'd-9',
  previousStatus: 'assigned',
  pickupDate: '2099-05-10',
  pickupTime: '14:30',
}

const released = (over: Partial<Updated> = {}): Updated =>
  updatedOutcome({
    bookingStatus: 'confirmed',
    changes: [change('vehicle_class', 'business', 'first_class', false)],
    assignment: null,
    driverNotice: false,
    release: RELEASE,
    ...over,
  })

const refusedUpdate: Extract<PartnerUpdateOutcome, { status: 'refused' }> = {
  status: 'refused',
  reason: 'too_close',
  reference: 'PRG-U-1',
  bookingStatus: 'assigned',
  eventId: 'ev-u-2',
  changes: [
    change('pickup_time', '14:30', '15:00', true),
    change('passenger_contacts', '1. old@example.com +420111222333', '1. new@example.com +420999888777', false),
  ],
}

const officeUpdateLogs = () =>
  mockLogEmail.mock.calls.filter((c) => /^partner_(changed|update_refused)/.test(String(c[0].emailType)))

describe('notifyPartnerUpdate: the office (D-07, D-09, D-14, D-16, D-18)', () => {
  it('an applied update sends one alert with office labels, the driver and every flag, deduplicated per event', async () => {
    await notifyPartnerUpdate({
      bookingId: 'b-1',
      outcome: updatedOutcome({ priceCheck: true, pickupMovedInsideHour: true }),
    })
    expect(officeUpdateLogs()).toEqual([
      [{ bookingId: 'b-1', emailType: 'partner_changed:ev-u-1', recipient: 'office@example.com' }],
    ])
    expect(mockOfficeAlert).toHaveBeenCalledTimes(1)
    expect(mockOfficeAlert).toHaveBeenCalledWith({
      kind: 'updated',
      bookingReference: 'PRG-U-1',
      changes: [
        { label: 'Pickup time', old: '14:30', new: '15:00' },
        { label: 'Luggage', old: '1', new: '3' },
      ],
      driverName: 'Jan',
      driverNotified: true,
      assignmentRemoved: false,
      priceCheck: true,
      pickupMovedInsideHour: true,
    })
    const logged = mockLogEmail.mock.calls.findIndex((c) => String(c[0].emailType).startsWith('partner_changed'))
    expect(mockLogEmail.mock.invocationCallOrder[logged]).toBeLessThan(mockOfficeAlert.mock.invocationCallOrder[0])
  })

  it('without an assignment the driver name is null and nobody was told', async () => {
    await notifyPartnerUpdate({ bookingId: 'b-1', outcome: updatedOutcome({ assignment: null, driverNotice: false }) })
    expect(mockOfficeAlert).toHaveBeenCalledWith(expect.objectContaining({ driverName: null, driverNotified: false }))
  })

  it('a changed phone number or e-mail never reaches the alert (D-14)', async () => {
    const contacts = change('passenger_contacts', '1. old@example.com +420111222333', '1. new@example.com +420999888777', false)
    const note = change('note:trip', 'Call +420 999 888 777 or new@example.com at gate 3', 'Ring 00420 111 222 333 on 2099-05-10', false)
    await notifyPartnerUpdate({ bookingId: 'b-1', outcome: updatedOutcome({ changes: [contacts, note] }) })
    await notifyPartnerUpdate({ bookingId: 'b-1', outcome: { ...refusedUpdate, changes: [contacts, note] } })
    expect(mockOfficeAlert).toHaveBeenCalledTimes(2)
    for (const [alert] of mockOfficeAlert.mock.calls) {
      expect(alert.changes[0]).toEqual({ label: 'Passenger contacts', old: null, new: 'changed (open the booking)' })
      expect(alert.changes[1].old).toBe('Call [contact, open the booking] or [contact, open the booking] at gate 3')
      expect(alert.changes[1].new).toBe('Ring [contact, open the booking] on 2099-05-10')
      const sent = JSON.stringify(alert)
      for (const secret of ['example.com', '420111', '999888777', '999 888', '111 222']) expect(sent).not.toContain(secret)
    }
  })

  it('the contacts line of the office mail reads "Passenger contacts: changed (open the booking)"', async () => {
    await notifyPartnerUpdate({ bookingId: 'b-1', outcome: refusedUpdate })
    const { sendGnetPartnerChangeAlert } = await vi.importActual<typeof import('@/lib/email')>('@/lib/email')
    await sendGnetPartnerChangeAlert(mockOfficeAlert.mock.calls[0][0])
    const lines = (sendStub.mock.calls[0][0] as { text: string }).text.split('\n')
    expect(lines).toContain('Passenger contacts: changed (open the booking)')
    expect(lines).toContain('Pickup time: was 14:30 -> asked for 15:00')
  })

  it('a refused update sends the office what was asked for, and the driver nothing', async () => {
    await notifyPartnerUpdate({ bookingId: 'b-1', outcome: refusedUpdate })
    expect(officeUpdateLogs()).toEqual([
      [{ bookingId: 'b-1', emailType: 'partner_update_refused:ev-u-2', recipient: 'office@example.com' }],
    ])
    expect(mockOfficeAlert).toHaveBeenCalledWith({
      kind: 'update_refused',
      bookingReference: 'PRG-U-1',
      reason: 'too_close',
      bookingStatus: 'assigned',
      changes: [
        { label: 'Pickup time', old: '14:30', new: '15:00' },
        { label: 'Passenger contacts', old: null, new: 'changed (open the booking)' },
      ],
    })
    expect(mockPush).not.toHaveBeenCalled()
    expect(mockChangeEmail).not.toHaveBeenCalled()
    expect(mockRemovedEmail).not.toHaveBeenCalled()
  })

  it('a suppressed duplicate (logEmail false) sends no office mail', async () => {
    mockLogEmail.mockResolvedValue(false)
    await notifyPartnerUpdate({ bookingId: 'b-1', outcome: updatedOutcome() })
    await notifyPartnerUpdate({ bookingId: 'b-1', outcome: refusedUpdate })
    expect(mockOfficeAlert).not.toHaveBeenCalled()
  })

  it('unchanged and closed tell the office nothing', async () => {
    await notifyPartnerUpdate({ bookingId: 'b-1', outcome: { status: 'unchanged', reference: 'PRG-U-1', bookingStatus: 'assigned', priceKey: null } })
    await notifyPartnerUpdate({ bookingId: 'b-1', outcome: { status: 'closed' } })
    expect(mockOfficeAlert).not.toHaveBeenCalled()
    expect(mockLogEmail).not.toHaveBeenCalled()
  })
})

describe('notifyPartnerUpdate: the removed driver (D-09)', () => {
  it('is told why by push and by the trip-removed email, and no second audit row is written', async () => {
    const { inserts } = serve()
    await notifyPartnerUpdate({ bookingId: 'b-1', outcome: released() })
    expect(mockPush).toHaveBeenCalledTimes(1)
    expect(mockPush).toHaveBeenCalledWith(expect.anything(), 'd-9', {
      title: 'Trip removed',
      body: 'PRG-U-1 was taken off your list: the partner changed the vehicle class.',
      url: '/driver/rides',
      tag: 'trip-removed-b-1',
      alert: { kind: 'trip_removed', bookingId: 'b-1', assignmentId: 'as-9', eventKey: 'removed:as-9' },
    })
    expect(mockLogEmail).toHaveBeenCalledWith({ bookingId: 'b-1', emailType: 'fleet_release:as-9', recipient: 'driver@example.com' })
    expect(mockRemovedEmail).toHaveBeenCalledTimes(1)
    expect(mockRemovedEmail).toHaveBeenCalledWith({
      driverEmail: 'driver@example.com',
      bookingReference: 'PRG-U-1',
      pickupDate: '2099-05-10',
      pickupTime: '14:30',
      reason: 'partner_class_change',
    })
    expect(mockChangeEmail).not.toHaveBeenCalled()
    expect(inserts).toEqual([])
  })

  it('the office hears the assignment was removed and whose it was', async () => {
    const { reads } = serve()
    await notifyPartnerUpdate({ bookingId: 'b-1', outcome: released() })
    expect(reads).toContainEqual({ table: 'drivers', column: 'id', value: 'd-9' })
    expect(mockOfficeAlert).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'updated', driverName: 'Jan', driverNotified: false, assignmentRemoved: true }),
    )
  })

  it('a failing release notice, log or alert never escapes and never stops the other parts', async () => {
    mockPush.mockRejectedValue(new Error('secret endpoint'))
    mockRemovedEmail.mockRejectedValue(new Error('secret driver@example.com'))
    await expect(notifyPartnerUpdate({ bookingId: 'b-1', outcome: released() })).resolves.toEqual({ complete: false })
    expect(mockOfficeAlert).toHaveBeenCalledTimes(1)
    mockOfficeAlert.mockRejectedValue(new Error('secret office@example.com'))
    await expect(notifyPartnerUpdate({ bookingId: 'b-1', outcome: released() })).resolves.toEqual({ complete: false })
    mockLogEmail.mockRejectedValue(new Error('secret office@example.com'))
    await expect(notifyPartnerUpdate({ bookingId: 'b-1', outcome: refusedUpdate })).resolves.toEqual({ complete: false })
    expect(JSON.stringify(errSpy.mock.calls)).not.toContain('secret')
  })

  it('a release made by the office (no options) keeps the Phase 98 text and its audit row', async () => {
    const { inserts } = serve()
    await notifyReleasedDrivers([RELEASE])
    expect(mockPush).toHaveBeenCalledWith(
      expect.anything(),
      'd-9',
      expect.objectContaining({ body: 'PRG-U-1 was taken off your list by the office.' }),
    )
    expect(inserts).toEqual([
      {
        table: 'booking_edit_audit_log',
        rows: [
          { booking_id: 'b-1', field: 'fleet_release', old_value: 'assigned', new_value: 'Driver and vehicle removed: vehicle switched off', operator_id: null },
        ],
      },
    ])
  })
})

describe('sendGnetPartnerChangeAlert: whether the driver was told (D-16)', () => {
  const alert = {
    kind: 'updated' as const,
    bookingReference: 'PRG-1',
    changes: [{ label: 'Pickup time', old: '14:30', new: '15:00' }],
    driverName: 'Jan',
    driverNotified: true,
    assignmentRemoved: false,
    priceCheck: false,
    pickupMovedInsideHour: false,
  }
  const textOf = async (over: Partial<typeof alert> | { driverName: null }) => {
    const { sendGnetPartnerChangeAlert } = await vi.importActual<typeof import('@/lib/email')>('@/lib/email')
    sendStub.mockClear()
    await sendGnetPartnerChangeAlert({ ...alert, ...over })
    return (sendStub.mock.calls[0][0] as { text: string }).text.split('\n')
  }

  it('says yes, no, or that the removed driver is told', async () => {
    expect(await textOf({})).toContain('Driver told about the change: yes')
    expect(await textOf({ driverNotified: false })).toContain(
      'Driver told about the change: no (nothing he sees changed, or he has not accepted the trip)',
    )
    const removed = await textOf({ driverNotified: false, assignmentRemoved: true })
    expect(removed).toContain('The removed driver is told that the trip was taken off his list.')
    expect(removed.some((l) => l.startsWith('Driver told about the change'))).toBe(false)
    const none = await textOf({ driverName: null })
    expect(none.some((l) => l.startsWith('Driver told about the change'))).toBe(false)
  })
})

// ── Plan 99-16: the notified_at stamp (CR-01) ─────────────────────────────────────────────────────────────────────

const stampOf = (eventId: string) => ({
  table: 'gnet_partner_events',
  values: { notified_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) },
  filters: [['eq', 'id', eventId], ['is', 'notified_at', null]],
})

/** logEmail answers "already logged" and the earlier send is on record as accepted. */
function suppressedAsSent() {
  mockLogEmail.mockResolvedValue(false)
  emailLog.acceptAll = true
}

const cancel = (outcome: PartnerCancelOutcome) => () => notifyPartnerCancel({ bookingId: 'b-1', outcome })
const update = (outcome: PartnerUpdateOutcome) => () => notifyPartnerUpdate({ bookingId: 'b-1', outcome })

describe('the notified_at stamp: a complete notice (99-16, CR-01)', () => {
  const complete: Array<[string, () => Promise<unknown>, string]> = [
    ['a cancelled trip', cancel(cancelled()), 'ev-1'],
    ['a refused cancel', cancel(refused), 'ev-2'],
    ['an applied update', update(updatedOutcome()), 'ev-u-1'],
    ['an applied update with a removed driver', update(released()), 'ev-u-1'],
    ['a refused update', update(refusedUpdate), 'ev-u-2'],
  ]
  it.each(complete)('%s: stamped once, after the last step', async (_name, run, eventId) => {
    const { stamps } = serve()
    await expect(run()).resolves.toEqual({ complete: true })
    expect(stamps).toEqual([stampOf(eventId)])
    expect(mockStamp.mock.invocationCallOrder[0]).toBeGreaterThan(mockOfficeAlert.mock.invocationCallOrder[0])
  })

  const nothingToDo: Array<[string, World, () => void, () => Promise<unknown>]> = [
    ['no assignment', {}, () => {}, cancel(cancelled({ assignment: null }))],
    ['an offered, not accepted, driver', {}, () => {}, cancel(cancelled({ assignment: { assignmentId: 'as-1', driverId: 'd-1', assignmentStatus: 'pending' } }))],
    ['a driver without an e-mail', { drivers: { email: null, name: 'Jan' } }, () => {}, cancel(cancelled())],
    ['every e-mail already accepted and suppressed by the email log', {}, () => suppressedAsSent(), cancel(cancelled())],
    [
      'no MANAGER_EMAIL (the sender answers false)',
      {},
      () => {
        delete process.env.MANAGER_EMAIL
        mockOfficeAlert.mockResolvedValue(false)
      },
      cancel(refused),
    ],
    ['a removed driver without an e-mail', { releaseEmail: null }, () => {}, update(released())],
    ['a removed-driver e-mail already accepted and suppressed by the email log', {}, () => suppressedAsSent(), update(released())],
  ]
  it.each(nothingToDo)('nothing to do counts as done: %s', async (_name, world, arrange, run) => {
    const { stamps } = serve(world)
    arrange()
    await expect(run()).resolves.toEqual({ complete: true })
    expect(stamps).toHaveLength(1)
  })

  it('an answer without an event stamps nothing', async () => {
    const { stamps } = serve()
    const runs = [
      cancel({ status: 'replay', reference: 'PRG-C-1' }),
      cancel({ status: 'finished', reference: 'PRG-C-1' }),
      cancel({ status: 'not_gnet' }),
      update({ status: 'unchanged', reference: 'PRG-U-1', bookingStatus: 'assigned', priceKey: null }),
      update({ status: 'past', reference: 'PRG-U-1', bookingStatus: 'pending' }),
      update({ status: 'closed' }),
    ]
    for (const run of runs) await expect(run()).resolves.toEqual({ complete: true })
    expect(stamps).toEqual([])
  })

  it.each(['answer', 'throw'] as const)('a failed stamp (%s) is logged with a fixed code and never throws', async (stampError) => {
    serve({ stampError })
    await expect(notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() })).resolves.toEqual({ complete: true })
    const logged = JSON.stringify(errSpy.mock.calls)
    expect(logged).toContain('notified stamp failed')
    expect(logged).not.toContain('secret')
  })
})

describe('the notified_at stamp: a failed step leaves the event unsent (99-16, CR-01)', () => {
  const failing: Array<[string, World, () => void, () => Promise<unknown>]> = [
    ['the driver "Trip cancelled" e-mail is not accepted', {}, () => mockDriverEmail.mockResolvedValue(false), cancel(cancelled())],
    ['the office mail of a cancel is not accepted', {}, () => mockOfficeAlert.mockResolvedValue(false), cancel(cancelled())],
    ['the office mail of a refused cancel is not accepted', {}, () => mockOfficeAlert.mockResolvedValue(false), cancel(refused)],
    ['the office mail of a refused update is not accepted', {}, () => mockOfficeAlert.mockResolvedValue(false), update(refusedUpdate)],
    ['the office mail of an applied update is not accepted', {}, () => mockOfficeAlert.mockResolvedValue(false), update(updatedOutcome())],
    ['the "Trip changed" e-mail is not accepted', {}, () => mockChangeEmail.mockResolvedValue(false), update(updatedOutcome())],
    ['the driver push throws', {}, () => mockPush.mockRejectedValue(new Error('x')), cancel(cancelled())],
    ['the email log throws', {}, () => mockLogEmail.mockRejectedValue(new Error('x')), cancel(refused)],
    ['the driver row cannot be read', { driversError: true }, () => {}, cancel(cancelled())],
    ['the booking of a "Trip changed" e-mail cannot be read', { bookingError: true }, () => {}, update(updatedOutcome())],
    ['the removed-driver e-mail is not accepted', {}, () => mockRemovedEmail.mockResolvedValue(false), update(released())],
    ['the removed-driver e-mail throws', {}, () => mockRemovedEmail.mockRejectedValue(new Error('x')), update(released())],
    ['the removed driver cannot be read', { releaseReadError: true }, () => {}, update(released())],
  ]
  it.each(failing)('%s: no stamp', async (_name, world, arrange, run) => {
    const { stamps } = serve(world)
    arrange()
    await expect(run()).resolves.toEqual({ complete: false })
    expect(stamps).toEqual([])
    // The other parts still ran: the office is tried whatever happened to a driver.
    expect(JSON.stringify(errSpy.mock.calls)).not.toContain('secret')
  })
})

/** The real lib/email-log.ts over the in-memory email_log, with a clock the test moves. */
async function realEmailLog() {
  const actual = await vi.importActual<typeof import('@/lib/email-log')>('@/lib/email-log')
  mockLogEmail.mockImplementation(actual.logEmail)
  vi.useFakeTimers({ toFake: ['Date'] })
  let now = Date.parse('2099-05-10T10:00:00Z')
  vi.setSystemTime(now)
  return {
    pass: (minutes: number) => {
      now += minutes * 60_000
      vi.setSystemTime(now)
    },
  }
}

describe('the notices are at-least-once: declared limits (99-16)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('overlap: two runs whose email-log check both passed send the e-mail twice; both pushes carry the same tag', async () => {
    // The log checks and then inserts, so a catch-up that overlaps the first request's own after() can pass too.
    mockLogEmail.mockResolvedValue(true)
    await Promise.all([cancel(cancelled())(), cancel(cancelled())()])
    expect(mockDriverEmail).toHaveBeenCalledTimes(2)
    expect(mockPush).toHaveBeenCalledTimes(2)
    expect(mockPush.mock.calls.map((c) => c[2].tag)).toEqual(['partner-cancel-b-1', 'partner-cancel-b-1'])
  })

  it('a step that keeps failing: each repeat after 10 minutes sends the steps that had worked again', async () => {
    const clock = await realEmailLog()
    const { stamps } = serve()
    mockOfficeAlert.mockResolvedValue(false)
    await expect(cancel(cancelled())()).resolves.toEqual({ complete: false })
    clock.pass(11)
    await expect(cancel(cancelled())()).resolves.toEqual({ complete: false })
    expect(mockDriverEmail).toHaveBeenCalledTimes(2)
    expect(mockOfficeAlert).toHaveBeenCalledTimes(2)
    expect(stamps).toEqual([])
  })
})

describe('a failed send does not block its own retry inside 10 minutes (CR-01)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const lost: Array<[string, typeof mockOfficeAlert, () => Promise<unknown>, string]> = [
    ['the office mail of a cancel', mockOfficeAlert, cancel(cancelled()), 'ev-1'],
    ['the office mail of a refused cancel', mockOfficeAlert, cancel(refused), 'ev-2'],
    ['the office mail of an applied update', mockOfficeAlert, update(updatedOutcome()), 'ev-u-1'],
    ['the office mail of a refused update', mockOfficeAlert, update(refusedUpdate), 'ev-u-2'],
    ['the driver "Trip cancelled" e-mail', mockDriverEmail, cancel(cancelled()), 'ev-1'],
    ['the driver "Trip changed" e-mail', mockChangeEmail, update(updatedOutcome()), 'ev-u-1'],
    ['the "Trip removed" e-mail', mockRemovedEmail, update(released()), 'ev-u-1'],
  ]

  it.each(lost)('%s: the repeat sends it again and the event is stamped only then', async (_name, sender, run, eventId) => {
    const clock = await realEmailLog()
    const { stamps } = serve()
    sender.mockResolvedValueOnce(false)
    await expect(run()).resolves.toEqual({ complete: false })
    expect(stamps).toEqual([])
    clock.pass(1)
    await expect(run()).resolves.toEqual({ complete: true })
    expect(sender).toHaveBeenCalledTimes(2)
    expect(stamps).toEqual([stampOf(eventId)])
  })

  it.each(lost)('%s: a sender that throws is sent again too', async (_name, sender, run, eventId) => {
    await realEmailLog()
    const { stamps } = serve()
    sender.mockRejectedValueOnce(new Error('secret driver@example.com'))
    await expect(run()).resolves.toEqual({ complete: false })
    await expect(run()).resolves.toEqual({ complete: true })
    expect(sender).toHaveBeenCalledTimes(2)
    expect(stamps).toEqual([stampOf(eventId)])
  })

  it.each(lost)('%s: once accepted, a repeat inside 10 minutes sends no second e-mail', async (_name, sender, run) => {
    await realEmailLog()
    await expect(run()).resolves.toEqual({ complete: true })
    await expect(run()).resolves.toEqual({ complete: true })
    expect(sender).toHaveBeenCalledTimes(1)
  })

  it('only the failed step is sent again: the e-mail that went out is not doubled', async () => {
    await realEmailLog()
    const { stamps } = serve()
    mockOfficeAlert.mockResolvedValueOnce(false)
    await cancel(cancelled())()
    await cancel(cancelled())()
    expect(mockDriverEmail).toHaveBeenCalledTimes(1)
    expect(mockOfficeAlert).toHaveBeenCalledTimes(2)
    expect(stamps).toEqual([stampOf('ev-1')])
  })

  it('a repeat that arrives while the first send is still on its way does not stamp the event', async () => {
    await realEmailLog()
    const { stamps } = serve()
    let finish: (accepted: boolean) => void = () => {}
    mockOfficeAlert.mockImplementationOnce(() => new Promise<boolean>((resolve) => (finish = resolve)))
    const first = cancel(refused)()
    await vi.waitFor(() => expect(mockOfficeAlert).toHaveBeenCalledTimes(1))
    await expect(cancel(refused)()).resolves.toEqual({ complete: false })
    finish(false)
    await expect(first).resolves.toEqual({ complete: false })
    expect(stamps).toEqual([])
    await expect(cancel(refused)()).resolves.toEqual({ complete: true })
    expect(stamps).toEqual([stampOf('ev-2')])
  })

  it('a database that refuses to remove the row does not throw, is logged with a code, and nothing is stamped', async () => {
    await realEmailLog()
    const { stamps } = serve()
    emailLog.failing.delete = 'throw'
    mockOfficeAlert.mockResolvedValue(false)
    await expect(cancel(refused)()).resolves.toEqual({ complete: false })
    await expect(cancel(refused)()).resolves.toEqual({ complete: false })
    expect(mockOfficeAlert).toHaveBeenCalledTimes(1)
    expect(stamps).toEqual([])
    const logged = JSON.stringify(errSpy.mock.calls)
    expect(logged).toContain('code=thrown')
    expect(logged).not.toContain('secret')
    expect(logged).not.toContain('office@example.com')
  })
})

// ── Plan 100-15: a real driver hears nothing about a test reservation (D-09); the test driver still does (D-08) ─────

describe('Phase 100 (D-09): the partner notices of a test reservation', () => {
  interface Notice {
    name: string
    run: () => Promise<{ complete: boolean }>
    eventId: string
    email: () => ReturnType<typeof vi.fn>
  }
  const notices: Notice[] = [
    {
      name: 'partner CANCEL',
      run: () => notifyPartnerCancel({ bookingId: 'b-1', outcome: cancelled() }),
      eventId: 'ev-1',
      email: () => mockDriverEmail,
    },
    {
      name: 'partner UPDATE',
      run: () => notifyPartnerUpdate({ bookingId: 'b-1', outcome: updatedOutcome() }),
      eventId: 'ev-u-1',
      email: () => mockChangeEmail,
    },
    {
      name: 'removed driver',
      run: () => notifyPartnerUpdate({ bookingId: 'b-1', outcome: released() }),
      eventId: 'ev-u-1',
      email: () => mockRemovedEmail,
    },
  ]
  const driverMailLogs = () =>
    mockLogEmail.mock.calls.filter((c) => /^(driver_|fleet_release)/.test(String(c[0].emailType)))

  let logSpy: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  })
  afterEach(() => {
    logSpy.mockRestore()
  })

  describe.each(notices)('$name', ({ run, eventId, email }) => {
    it('test reservation, real driver: no push, no e-mail, no log row; the office is told and the event stamped', async () => {
      const { stamps } = serve({ bookingIsTest: true })
      await expect(run()).resolves.toEqual({ complete: true })
      expect(mockPush).not.toHaveBeenCalled()
      expect(email()).not.toHaveBeenCalled()
      expect(driverMailLogs()).toEqual([])
      expect(mockOfficeAlert).toHaveBeenCalledTimes(1)
      expect(stamps).toEqual([stampOf(eventId)])
    })

    it('the skip leaves one log line with the booking id and a code only', async () => {
      serve({ bookingIsTest: true })
      await run()
      expect(logSpy.mock.calls).toHaveLength(1)
      expect(logSpy.mock.calls[0]).toHaveLength(1)
      expect(logSpy.mock.calls[0][0]).toMatch(/^\[[a-z-]+\] [a-z ]+ skipped booking=b-1 code=test_booking_real_driver$/)
    })

    it.each<[string, World]>([
      ['test reservation, test driver (D-08)', { bookingIsTest: true, driverIsTest: true }],
      ['real reservation, real driver', {}],
      ['the booking flag cannot be read', { bookingIsTest: true, flagError: 'bookings' }],
      ['the driver flag cannot be read', { bookingIsTest: true, flagError: 'drivers' }],
    ])('%s: push and e-mail are sent', async (_case, world) => {
      const { stamps } = serve(world)
      await expect(run()).resolves.toEqual({ complete: true })
      expect(mockPush).toHaveBeenCalledTimes(1)
      expect(email()).toHaveBeenCalledTimes(1)
      expect(mockOfficeAlert).toHaveBeenCalledTimes(1)
      expect(stamps).toEqual([stampOf(eventId)])
      expect(JSON.stringify(errSpy.mock.calls)).not.toContain('secret')
    })
  })
})

// ── Plan 100-15, task 2: the office subject of a test reservation starts with "[TEST] " (D-11) ──────────────────────

describe('Phase 100 (D-11): "[TEST] " in the partner change alerts', () => {
  type Email = typeof import('@/lib/email')
  type Alert = Parameters<Email['sendGnetPartnerChangeAlert']>[0]
  const pickup = { pickupDate: '2099-05-10', pickupTime: '14:30' }

  const subjects: Array<[string, Alert, string]> = [
    [
      'cancel_refused',
      { kind: 'cancel_refused', bookingReference: 'PRG-1', reason: 'too_close', bookingStatus: 'confirmed', ...pickup },
      'URGENT: partner asked to cancel, refused — PRG-1',
    ],
    [
      'cancelled',
      { kind: 'cancelled', bookingReference: 'PRG-1', driverName: 'Jan', previousStatus: 'assigned', ...pickup },
      'Cancelled by partner — PRG-1',
    ],
    [
      'update_refused',
      { kind: 'update_refused', bookingReference: 'PRG-1', reason: 'too_close', bookingStatus: 'assigned', changes: [] },
      'Partner asked for a change, refused — PRG-1',
    ],
    [
      'updated',
      {
        kind: 'updated',
        bookingReference: 'PRG-1',
        changes: [],
        driverName: 'Jan',
        driverNotified: true,
        assignmentRemoved: false,
        priceCheck: false,
        pickupMovedInsideHour: false,
      },
      'Changed by partner — PRG-1',
    ],
  ]

  it.each(subjects)('%s: prefixed for a test reservation only, the body unchanged', async (_kind, data, subject) => {
    const { sendGnetPartnerChangeAlert } = await vi.importActual<Email>('@/lib/email')
    await sendGnetPartnerChangeAlert({ ...data, isTest: true })
    await sendGnetPartnerChangeAlert({ ...data, isTest: false })
    await sendGnetPartnerChangeAlert(data)
    const mails = sendStub.mock.calls.map((c) => c[0] as { subject: string; text: string })
    expect(mails.map((m) => m.subject)).toEqual([`[TEST] ${subject}`, subject, subject])
    expect(mails[0].text).toBe(mails[2].text)
  })

  const notices: Array<[string, () => Promise<unknown>]> = [
    ['a refused cancel', cancel(refused)],
    ['an accepted cancel', cancel(cancelled())],
    ['a refused update', update(refusedUpdate)],
    ['an applied update', update(updatedOutcome())],
  ]

  it.each(notices)('%s: the notice module passes the flag of a test reservation, and only then', async (_name, run) => {
    serve({ bookingIsTest: true, driverIsTest: true })
    await run()
    expect(mockOfficeAlert.mock.calls[0][0]).toHaveProperty('isTest', true)
    mockOfficeAlert.mockClear()
    serve()
    await run()
    expect(mockOfficeAlert.mock.calls[0][0].isTest).toBeUndefined()
    mockOfficeAlert.mockClear()
    serve({ bookingIsTest: true, flagError: 'bookings' })
    await run()
    expect(mockOfficeAlert.mock.calls[0][0].isTest).toBeUndefined()
  })

  it('without MANAGER_EMAIL the flag travels too', async () => {
    delete process.env.MANAGER_EMAIL
    serve({ bookingIsTest: true })
    await notifyPartnerCancel({ bookingId: 'b-1', outcome: refused })
    expect(mockOfficeAlert.mock.calls[0][0]).toHaveProperty('isTest', true)
  })
})

// ── Plan 100-15: the office mail never says a driver was told when the test-driver rule held the notice back ───────

describe('Phase 100 (D-09): what the office is told about a blocked driver notice', () => {
  const BLOCKED_CHANGE = 'Driver told about the change: no (this is a test reservation and he is not a test driver)'
  const BLOCKED_REMOVAL = 'The removed driver is not told: this is a test reservation and he is not a test driver.'
  const REMOVAL_TOLD = 'The removed driver is told that the trip was taken off his list.'

  /** The alert the notice module built, and the lines of the real mail made from it. */
  async function officeSees(world: World, outcome: PartnerUpdateOutcome) {
    serve(world)
    await notifyPartnerUpdate({ bookingId: 'b-1', outcome })
    const alert = mockOfficeAlert.mock.calls[0][0]
    const { sendGnetPartnerChangeAlert } = await vi.importActual<typeof import('@/lib/email')>('@/lib/email')
    sendStub.mockClear()
    await sendGnetPartnerChangeAlert(alert)
    return { alert, lines: (sendStub.mock.calls[0][0] as { text: string }).text.split('\n') }
  }

  let logSpy: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  })
  afterEach(() => {
    logSpy.mockRestore()
  })

  it('a change: the accepted real driver is reported as not told, with the reason', async () => {
    const { alert, lines } = await officeSees({ bookingIsTest: true }, updatedOutcome())
    expect(alert).toMatchObject({ driverName: 'Jan', driverNotified: false, driverHeldAsTest: true })
    expect(lines).toContain(BLOCKED_CHANGE)
    expect(lines.filter((l) => l.startsWith('Driver told about the change'))).toEqual([BLOCKED_CHANGE])
  })

  it('a class change: the removed real driver is reported as not told', async () => {
    const { alert, lines } = await officeSees({ bookingIsTest: true }, released())
    expect(alert).toMatchObject({ assignmentRemoved: true, driverHeldAsTest: true })
    expect(lines).toContain(BLOCKED_REMOVAL)
    expect(lines).not.toContain(REMOVAL_TOLD)
  })

  it.each<[string, World]>([
    ['the test driver of a test reservation', { bookingIsTest: true, driverIsTest: true }],
    ['a real reservation', {}],
    ['a driver flag that cannot be read', { bookingIsTest: true, flagError: 'drivers' }],
  ])('%s: the lines say the driver is told, as before', async (_case, world) => {
    const changed = await officeSees(world, updatedOutcome())
    expect(changed.alert.driverNotified).toBe(true)
    expect(changed.alert.driverHeldAsTest).toBeUndefined()
    expect(changed.lines).toContain('Driver told about the change: yes')
    mockOfficeAlert.mockClear()
    const removed = await officeSees(world, released())
    expect(removed.alert.driverHeldAsTest).toBeUndefined()
    expect(removed.lines).toContain(REMOVAL_TOLD)
  })

  it('a change the driver was never going to hear about keeps its own reason', async () => {
    const { alert, lines } = await officeSees({ bookingIsTest: true }, updatedOutcome({ driverNotice: false }))
    expect(alert.driverHeldAsTest).toBeUndefined()
    expect(lines).toContain('Driver told about the change: no (nothing he sees changed, or he has not accepted the trip)')
  })
})
