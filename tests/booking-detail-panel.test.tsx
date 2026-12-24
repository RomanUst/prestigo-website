import { useEffect } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, within, waitFor } from '@testing-library/react'
import { BookingDetailPanel } from '@/components/admin/BookingDetailPanel'
import { BookingPanelProvider, useBookingPanel, useBookingEvents, type BookingPanelValue, type BookingEvent } from '@/components/admin/BookingPanelProvider'
import { formatMinor } from '@/lib/payments/money'
import { UI_TRANSITIONS } from '@/lib/booking-transitions'
import type { AdminBooking } from '@/components/admin/bookingTypes'
import type { BookingMovesApi } from '@/components/admin/useBookingMoves'

// The real evidence section, unless a case asks it to throw during render (Phase 100 plan 39, UWR-03).
const evidenceFault = vi.hoisted(() => ({ on: false }))
vi.mock('@/components/admin/gnet/GnetEvidenceSection', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/admin/gnet/GnetEvidenceSection')>()
  return {
    GnetEvidenceSection: (props: Parameters<typeof actual.GnetEvidenceSection>[0]) => {
      if (evidenceFault.on) throw new Error('evidence render fault')
      return <actual.GnetEvidenceSection {...props} />
    },
  }
})

// AddressInput is a next-intl consumer; the trip-edit panel mounts it when edit mode opens.
vi.mock('@/components/booking/AddressInput', () => ({
  default: () => null,
}))

function makeBooking(overrides: Partial<AdminBooking> = {}): AdminBooking {
  return {
    id: 'b1',
    booking_reference: 'PRE-PANEL',
    booking_source: 'online',
    pickup_date: '2026-05-01',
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
    payment_intent_id: 'pi_test',
    payment_link_url: null,
    payment_link_id: null,
    status: 'confirmed',
    operator_notes: null,
    created_at: '2026-04-10T10:00:00Z',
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
    payment_mode: 'card_hold',
    payment_state: 'hold_placed',
    ...overrides,
  }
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

interface PatchCall {
  id: string
  operator_notes?: string
  driver_price_czk?: number | null
}

let patchCalls: PatchCall[]

function stubFetch() {
  patchCalls = []
  vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string, init?: { method?: string; body?: string }) => {
    if (url === '/api/admin/bookings' && init?.method === 'PATCH') {
      patchCalls.push(JSON.parse(init.body ?? '{}') as PatchCall)
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true }) })
    }
    // sections fetch their own data (payment, assignment, audit log): an empty answer is enough here
    return Promise.resolve({ ok: true, json: () => Promise.resolve({}) })
  }))
}

