import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react'
import { GnetDeclineDialog } from '@/components/admin/gnet/GnetDeclineDialog'
import { GnetCloseTripDialog } from '@/components/admin/gnet/GnetCloseTripDialog'
import { BookingDetailPanel } from '@/components/admin/BookingDetailPanel'
import type { AdminBooking } from '@/components/admin/bookingTypes'
import type { BookingMovesApi } from '@/components/admin/useBookingMoves'
import type { GnetPushSummary } from '@/lib/gnet-push-state'

// AddressInput is a next-intl consumer; the trip-edit panel mounts it when edit mode opens.
vi.mock('@/components/booking/AddressInput', () => ({
  default: () => null,
}))

const mockFetch = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  global.fetch = mockFetch as unknown as typeof fetch
})
afterEach(() => {
  vi.restoreAllMocks()
})

const basePush = (over: Partial<GnetPushSummary> = {}): GnetPushSummary => ({
  furthestDelivered: null,
  lastDelivered: null,
  failed: null,
  refusedCancel: null,
  waiting: 0,
  exchangeClosed: null,
  declined: null,
  awaitingClose: false,
  closeRequested: false,
  closePrefillEur: null,
  canResend: false,
  correctableUntil: null,
  correctionOpen: false,
  ...over,
})

// == Decline dialog ==============================================================================================

function renderDecline(over: Partial<React.ComponentProps<typeof GnetDeclineDialog>> = {}) {
  const props = {
    bookingId: 'b1',
    bookingReference: 'GN-1',
    open: true,
    onClose: vi.fn(),
    onDeclined: vi.fn(),
    ...over,
  }
  render(<GnetDeclineDialog {...props} />)
  return props
}

const confirmButton = () => screen.getByRole('button', { name: 'Decline reservation' }) as HTMLButtonElement

describe('GnetDeclineDialog', () => {
  it('renders nothing when closed', () => {
    renderDecline({ open: false })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('states that declining is final and keeps confirm disabled until a reason is picked', () => {
    renderDecline()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(
      screen.getByText(
        'Declining is final. The booking moves to Cancelled and cannot be reopened. If the partner still wants the trip, they send a new reservation.',
      ),
    ).toBeTruthy()
    expect(confirmButton().disabled).toBe(true)
    expect(screen.getByRole('button', { name: 'Keep reservation' })).toBeTruthy()
    fireEvent.click(confirmButton())
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('previews the exact English text the partner receives, with the sanitized comment', () => {
    renderDecline()
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'too_late' } })
    expect(screen.getByTestId('gnet-decline-preview').textContent).toBe(
      'The partner receives: The reservation reached us too late to serve it.',
    )
    fireEvent.change(screen.getByLabelText('Comment for the partner (optional)'), {
      target: { value: '  Sorry\n\nabout   that  ' },
    })
    expect(screen.getByTestId('gnet-decline-preview').textContent).toBe(
      'The partner receives: The reservation reached us too late to serve it. Sorry about that',
    )
  })

  it('limits the comment to 300 characters', () => {
    renderDecline()
    const comment = screen.getByLabelText('Comment for the partner (optional)') as HTMLTextAreaElement
    expect(comment.maxLength).toBe(300)
  })

  it('posts reason and comment once for a double click, then reports the summary and closes', async () => {
    let resolve!: (v: unknown) => void
    mockFetch.mockReturnValue(new Promise((r) => { resolve = r }))
    const props = renderDecline()
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'no_vehicle' } })
    fireEvent.change(screen.getByLabelText('Comment for the partner (optional)'), { target: { value: 'Fully booked' } })
    const confirm = confirmButton()
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    expect(confirm.disabled).toBe(true)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/admin/bookings/b1/gnet-decline')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ reason: 'no_vehicle', comment: 'Fully booked' })

    const push = basePush({ declined: { reasonCode: 'no_vehicle', comment: 'Fully booked', at: '2026-12-18T10:00:00.000Z' } })
    await act(async () => {
      resolve({ ok: true, status: 200, json: async () => ({ ok: true, status: 'cancelled', booking_reference: 'GN-1', push }) })
    })
    await waitFor(() => expect(props.onDeclined).toHaveBeenCalledTimes(1))
    expect(props.onDeclined).toHaveBeenCalledWith(push)
  })

  it('omits the comment when it is empty', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, push: null }) })
    renderDecline()
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'other' } })
    fireEvent.click(confirmButton())
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1))
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({ reason: 'other' })
  })

  it('shows the error and stays open on 409 and 422', async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: 'already_declined' }) })
    const props = renderDecline()
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'other' } })
    fireEvent.click(confirmButton())
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('already declined'))
    expect(props.onDeclined).not.toHaveBeenCalled()
    expect(confirmButton().disabled).toBe(false)

    mockFetch.mockResolvedValueOnce({ ok: false, status: 422, json: async () => ({ error: 'not_pending' }) })
    fireEvent.click(confirmButton())
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('not_pending'))
    expect(props.onDeclined).not.toHaveBeenCalled()
    expect(props.onClose).not.toHaveBeenCalled()
  })

  it('closes through Keep reservation without a request', () => {
    const props = renderDecline()
    fireEvent.click(screen.getByRole('button', { name: 'Keep reservation' }))
    expect(props.onClose).toHaveBeenCalledTimes(1)
    expect(mockFetch).not.toHaveBeenCalled()
  })
})

