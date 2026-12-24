// @vitest-environment node
import { describe, it, expect, vi, afterAll, beforeEach } from 'vitest'

// Phase 99, plan 99-18 (D-09, D-11, 96 D-06): the two driver e-mails of a partner trip. A class change has its own true
// sentence, and a partner pickup carries no time-zone label because the trip may not be in Prague. Owner choices 5 and 6
// (recommended options, provisional). The other callers of these e-mails keep their text.

const { mockSend } = vi.hoisted(() => ({ mockSend: vi.fn() }))
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: mockSend }
  },
}))

import {
  buildDriverCancelledEmailHtml,
  buildDriverTripRemovedEmailHtml,
  sendDriverCancelledEmail,
  sendDriverTripRemovedEmail,
  type DriverCancelledEmailData,
  type DriverTripRemovedEmailData,
} from '@/lib/email'

// The reference and the time carry characters escapeHtml must encode; a date with markup never reaches the HTML.
const DATA = {
  driverEmail: 'driver@example.com',
  bookingReference: `GNET-1<b>&"'`,
  pickupDate: '2099-05-10',
  pickupTime: '14:30<i>',
}
const ESCAPED_REFERENCE = 'GNET-1&lt;b&gt;&amp;&quot;&#39;'
const ESCAPED_TIME = '14:30&lt;i&gt;'
const WHEN = `10 May 2099 at ${ESCAPED_TIME}`

/** No passenger data, no address, no vehicle or route row, no amount (96 D-06). */
function expectReferenceDateAndTimeOnly(html: string): void {
  expect(html).not.toContain(DATA.driverEmail)
  expect(html).not.toMatch(/passenger|client name|phone|address|drop-?off|plate|>\s*(Vehicle|Route|Price|Amount)\s*</i)
  expect(html).not.toMatch(/€|\bEUR\b|\bCZK\b|Kč/)
}

function expectEscaped(html: string): void {
  expect(html).toContain(ESCAPED_REFERENCE)
  expect(html).toContain(ESCAPED_TIME)
  expect(html).not.toContain('<b>')
  expect(html).not.toContain('<i>')
}

describe('the "Trip removed" e-mail after a partner class change', () => {
  const data: DriverTripRemovedEmailData = { ...DATA, reason: 'partner_class_change' }
  const html = buildDriverTripRemovedEmailHtml(data)

  it('says the partner changed the vehicle class, not that another driver has the booking', () => {
    expect(html).toContain(
      `Booking ${ESCAPED_REFERENCE} on ${WHEN} was taken off your list because the partner changed the vehicle class. You do not need to do anything.`,
    )
    expect(html).not.toContain('another driver')
  })

  it('prints the pickup as the partner sent it, with no zone label', () => {
    expect(html).toContain(`>${WHEN}</td>`)
    expect(html).not.toContain('(Prague)')
  })

  it('escapes every value and carries reference, date and time only', () => {
    expectEscaped(html)
    expectReferenceDateAndTimeOnly(html)
    const markupDate = buildDriverTripRemovedEmailHtml({ ...data, pickupDate: '2099-05-10<u>' })
    expect(markupDate).not.toContain('<u>')
  })
})

describe('the "Trip removed" e-mail of a vehicle switch-off keeps its text', () => {
  it.each([
    ['without a reason', {}],
    ['with vehicle_off', { reason: 'vehicle_off' as const }],
  ])('%s', (_name, extra) => {
    const html = buildDriverTripRemovedEmailHtml({ ...DATA, ...extra })
    expect(html).toContain(
      `Booking ${ESCAPED_REFERENCE} on ${WHEN} has been given to another driver. You do not need to do anything.`,
    )
    expect(html).toContain(`>${WHEN} (Prague)</td>`)
    expect(html).not.toContain('vehicle')
  })
})

describe('the "Trip cancelled" e-mail', () => {
  it('of a partner cancel prints the pickup with no zone label, escaped, reference date and time only', () => {
    const html = buildDriverCancelledEmailHtml({ ...DATA, cancelledBy: 'partner' })
    expect(html).toContain('The partner cancelled this trip.')
    expect(html).toContain(`>${WHEN}</td>`)
    expect(html).not.toContain('(Prague)')
    expectEscaped(html)
    expectReferenceDateAndTimeOnly(html)
  })

  it.each(['client', 'prestigo'] as const)('cancelled by %s keeps the label', (cancelledBy) => {
    const data: DriverCancelledEmailData = { ...DATA, cancelledBy }
    expect(buildDriverCancelledEmailHtml(data)).toContain(`>${WHEN} (Prague)</td>`)
  })
})

describe('the subject lines are unchanged', () => {
  const previousKey = process.env.RESEND_API_KEY

  beforeEach(() => {
    process.env.RESEND_API_KEY = 'test-key'
    mockSend.mockReset()
    mockSend.mockResolvedValue({ error: null })
  })

  afterAll(() => {
    if (previousKey === undefined) delete process.env.RESEND_API_KEY
    else process.env.RESEND_API_KEY = previousKey
  })

  it('for both e-mails in their partner variants', async () => {
    const data = { ...DATA, bookingReference: 'GNET-1' }
    await sendDriverTripRemovedEmail({ ...data, reason: 'partner_class_change' })
    await sendDriverCancelledEmail({ ...data, cancelledBy: 'partner' })
    expect(mockSend.mock.calls.map((c) => c[0].subject)).toEqual([
      'Trip GNET-1 removed from your list',
      'Trip cancelled — GNET-1',
    ])
  })
})