describe('BookingDetailPanel', () => {
  beforeEach(() => {
    stubFetch()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('renders the detail fields, notes, driver price, driver assignment, payment panel and history for a card_hold booking', async () => {
    render(<BookingDetailPanel booking={makeBooking()} moves={fakeMoves()} onPatched={vi.fn()} />)

    expect(screen.getByText('Origin')).toBeDefined()
    expect(screen.getByText('Destination')).toBeDefined()
    expect(screen.getByText('Language')).toBeDefined()
    expect(screen.getByText('Operator Notes')).toBeDefined()
    expect(screen.getByText('Driver Price (CZK)')).toBeDefined()
    expect(screen.getByText('Prague Airport')).toBeDefined()
    expect(await screen.findByTestId('payment-panel')).toBeDefined()
    // DriverAssignmentSection and BookingChangeHistory fetch on mount
    const urls = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map(c => String(c[0]))
    expect(urls.some(u => u.includes('/assignment'))).toBe(true)
    expect(urls.some(u => u.includes('/audit-log'))).toBe(true)
  })

  it('seeds notes and driver price from the booking', () => {
    render(
      <BookingDetailPanel
        booking={makeBooking({ operator_notes: 'Gate B', driver_price_czk: 900 })}
        moves={fakeMoves()}
        onPatched={vi.fn()}
      />,
    )
    expect((screen.getByPlaceholderText('Add internal notes...') as HTMLTextAreaElement).value).toBe('Gate B')
    expect((screen.getByPlaceholderText(/e\.g\. 1000/) as HTMLInputElement).value).toBe('900')
  })

  it('hands the test flag of the booking to the assignment section (A-06)', async () => {
    const answer = (body: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) })
    vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string) => {
      if (url.endsWith('/assignment')) {
        return answer({
          assignment: { id: 'a1', driver_id: 'd1', status: 'accepted', trip_token: '', drivers: { name: 'Rita Real', email: 'r@example.com' } },
          booking: { vehicle_class: 'business', booking_source: 'gnet' },
        })
      }
      if (url === '/api/admin/drivers') return answer({ data: [{ id: 'd1', name: 'Rita Real', is_test: false }] })
      return answer({})
    }))
    render(<BookingDetailPanel booking={makeBooking({ is_test: true })} moves={fakeMoves()} onPatched={vi.fn()} />)
    expect(await screen.findByTestId('assignment-test-mismatch')).toBeDefined()
  })

  describe('operator notes', () => {
    it('sends one PATCH after 800 ms of idle and reports it through onPatched', async () => {
      vi.useFakeTimers()
      const onPatched = vi.fn()
      render(<BookingDetailPanel booking={makeBooking()} moves={fakeMoves()} onPatched={onPatched} />)

      const notes = screen.getByPlaceholderText('Add internal notes...')
      fireEvent.change(notes, { target: { value: 'Wait at arrivals' } })
      await act(async () => { await vi.advanceTimersByTimeAsync(799) })
      expect(patchCalls).toHaveLength(0)

      await act(async () => { await vi.advanceTimersByTimeAsync(1) })
      expect(patchCalls).toEqual([{ id: 'b1', operator_notes: 'Wait at arrivals' }])
      expect(onPatched).toHaveBeenCalledWith('b1', { operator_notes: 'Wait at arrivals' })
    })

    it('restarts the debounce on every keystroke', async () => {
      vi.useFakeTimers()
      render(<BookingDetailPanel booking={makeBooking()} moves={fakeMoves()} onPatched={vi.fn()} />)

      const notes = screen.getByPlaceholderText('Add internal notes...')
      fireEvent.change(notes, { target: { value: 'a' } })
      await act(async () => { await vi.advanceTimersByTimeAsync(500) })
      fireEvent.change(notes, { target: { value: 'ab' } })
      await act(async () => { await vi.advanceTimersByTimeAsync(500) })
      expect(patchCalls).toHaveLength(0)
      await act(async () => { await vi.advanceTimersByTimeAsync(300) })
      expect(patchCalls).toEqual([{ id: 'b1', operator_notes: 'ab' }])
    })

    it('sends at once on blur', async () => {
      render(<BookingDetailPanel booking={makeBooking()} moves={fakeMoves()} onPatched={vi.fn()} />)

      const notes = screen.getByPlaceholderText('Add internal notes...')
      fireEvent.change(notes, { target: { value: 'Call on arrival' } })
      await act(async () => { fireEvent.blur(notes) })
      expect(patchCalls).toEqual([{ id: 'b1', operator_notes: 'Call on arrival' }])
    })

    it('sends a pending note exactly once when the panel unmounts', async () => {
      vi.useFakeTimers()
      const onPatched = vi.fn()
      const { unmount } = render(<BookingDetailPanel booking={makeBooking()} moves={fakeMoves()} onPatched={onPatched} />)

      fireEvent.change(screen.getByPlaceholderText('Add internal notes...'), { target: { value: 'Typed just before closing' } })
      expect(patchCalls).toHaveLength(0)

      await act(async () => { unmount() })
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
      expect(patchCalls).toEqual([{ id: 'b1', operator_notes: 'Typed just before closing' }])
      expect(onPatched).toHaveBeenCalledWith('b1', { operator_notes: 'Typed just before closing' })
    })

    it('sends nothing on unmount when no note is pending', async () => {
      const { unmount } = render(<BookingDetailPanel booking={makeBooking()} moves={fakeMoves()} onPatched={vi.fn()} />)
      await act(async () => { unmount() })
      expect(patchCalls).toHaveLength(0)
    })
  })

  describe('driver price', () => {
    function priceInput(): HTMLInputElement {
      return screen.getByPlaceholderText(/e\.g\. 1000/) as HTMLInputElement
    }

    it('saves null for an empty value', async () => {
      const onPatched = vi.fn()
      render(<BookingDetailPanel booking={makeBooking({ driver_price_czk: 700 })} moves={fakeMoves()} onPatched={onPatched} />)

      fireEvent.change(priceInput(), { target: { value: '' } })
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })) })
      expect(patchCalls).toEqual([{ id: 'b1', driver_price_czk: null }])
      expect(onPatched).toHaveBeenCalledWith('b1', { driver_price_czk: null })
    })

    it('shows the error state and sends nothing for a decimal value', async () => {
      const onPatched = vi.fn()
      render(<BookingDetailPanel booking={makeBooking()} moves={fakeMoves()} onPatched={onPatched} />)

      fireEvent.change(priceInput(), { target: { value: '12.5' } })
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })) })
      expect(screen.getByText('Enter a whole number ≥ 0')).toBeDefined()
      expect(patchCalls).toHaveLength(0)
      expect(onPatched).not.toHaveBeenCalled()
    })

    it('saves a whole number and reports it through onPatched', async () => {
      const onPatched = vi.fn()
      render(<BookingDetailPanel booking={makeBooking()} moves={fakeMoves()} onPatched={onPatched} />)

      fireEvent.change(priceInput(), { target: { value: '1500' } })
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })) })
      expect(patchCalls).toEqual([{ id: 'b1', driver_price_czk: 1500 }])
      expect(onPatched).toHaveBeenCalledWith('b1', { driver_price_czk: 1500 })
    })
  })

  describe('status control', () => {
    it('offers exactly UI_TRANSITIONS[status] and routes the choice through moves.requestStatusChange', () => {
      const moves = fakeMoves()
      const booking = makeBooking({ status: 'confirmed' })
      render(<BookingDetailPanel booking={booking} moves={moves} onPatched={vi.fn()} />)

      const select = screen.getByText(/^Change from/).closest('select') as HTMLSelectElement
      const values = within(select).getAllByRole('option').map(o => (o as HTMLOptionElement).value).filter(v => v !== '')
      expect(values).toEqual(UI_TRANSITIONS.confirmed)

      fireEvent.change(select, { target: { value: 'assigned' } })
      expect(moves.requestStatusChange).toHaveBeenCalledWith(booking, 'assigned')
    })

    it('shows the final badge instead of a select for a terminal status', () => {
      render(<BookingDetailPanel booking={makeBooking({ status: 'completed' })} moves={fakeMoves()} onPatched={vi.fn()} />)
      expect(screen.queryByRole('combobox')).toBeNull()
      expect(screen.getByText(/\(final\)/)).toBeDefined()
    })

    it('shows the conflict line from the moves API', () => {
      const moves = fakeMoves({ conflictFor: vi.fn(() => 'This booking was just changed to Assigned by the driver. Reload to see the latest state.') })
      render(<BookingDetailPanel booking={makeBooking()} moves={moves} onPatched={vi.fn()} />)
      expect(screen.getByRole('alert').textContent).toContain('This booking was just changed')
    })
  })

  describe('pickup edit (WR-03)', () => {
    it('drops the stale pickup_utc when the date and time are saved, so views use the new wall clock', async () => {
      const onPatched = vi.fn()
      render(
        <BookingDetailPanel
          booking={makeBooking({ pickup_utc: '2026-05-01T08:00:00Z' })}
          moves={fakeMoves()}
          onPatched={onPatched}
        />,
      )
      fireEvent.click(screen.getByRole('button', { name: 'Edit Trip Details' }))
      const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement
      fireEvent.change(dateInput, { target: { value: '2026-05-02' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save Date & Time' }))
      await waitFor(() => expect(onPatched).toHaveBeenCalled())
      expect(onPatched).toHaveBeenCalledWith('b1', {
        pickup_date: '2026-05-02',
        pickup_time: '10:00',
        pickup_utc: null,
      })
    })

    it('leaves pickup_utc alone for an edit that does not touch the pickup', async () => {
      const onPatched = vi.fn()
      render(<BookingDetailPanel booking={makeBooking({ pickup_utc: '2026-05-01T08:00:00Z' })} moves={fakeMoves()} onPatched={onPatched} />)
      fireEvent.click(screen.getByRole('button', { name: 'Edit Trip Details' }))
      const phone = screen.getByDisplayValue('+420111222333')
      fireEvent.change(phone, { target: { value: '+420999888777' } })
      fireEvent.click(screen.getByRole('button', { name: /Save Phone/i }))
      await waitFor(() => expect(onPatched).toHaveBeenCalled())
      expect(onPatched).toHaveBeenCalledWith('b1', { client_phone: '+420999888777' })
    })
  })

  describe('panel-driven driver assignment (WR-06)', () => {
    const DRIVER_ID = '11111111-1111-1111-1111-111111111111'

    function stubAssignFetch(reportedStatus: string) {
      vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string, init?: { method?: string }) => {
        if (url.endsWith('/assign') && init?.method === 'POST') {
          return Promise.resolve({
            ok: true,
            status: 201,
            json: () => Promise.resolve({
              assignment: { id: 'a1', driver_id: DRIVER_ID, status: 'pending' },
              booking_status: reportedStatus,
            }),
          })
        }
        if (url.endsWith('/assignment')) {
          return Promise.resolve({ ok: true, json: () => Promise.resolve({ assignment: null, booking: { vehicle_class: 'business', booking_source: 'website' } }) })
        }
        if (url === '/api/admin/drivers') {
          return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [{ id: DRIVER_ID, name: 'Test Driver', active: true }] }) })
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) })
      }))
    }

    async function assignDriver() {
      // Phase 98: the driver is chosen in the assign dialog (the section only shows the Assign driver button)
      fireEvent.click(await screen.findByRole('button', { name: 'Assign driver' }))
      const dialog = await screen.findByRole('dialog')
      const select = await waitFor(() => {
        const found = within(dialog).getByLabelText('Driver') as HTMLSelectElement
        expect(within(found).queryByText('Test Driver')).not.toBeNull()
        return found
      })
      fireEvent.change(select, { target: { value: DRIVER_ID } })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Assign driver' }))
    }

    it('keeps the status the server reported (a pending booking stays pending) and asks the views to refetch', async () => {
      stubAssignFetch('pending')
      const onPatched = vi.fn()
      const moves = fakeMoves()
      render(<BookingDetailPanel booking={makeBooking({ status: 'pending' })} moves={moves} onPatched={onPatched} />)
      await assignDriver()
      await waitFor(() => expect(moves.refreshBooking).toHaveBeenCalledWith('b1'))
      expect(onPatched).not.toHaveBeenCalledWith('b1', expect.objectContaining({ status: expect.anything() }))
    })

    it('follows a reported move to assigned and asks the views to refetch', async () => {
      stubAssignFetch('assigned')
      const onPatched = vi.fn()
      const moves = fakeMoves()
      render(<BookingDetailPanel booking={makeBooking({ status: 'confirmed' })} moves={moves} onPatched={onPatched} />)
      await assignDriver()
      await waitFor(() => expect(onPatched).toHaveBeenCalledWith('b1', { status: 'assigned' }))
      expect(moves.refreshBooking).toHaveBeenCalledWith('b1')
    })
  })

  describe('money and no-show moves', () => {
    it('the Cancel Booking button calls moves.openCancel', () => {
      const moves = fakeMoves()
      const booking = makeBooking({ status: 'confirmed' })
      render(<BookingDetailPanel booking={booking} moves={moves} onPatched={vi.fn()} />)

      fireEvent.click(screen.getByRole('button', { name: 'Cancel Booking' }))
      expect(moves.openCancel).toHaveBeenCalledWith(booking)
    })

    it('hides the Cancel Booking button for a booking that cannot be cancelled here', () => {
      render(<BookingDetailPanel booking={makeBooking({ status: 'completed' })} moves={fakeMoves()} onPatched={vi.fn()} />)
      expect(screen.queryByRole('button', { name: 'Cancel Booking' })).toBeNull()
    })

    it('the no-show banner confirm button calls moves.openNoShow', async () => {
      const moves = fakeMoves()
      const booking = makeBooking({ status: 'on_location', no_show_requested_at: '2026-05-01T12:41:00Z' })
      render(<BookingDetailPanel booking={booking} moves={moves} onPatched={vi.fn()} />)

      fireEvent.click(await screen.findByRole('button', { name: 'Confirm no-show' }))
      expect(moves.openNoShow).toHaveBeenCalledWith(booking)
    })
  })

  // Phase 92 plan 30 (QUOTE-05, D-12, D-20 / B2): a booking made from a quote says so, links to its quote and offers no
  // legacy payment link (that link would charge the full line amount and so the deposit share a second time).
  describe('booking from a quote', () => {
    const QUOTE_ID = '5b0f7d1e-3c2a-4f6b-9a1d-0e8c7b6a5d4c'
    const fromQuote = (over: Partial<AdminBooking> = {}) =>
      makeBooking({
        status: 'unpaid',
        quote_id: QUOTE_ID,
        quote_line_id: 'line-1',
        quote_deposit_minor: 4000,
        payment_currency: 'eur',
        ...over,
      })

    it('shows the From quote chip, the link to the quote and the deposit sentence', () => {
      render(<BookingDetailPanel booking={fromQuote()} moves={fakeMoves()} onPatched={vi.fn()} />)
      const chip = screen.getByTestId('quote-origin')
      expect(chip.textContent).toContain('From quote')
      const link = within(chip).getByRole('link')
      expect(link.getAttribute('href')).toBe(`/admin/quotes/${QUOTE_ID}`)
      expect(chip.textContent).toContain(
        `Deposit share ${formatMinor(4000, 'eur')} belongs to the quote; refunds of the deposit are made on the quote.`,
      )
    })

    it.each(['quote', 'cash_guarantee', 'card_hold'])('B2: renders no payment-link section for payment_mode %s', (mode) => {
      render(
        <BookingDetailPanel
          booking={fromQuote({ payment_mode: mode, payment_link_url: mode === 'quote' ? 'https://pay.example/x' : null })}
          moves={fakeMoves()}
          onPatched={vi.fn()}
        />,
      )
      expect(screen.getByTestId('quote-origin')).toBeDefined()
      expect(screen.queryByText('Payment Link')).toBeNull()
      expect(screen.queryByText('Payment link ready')).toBeNull()
      expect(screen.queryByRole('button', { name: /payment link/i })).toBeNull()
    })

    it('a booking without quote_id has no chip and keeps the payment-link section', () => {
      render(<BookingDetailPanel booking={makeBooking({ status: 'unpaid', payment_mode: 'pay_now' })} moves={fakeMoves()} onPatched={vi.fn()} />)
      expect(screen.queryByTestId('quote-origin')).toBeNull()
      expect(screen.getByText('Payment Link')).toBeDefined()
    })

    it('a quote booking with no deposit share still shows the chip and the link, without an amount', () => {
      render(<BookingDetailPanel booking={fromQuote({ quote_deposit_minor: null })} moves={fakeMoves()} onPatched={vi.fn()} />)
      const chip = screen.getByTestId('quote-origin')
      expect(within(chip).getByRole('link').getAttribute('href')).toBe(`/admin/quotes/${QUOTE_ID}`)
      expect(chip.textContent).not.toContain('Deposit share')
      expect(chip.textContent).toContain('refunds of the deposit are made on the quote')
    })
  })
})

