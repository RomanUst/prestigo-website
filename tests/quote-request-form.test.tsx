import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from './helpers/renderWithIntl'
import type { BookingStore } from '@/types/booking'

// The "Price on request" step of the booking form. The browser side runs against the REAL /api/submit-quote route
// (schema, row and office email included); only the database, the mail service and the rate limiter are stand-ins.

const h = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key'
  process.env.RESEND_API_KEY = 're_test'
  process.env.MANAGER_EMAIL = 'office@example.test'
  return {
    push: vi.fn(),
    saveBooking: vi.fn(),
    saveBookingStops: vi.fn(),
    sendMail: vi.fn(),
    checkRateLimit: vi.fn(),
  }
})

vi.mock('@/i18n/routing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n/routing')>()),
  useRouter: () => ({ push: h.push }),
}))
vi.mock('@/components/booking/steps/Step6Checkout', () => ({ default: () => <div data-testid="paid-step" /> }))
vi.mock('@/lib/supabase', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/supabase')>()),
  saveBooking: h.saveBooking,
  withRetry: (fn: () => Promise<unknown>) => fn(),
}))
vi.mock('@/lib/booking-stops', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/booking-stops')>()),
  saveBookingStops: h.saveBookingStops,
}))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: h.checkRateLimit, getClientIp: () => '127.0.0.1' }))
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: h.sendMail }
  },
}))

import { useBookingStore } from '@/lib/booking-store'
import BookingWizard from '@/components/booking/BookingWizard'
import { POST } from '@/app/api/submit-quote/route'

// Relative to today, so the 12-hour rule never turns these tests red.
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
const PICKUP = day(30)
const RETURN = day(33)

const fetchMock = vi.fn()
const gtag = vi.fn()
const toRealRoute = (url: string, init: RequestInit) => {
  expect(url).toBe('/api/submit-quote')
  return POST(new Request('http://localhost/api/submit-quote', init))
}

function openLastStep(over: Partial<BookingStore> = {}) {
  sessionStorage.setItem('booking_deeplink', '1')
  useBookingStore.getState().resetBooking()
  useBookingStore.setState({
    currentStep: 6,
    completedSteps: new Set([1, 2, 3, 4, 5]),
    quoteMode: true,
    tripType: 'transfer',
    origin: { placeId: 'o', address: 'Vienna Test Street 1', lat: 48.2, lng: 16.37 },
    destination: { placeId: 'd', address: 'Munich Test Street 2', lat: 48.13, lng: 11.57 },
    pickupDate: PICKUP,
    pickupTime: '14:00',
    vehicleClass: 'business_van',
    passengers: 4,
    luggage: 3,
    extras: { infantSeat: true, childSeat: true, boosterSeat: true, meetAndGreet: true, extraLuggage: false },
    passengerDetails: {
      firstName: 'Test', lastName: 'Client', email: 'client@example.test', phone: '+420725123456',
      flightNumber: '', terminal: '', specialRequests: 'Two suitcases are large',
    },
    ...over,
  })
  render(<BookingWizard />)
}

const sendButton = () => screen.getByRole('button', { name: 'Request quote' })
const row = () => h.saveBooking.mock.calls[0][0] as Record<string, unknown>
const mail = () => h.sendMail.mock.calls[0][0] as { to: string[]; subject: string; text: string }

beforeEach(() => {
  vi.clearAllMocks()
  h.saveBooking.mockResolvedValue([{ id: 'booking-1' }])
  h.saveBookingStops.mockResolvedValue(undefined)
  h.sendMail.mockResolvedValue({ data: { id: 'm' }, error: null })
  h.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 9, limit: 10 })
  fetchMock.mockImplementation(toRealRoute)
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('gtag', gtag)
})
afterEach(() => vi.unstubAllGlobals())

describe('last step without a price', () => {
  it('offers to send the request, promises no charge and shows no amount', () => {
    openLastStep()
    expect(sendButton()).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled()
    expect(screen.getByRole('heading', { name: 'Request quote' })).toBeInTheDocument()
    expect(screen.getByText('Price on request')).toBeInTheDocument()
    expect(screen.getByText(/Nothing is charged now/)).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('€')
    expect(screen.queryByTestId('paid-step')).toBeNull()
    expect(gtag).not.toHaveBeenCalledWith('event', 'add_payment_info', expect.anything())
  })

  it('shows no amount for a round trip either', () => {
    openLastStep({ tripType: 'round_trip', returnDate: RETURN, returnTime: '09:30' })
    expect(screen.getByText('Price on request')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/€|%/)
  })

  it('leaves the paid step alone when the trip has a price', () => {
    openLastStep({ quoteMode: false })
    expect(screen.getByTestId('paid-step')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Payment' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Request quote' })).toBeNull()
  })
})