// == Decline in the booking panel ================================================================================

function makeGnetBooking(overrides: Partial<AdminBooking> = {}): AdminBooking {
  return {
    id: 'b1',
    booking_reference: 'GN-1',
    booking_source: 'gnet',
    pickup_date: '2026-12-20',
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
    status: 'pending',
    operator_notes: null,
    created_at: '2026-12-18T09:00:00Z',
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
    payment_mode: null,
    payment_state: 'none',
    gnet: { push: basePush() },
    ...overrides,
  } as unknown as AdminBooking
}

function fakeMoves(overrides: Partial<BookingMovesApi> = {}): BookingMovesApi {
  return {
    isUpdating: vi.fn(() => false),
    conflictFor: vi.fn(() => null),
    requestStatusChange: vi.fn(),
    requestMove: vi.fn(),
    openNoShow: vi.fn(),
    openCancel: vi.fn(),
    refreshBooking: vi.fn(),
    anyDialogOpen: false,
    paymentBumpFor: vi.fn(() => 0),
    dialogs: null,
    ...overrides,
  }
}

// The panel has more than one select (driver assignment); the status select is the one with a "Change from" placeholder.
function statusOptions(): (string | null)[] {
  const select = screen
    .getAllByRole('combobox')
    .find((el) => within(el).queryAllByRole('option').some((o) => (o.textContent ?? '').startsWith('Change from')))
  expect(select).toBeTruthy()
  return within(select as HTMLElement).getAllByRole('option').map((o) => o.textContent)
}

function stubPanelFetch() {
  mockFetch.mockImplementation((url: string) => {
    if (typeof url === 'string' && url.endsWith('/gnet-decline')) {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          status: 'cancelled',
          booking_reference: 'GN-1',
          push: basePush({ declined: { reasonCode: 'no_vehicle', comment: null, at: '2026-12-18T10:00:00.000Z' } }),
        }),
      })
    }
    return Promise.resolve({ ok: true, json: async () => ({}) })
  })
}