// ---------------------------------------------------------------------------------------------------------------
// Phase 90 plan 05: the provider that hosts the side panel, the move dialogs and the selection for every view.
// ---------------------------------------------------------------------------------------------------------------

// Phase 98 plan 16 (D-02): an ended booking hides the assignment section, so the grid names the car read-only.
describe('BookingDetailPanel - Assigned vehicle cell (Phase 98 plan 16)', () => {
  const eClass = {
    id: 'v1',
    make: 'Mercedes-Benz',
    model: 'E-Class',
    color: 'Black',
    plate: '1AB 2345',
    year: 2024,
    vehicle_class: 'business',
    active: true,
  }

  beforeEach(() => {
    stubFetch()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows the full label of the car on a completed booking', () => {
    render(
      <BookingDetailPanel
        booking={makeBooking({ status: 'completed', driver_id: 'd1', trip_vehicle: eClass })}
        moves={fakeMoves()}
        onPatched={vi.fn()}
      />,
    )
    expect(screen.getByText('Assigned vehicle')).toBeDefined()
    expect(screen.getByTestId('assigned-vehicle-value').textContent).toBe('Mercedes-Benz E-Class, Black, 1AB 2345')
  })

  it('shows a muted dash when the ended booking has no vehicle', () => {
    render(
      <BookingDetailPanel
        booking={makeBooking({ status: 'cancelled', driver_id: 'd1', trip_vehicle: null })}
        moves={fakeMoves()}
        onPatched={vi.fn()}
      />,
    )
    const value = screen.getByTestId('assigned-vehicle-value')
    expect(value.textContent).toBe('-')
    expect(value.style.color).toBe('var(--warmgrey)')
  })

  it('shows no read-only cell while the booking is open (the assignment section shows the car instead)', () => {
    render(
      <BookingDetailPanel
        booking={makeBooking({ status: 'assigned', driver_id: 'd1', trip_vehicle: eClass })}
        moves={fakeMoves()}
        onPatched={vi.fn()}
      />,
    )
    expect(screen.queryByText('Assigned vehicle')).toBeNull()
    expect(screen.queryByTestId('assigned-vehicle-value')).toBeNull()
  })

  it('keeps the Phase 95 partner Vehicle row separate from the Assigned vehicle cell', () => {
    render(
      <BookingDetailPanel
        booking={makeBooking({
          booking_source: 'gnet',
          status: 'completed',
          trip_vehicle: eClass,
          gnet: {
            requested_vehicle_type: 'SUV',
            mapped_vehicle_class: 'business',
            mapping_exact: true,
            price_calc_state: 'done',
            partner: null,
          },
        })}
        moves={fakeMoves()}
        onPatched={vi.fn()}
      />,
    )
    expect(screen.getByText('Vehicle')).toBeDefined()
    expect(screen.getByText('Assigned vehicle')).toBeDefined()
  })
})