describe('sending the request through the real route', () => {
  it('stores luggage and seats, tells the office and opens the confirmation', async () => {
    openLastStep()
    fireEvent.click(sendButton())
    await waitFor(() => expect(h.push).toHaveBeenCalledTimes(1))
    expect(h.push.mock.calls[0][0]).toMatch(/^\/book\/confirmation\?type=quote&ref=QR-\d{8}-[A-F0-9]{6}$/)

    expect(row()).toMatchObject({
      booking_type: 'quote', status: 'pending', trip_type: 'transfer', locale: 'en',
      pickup_date: PICKUP, pickup_time: '14:00', passengers: 4, luggage: 3, hours: null, return_date: null,
      vehicle_class: 'business_van', extra_child_seat: true, extra_meet_greet: true, extra_luggage: false,
      client_phone: '+420725123456',
      special_requests: 'Infant seat (0–9 kg)\nChild seat (18–36 kg)\nBooster seat\nTwo suitcases are large',
    })
    expect(h.sendMail).toHaveBeenCalledTimes(1)
    expect(mail().to).toEqual(['office@example.test'])
    expect(mail().subject).toMatch(/^New price request: QR-/)
    expect(mail().text).toContain('Luggage: 3\n')
    for (const seat of ['Infant Seat', 'Child Seat', 'Booster Seat', 'Meet & Greet']) expect(mail().text).toContain(seat)
    expect(mail().text).toContain('Total: Price on request')
    expect(mail().text).not.toContain('€')
  })

  it('sends a round trip with its return date and time', async () => {
    openLastStep({ tripType: 'round_trip', returnDate: RETURN, returnTime: '09:30' })
    fireEvent.click(sendButton())
    await waitFor(() => expect(h.push).toHaveBeenCalledTimes(1))
    expect(row()).toMatchObject({ trip_type: 'round_trip', return_date: RETURN })
    expect(row().special_requests).toContain(`Return: ${RETURN} at 09:30`)
    expect(mail().text).toContain(`Return: ${RETURN} at 09:30`)
  })

  it('sends an hourly hire without a destination', async () => {
    openLastStep({ tripType: 'hourly', destination: null, hours: 5 })
    fireEvent.click(sendButton())
    await waitFor(() => expect(h.push).toHaveBeenCalledTimes(1))
    expect(row()).toMatchObject({ trip_type: 'hourly', hours: 5 })
    expect(mail().text).toContain('Hours: 5')
  })

  it('sends stops, and the landing time of an airport pickup', async () => {
    openLastStep({
      origin: { placeId: 'p', address: 'Václav Havel Airport Prague', lat: 50.1008, lng: 14.26 },
      landingDate: PICKUP, landingTime: '13:15', pickupOffsetMin: 45,
      stops: [
        { id: 's1', place: { placeId: 's', address: 'Linz Test Stop', lat: 48.3, lng: 14.28 }, waitMinutes: 30 },
        { id: 's2', place: null, waitMinutes: 0 },
      ],
    })
    fireEvent.click(sendButton())
    await waitFor(() => expect(h.push).toHaveBeenCalledTimes(1))
    expect(row()).toMatchObject({ landing_date: PICKUP, landing_time: '13:15', pickup_offset_min: 45, pickup_time: '14:00' })
    expect(h.saveBookingStops).toHaveBeenCalledWith('booking-1', [
      expect.objectContaining({ position: 1, address: 'Linz Test Stop', waitMinutes: 30, feeEur: 0 }),
    ])
    expect(mail().text).toContain('Stop 1: Linz Test Stop (wait 30 min)')
    expect(mail().text).toContain('13:15')
  })

  it('sends one request on a double click and keeps the button locked', async () => {
    let answer: (r: Response) => void = () => {}
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => { answer = resolve }))
    openLastStep()
    const button = sendButton()
    fireEvent.click(button)
    fireEvent.click(button)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled()
    answer(Response.json({ quoteReference: 'QR-20270101-ABCDEF' }))
    await waitFor(() => expect(h.push).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled()
  })
})

describe('when the request is not accepted', () => {
  it.each([
    ['a refusal', () => Promise.resolve(Response.json({ error: 'Invalid request' }, { status: 400 })), /could not submit your request/i],
    ['a server error that is not JSON', () => Promise.resolve(new Response('oops', { status: 502 })), /could not submit your request/i],
    ['an answer without a reference', () => Promise.resolve(Response.json({})), /could not submit your request/i],
    ['a network error', () => Promise.reject(new TypeError('Failed to fetch')), /network error/i],
  ])('%s: shows an error, stays on the step, and a second try works', async (_name, reply, message) => {
    fetchMock.mockImplementationOnce(reply)
    openLastStep()
    fireEvent.click(sendButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(h.push).not.toHaveBeenCalled()

    fireEvent.click(sendButton())
    await waitFor(() => expect(h.push).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('names the 12-hour rule and the rate limit', async () => {
    openLastStep({ pickupDate: day(-1) })
    fireEvent.click(sendButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(/at least 12 hours in advance/)

    h.checkRateLimit.mockResolvedValue({ allowed: false, remaining: 0, limit: 10 })
    fireEvent.click(sendButton())
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/Too many requests/))
    expect(h.saveBooking).not.toHaveBeenCalled()
    expect(h.push).not.toHaveBeenCalled()
  })
})

describe('route rules added for the form', () => {
  const base = {
    tripType: 'transfer', origin: 'A', destination: 'B', pickupDate: PICKUP, pickupTime: '14:00',
    vehicleClass: 'business', passengers: 1, luggage: 0,
    passengerDetails: { firstName: 'T', lastName: 'C', email: 'client@example.test', phone: '+420725123456' },
  }
  it.each([
    ['a transfer without a destination', { destination: undefined }],
    ['a round trip without a return time', { tripType: 'round_trip', returnDate: RETURN }],
    ['stops on an hourly hire', { tripType: 'hourly', stops: [{ lat: 1, lng: 1, waitMinutes: 0 }] }],
    ['half a landing', { landingDate: PICKUP }],
    ['a pickup that differs from the landing', { landingDate: PICKUP, landingTime: '10:00', pickupOffsetMin: 30 }],
    ['an unknown field', { price: 1 }],
  ])('refuses %s', async (_name, over) => {
    const res = await toRealRoute('/api/submit-quote', { method: 'POST', body: JSON.stringify({ ...base, ...over }) })
    expect(res.status).toBe(400)
    expect(h.saveBooking).not.toHaveBeenCalled()
  })
})