describe('BookingDetailPanel - Decline reservation for a pending GNet booking', () => {
  it('offers Decline reservation and no Cancel Booking, and no Cancelled in the status select', () => {
    stubPanelFetch()
    render(<BookingDetailPanel booking={makeGnetBooking()} moves={fakeMoves()} onPatched={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Decline reservation' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Cancel Booking' })).toBeNull()
    const options = statusOptions()
    expect(options).toContain('Confirmed')
    expect(options).not.toContain('Cancelled')
  })

  it('keeps Cancel Booking for a confirmed GNet booking and for a site booking', () => {
    stubPanelFetch()
    const { unmount } = render(
      <BookingDetailPanel booking={makeGnetBooking({ status: 'confirmed' })} moves={fakeMoves()} onPatched={vi.fn()} />,
    )
    expect(screen.getByRole('button', { name: 'Cancel Booking' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Decline reservation' })).toBeNull()
    unmount()
    render(
      <BookingDetailPanel
        booking={makeGnetBooking({ booking_source: 'online', gnet: null })}
        moves={fakeMoves()}
        onPatched={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: 'Cancel Booking' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Decline reservation' })).toBeNull()
    const options = statusOptions()
    expect(options).toContain('Cancelled')
  })

  it('declines through the dialog and patches the row to Cancelled with the returned summary', async () => {
    stubPanelFetch()
    const onPatched = vi.fn()
    render(<BookingDetailPanel booking={makeGnetBooking()} moves={fakeMoves()} onPatched={onPatched} />)
    fireEvent.click(screen.getByRole('button', { name: 'Decline reservation' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'no_vehicle' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Decline reservation' }))
    await waitFor(() => expect(onPatched).toHaveBeenCalled())
    const call = onPatched.mock.calls.find((c) => c[1]?.status === 'cancelled')
    expect(call).toBeTruthy()
    expect(call![0]).toBe('b1')
    expect(call![1].gnet.push.declined.reasonCode).toBe('no_vehicle')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

// == Close trip dialog ===========================================================================================

describe('GnetCloseTripDialog', () => {
  function renderClose(over: Partial<React.ComponentProps<typeof GnetCloseTripDialog>> = {}) {
    const props = { bookingId: 'b1', prefillEur: 120.5, open: true, onClose: vi.fn(), onClosed: vi.fn(), ...over }
    render(<GnetCloseTripDialog {...props} />)
    return props
  }
  const input = () => screen.getByLabelText('Total for the partner (EUR)') as HTMLInputElement
  const send = () => screen.getByRole('button', { name: 'Send CLOSE' }) as HTMLButtonElement

  it('starts at the prefilled total with two decimals and explains what GNet receives', () => {
    renderClose()
    expect(input().value).toBe('120.50')
    expect(
      screen.getByText('GNet receives one all-inclusive line equal to this total. The agreed price stays as it is.'),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Not now' })).toBeTruthy()
  })

  it('starts empty and disabled when there is no prefill', () => {
    renderClose({ prefillEur: null })
    expect(input().value).toBe('')
    expect(send().disabled).toBe(true)
  })

  it.each(['0', '12.345', '100000.01', '-5', ''])('disables confirm for %j and says why', (value) => {
    renderClose()
    fireEvent.change(input(), { target: { value } })
    expect(send().disabled).toBe(true)
    if (value !== '') expect(screen.getByTestId('gnet-close-hint').textContent).toMatch(/above 0/)
  })

  it.each(['0.01', '100000', '99.9'])('accepts %j', (value) => {
    renderClose()
    fireEvent.change(input(), { target: { value } })
    expect(send().disabled).toBe(false)
  })

  it('posts the total once for a double click and reports the returned summary', async () => {
    let resolve!: (v: unknown) => void
    mockFetch.mockReturnValue(new Promise((r) => { resolve = r }))
    const props = renderClose()
    fireEvent.change(input(), { target: { value: '130' } })
    const button = send()
    fireEvent.click(button)
    fireEvent.click(button)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/admin/bookings/b1/gnet-close')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ total_eur: 130 })
    const push = basePush({ closeRequested: true })
    await act(async () => {
      resolve({ ok: true, status: 200, json: async () => ({ ok: true, closed_total_eur: 130, push }) })
    })
    await waitFor(() => expect(props.onClosed).toHaveBeenCalledWith(push))
  })

  it('shows the error and stays open when the server refuses', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 422, json: async () => ({ error: 'exchange_closed' }) })
    const props = renderClose()
    fireEvent.click(send())
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('exchange_closed'))
    expect(props.onClosed).not.toHaveBeenCalled()
    expect(send().disabled).toBe(false)
  })
})
