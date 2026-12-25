import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * Backlog 999.14: the client of a site booking gets "Your chauffeur is assigned" once the driver accepts.
 * The real lib/client-chauffeur-email.ts and the real HTML builder; Supabase, the email log and Resend are mocked.
 */

const { sendStub, logEmailStub, state } = vi.hoisted(() => ({
  sendStub: vi.fn(),
  logEmailStub: vi.fn(),
  state: { row: null as unknown, error: null as unknown, flags: null as unknown, selects: [] as string[] },
}))

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: () => ({
    from: (table: string) => {
      if (table === 'pricing_globals') {
        return { select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { notification_flags: state.flags }, error: null }) }) }) }
      }
      return {
        select: (cols: string) => {
          state.selects.push(cols)
          return { eq: () => ({ single: () => Promise.resolve({ data: state.row, error: state.error }) }) }
        },
      }
    },
  }),
}))
vi.mock('@/lib/email-log', () => ({ logEmail: logEmailStub }))
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: sendStub }
  },
}))

import { sendClientChauffeurAssignedNotice } from '@/lib/client-chauffeur-email'
import { buildClientChauffeurAssignedHtml } from '@/lib/email'

const booking = () => ({
  id: 'b-1',
  booking_reference: 'PRG-20270101-ABC123',
  booking_source: 'online',
  status: 'confirmed',
  driver_id: 'd-1',
  pickup_date: '2027-01-15',
  pickup_time: '09:00',
  origin_address: 'Hotel <One>, Prague',
  destination_address: 'Vienna',
  vehicle_class: 'business',
  client_first_name: 'Anna',
  client_email: 'client@example.com',
  passengers: 2,
  luggage: 3,
  extra_meet_greet: true,
  landing_time: null,
  anonymised_at: null,
  is_test: false,
})
const row = (over: Record<string, unknown> = {}, bookingOver: Record<string, unknown> = {}) => ({
  id: 'a-1',
  driver_id: 'd-1',
  status: 'accepted',
  bookings: { ...booking(), ...bookingOver },
  drivers: { name: 'Sample Driver', phone: '+420 000 000 000', is_test: false },
  fleet_vehicles: { make: 'Mercedes-Benz', model: 'V-Class', plate: '0AA 0000', vehicle_class: 'business_van' },
  ...over,
})

beforeEach(() => {
  process.env.RESEND_API_KEY = 'test'
  sendStub.mockReset().mockResolvedValue({ data: { id: 'x' }, error: null })
  logEmailStub.mockReset().mockResolvedValue(true)
  state.row = row()
  state.error = null
  state.flags = null
  state.selects = []
})

describe('client letter after the driver accepts', () => {
  it('sends one letter with the chauffeur, the real car and the journey, and no price', async () => {
    expect(await sendClientChauffeurAssignedNotice('a-1')).toBe('sent')
    expect(sendStub).toHaveBeenCalledTimes(1)
    const mail = sendStub.mock.calls[0][0]
    expect(mail.to).toEqual(['client@example.com'])
    expect(mail.replyTo).toBe('bookings@rideprestigo.com')
    expect(mail.subject).toBe('Your chauffeur is assigned — PRG-20270101-ABC123')
    expect(mail.html).toContain('Dear Anna,')
    expect(mail.html).toContain('Sample Driver')
    expect(mail.html).toContain('href="tel:+420000000000"')
    expect(mail.html).toContain('Mercedes-Benz V-Class')
    expect(mail.html).toContain('/email/v-class.png')
    expect(mail.html).toContain('0AA 0000')
    expect(mail.html).toContain('Business')
    expect(mail.html).toContain('Meet &amp; Greet')
    expect(mail.html).toContain('Hotel &lt;One&gt;, Prague')
    expect(mail.html).not.toMatch(/€|\bCZK\b|\bEUR\b|\bprice\b|\bamount\b/i)
    expect(logEmailStub).toHaveBeenCalledWith({ bookingId: 'b-1', emailType: 'client_chauffeur_assigned:a-1', recipient: 'client@example.com' })
    // The price columns are never read.
    expect(state.selects.join(' ')).not.toMatch(/amount|price/)
  })

  it.each([
    ['a GNet reservation', {}, { booking_source: 'gnet' }],
    ['a test booking', {}, { is_test: true }],
    ['a booking without a client email', {}, { client_email: ' ' }],
    ['an anonymised booking', {}, { anonymised_at: '2027-01-01T00:00:00Z' }],
    ['a cancelled booking', {}, { status: 'cancelled' }],
    ['a booking that moved to another driver', {}, { driver_id: 'd-2' }],
    ['a declined assignment', { status: 'declined' }, {}],
    ['a test driver', { drivers: { name: 'T', phone: null, is_test: true } }, {}],
  ])('sends nothing for %s', async (_name, over, bookingOver) => {
    state.row = row(over, bookingOver)
    expect(await sendClientChauffeurAssignedNotice('a-1')).toBe('skipped')
    expect(sendStub).not.toHaveBeenCalled()
    expect(logEmailStub).not.toHaveBeenCalled()
  })

  it('sends nothing when the office switched the notice off, and sends when the switch is missing', async () => {
    state.flags = { client_chauffeur_assigned: false }
    expect(await sendClientChauffeurAssignedNotice('a-1')).toBe('skipped')
    expect(sendStub).not.toHaveBeenCalled()
    state.flags = { driver_assigned: true }
    expect(await sendClientChauffeurAssignedNotice('a-1')).toBe('sent')
  })

  it('sends nothing twice for the same assignment, and reports a failed send', async () => {
    logEmailStub.mockResolvedValueOnce(false)
    expect(await sendClientChauffeurAssignedNotice('a-1')).toBe('skipped')
    expect(sendStub).not.toHaveBeenCalled()
    sendStub.mockResolvedValueOnce({ data: null, error: { message: 'no' } })
    expect(await sendClientChauffeurAssignedNotice('a-1')).toBe('send_failed')
  })

  it('never throws on a failed read', async () => {
    state.row = null
    state.error = { message: 'boom' }
    expect(await sendClientChauffeurAssignedNotice('a-1')).toBe('skipped')
  })
})

describe('the letter itself', () => {
  const data = {
    clientEmail: 'c@example.com',
    clientFirstName: null,
    bookingReference: 'PRG-1',
    pickupDate: '2027-01-15',
    pickupTime: '09:00',
    originAddress: 'Prague Airport',
    destinationAddress: null,
    vehicleClass: 'first_class',
    driverName: 'Sample Driver',
    driverPhone: null,
    car: null,
    passengers: null,
    luggage: 0,
    meetAndGreet: false,
    pickupAfterLanding: true,
  }

  it('falls back to the booked class without a Fleet car and leaves out what is unknown', () => {
    const html = buildClientChauffeurAssignedHtml(data)
    expect(html).toContain('Hello,')
    expect(html).toContain('Mercedes-Benz S-Class')
    expect(html).toContain('/email/s-class.png')
    expect(html).toContain('First Class')
    expect(html).not.toContain('Licence plate')
    expect(html).not.toContain('Mobile')
    expect(html).not.toContain('Destination')
    expect(html).not.toContain('Passengers')
    expect(html).not.toContain('Luggage')
    expect(html).toContain('follows your flight')
    expect(html).not.toContain('at the pickup point at')
  })
})