describe('BookingPanelProvider', () => {
  let api: BookingPanelValue
  let events: BookingEvent[]

  function Probe({ booking }: { booking: AdminBooking }) {
    const panel = useBookingPanel()
    useEffect(() => {
      api = panel
    })
    useBookingEvents(e => { events.push(e) })
    return (
      <>
        <button type="button" onClick={e => panel.openBooking(booking, e.currentTarget)}>open booking</button>
        <span data-testid="paused">{String(panel.pausePolling)}</span>
      </>
    )
  }

  function renderProvider(booking: AdminBooking = makeBooking()) {
    return render(
      <BookingPanelProvider>
        <Probe booking={booking} />
      </BookingPanelProvider>,
    )
  }

  async function openPanel() {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'open booking' })) })
    return screen.getByTestId('booking-panel')
  }

  const paused = () => screen.getByTestId('paused').textContent
  const paymentGets = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls
    .filter(c => String(c[0]).endsWith('/api/admin/bookings/b1/payment') && !(c[1] as { method?: string } | undefined)?.method).length

  beforeEach(() => {
    stubFetch()
    events = []
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('useBookingPanel throws outside the provider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    function Bare() { useBookingPanel(); return null }
    expect(() => render(<Bare />)).toThrow('useBookingPanel must be used inside BookingPanelProvider')
    spy.mockRestore()
  })

  it('renders no booking-panel until a booking is opened, then labels the aside and focuses the close button', async () => {
    renderProvider()
    expect(screen.queryByTestId('booking-panel')).toBeNull()

    const panel = await openPanel()
    expect(panel.tagName).toBe('ASIDE')
    expect(panel.getAttribute('aria-label')).toBe('Booking PRE-PANEL')
    expect(within(panel).getByTestId('booking-detail-panel')).toBeDefined()
    expect(document.activeElement).toBe(within(panel).getByRole('button', { name: 'Close booking panel' }))
  })

  it('opening another booking switches the panel; opening the open one keeps it in place', async () => {
    renderProvider()
    await openPanel()
    const first = screen.getByTestId('booking-panel')
    await act(async () => { api.openBooking(makeBooking()) })
    expect(screen.getByTestId('booking-panel')).toBe(first)

    await act(async () => { api.openBooking(makeBooking({ id: 'b2', booking_reference: 'PRE-OTHER' })) })
    expect(screen.getByTestId('booking-panel').getAttribute('aria-label')).toBe('Booking PRE-OTHER')
    expect(api.selected?.id).toBe('b2')
  })

  it('the close button closes the panel and returns focus to the opener', async () => {
    renderProvider()
    const opener = screen.getByRole('button', { name: 'open booking' })
    const panel = await openPanel()
    await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Close booking panel' })) })
    expect(screen.queryByTestId('booking-panel')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('Escape closes the panel and returns focus to the opener', async () => {
    renderProvider()
    const opener = screen.getByRole('button', { name: 'open booking' })
    await openPanel()
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }) })
    expect(screen.queryByTestId('booking-panel')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('Escape closes an open money dialog and leaves the panel open (dialog guard); a second Escape closes the panel', async () => {
    renderProvider()
    await openPanel()
    await act(async () => { api.moves.openNoShow({ id: 'b1', booking_reference: 'PRE-PANEL' }) })
    expect(screen.getByRole('dialog')).toBeDefined()

    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }) })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByTestId('booking-panel')).toBeDefined()

    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }) })
    expect(screen.queryByTestId('booking-panel')).toBeNull()
  })

  it('Escape pressed while a menu is open leaves the panel open (WR-01)', async () => {
    renderProvider()
    await openPanel()
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    document.body.appendChild(menu)
    try {
      await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }) })
      expect(screen.getByTestId('booking-panel')).toBeDefined()
    } finally {
      menu.remove()
    }
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }) })
    expect(screen.queryByTestId('booking-panel')).toBeNull()
  })

  it('Escape pressed inside a text field, select or listbox does not close the panel (WR-01)', async () => {
    renderProvider()
    const panel = await openPanel()
    await act(async () => { fireEvent.keyDown(within(panel).getByPlaceholderText(/e\.g\. 1000/), { key: 'Escape' }) })
    expect(screen.getByTestId('booking-panel')).toBeDefined()
    await act(async () => { fireEvent.keyDown(within(panel).getByPlaceholderText('Add internal notes...'), { key: 'Escape' }) })
    expect(screen.getByTestId('booking-panel')).toBeDefined()
    await act(async () => { fireEvent.keyDown(within(panel).getByText('Change from Confirmed...').closest('select') as HTMLElement, { key: 'Escape' }) })
    expect(screen.getByTestId('booking-panel')).toBeDefined()
  })

  describe('unsaved input guard (WR-02)', () => {
    let confirmSpy: ReturnType<typeof vi.spyOn>
    beforeEach(() => {
      confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    })
    afterEach(() => {
      confirmSpy.mockRestore()
    })

    it('Escape with an unsaved driver price asks first; cancelling keeps the panel and the input', async () => {
      renderProvider()
      const panel = await openPanel()
      const price = within(panel).getByPlaceholderText(/e\.g\. 1000/) as HTMLInputElement
      fireEvent.change(price, { target: { value: '1200' } })
      await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }) })
      expect(confirmSpy).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('booking-panel')).toBeDefined()
      expect((within(screen.getByTestId('booking-panel')).getByPlaceholderText(/e\.g\. 1000/) as HTMLInputElement).value).toBe('1200')

      confirmSpy.mockReturnValue(true)
      await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }) })
      expect(screen.queryByTestId('booking-panel')).toBeNull()
    })

    it('the close button asks while the trip-edit form is open', async () => {
      renderProvider()
      const panel = await openPanel()
      fireEvent.click(within(panel).getByRole('button', { name: 'Edit Trip Details' }))
      await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Close booking panel' })) })
      expect(confirmSpy).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('booking-panel')).toBeDefined()
    })

    it('opening another booking asks while input is unsaved and stays on the first one when declined', async () => {
      renderProvider()
      const panel = await openPanel()
      fireEvent.click(within(panel).getByRole('button', { name: 'Edit Trip Details' }))
      await act(async () => { api.openBooking(makeBooking({ id: 'b2', booking_reference: 'PRE-OTHER' })) })
      expect(confirmSpy).toHaveBeenCalledTimes(1)
      expect(api.selected?.id).toBe('b1')

      confirmSpy.mockReturnValue(true)
      await act(async () => { api.openBooking(makeBooking({ id: 'b2', booking_reference: 'PRE-OTHER' })) })
      expect(api.selected?.id).toBe('b2')
    })

    it('does not ask when nothing would be lost: no input, or a note the unmount still sends', async () => {
      renderProvider()
      let panel = await openPanel()
      await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Close booking panel' })) })
      expect(screen.queryByTestId('booking-panel')).toBeNull()

      panel = await openPanel()
      fireEvent.change(within(panel).getByPlaceholderText('Add internal notes...'), { target: { value: 'half typed' } })
      await act(async () => { api.openBooking(makeBooking({ id: 'b2', booking_reference: 'PRE-OTHER' })) })
      expect(api.selected?.id).toBe('b2')
      expect(confirmSpy).not.toHaveBeenCalled()
    })

    it('does not ask while a blurred driver price is still being saved', async () => {
      const base = fetch as unknown as (url: string, init?: { method?: string }) => Promise<unknown>
      vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string, init?: { method?: string }) =>
        init?.method === 'PATCH' ? new Promise(() => {}) : base(url, init)))
      renderProvider()
      const panel = await openPanel()
      const price = within(panel).getByPlaceholderText(/e\.g\. 1000/)
      fireEvent.change(price, { target: { value: '1200' } })
      await act(async () => { fireEvent.blur(price) })
      await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Close booking panel' })) })
      expect(confirmSpy).not.toHaveBeenCalled()
      expect(screen.queryByTestId('booking-panel')).toBeNull()
    })

    it('asks again after a failed notes save, since that text would be lost', async () => {
      renderProvider()
      const panel = await openPanel()
      vi.stubGlobal('fetch', vi.fn().mockImplementation(() =>
        Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ error: 'boom' }) }),
      ))
      const notes = within(panel).getByPlaceholderText('Add internal notes...')
      fireEvent.change(notes, { target: { value: 'will not save' } })
      await act(async () => { fireEvent.blur(notes) })
      expect(within(panel).getByText('Error saving')).toBeDefined()
      await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Close booking panel' })) })
      expect(confirmSpy).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('booking-panel')).toBeDefined()
    })
  })

  it('mount (92-30): a quote booking opened through the provider shows the chip and no payment-link section', async () => {
    renderProvider(makeBooking({ status: 'unpaid', payment_mode: 'quote', quote_id: 'q-77', quote_deposit_minor: 2500, payment_currency: 'eur' }))
    const panel = await openPanel()
    const chip = within(panel).getByTestId('quote-origin')
    expect(within(chip).getByRole('link').getAttribute('href')).toBe('/admin/quotes/q-77')
    expect(within(panel).queryByText('Payment Link')).toBeNull()
  })

  it('mounts each money dialog exactly once for the whole page', async () => {
    renderProvider()
    await openPanel()
    await act(async () => { api.moves.openCancel(makeBooking()) })
    expect(screen.getAllByRole('radiogroup')).toHaveLength(1)
  })

  it('a row change made in the panel is published as a patched event and updates the snapshot', async () => {
    renderProvider()
    const panel = await openPanel()
    fireEvent.change(within(panel).getByPlaceholderText(/e\.g\. 1000/), { target: { value: '1500' } })
    await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Save' })) })
    expect(events).toContainEqual({ type: 'patched', id: 'b1', patch: { driver_price_czk: 1500 } })
    expect(api.selected?.driver_price_czk).toBe(1500)
  })

  describe('pausePolling', () => {
    it('is false at rest and while a booking is open without input', async () => {
      renderProvider()
      expect(paused()).toBe('false')
      await openPanel()
      expect(paused()).toBe('false')
    })

    it('is true while the notes hold unsaved text and false again after the save', async () => {
      renderProvider()
      const panel = await openPanel()
      const notes = within(panel).getByPlaceholderText('Add internal notes...')
      fireEvent.change(notes, { target: { value: 'Gate B' } })
      expect(paused()).toBe('true')
      await act(async () => { fireEvent.blur(notes) })
      expect(patchCalls).toEqual([{ id: 'b1', operator_notes: 'Gate B' }])
      expect(paused()).toBe('false')
    })

    it('is true while the driver price differs from the saved value and false after the save', async () => {
      renderProvider(makeBooking({ driver_price_czk: 900 }))
      const panel = await openPanel()
      const price = within(panel).getByPlaceholderText(/e\.g\. 1000/)
      fireEvent.change(price, { target: { value: '950' } })
      expect(paused()).toBe('true')
      await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Save' })) })
      expect(paused()).toBe('false')
      // typing a different value is unsaved input again; typing the saved value back is not
      fireEvent.change(price, { target: { value: '951' } })
      expect(paused()).toBe('true')
      fireEvent.change(price, { target: { value: '950' } })
      expect(paused()).toBe('false')
    })

    it('is false while the notes hold text whose save failed, so a failed save cannot freeze the views (WR-08)', async () => {
      renderProvider()
      const panel = await openPanel()
      vi.stubGlobal('fetch', vi.fn().mockImplementation(() =>
        Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ error: 'boom' }) }),
      ))
      const notes = within(panel).getByPlaceholderText('Add internal notes...')
      fireEvent.change(notes, { target: { value: 'will not save' } })
      expect(paused()).toBe('true')
      await act(async () => { fireEvent.blur(notes) })
      expect(within(panel).getByText('Error saving')).toBeDefined()
      expect(paused()).toBe('false')
    })

    it('is false while the driver price is one the save rejected (WR-08)', async () => {
      renderProvider()
      const panel = await openPanel()
      const price = within(panel).getByPlaceholderText(/e\.g\. 1000/)
      fireEvent.change(price, { target: { value: '1.5' } })
      expect(paused()).toBe('true')
      await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Save' })) })
      expect(within(panel).getByText('Enter a whole number ≥ 0')).toBeDefined()
      expect(paused()).toBe('false')
    })

    it('is true while the trip-edit form is open and false after it closes', async () => {
      renderProvider()
      const panel = await openPanel()
      fireEvent.click(within(panel).getByRole('button', { name: 'Edit Trip Details' }))
      expect(paused()).toBe('true')
      fireEvent.click(within(panel).getByRole('button', { name: 'Close Edit Mode' }))
      expect(paused()).toBe('false')
    })

    it('is true while a move dialog is open', async () => {
      renderProvider()
      await openPanel()
      await act(async () => { api.moves.openNoShow({ id: 'b1', booking_reference: 'PRE-PANEL' }) })
      expect(paused()).toBe('true')
      await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }) })
      expect(paused()).toBe('false')
    })

    it('closing the panel with unsaved input clears the pause', async () => {
      renderProvider()
      const panel = await openPanel()
      fireEvent.change(within(panel).getByPlaceholderText('Add internal notes...'), { target: { value: 'half typed' } })
      expect(paused()).toBe('true')
      await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Close booking panel' })) })
      expect(paused()).toBe('false')
    })
  })

  describe('syncRows', () => {
    it('syncRows with a changed status updates the shown status and makes PaymentPanel refetch once', async () => {
      renderProvider()
      const panel = await openPanel()
      await within(panel).findByTestId('payment-panel')
      const before = paymentGets()
      expect(within(panel).getByText('Change from Confirmed...')).toBeDefined()

      await act(async () => { api.syncRows([makeBooking({ status: 'on_location' })]) })
      await waitFor(() => expect(paymentGets()).toBe(before + 1))
      expect(within(screen.getByTestId('booking-panel')).getByText('Change from On Location...')).toBeDefined()
    })

    it('syncRows with the same status and payment_state does not refetch the payment', async () => {
      renderProvider()
      const panel = await openPanel()
      await within(panel).findByTestId('payment-panel')
      const before = paymentGets()
      await act(async () => { api.syncRows([makeBooking({ operator_notes: 'changed elsewhere' })]) })
      expect(paymentGets()).toBe(before)
    })

    it('syncRows keeps text the operator is typing', async () => {
      renderProvider()
      const panel = await openPanel()
      const notes = within(panel).getByPlaceholderText('Add internal notes...') as HTMLTextAreaElement
      fireEvent.change(notes, { target: { value: 'typing now' } })
      await act(async () => { api.syncRows([makeBooking({ status: 'on_location', operator_notes: 'from the server' })]) })
      expect((within(screen.getByTestId('booking-panel')).getByPlaceholderText('Add internal notes...') as HTMLTextAreaElement).value).toBe('typing now')
      expect(paused()).toBe('true')
    })

    it('syncRows without the selected id leaves the panel open on its snapshot', async () => {
      renderProvider()
      await openPanel()
      await act(async () => { api.syncRows([makeBooking({ id: 'other', booking_reference: 'PRE-ELSE', status: 'completed' })]) })
      expect(screen.getByTestId('booking-panel').getAttribute('aria-label')).toBe('Booking PRE-PANEL')
      expect(api.selected?.status).toBe('confirmed')
    })

    it('syncRows with nothing selected is a no-op', async () => {
      renderProvider()
      await act(async () => { api.syncRows([makeBooking()]) })
      expect(screen.queryByTestId('booking-panel')).toBeNull()
    })
  })

  describe('with the bookings list', () => {
    it('a list refetch refreshes the open panel, and a row that left the list stays open as a snapshot', async () => {
      Object.defineProperty(window, 'innerWidth', { value: 1024, writable: true })
      let rows: AdminBooking[] = [makeBooking({ status: 'confirmed' })]
      vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string) => {
        if (url.startsWith('/api/admin/bookings?')) {
          return Promise.resolve({ ok: true, json: () => Promise.resolve({ bookings: rows, total: rows.length, page: 0, limit: 20 }) })
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) })
      }))
      const { default: BookingsTable } = await import('@/components/admin/BookingsTable')
      render(<BookingPanelProvider><BookingsTable /></BookingPanelProvider>)

      fireEvent.click((await screen.findByText('PRE-PANEL')).closest('tr') as HTMLElement)
      const panel = await screen.findByTestId('booking-panel')
      expect(within(panel).getByText('Change from Confirmed...')).toBeDefined()

      // another view or the server moved the booking; the next list load carries the new status
      rows = [makeBooking({ status: 'on_location' })]
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Hourly' })) })
      await waitFor(() => expect(within(screen.getByTestId('booking-panel')).getByText('Change from On Location...')).toBeDefined())

      // a later filter leaves the booking out of the list: the panel stays on its last snapshot
      rows = []
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Daily' })) })
      await waitFor(() => expect(screen.getByText('No upcoming trips')).toBeDefined())
      expect(within(screen.getByTestId('booking-panel')).getByText('Change from On Location...')).toBeDefined()
    })
  })
  describe('GNet booking surfaces (Phase 95)', () => {
    const gnetSnap = (over: Record<string, unknown> = {}) => ({
      requested_vehicle_type: 'SEDAN',
      mapped_vehicle_class: 'business',
      mapping_exact: true,
      price_calc_state: 'done',
      partner: { id: 'p1', name: 'Acme Travel', account_number: 'A-100', review_state: 'to_review', is_service_record: false },
      ...over,
    }) as unknown as AdminBooking['gnet']

    it('shows Vehicle, Partner with the New partner flag, and the review link for a GNet booking', () => {
      render(<BookingDetailPanel booking={makeBooking({ booking_source: 'gnet', gnet: gnetSnap() })} moves={fakeMoves()} onPatched={vi.fn()} />)
      expect(screen.getByTestId('gnet-vehicle-line-b1').textContent).toContain('SEDAN')
      expect(screen.getByText('Partner')).toBeDefined()
      expect(screen.getByText('Acme Travel')).toBeDefined()
      expect(screen.getByTestId('gnet-new-partner-b1')).toBeDefined()
      expect(screen.getByText('Review in GNet partners').closest('a')?.getAttribute('href')).toBe('/admin/gnet/partners')
    })

    // Phase 100 plan 19 (D-12): the chip follows the partner's flag, not the booking's.
    it('shows the Test sender chip under the account number for a test sender', () => {
      render(
        <BookingDetailPanel
          booking={makeBooking({
            booking_source: 'gnet',
            gnet: gnetSnap({ partner: { id: 'p1', name: 'Acme Travel', account_number: 'A-100', review_state: 'to_review', is_service_record: false, is_test: true } }),
          })}
          moves={fakeMoves()}
          onPatched={vi.fn()}
        />,
      )
      const chip = screen.getByTestId('gnet-test-sender-b1')
      expect(chip.textContent).toBe('Test sender')
      const follows = Node.DOCUMENT_POSITION_FOLLOWING
      expect(screen.getByText('A-100').compareDocumentPosition(chip) & follows).toBe(follows)
      expect(chip.compareDocumentPosition(screen.getByTestId('gnet-new-partner-b1')) & follows).toBe(follows)
    })

    it.each([
      ['false', { is_test: false }],
      ['missing', {}],
    ])('shows no Test sender chip when the partner flag is %s', (_name, flag) => {
      render(
        <BookingDetailPanel
          booking={makeBooking({
            booking_source: 'gnet',
            gnet: gnetSnap({ partner: { id: 'p1', name: 'Acme Travel', account_number: 'A-100', review_state: 'reviewed', is_service_record: false, ...flag } }),
          })}
          moves={fakeMoves()}
          onPatched={vi.fn()}
        />,
      )
      expect(screen.queryByTestId('gnet-test-sender-b1')).toBeNull()
      expect(screen.queryByText('Test sender')).toBeNull()
    })

    // Phase 100 plan 19 (D-12): the note that says a reservation is a test.
    const NOTE = 'Test booking. Not counted in statistics, not in the office calendar. Only a test driver can be assigned.'

    it('shows the test note as the first element of a test booking, above the no-show banner', () => {
      render(
        <BookingDetailPanel
          booking={makeBooking({ is_test: true, status: 'on_location', no_show_requested_at: '2026-05-01T08:30:00Z' })}
          moves={fakeMoves()}
          onPatched={vi.fn()}
        />,
      )
      const note = screen.getByTestId('booking-test-note-b1')
      expect(note.textContent).toBe(NOTE)
      const panel = screen.getByTestId('booking-detail-panel')
      expect(panel.firstElementChild).toBe(note)
      expect(panel.children.length).toBeGreaterThan(1)
      expect(note.getAttribute('role')).toBeNull()
      expect(note.getAttribute('aria-live')).toBeNull()
      expect(note.querySelector('button, a, svg')).toBeNull()
    })

    it.each([
      ['not test', { is_test: false }],
      ['without the field', {}],
    ])('shows no test note for a booking %s', (_name, flag) => {
      render(<BookingDetailPanel booking={makeBooking(flag)} moves={fakeMoves()} onPatched={vi.fn()} />)
      expect(screen.queryByTestId('booking-test-note-b1')).toBeNull()
      expect(screen.queryByText(NOTE)).toBeNull()
    })

    it('adds no live region with the test note', () => {
      const live = '[role="status"], [role="alert"], [aria-live]'
      const plain = render(<BookingDetailPanel booking={makeBooking()} moves={fakeMoves()} onPatched={vi.fn()} />)
      const before = plain.container.querySelectorAll(live).length
      plain.unmount()
      const marked = render(<BookingDetailPanel booking={makeBooking({ is_test: true })} moves={fakeMoves()} onPatched={vi.fn()} />)
      expect(screen.getByTestId('booking-test-note-b1')).toBeDefined()
      expect(marked.container.querySelectorAll(live).length).toBe(before)
    })

    // Phase 100 plan 19 (S13, D-29): the push block is the working tool; the exchange list is the record.
    it("labels the push block 'GNet status delivery'", () => {
      render(<BookingDetailPanel booking={makeBooking({ booking_source: 'gnet', gnet: gnetSnap() })} moves={fakeMoves()} onPatched={vi.fn()} />)
      expect(screen.getByText('GNet status delivery')).toBeDefined()
      expect(screen.queryByText('GNet exchange')).toBeNull()
    })

    it('omits the Partner row and shows no GNet rows for a site booking', () => {
      render(<BookingDetailPanel booking={makeBooking()} moves={fakeMoves()} onPatched={vi.fn()} />)
      expect(screen.queryByTestId('gnet-vehicle-line-b1')).toBeNull()
      expect(screen.queryByText('Partner')).toBeNull()
    })

    it('omits the Partner row when the GNet booking has no partner object', () => {
      render(<BookingDetailPanel booking={makeBooking({ booking_source: 'gnet', gnet: gnetSnap({ partner: null }) })} moves={fakeMoves()} onPatched={vi.fn()} />)
      expect(screen.queryByText('Partner')).toBeNull()
    })

    it('shows the price marker and helper in the detail when no price exists', () => {
      render(
        <BookingDetailPanel
          // An unpriced partner booking is still pending: it cannot be confirmed without a price (D-16).
          booking={makeBooking({ booking_source: 'gnet', status: 'pending', amount_eur: null, amount_czk: 0, gnet: gnetSnap({ price_calc_state: 'failed' }) })}
          moves={fakeMoves()}
          onPatched={vi.fn()}
        />,
      )
      expect(screen.getAllByTestId('gnet-price-marker-b1').length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText('Price not calculated').length).toBeGreaterThanOrEqual(1)
      expect(screen.getByText(/The distance service did not answer/)).toBeDefined()
    })

    it('keeps Requested unchanged and recomputes Dispatched and the chip after an operator class change, without a dialog or a GNet call', () => {
      const { rerender } = render(
        <BookingDetailPanel booking={makeBooking({ booking_source: 'gnet', gnet: gnetSnap() })} moves={fakeMoves()} onPatched={vi.fn()} />,
      )
      expect(screen.queryByTestId('gnet-substitution-b1')).toBeNull()

      rerender(
        <BookingDetailPanel booking={makeBooking({ booking_source: 'gnet', vehicle_class: 'first_class', gnet: gnetSnap() })} moves={fakeMoves()} onPatched={vi.fn()} />,
      )
      const line = screen.getByTestId('gnet-vehicle-line-b1').textContent ?? ''
      expect(line).toContain('SEDAN')
      expect(line).toContain('First Class')
      expect(screen.getByTestId('gnet-substitution-b1')).toBeDefined()
      expect(screen.queryByRole('dialog')).toBeNull()
      const urls = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map(c => String(c[0]))
      expect(urls.some(u => u.includes('gnet'))).toBe(false)
    })

    it('renders the stored pickup time and no timezone text for a GNet booking with a non-Prague pickup zone', () => {
      const booking = makeBooking({
        booking_source: 'gnet',
        pickup_date: '2026-12-20',
        pickup_time: '14:30',
        landing_date: '2026-12-20',
        landing_time: '14:30',
        gnet: gnetSnap(),
      }) as AdminBooking & { pickup_tz?: string }
      booking.pickup_tz = 'America/New_York'
      const { container } = render(<BookingDetailPanel booking={booking} moves={fakeMoves()} onPatched={vi.fn()} />)
      const text = container.textContent ?? ''
      expect(text).toContain('14:30')
      expect(text).not.toMatch(/local time/i)
      expect(text).not.toMatch(/\bUTC\b/)
      expect(text).not.toMatch(/\bGMT\b/)
      expect(text).not.toMatch(/\([+\-\u2212]\d+ ?h\)/)
      expect(text).not.toMatch(/America\/|Europe\/London/)
    })

    describe('partner notes block (Phase 96, NOTE-01, D-08..D-10)', () => {
      const noteRow = (scope: string, over: Record<string, unknown> = {}) => ({
        scope,
        stopPosition: null,
        body: `${scope} body`,
        visibleToDriver: scope !== 'affiliate' && scope !== 'other',
        context: null,
        ...over,
      })
      const withNotes = (notes: unknown[]) =>
        ({
          passengers: [],
          nameSign: null,
          locationParts: { pickup: null, dropoff: null },
          notes,
        }) as unknown as AdminBooking['reservation']

      it('shows a full width Partner notes block with its helper in place of the Notes cell', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({
              booking_source: 'gnet',
              gnet: gnetSnap(),
              special_requests: 'legacy text',
              reservation: withNotes([noteRow('trip'), noteRow('affiliate')]),
            })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        const block = screen.getByTestId('gnet-notes-b1')
        expect(block.closest('[style*="grid-column"]')).not.toBeNull()
        expect(screen.getByText('Partner notes')).toBeDefined()
        expect(screen.getByText('The driver sees only the notes that are switched on.')).toBeDefined()
        expect(screen.queryByText('Notes')).toBeNull()
        expect(screen.queryByText('legacy text')).toBeNull()
      })

      it('keeps the single Notes cell for a GNet booking with only special_requests', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({
              booking_source: 'gnet',
              gnet: gnetSnap(),
              special_requests: 'legacy text',
              reservation: withNotes([]),
            })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        expect(screen.queryByTestId('gnet-notes-b1')).toBeNull()
        expect(screen.queryByText('Partner notes')).toBeNull()
        expect(screen.getByText('Notes')).toBeDefined()
        expect(screen.getByText('legacy text')).toBeDefined()
      })

      it('keeps the Notes cell for a site booking', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({ special_requests: 'site text' })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        expect(screen.queryByText('Partner notes')).toBeNull()
        expect(screen.getByText('site text')).toBeDefined()
      })
    })

    describe('partner note switch state (Phase 96, WR-04)', () => {
      const noteRow = (scope: string, over: Record<string, unknown> = {}) => ({
        scope,
        stopPosition: null,
        body: `${scope} body`,
        visibleToDriver: true,
        context: null,
        ...over,
      })
      const resv = (notes: unknown[]) =>
        ({ passengers: [], nameSign: null, locationParts: { pickup: null, dropoff: null }, notes }) as unknown as AdminBooking['reservation']
      const gbooking = (notes: unknown[]) =>
        makeBooking({ booking_source: 'gnet', gnet: gnetSnap(), reservation: resv(notes) })

      it('a successful switch patches the list row notes through onPatched, same order, one flag flipped', async () => {
        stubFetch()
        const onPatched = vi.fn()
        const notes = [noteRow('trip'), noteRow('stop', { stopPosition: 1 }), noteRow('driver')]
        render(<BookingDetailPanel booking={gbooking(notes)} moves={fakeMoves()} onPatched={onPatched} />)
        fireEvent.click(screen.getByTestId('gnet-note-switch-b1-stop-1'))
        await waitFor(() => expect(onPatched).toHaveBeenCalledTimes(1))
        const [id, patch] = onPatched.mock.calls[0]
        expect(id).toBe('b1')
        expect(patch.reservation.notes).toEqual([
          noteRow('trip'),
          noteRow('stop', { stopPosition: 1, visibleToDriver: false }),
          noteRow('driver'),
        ])
        expect(patch.reservation.passengers).toEqual([])
      })

      it('a failed switch reports nothing to the list', async () => {
        const onPatched = vi.fn()
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) }))
        render(<BookingDetailPanel booking={gbooking([noteRow('driver')])} moves={fakeMoves()} onPatched={onPatched} />)
        fireEvent.click(screen.getByTestId('gnet-note-switch-b1-driver'))
        await waitFor(() => expect(screen.getByTestId('gnet-note-error-b1-driver')).toBeDefined())
        expect(onPatched).not.toHaveBeenCalledWith('b1', expect.objectContaining({ reservation: expect.anything() }))
      })

      it('the office switch re-rendered back as the patched booking keeps the block mounted and its announcement', async () => {
        stubFetch()
        const notes = [noteRow('driver')]
        const view = render(<BookingDetailPanel booking={gbooking(notes)} moves={fakeMoves()} onPatched={vi.fn()} />)
        fireEvent.click(screen.getByTestId('gnet-note-switch-b1-driver'))
        await waitFor(() =>
          expect(screen.getByTestId('gnet-notes-live-b1').textContent).toBe('Driver note is now hidden from the driver.'),
        )
        view.rerender(
          <BookingDetailPanel booking={gbooking([noteRow('driver', { visibleToDriver: false })])} moves={fakeMoves()} onPatched={vi.fn()} />,
        )
        expect(screen.getByTestId('gnet-notes-live-b1').textContent).toBe('Driver note is now hidden from the driver.')
        expect((screen.getByTestId('gnet-note-switch-b1-driver') as HTMLInputElement).checked).toBe(false)
      })

      it('a booking whose note text changed re-seeds the block with the new body and the server switch state', async () => {
        stubFetch()
        const view = render(<BookingDetailPanel booking={gbooking([noteRow('driver')])} moves={fakeMoves()} onPatched={vi.fn()} />)
        fireEvent.click(screen.getByTestId('gnet-note-switch-b1-driver'))
        await waitFor(() => expect(screen.getByTestId('gnet-notes-live-b1').textContent).not.toBe(''))
        expect(screen.getByText('driver body')).toBeDefined()

        view.rerender(
          <BookingDetailPanel
            booking={gbooking([noteRow('driver', { body: 'New partner text', visibleToDriver: false })])}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        expect(screen.getByText('New partner text')).toBeDefined()
        expect(screen.queryByText('driver body')).toBeNull()
        expect((screen.getByTestId('gnet-note-switch-b1-driver') as HTMLInputElement).checked).toBe(false)
        expect(screen.getByTestId('gnet-notes-live-b1').textContent).toBe('')
      })

      it('mounting the panel again with the patched row shows the switch in the patched state', () => {
        const first = render(<BookingDetailPanel booking={gbooking([noteRow('driver')])} moves={fakeMoves()} onPatched={vi.fn()} />)
        expect((screen.getByTestId('gnet-note-switch-b1-driver') as HTMLInputElement).checked).toBe(true)
        first.unmount()
        render(
          <BookingDetailPanel booking={gbooking([noteRow('driver', { visibleToDriver: false })])} moves={fakeMoves()} onPatched={vi.fn()} />,
        )
        expect((screen.getByTestId('gnet-note-switch-b1-driver') as HTMLInputElement).checked).toBe(false)
      })
    })

    describe('passengers block (Phase 96, D-01)', () => {
      const reservation = (over: Record<string, unknown> = {}) => ({
        passengers: [
          { position: 1, firstName: 'Anna', middleName: 'Maria', lastName: 'Smith', email: null, phones: ['+420 111 111 111', '+420 222 222 222'] },
          { position: 2, firstName: 'Ben', middleName: null, lastName: 'Jones', email: null, phones: ['+44 7000 000001', '+44 7000 000002'] },
          { position: 3, firstName: 'Cara', middleName: null, lastName: 'Lee', email: null, phones: ['+1 555 0100', '+1 555 0101'] },
        ],
        nameSign: null,
        locationParts: { pickup: null, dropoff: null },
        notes: [],
        ...over,
      }) as unknown as AdminBooking['reservation']

      it('lists every passenger with every number on its own line, full width, with no tel: link', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({ booking_source: 'gnet', passengers: 3, gnet: gnetSnap(), reservation: reservation() })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        const block = screen.getByTestId('gnet-passengers-b1')
        expect(block.closest('[style*="grid-column"]')).not.toBeNull()
        expect(within(block).getAllByRole('listitem')).toHaveLength(3)
        expect(within(block).getByText('Anna Maria Smith')).toBeDefined()
        expect(within(block).getByText('Ben Jones')).toBeDefined()
        for (const phone of ['+420 111 111 111', '+420 222 222 222', '+44 7000 000001', '+44 7000 000002', '+1 555 0100', '+1 555 0101']) {
          expect(within(block).getByText(phone)).toBeDefined()
        }
        expect(block.querySelector('a[href^="tel:"]')).toBeNull()
        expect(block.querySelector('a')).toBeNull()
        // the block replaces the single count cell and the single Phone cell
        expect(screen.queryByText('Phone')).toBeNull()
      })

      const rows = (n: number, named = n) =>
        Array.from({ length: n }, (_, i) => ({
          position: i + 1,
          firstName: i < named ? `First${i + 1}` : null,
          middleName: null,
          lastName: i < named ? `Last${i + 1}` : null,
          email: null,
          phones: [`+420 000 00${i + 1}`],
        }))

      it('shows the count line and the mismatch helper when more people travel than rows are named', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({ booking_source: 'gnet', passengers: 5, vehicle_class: 'business_van', gnet: gnetSnap(), reservation: reservation({ passengers: rows(3) }) })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        const block = screen.getByTestId('gnet-passengers-b1')
        expect(within(block).getByText('5 passengers')).toBeDefined()
        expect(within(block).getByText('5 passengers, 3 named.')).toBeDefined()
      })

      it('reads "1 passenger" for a single traveller and shows no mismatch line', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({ booking_source: 'gnet', passengers: 1, gnet: gnetSnap(), reservation: reservation({ passengers: rows(1) }) })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        const block = screen.getByTestId('gnet-passengers-b1')
        expect(within(block).getByText('1 passenger')).toBeDefined()
        expect(screen.queryByTestId('gnet-passenger-mismatch-b1')).toBeNull()
      })

      it('shows the Over seat limit chip with its helper for a business booking of 4, and clears it after a class change to business_van', () => {
        const base = { booking_source: 'gnet' as const, passengers: 4, gnet: gnetSnap(), reservation: reservation({ passengers: rows(4) }) }
        const { rerender } = render(
          <BookingDetailPanel booking={makeBooking({ ...base, vehicle_class: 'business' })} moves={fakeMoves()} onPatched={vi.fn()} />,
        )
        const chip = screen.getByTestId('gnet-over-capacity-b1')
        expect(chip.textContent).toContain('Over seat limit')
        expect(screen.getByTestId('gnet-over-capacity-helper-b1').textContent).toContain('More passengers than seats: 4 passengers, Business seats 3.')
        expect(screen.getByTestId('gnet-over-capacity-helper-b1').textContent).toContain('The reservation is accepted.')

        rerender(<BookingDetailPanel booking={makeBooking({ ...base, vehicle_class: 'business_van' })} moves={fakeMoves()} onPatched={vi.fn()} />)
        expect(screen.queryByTestId('gnet-over-capacity-b1')).toBeNull()
        expect(screen.queryByText(/More passengers than seats/)).toBeNull()
      })

      it('five listed passengers with a stated count of 1 in a 3-seat class show 5 passengers, the chip and its helper (WR-05)', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({ booking_source: 'gnet', passengers: 1, vehicle_class: 'business', gnet: gnetSnap(), reservation: reservation({ passengers: rows(5) }) })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        const block = screen.getByTestId('gnet-passengers-b1')
        expect(within(block).getByText('5 passengers')).toBeDefined()
        expect(screen.getByTestId('gnet-over-capacity-b1').textContent).toContain('Over seat limit')
        expect(screen.getByTestId('gnet-over-capacity-helper-b1').textContent).toMatch(/^More passengers than seats: 5 passengers/)
        // five rows, all named: nothing to flag as a mismatch
        expect(screen.queryByTestId('gnet-passenger-mismatch-b1')).toBeNull()
      })

      it('a stated count of 4 with two named rows in a 3-seat class shows the chip, 4 passengers and the mismatch line (WR-05)', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({ booking_source: 'gnet', passengers: 4, vehicle_class: 'business', gnet: gnetSnap(), reservation: reservation({ passengers: rows(2) }) })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        const block = screen.getByTestId('gnet-passengers-b1')
        expect(within(block).getByText('4 passengers')).toBeDefined()
        expect(screen.getByTestId('gnet-over-capacity-b1')).toBeDefined()
        expect(screen.getByTestId('gnet-passenger-mismatch-b1').textContent).toBe('4 passengers, 2 named.')
      })

      it('the mismatch line counts the effective figure when the rows outnumber the stated count (WR-05)', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({ booking_source: 'gnet', passengers: 1, vehicle_class: 'business_van', gnet: gnetSnap(), reservation: reservation({ passengers: rows(5, 3) }) })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        expect(screen.getByTestId('gnet-passenger-mismatch-b1').textContent).toBe('5 passengers, 3 named.')
        expect(screen.queryByTestId('gnet-over-capacity-b1')).toBeNull()
      })

      it('never shows the chip for a site booking, however many passengers', () => {
        render(<BookingDetailPanel booking={makeBooking({ passengers: 9 })} moves={fakeMoves()} onPatched={vi.fn()} />)
        expect(screen.queryByTestId('gnet-over-capacity-b1')).toBeNull()
      })

      it('shows the chip next to the count cell of a GNet booking that has no passenger rows', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({ booking_source: 'gnet', passengers: 4, vehicle_class: 'business', gnet: gnetSnap(), reservation: reservation({ passengers: [] }) })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        expect(screen.queryByTestId('gnet-passengers-b1')).toBeNull()
        expect(screen.getByTestId('gnet-over-capacity-b1')).toBeDefined()
      })

      it('shows the name sign exactly as sent in its own box, and no name sign row when none was sent', () => {
        const { rerender } = render(
          <BookingDetailPanel
            booking={makeBooking({ booking_source: 'gnet', passengers: 3, gnet: gnetSnap(), reservation: reservation({ nameSign: '  Mr  SMITH  ' }) })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        const box = screen.getByTestId('gnet-name-sign-b1')
        expect(box.textContent).toBe('  Mr  SMITH  ')
        expect(box.style.whiteSpace).toBe('pre-wrap')
        expect(screen.getByText('Name sign')).toBeDefined()

        rerender(
          <BookingDetailPanel
            booking={makeBooking({ booking_source: 'gnet', passengers: 3, gnet: gnetSnap(), reservation: reservation({ nameSign: null }) })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        expect(screen.queryByTestId('gnet-name-sign-b1')).toBeNull()
        expect(screen.queryByText('Name sign')).toBeNull()
      })

      it('collapses past six passengers: six rows and "Show 2 more", then all eight and "Show fewer"', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({ booking_source: 'gnet', passengers: 8, vehicle_class: 'business_van', gnet: gnetSnap(), reservation: reservation({ passengers: rows(8) }) })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        const block = screen.getByTestId('gnet-passengers-b1')
        expect(within(block).getAllByRole('listitem')).toHaveLength(6)
        const toggle = within(block).getByRole('button', { name: 'Show 2 more' })
        expect(toggle.getAttribute('aria-expanded')).toBe('false')
        expect(toggle.style.minHeight).toBe('44px')

        fireEvent.click(toggle)
        expect(within(block).getAllByRole('listitem')).toHaveLength(8)
        const fewer = within(block).getByRole('button', { name: 'Show fewer' })
        expect(fewer.getAttribute('aria-expanded')).toBe('true')

        fireEvent.click(fewer)
        expect(within(block).getAllByRole('listitem')).toHaveLength(6)
      })

      it('shows no collapse control for six passengers or fewer', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({ booking_source: 'gnet', passengers: 6, vehicle_class: 'business_van', gnet: gnetSnap(), reservation: reservation({ passengers: rows(6) }) })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        expect(within(screen.getByTestId('gnet-passengers-b1')).queryByRole('button')).toBeNull()
      })

      it('shows Name not given and Phone not given in the block for a passenger with neither', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({
              booking_source: 'gnet',
              passengers: 1,
              gnet: gnetSnap(),
              reservation: reservation({ passengers: [{ position: 1, firstName: null, middleName: null, lastName: null, email: null, phones: [] }] }),
            })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        const block = screen.getByTestId('gnet-passengers-b1')
        expect(within(block).getByText('Name not given')).toBeDefined()
        expect(within(block).getByText('Phone not given')).toBeDefined()
      })

      it('shows honest placeholders for a GNet booking without passenger rows whose client fields are the storage placeholders', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({
              booking_source: 'gnet',
              client_first_name: 'GNet',
              client_last_name: 'Partner',
              client_phone: 'unknown',
              client_email: 'noreply@gnet.local',
              gnet: gnetSnap(),
              reservation: reservation({ passengers: [] }),
            })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        expect(screen.getByText('Name not given')).toBeDefined()
        expect(screen.getByText('Phone not given')).toBeDefined()
        expect(screen.getByText('Email not given')).toBeDefined()
        expect(screen.queryByText('noreply@gnet.local')).toBeNull()
        expect(screen.queryByText('unknown')).toBeNull()
        expect(screen.queryByText(/GNet Partner/)).toBeNull()
      })

      it('shows the Email placeholder next to the passengers block too', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({ booking_source: 'gnet', client_email: 'noreply@gnet.local', passengers: 3, gnet: gnetSnap(), reservation: reservation() })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        expect(screen.getByText('Email not given')).toBeDefined()
      })

      it('renders hostile partner text as text, never as markup (T-96-29)', () => {
        const hostile = '<img src=x onerror=alert(1)>'
        const { container } = render(
          <BookingDetailPanel
            booking={makeBooking({
              booking_source: 'gnet',
              passengers: 1,
              gnet: gnetSnap(),
              reservation: reservation({
                passengers: [{ position: 1, firstName: hostile, middleName: null, lastName: null, email: null, phones: [hostile] }],
                nameSign: hostile,
              }),
            })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        expect(container.querySelector('img')).toBeNull()
        expect(within(screen.getByTestId('gnet-passengers-b1')).getAllByText(hostile).length).toBeGreaterThanOrEqual(2)
      })

      it('keeps the count cell and the Phone cell for a GNet booking without passenger rows, and for a site booking', () => {
        const { rerender } = render(
          <BookingDetailPanel
            booking={makeBooking({ booking_source: 'gnet', gnet: gnetSnap(), reservation: reservation({ passengers: [] }) })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        expect(screen.queryByTestId('gnet-passengers-b1')).toBeNull()
        expect(screen.getByText('Phone')).toBeDefined()
        rerender(<BookingDetailPanel booking={makeBooking()} moves={fakeMoves()} onPatched={vi.fn()} />)
        expect(screen.queryByTestId('gnet-passengers-b1')).toBeNull()
        expect(screen.getByText('Phone')).toBeDefined()
        expect(screen.getByText('+420111222333')).toBeDefined()
      })
    })

    describe('booked duration (Phase 96, D-14, RECV-07)', () => {
      it('shows the exact booked minutes and the Priced as helper for a GNet hourly booking that is not a whole number of hours', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({ booking_source: 'gnet', trip_type: 'hourly', hours: 3, booked_minutes: 150, gnet: gnetSnap() })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        expect(screen.getByText('Duration')).toBeDefined()
        expect(screen.getByText('2 h 30 min')).toBeDefined()
        expect(screen.getByText('Priced as 3 h.')).toBeDefined()
        // the rounded-up billed hours are never the displayed duration
        expect(screen.queryByText('3 h')).toBeNull()
      })

      it('shows a whole number of hours with no helper', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({ booking_source: 'gnet', trip_type: 'hourly', hours: 3, booked_minutes: 180, gnet: gnetSnap() })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        expect(screen.getByText('3 h')).toBeDefined()
        expect(screen.queryByText(/Priced as/)).toBeNull()
      })

      it('reads minutes under an hour as {m} min', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({ booking_source: 'gnet', trip_type: 'hourly', hours: 1, booked_minutes: 45, gnet: gnetSnap() })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        expect(screen.getByText('45 min')).toBeDefined()
        expect(screen.getByText('Priced as 1 h.')).toBeDefined()
      })

      it('falls back to hours x 60 for a site hourly booking: "3 h", no helper', () => {
        render(<BookingDetailPanel booking={makeBooking({ trip_type: 'hourly', hours: 3 })} moves={fakeMoves()} onPatched={vi.fn()} />)
        expect(screen.getByText('Duration')).toBeDefined()
        expect(screen.getByText('3 h')).toBeDefined()
        expect(screen.queryByText('3 hours')).toBeNull()
        expect(screen.queryByText(/Priced as/)).toBeNull()
      })

      it('shows no Duration cell for a transfer', () => {
        render(<BookingDetailPanel booking={makeBooking({ hours: 2 })} moves={fakeMoves()} onPatched={vi.fn()} />)
        expect(screen.queryByText('Duration')).toBeNull()
      })
    })

    describe('address parts (Phase 96, RECV-05, D-15)', () => {
      const parts = (over: Record<string, unknown> = {}) => ({
        line: null, city: null, state: null, postcode: null, country: null,
        airportIata: null, airlineCode: null, flightNumber: null, landmark: null,
        ...over,
      })
      const withParts = (pickup: unknown, dropoff: unknown) =>
        ({
          passengers: [],
          nameSign: null,
          locationParts: { pickup, dropoff },
          notes: [],
        }) as unknown as AdminBooking['reservation']

      it('opens a closed disclosure with the five parts under the unchanged drop-off address line', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({
              booking_source: 'gnet',
              gnet: gnetSnap(),
              reservation: withParts(null, parts({ line: 'Main 1, Floor 2', city: 'Vienna', postcode: '1010', country: 'AT' })),
            })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        expect(screen.getByText('Old Town Square')).toBeDefined()
        const details = screen.getByTestId('gnet-address-parts-b1-dropoff') as HTMLDetailsElement
        expect(details.tagName).toBe('DETAILS')
        expect(details.open).toBe(false)
        for (const label of ['Line', 'City', 'State', 'Postcode', 'Country']) expect(within(details).getByText(label)).toBeDefined()
        expect(within(details).getByText('Main 1, Floor 2')).toBeDefined()
        expect(within(details).getByText('-')).toBeDefined()
        expect(screen.queryByTestId('gnet-address-parts-b1-pickup')).toBeNull()
      })

      it('shows the airport line of the pickup outside the disclosure', () => {
        render(
          <BookingDetailPanel
            booking={makeBooking({
              booking_source: 'gnet',
              gnet: gnetSnap(),
              reservation: withParts(parts({ line: 'Terminal 1', airportIata: 'PRG', airlineCode: 'LH', flightNumber: '1234' }), null),
            })}
            moves={fakeMoves()}
            onPatched={vi.fn()}
          />,
        )
        const line = screen.getByTestId('gnet-airport-line-b1-pickup')
        expect(line.textContent).toContain('Airport')
        expect(line.textContent).toContain('PRG · LH 1234')
        expect(screen.getByTestId('gnet-address-parts-b1-pickup').contains(line)).toBe(false)
      })

      it('renders no disclosure for a leg without parts and none for a site booking', () => {
        const { rerender } = render(
          <BookingDetailPanel booking={makeBooking({ booking_source: 'gnet', gnet: gnetSnap(), reservation: withParts(null, null) })} moves={fakeMoves()} onPatched={vi.fn()} />,
        )
        expect(screen.queryByTestId('gnet-address-parts-b1-pickup')).toBeNull()
        expect(screen.queryByTestId('gnet-address-parts-b1-dropoff')).toBeNull()
        expect(screen.getByText('Prague Airport')).toBeDefined()
        rerender(<BookingDetailPanel booking={makeBooking()} moves={fakeMoves()} onPatched={vi.fn()} />)
        expect(screen.queryByTestId('gnet-address-parts-b1-pickup')).toBeNull()
      })
    })

    it('wraps long partner text instead of overflowing', () => {
      const longName = 'N'.repeat(300)
      render(
        <BookingDetailPanel
          booking={makeBooking({ booking_source: 'gnet', gnet: gnetSnap({ partner: { id: 'p1', name: longName, account_number: 'A-1', review_state: 'reviewed', is_service_record: false } }) })}
          moves={fakeMoves()}
          onPatched={vi.fn()}
        />,
      )
      const el = screen.getByText(longName)
      expect(el.style.overflowWrap).toBe('anywhere')
    })
  })
})

