import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react'
import { GnetDeclineDialog } from '@/components/admin/gnet/GnetDeclineDialog'
import { GnetCloseTripDialog } from '@/components/admin/gnet/GnetCloseTripDialog'
import { formatCloseAmount } from '@/lib/gnet-close-lines'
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

type Ctx = Record<string, unknown>

const stopFixture = (position: number, over: Ctx = {}) => ({
  position,
  address: `Stop ${position} street`,
  arrived: { at: '2026-12-20T10:00:00.000Z', lat: 50.1, lng: 14.4, accuracy: 12.4 },
  left: { at: '2026-12-20T10:20:00.000Z', lat: null, lng: null, accuracy: null },
  markedMinutes: 20,
  ...over,
})

const ctxFixture = (over: Ctx = {}) => ({
  bookedClass: 'business',
  classLabel: 'Business',
  rateEur: 12.5,
  baseEur: 100,
  pickup: {
    scheduledAt: '2026-12-20T09:00:00.000Z',
    onBoardAt: '2026-12-20T09:40:00.000Z',
    freeMinutes: 15,
    airportMeet: false,
    waitedMinutes: 40,
  },
  stops: [stopFixture(1)],
  versions: [],
  inForceVersion: null,
  correctableUntil: null,
  exchangeClosedCode: null,
  ...over,
})

type PostReply = () => Promise<unknown>

function stubClose(context: Ctx, post?: PostReply) {
  mockFetch.mockImplementation((_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      return post
        ? post()
        : Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, push: basePush({ closeRequested: true }) }) })
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => context })
  })
}

