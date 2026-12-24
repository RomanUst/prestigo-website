// Phase 100 plan 18 (D-12, T10): the header of the booking view says TEST beside its heading. The panel is opened the
// way a view opens it, through BookingPanelProvider.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, within, cleanup } from '@testing-library/react'
import { BookingPanelProvider, useBookingPanel } from '@/components/admin/BookingPanelProvider'
import type { AdminBooking } from '@/components/admin/bookingTypes'
import { TEST_MARK_TITLE } from '@/lib/gnet-test-flag'

// AddressInput is a next-intl consumer; the trip-edit panel mounts it when edit mode opens.
vi.mock('@/components/booking/AddressInput', () => ({
  default: () => null,
}))

function makeBooking(overrides: Partial<AdminBooking> = {}): AdminBooking {
  return {
    id: 'b1',
    booking_reference: 'PRE-PANEL',
    booking_source: 'online',
    pickup_date: '2027-05-01',
    pickup_time: '10:00',
    client_first_name: 'Ivan',
    client_last_name: 'Petrov',
    client_email: 'ivan@example.com',
    client_phone: '+420111222333',
    trip_type: 'transfer',
    vehicle_class: 'business',
    amount_czk: 5000,
    driver_price_czk: null,
    origin_address: 'Prague Airport',
    destination_address: 'Old Town Square',
    origin_lat: 50.1,
    origin_lng: 14.26,
    destination_lat: 50.087,
    destination_lng: 14.421,
    passengers: 2,
    luggage: 2,
    extra_child_seat: false,
    extra_meet_greet: false,
    extra_luggage: false,
    flight_number: null,
    terminal: null,
    hours: null,
    return_date: null,
    special_requests: null,
    payment_intent_id: null,
    payment_link_url: null,
    payment_link_id: null,
    status: 'confirmed',
    operator_notes: null,
    created_at: '2027-04-10T10:00:00Z',
    leg: null,
    linked_booking_id: null,
    outbound_amount_czk: null,
    return_amount_czk: null,
    linked_booking: null,
    flight_iata: null,
    flight_status: null,
    flight_estimated_arrival: null,
    flight_delay_minutes: null,
    flight_departure_airport: null,
    flight_arrival_airport: null,
    flight_terminal: null,
    ...overrides,
  }
}

function Opener({ bookings }: { bookings: AdminBooking[] }) {
  const { openBooking } = useBookingPanel()
  return (
    <>
      {bookings.map(b => (
        <button key={b.id} type="button" onClick={e => openBooking(b, e.currentTarget)}>
          open {b.booking_reference}
        </button>
      ))}
    </>
  )
}

const flush = () =>
  act(async () => {
    await Promise.resolve()
  })

async function open(reference: string) {
  fireEvent.click(screen.getByRole('button', { name: `open ${reference}` }))
  await flush()
}

async function renderPanel(...bookings: AdminBooking[]) {
  render(
    <BookingPanelProvider>
      <Opener bookings={bookings} />
    </BookingPanelProvider>,
  )
  await open(bookings[0].booking_reference)
}

const panel = () => screen.getByTestId('booking-panel')
const heading = () => within(panel()).getByRole('heading', { level: 2, name: /^Booking / })
const closeButton = () => within(panel()).getByRole('button', { name: 'Close booking panel' })

beforeEach(() => {
  // The panel's sections fetch their own data: an empty answer is enough here.
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) })))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('booking view header: the TEST chip (Phase 100 plan 18)', () => {
  const testBooking = () => makeBooking({ id: 't1', booking_reference: 'PRE-T1', is_test: true })

  it('shows TEST as a sibling of the heading, not inside it', async () => {
    await renderPanel(testBooking())
    const chip = within(panel()).getByTestId('booking-panel-test')
    expect(chip.textContent).toBe('TEST')
    expect(chip.getAttribute('title')).toBe(TEST_MARK_TITLE)
    expect(chip.parentElement).toBe(heading().parentElement)
    expect(heading().contains(chip)).toBe(false)
  })

  it('keeps the panel label and the heading text (T10)', async () => {
    await renderPanel(testBooking())
    expect(panel().getAttribute('aria-label')).toBe('Booking PRE-T1')
    expect(heading().textContent).toBe('Booking PRE-T1')
  })

  it('lets the heading shrink while the chip and the close button keep their size', async () => {
    await renderPanel(testBooking())
    const chip = within(panel()).getByTestId('booking-panel-test')
    const left = heading().parentElement as HTMLElement
    expect(left.style.display).toBe('flex')
    expect(left.style.alignItems).toBe('center')
    expect(left.style.gap).toBe('8px')
    expect(left.style.minWidth).toBe('0px')
    expect(heading().style.minWidth).toBe('0px')
    expect(heading().style.textOverflow).toBe('ellipsis')
    expect(heading().style.whiteSpace).toBe('nowrap')
    expect(chip.style.flexShrink).toBe('0')
    expect(chip.style.marginLeft).toBe('0px')
    // One line: the left side and the close button are the two children of the header.
    expect(closeButton().style.flexShrink).toBe('0')
    expect(closeButton().parentElement).toBe(left.parentElement)
    expect((left.parentElement as HTMLElement).style.flexWrap).toBe('')
  })

  it.each([
    ['not test', { is_test: false }],
    ['without the field', {}],
  ])('shows no chip for a booking %s', async (_name, over) => {
    await renderPanel(makeBooking({ id: 'r1', booking_reference: 'PRE-R1', ...over }))
    expect(screen.queryByTestId('booking-panel-test')).toBeNull()
    expect(panel().getAttribute('aria-label')).toBe('Booking PRE-R1')
    expect(heading().textContent).toBe('Booking PRE-R1')
  })

  it('drops the chip when the panel is switched to a booking that is not test', async () => {
    await renderPanel(testBooking(), makeBooking({ id: 'r2', booking_reference: 'PRE-R2' }))
    expect(screen.getByTestId('booking-panel-test')).toBeDefined()
    await open('PRE-R2')
    expect(panel().getAttribute('aria-label')).toBe('Booking PRE-R2')
    expect(screen.queryByTestId('booking-panel-test')).toBeNull()
  })
})
