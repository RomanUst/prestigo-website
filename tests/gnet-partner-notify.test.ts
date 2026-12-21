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
    await expect(notifyPartnerCancel({ bookingId: 'b-1', outcome: refused })).resolves.toBeUndefined()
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