// Phase 100 plan 29 (CERT-02, D-26): the evidence section sits in the booking view of a GNet booking only.
describe('BookingDetailPanel - GNet evidence section (Phase 100 plan 29)', () => {
  const EVIDENCE_URL = '/api/admin/bookings/b1/gnet-evidence'
  const EVIDENCE = { logStartsOn: null, exchanges: [], partnerEvents: [], partnerValues: [] }

  beforeEach(() => {
    stubFetch()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const gnetBooking = (over: Partial<AdminBooking> = {}) =>
    makeBooking({
      booking_source: 'gnet',
      gnet: {
        requested_vehicle_type: 'SEDAN',
        mapped_vehicle_class: 'business',
        mapping_exact: true,
        price_calc_state: 'done',
        partner: null,
      } as unknown as AdminBooking['gnet'],
      reservation: {
        passengers: [{ position: 1, firstName: 'Ada', middleName: null, lastName: 'Lovelace', email: null, phones: [] }],
        nameSign: 'LOVELACE',
        locationParts: { pickup: null, dropoff: null },
        notes: [{ scope: 'driver', stopPosition: null, body: 'For the driver', visibleToDriver: true, context: null }],
      },
      ...over,
    })

  const renderPanel = (booking: AdminBooking) =>
    render(<BookingDetailPanel booking={booking} moves={fakeMoves()} onPatched={vi.fn()} />)

  const urls = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]))
  const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

  /** The panel's own stub, with the evidence route answered by `evidence`. */
  function answerEvidence(evidence: () => Promise<unknown>) {
    const base = fetch as unknown as (url: string, init?: unknown) => Promise<unknown>
    vi.stubGlobal('fetch', vi.fn((url: string, init?: unknown) => (url === EVIDENCE_URL ? evidence() : base(url, init))))
  }

  it('sits directly under the change history and above Cancel Booking', async () => {
    renderPanel(gnetBooking())
    const history = await screen.findByText('No changes recorded yet.')
    const section = screen.getByTestId('gnet-evidence-b1')
    const wrapper = section.parentElement!
    expect(wrapper.previousElementSibling?.contains(history)).toBe(true)
    expect(follows(section, screen.getByText('Cancel Booking'))).toBe(true)
    expect(wrapper.nextElementSibling?.textContent).toBe('Cancel Booking')
  })

  it('sits above Decline reservation on a pending reservation', () => {
    renderPanel(gnetBooking({ status: 'pending' }))
    expect(follows(screen.getByTestId('gnet-evidence-b1'), screen.getByText('Decline reservation'))).toBe(true)
  })

  it.each(['online', 'manual'] as const)('renders no evidence element for a %s booking', (source) => {
    renderPanel(makeBooking({ booking_source: source }))
    expect(screen.queryByTestId('gnet-evidence-b1')).toBeNull()
    expect(screen.queryByText('GNet evidence')).toBeNull()
  })

  it('makes no evidence request when the panel opens', async () => {
    renderPanel(gnetBooking())
    await screen.findByText('No changes recorded yet.')
    expect(screen.getByTestId('gnet-evidence-toggle-b1').getAttribute('aria-expanded')).toBe('false')
    expect(urls().some((u) => u.includes('gnet-evidence'))).toBe(false)
  })

  it('adds no status region and no duplicate id inside the full panel (T17)', async () => {
    answerEvidence(async () => ({ ok: true, json: async () => EVIDENCE }))
    renderPanel(gnetBooking())
    await screen.findByText('No changes recorded yet.')
    const closed = document.querySelectorAll('[role="status"]').length
    expect(closed).toBeGreaterThan(0)
    fireEvent.click(screen.getByTestId('gnet-evidence-toggle-b1'))
    await screen.findByTestId('gnet-evidence-item-8-b1')
    expect(document.querySelectorAll('[role="status"]')).toHaveLength(closed)
    const ids = [...document.querySelectorAll('[id]')].map((el) => el.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('leaves every other block rendered when the evidence fetch throws', async () => {
    answerEvidence(() => {
      throw new Error('offline')
    })
    renderPanel(gnetBooking())
    await screen.findByText('No changes recorded yet.')
    fireEvent.click(screen.getByTestId('gnet-evidence-toggle-b1'))
    const alert = await within(screen.getByTestId('gnet-evidence-b1')).findByRole('alert')
    expect(alert.textContent).toContain('Could not load the partner requests and the exchange.')
    expect(screen.getByText('Origin')).toBeDefined()
    expect(screen.getByTestId('gnet-notes-b1')).toBeDefined()
    expect(screen.getByText('No changes recorded yet.')).toBeDefined()
    expect(screen.getByText('Cancel Booking')).toBeDefined()
  })

  it('keeps a render fault of the section inside it, and tries again for another booking (UWR-03)', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    evidenceFault.on = true
    try {
      const view = renderPanel(gnetBooking())
      const history = await screen.findByText('No changes recorded yet.')

      const line = screen.getByTestId('admin-section-fault')
      expect(line.textContent).toBe('This part could not be shown. Reload the page.')
      expect(line.parentElement?.previousElementSibling?.contains(history)).toBe(true)
      expect(line.parentElement?.nextElementSibling?.textContent).toBe('Cancel Booking')
      expect(screen.getByText('Origin')).toBeDefined()
      expect(screen.getByTestId('gnet-notes-b1')).toBeDefined()
      expect(log).toHaveBeenCalledWith('[admin/section-boundary] code=render_fault')

      evidenceFault.on = false
      view.rerender(<BookingDetailPanel booking={gnetBooking({ id: 'b2' })} moves={fakeMoves()} onPatched={vi.fn()} />)
      expect(screen.queryByTestId('admin-section-fault')).toBeNull()
      expect(screen.getByTestId('gnet-evidence-b2')).toBeDefined()
    } finally {
      evidenceFault.on = false
      log.mockRestore()
    }
  })

  it('does not carry an opened section over to another booking', () => {
    const view = renderPanel(gnetBooking())
    fireEvent.click(screen.getByTestId('gnet-evidence-toggle-b1'))
    view.rerender(<BookingDetailPanel booking={gnetBooking({ id: 'b2' })} moves={fakeMoves()} onPatched={vi.fn()} />)
    expect(screen.getByTestId('gnet-evidence-toggle-b2').getAttribute('aria-expanded')).toBe('false')
  })
})