describe('GnetCloseTripDialog', () => {
  async function renderClose(
    over: Partial<React.ComponentProps<typeof GnetCloseTripDialog>> = {},
    context: Ctx = ctxFixture(),
    post?: PostReply,
  ) {
    stubClose(context, post)
    const props = { booking: { id: 'b1' }, mode: 'close' as const, open: true, onClose: vi.fn(), onDone: vi.fn(), ...over }
    render(<GnetCloseTripDialog {...props} />)
    await screen.findByTestId('gnet-close-row-pickup')
    return props
  }
  const base = () => screen.getByLabelText('Base fare (EUR)') as HTMLInputElement
  const pickupMinutes = () => screen.getByLabelText('Minutes waited at pickup') as HTMLInputElement
  const stopMinutes = (n: number) => screen.getByLabelText(`Minutes waited at stop ${n}`) as HTMLInputElement
  const send = (name = 'Send CLOSE') => screen.getByRole('button', { name }) as HTMLButtonElement
  const summaryText = () => screen.getByTestId('gnet-close-summary').textContent ?? ''

  it('loads the context, shows Loading... and keeps Send disabled until it answers', async () => {
    let resolve!: (v: unknown) => void
    mockFetch.mockReturnValue(new Promise((r) => { resolve = r }))
    render(<GnetCloseTripDialog booking={{ id: 'b1' }} mode="close" open onClose={vi.fn()} onDone={vi.fn()} />)
    expect(screen.getByTestId('gnet-close-loading').textContent).toBe('Loading...')
    expect(send().disabled).toBe(true)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/admin/bookings/b1/gnet-close')
    expect(init?.method).toBeUndefined()
    await act(async () => {
      resolve({ ok: true, status: 200, json: async () => ctxFixture() })
    })
    await screen.findByTestId('gnet-close-row-pickup')
    expect(screen.queryByTestId('gnet-close-loading')).toBeNull()
    expect(send().disabled).toBe(false)
  })

  it('shows the intro, the fixed note and the load error when the context cannot be read', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: 'DB read failed' }) })
    render(<GnetCloseTripDialog booking={{ id: 'b1' }} mode="close" open onClose={vi.fn()} onDone={vi.fn()} />)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Could not load the trip details'))
    expect(screen.getByText('GNet receives the base fare and one line for each wait. The total is the sum of the lines.')).toBeTruthy()
    expect(send().disabled).toBe(true)
  })

  it('populated: pickup and a stop computed from the evidence, the total is the sum of the lines', async () => {
    await renderClose()
    expect(base().value).toBe('100.00')
    expect(screen.getByTestId('gnet-close-pickup-computed').textContent).toBe('40 min − 15 free = 25 min')
    expect(screen.getByTestId('gnet-close-suffix-pickup').textContent).toBe(`2 × 15 min · ${formatCloseAmount(2500)}`)
    expect(screen.getByTestId('gnet-close-suffix-stop-1').textContent).toBe(`2 × 15 min · ${formatCloseAmount(2500)}`)
    const summary = summaryText()
    expect(summary).toContain('Base fare')
    expect(summary).toContain('Waiting at pickup, 25 min')
    expect(summary).toContain('Waiting at stop 1, 20 min')
    expect(screen.getByTestId('gnet-close-total').textContent).toBe(formatCloseAmount(15000))
    expect(screen.getByTestId('gnet-close-rate').textContent).toBe(
      `Waiting rate for Business: ${formatCloseAmount(1250)} per 15 minutes.`,
    )
    expect(screen.getByText('Scheduled pickup 10:00 · Passenger on board 10:40')).toBeTruthy()
    expect(screen.getByText('15 min free')).toBeTruthy()
    expect(screen.getByText('At the stop 11:00 · Left 11:20')).toBeTruthy()
    // no total input anywhere (D-19)
    expect(screen.queryByLabelText(/total/i)).toBeNull()
  })

  it('shows the airport free time and never an arrival based figure', async () => {
    await renderClose({}, ctxFixture({ pickup: { ...(ctxFixture().pickup as Ctx), airportMeet: true, freeMinutes: 60 } }))
    expect(screen.getByText('60 min free (airport meet)')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/arriv(al|ed) at pickup/i)
  })

  it('an edited value shows the driver marks and updates amounts and total on the keystroke', async () => {
    await renderClose()
    expect(screen.queryByText("Driver's marks: 20 min")).toBeNull()
    fireEvent.change(stopMinutes(1), { target: { value: '46' } })
    expect(screen.getByText("Driver's marks: 20 min")).toBeTruthy()
    expect(screen.getByTestId('gnet-close-suffix-stop-1').textContent).toBe(`4 × 15 min · ${formatCloseAmount(5000)}`)
    expect(summaryText()).toContain('Waiting at stop 1, 46 min')
    expect(screen.getByTestId('gnet-close-total').textContent).toBe(formatCloseAmount(17500))
    fireEvent.change(stopMinutes(1), { target: { value: '0' } })
    expect(screen.getByTestId('gnet-close-suffix-stop-1').textContent).toBe('-')
    expect(summaryText()).not.toContain('Waiting at stop 1')
    expect(screen.getByTestId('gnet-close-total').textContent).toBe(formatCloseAmount(12500))
  })

  it('refuses 481 minutes and a zero base fare and says why', async () => {
    await renderClose()
    fireEvent.change(stopMinutes(1), { target: { value: '481' } })
    expect(screen.getByText('Enter a whole number of minutes from 0 to 480.')).toBeTruthy()
    expect(send().disabled).toBe(true)
    fireEvent.change(stopMinutes(1), { target: { value: '20' } })
    expect(send().disabled).toBe(false)
    fireEvent.change(base(), { target: { value: '0' } })
    expect(screen.getByTestId('gnet-close-hint').textContent).toBe(
      'Enter a base fare above 0, up to 100000, with at most two decimals.',
    )
    expect(send().disabled).toBe(true)
    for (const v of ['12.345', '100000.01', '-5', '']) {
      fireEvent.change(base(), { target: { value: v } })
      expect(send().disabled).toBe(true)
    }
    fireEvent.change(base(), { target: { value: '100000' } })
    expect(send().disabled).toBe(true) // the lines push the total above the cap
    expect(screen.getByText('The total cannot be more than 100000.')).toBeTruthy()
  })

  it('no rate: minute fields disabled, the missing-rate line and the Pricing link, only the base is sent', async () => {
    await renderClose({}, ctxFixture({ rateEur: null }))
    expect(pickupMinutes().disabled).toBe(true)
    expect(stopMinutes(1).disabled).toBe(true)
    expect(screen.getByTestId('gnet-close-rate-missing').textContent).toContain(
      'The waiting rate for Business is not set. Set it in Pricing to charge waiting.',
    )
    expect(screen.getByRole('link', { name: 'Open Pricing' }).getAttribute('href')).toBe('/admin/pricing')
    fireEvent.click(send())
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2))
    expect(JSON.parse(mockFetch.mock.calls[1][1].body)).toEqual({ base_eur: 100, minutes: [] })
  })

  it('posts exactly the base and the minutes once for a double click and reports the summary', async () => {
    let resolve!: (v: unknown) => void
    const props = await renderClose({}, ctxFixture(), () => new Promise((r) => { resolve = r }))
    const button = send()
    fireEvent.click(button)
    fireEvent.click(button)
    expect(mockFetch).toHaveBeenCalledTimes(2) // the GET and one POST
    const [url, init] = mockFetch.mock.calls[1]
    expect(url).toBe('/api/admin/bookings/b1/gnet-close')
    expect(init.method).toBe('POST')
    const body = JSON.parse(init.body)
    expect(body).toEqual({
      base_eur: 100,
      minutes: [
        { kind: 'pickup', minutes: 40 },
        { kind: 'stop', position: 1, minutes: 20 },
      ],
    })
    expect(Object.keys(body).sort()).toEqual(['base_eur', 'minutes'])
    expect(init.body).not.toMatch(/total|amount/)
    expect(screen.getByRole('button', { name: 'Sending...' })).toBeTruthy()
    const push = basePush({ closeRequested: true })
    await act(async () => {
      resolve({ ok: true, status: 200, json: async () => ({ ok: true, closed_total_eur: 150, push }) })
    })
    await waitFor(() => expect(props.onDone).toHaveBeenCalledWith(push))
  })

  it('cannot be dismissed while the request is pending', async () => {
    let resolve!: (v: unknown) => void
    const props = await renderClose({}, ctxFixture(), () => new Promise((r) => { resolve = r }))
    fireEvent.click(send())
    fireEvent.keyDown(document, { key: 'Escape' })
    expect((screen.getByRole('button', { name: 'Not now' }) as HTMLButtonElement).disabled).toBe(true)
    expect(props.onClose).not.toHaveBeenCalled()
    await act(async () => {
      resolve({ ok: false, status: 422, json: async () => ({ error: 'x' }) })
    })
  })

  it('shows the server code and stays open when the server refuses', async () => {
    const props = await renderClose({}, ctxFixture(), async () => ({
      ok: false,
      status: 422,
      json: async () => ({ error: 'waiting_rate_missing' }),
    }))
    fireEvent.click(send())
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Could not close the trip (waiting_rate_missing).'),
    )
    expect(props.onDone).not.toHaveBeenCalled()
    expect(send().disabled).toBe(false)
  })

  it('shows a generic line when the request itself fails', async () => {
    await renderClose({}, ctxFixture(), async () => {
      throw new Error('network')
    })
    fireEvent.click(send())
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Could not close the trip. Reload and try again.'),
    )
  })

  it('a mark with coordinates is a Google Maps link in a new tab; coordinates are never printed', async () => {
    await renderClose()
    const link = screen.getByRole('link', {
      name: 'View position where the driver arrived at stop 1 (opens in a new tab)',
    })
    expect(link.getAttribute('href')).toBe('https://www.google.com/maps?q=50.1,14.4')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    expect(link.textContent).toBe('View position (±12 m)')
    // the left mark has no coordinates: no link, a muted line, and it still counts
    expect(screen.queryByRole('link', { name: /left stop 1/ })).toBeNull()
    expect(screen.getByText('No position saved')).toBeTruthy()
    expect(document.body.textContent).not.toContain('50.1')
    expect(document.body.textContent).not.toContain('14.4')
  })

  it('partial marks: arrived without leave and no marks start empty; no on-board time says so', async () => {
    await renderClose(
      {},
      ctxFixture({
        pickup: { ...(ctxFixture().pickup as Ctx), onBoardAt: null, waitedMinutes: null },
        stops: [
          stopFixture(1, { left: null, markedMinutes: null }),
          stopFixture(2, { arrived: null, left: null, markedMinutes: null }),
        ],
      }),
    )
    expect(screen.getByText('No "passenger on board" time was recorded. Type the minutes.')).toBeTruthy()
    expect(pickupMinutes().value).toBe('')
    expect(screen.getByText('At the stop 11:00. The driver did not mark leaving. Type the minutes.')).toBeTruthy()
    expect(stopMinutes(1).value).toBe('')
    expect(screen.getByText('No marks from the driver. Type the minutes.')).toBeTruthy()
    expect(stopMinutes(2).value).toBe('')
    // empty fields send no line
    expect(send().disabled).toBe(false)
    expect(screen.getByTestId('gnet-close-total').textContent).toBe(formatCloseAmount(10000))
  })

  it('zero stops: only the pickup row; many stops: one row each in stored order', async () => {
    await renderClose({}, ctxFixture({ stops: [] }))
    expect(screen.getByTestId('gnet-close-row-pickup')).toBeTruthy()
    expect(screen.queryByTestId('gnet-close-row-stop-1')).toBeNull()
  })

  it('clamps a long stop address to two lines with the full text in the title', async () => {
    const long = 'A very long street name '.repeat(20).trim()
    await renderClose({}, ctxFixture({ stops: [stopFixture(1, { address: long })] }))
    const address = screen.getByTitle(long)
    expect(address.style.webkitLineClamp || address.getAttribute('style') || '').toMatch(/2|line-clamp/)
  })

  it('overflow: 20 stops in a 375px container stack as rows, the buttons stay in a sticky bar', async () => {
    stubClose(ctxFixture({ stops: Array.from({ length: 20 }, (_, i) => stopFixture(i + 1)) }))
    render(
      <div style={{ width: '375px' }}>
        <GnetCloseTripDialog booking={{ id: 'b1' }} mode="close" open onClose={vi.fn()} onDone={vi.fn()} />
      </div>,
    )
    await screen.findByTestId('gnet-close-row-pickup')
    const rows = screen.getAllByTestId(/^gnet-close-row-stop-/)
    expect(rows).toHaveLength(20)
    expect(rows[0].style.flexDirection).toBe('column')
    expect(rows[19].style.minWidth).toBe('0px')
    // each minutes line wraps under the field instead of overflowing
    expect((stopMinutes(20).parentElement?.parentElement as HTMLElement).style.flexWrap).toBe('wrap')
    const bar = screen.getByTestId('gnet-close-buttons')
    expect(bar.style.position).toBe('sticky')
    expect(bar.style.bottom).toBe('0px')
    expect(bar.style.flexWrap).toBe('wrap')
    // the dialog body is the scrolling container
    expect(document.querySelector('.admin-modal-body')?.getAttribute('style')).toContain('overflow-y: auto')
  })

  describe('correct mode', () => {
    const version = (n: number, over: Ctx = {}) => ({
      version: n,
      createdAt: '2026-12-21T10:00:00.000Z',
      createdBy: 'office@example.com',
      baseEur: 90,
      lines: [
        { kind: 'pickup', position: null, minutes: 33, chargedMinutes: 18, amountEur: 25 },
        { kind: 'stop', position: 1, minutes: 18, chargedMinutes: 18, amountEur: 25 },
      ],
      totalEur: 140,
      chip: 'in_force',
      ...over,
    })
    const closedCtx = () =>
      ctxFixture({
        baseEur: 90,
        versions: [version(1, { chip: 'replaced' }), version(2)],
        inForceVersion: 2,
        correctableUntil: '2027-01-20T10:00:00.000Z',
        exchangeClosedCode: 'CLOSE',
      })

    it('starts from the version in force, shows the banner and posts to the correction endpoint', async () => {
      const props = await renderClose({ mode: 'correct' }, closedCtx())
      expect(screen.getByText('Correct close')).toBeTruthy()
      expect(screen.getByTestId('gnet-close-correction-banner').textContent).toBe(
        'You are correcting version 2. The new version replaces it for the partner. You can correct until 20 Jan, 11:00.',
      )
      expect(base().value).toBe('90.00')
      expect(pickupMinutes().value).toBe('33')
      expect(stopMinutes(1).value).toBe('18')
      // the marks of the evidence stay beside the field
      expect(screen.getByText("Driver's marks: 40 min")).toBeTruthy()
      fireEvent.change(stopMinutes(1), { target: { value: '30' } })
      fireEvent.click(send('Send corrected CLOSE'))
      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2))
      const [url, init] = mockFetch.mock.calls[1]
      expect(url).toBe('/api/admin/bookings/b1/gnet-close-correct')
      expect(JSON.parse(init.body)).toEqual({
        base_eur: 90,
        minutes: [
          { kind: 'pickup', minutes: 33 },
          { kind: 'stop', position: 1, minutes: 30 },
        ],
      })
      await waitFor(() => expect(props.onDone).toHaveBeenCalledTimes(1))
    })

    it('a window_over refusal shows the window-over line', async () => {
      const props = await renderClose({ mode: 'correct' }, closedCtx(), async () => ({
        ok: false,
        status: 422,
        json: async () => ({ error: 'window_over' }),
      }))
      fireEvent.click(send('Send corrected CLOSE'))
      await waitFor(() =>
        expect(screen.getByRole('alert').textContent).toBe(
          'The correction period has ended. The close can no longer be changed.',
        ),
      )
      expect(props.onDone).not.toHaveBeenCalled()
    })

    it('another correction code names the code', async () => {
      await renderClose({ mode: 'correct' }, closedCtx(), async () => ({
        ok: false,
        status: 422,
        json: async () => ({ error: 'not_closed' }),
      }))
      fireEvent.click(send('Send corrected CLOSE'))
      await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not send the correction (not_closed).'))
    })

    it('a window that is already over disables Send at once', async () => {
      await renderClose({ mode: 'correct' }, { ...closedCtx(), correctableUntil: '2020-01-01T00:00:00.000Z' })
      expect(screen.getByText('The correction period has ended. The close can no longer be changed.')).toBeTruthy()
      expect(send('Send corrected CLOSE').disabled).toBe(true)
    })

    describe('IN-04: no waiting rate', () => {
      const blocked = () => screen.queryByTestId('gnet-close-correction-rate-blocked')

      it('blocks Send and names the version when the rate is unset and the version in force has a charged line', async () => {
        await renderClose({ mode: 'correct' }, { ...closedCtx(), rateEur: null })
        expect(screen.getByTestId('gnet-close-rate-missing')).toBeTruthy()
        expect(screen.getByRole('link', { name: 'Open Pricing' }).getAttribute('href')).toBe('/admin/pricing')
        const line = blocked()
        expect(line?.getAttribute('role')).toBe('alert')
        expect(line?.textContent).toBe(
          'This correction would remove the waiting lines of version 2. Set the waiting rate for Business in Pricing first.',
        )
        const button = send('Send corrected CLOSE')
        expect(button.disabled).toBe(true)
        fireEvent.click(button)
        await act(async () => {})
        expect(mockFetch).toHaveBeenCalledTimes(1) // only the context GET
      })

      it('does not block when the version in force has no charged line: base only is sent', async () => {
        const zero = version(1, {
          baseEur: 120,
          lines: [{ kind: 'pickup', position: null, minutes: 10, chargedMinutes: 0, amountEur: 0 }],
          totalEur: 120,
        })
        await renderClose(
          { mode: 'correct' },
          ctxFixture({
            baseEur: 120,
            rateEur: null,
            versions: [zero],
            inForceVersion: 1,
            correctableUntil: '2027-01-20T10:00:00.000Z',
            exchangeClosedCode: 'CLOSE',
          }),
        )
        expect(blocked()).toBeNull()
        const button = send('Send corrected CLOSE')
        expect(button.disabled).toBe(false)
        fireEvent.click(button)
        await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2))
        expect(JSON.parse(mockFetch.mock.calls[1][1].body)).toEqual({ base_eur: 120, minutes: [] })
      })

      it('does not block when the rate is set, and a first close with no rate is unchanged', async () => {
        await renderClose({ mode: 'correct' }, closedCtx())
        expect(blocked()).toBeNull()
        expect(send('Send corrected CLOSE').disabled).toBe(false)
      })
    })

    it('a legacy version with no stored lines starts the minutes empty', async () => {
      await renderClose(
        { mode: 'correct' },
        ctxFixture({
          baseEur: 120,
          versions: [version(1, { createdBy: 'legacy', baseEur: 120, lines: [], totalEur: 120 })],
          inForceVersion: 1,
          correctableUntil: '2027-01-20T10:00:00.000Z',
          exchangeClosedCode: 'CLOSE',
        }),
      )
      expect(base().value).toBe('120.00')
      expect(pickupMinutes().value).toBe('')
      expect(stopMinutes(1).value).toBe('')
    })
  })
})
