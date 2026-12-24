import type React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, renderHook, screen, fireEvent, act, within } from '@testing-library/react'
import { useVisiblePoll, ADMIN_POLL_MS } from '@/components/admin/useVisiblePoll'
import { BookingPanelProvider } from '@/components/admin/BookingPanelProvider'
import BookingsTable from '@/components/admin/BookingsTable'
import { DriverAssignmentSection } from '@/components/admin/DriverAssignmentSection'

// The admin shows a status changed elsewhere (the driver, a partner, another operator) without a page reload:
// the bookings list and the driver block of the panel refresh in the background every 30 s while the tab is visible.

vi.mock('@/components/booking/AddressInput', () => ({ default: () => null }))

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
}
const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

beforeEach(() => {
  vi.useFakeTimers()
  Object.defineProperty(window, 'innerWidth', { value: 1024, writable: true })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  setVisibility('visible')
})

describe('useVisiblePoll', () => {
  it('uses a 30 second interval', () => {
    expect(ADMIN_POLL_MS).toBe(30_000)
  })

  it('never ticks on mount, ticks at 30 000 ms and not at 29 999 ms', async () => {
    const tick = vi.fn()
    renderHook(() => useVisiblePoll(tick))
    await advance(29_999)
    expect(tick).not.toHaveBeenCalled()
    await advance(1)
    expect(tick).toHaveBeenCalledTimes(1)
    await advance(30_000)
    expect(tick).toHaveBeenCalledTimes(2)
  })

  it('makes no call while the tab is hidden and refreshes at once when it is visible again', async () => {
    const tick = vi.fn()
    renderHook(() => useVisiblePoll(tick))
    setVisibility('hidden')
    await advance(120_000)
    expect(tick).not.toHaveBeenCalled()
    setVisibility('visible')
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(tick).toHaveBeenCalledTimes(1)
  })

  it('skips ticks while paused and catches up once when the pause ends', async () => {
    const tick = vi.fn()
    const hook = renderHook(({ paused }: { paused: boolean }) => useVisiblePoll(tick, { paused }), {
      initialProps: { paused: true },
    })
    await advance(90_000)
    expect(tick).not.toHaveBeenCalled()
    hook.rerender({ paused: false })
    expect(tick).toHaveBeenCalledTimes(1)
  })

  it('does not tick after a pause in which no tick was due', async () => {
    const tick = vi.fn()
    const hook = renderHook(({ paused }: { paused: boolean }) => useVisiblePoll(tick, { paused }), {
      initialProps: { paused: true },
    })
    await advance(10_000)
    hook.rerender({ paused: false })
    expect(tick).not.toHaveBeenCalled()
  })

  it('refreshes when the network comes back', async () => {
    const tick = vi.fn()
    renderHook(() => useVisiblePoll(tick))
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    expect(tick).toHaveBeenCalledTimes(1)
  })

  it('does nothing when disabled and stops after unmount', async () => {
    const tick = vi.fn()
    const disabled = renderHook(() => useVisiblePoll(tick, { enabled: false }))
    await advance(60_000)
    expect(tick).not.toHaveBeenCalled()
    disabled.unmount()

    const live = renderHook(() => useVisiblePoll(tick))
    live.unmount()
    await advance(60_000)
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(tick).not.toHaveBeenCalled()
  })
})

function makeBooking(overrides: Record<string, unknown> = {}) {
  return {
    id: 'b1',
    booking_reference: 'PRE-LIVE',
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
    status: 'assigned',
    operator_notes: null,
    created_at: '2026-04-10T10:00:00Z',
    leg: null,
    linked_booking_id: null,
    outbound_amount_czk: null,
    return_amount_czk: null,
    linked_booking: null,
    ...overrides,
  }
}

/** The list endpoint answers with whatever `server.rows` holds at the time; every other endpoint answers {}. */
function stubServer(server: { rows: unknown[]; listStatus?: number }) {
  const fetchMock = vi.fn().mockImplementation((url: string) => {
    if (typeof url === 'string' && url.startsWith('/api/admin/bookings?')) {
      const status = server.listStatus ?? 200
      return Promise.resolve({
        ok: status === 200,
        status,
        json: () => Promise.resolve({ bookings: server.rows, total: server.rows.length, page: 0, limit: 20 }),
      })
    }
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) })
  })
  vi.stubGlobal('fetch', fetchMock)
  const listCalls = () =>
    fetchMock.mock.calls.map(c => c[0] as string).filter(u => typeof u === 'string' && u.startsWith('/api/admin/bookings?'))
  return { fetchMock, listCalls }
}

function renderList(ui: React.ReactElement = <BookingsTable />) {
  return render(<BookingPanelProvider>{ui}</BookingPanelProvider>)
}

function rowOf(reference: string): HTMLElement {
  return screen.getAllByText(reference).map(el => el.closest('tr')).find(Boolean) as HTMLElement
}

describe('BookingsTable background refresh', () => {
  it('shows the new status after the driver moves the trip on, without a reload or a loading state', async () => {
    const server = { rows: [makeBooking({ status: 'assigned' })] }
    const { listCalls } = stubServer(server)
    renderList()
    await advance(400)
    expect(within(rowOf('PRE-LIVE')).getByText('Assigned')).toBeDefined()
    const before = listCalls().length

    server.rows = [makeBooking({ status: 'en_route' })]
    await advance(29_000)
    expect(within(rowOf('PRE-LIVE')).getByText('Assigned')).toBeDefined()

    let sawLoading = false
    const observer = new MutationObserver(() => {
      if (screen.queryByText('Loading...')) sawLoading = true
    })
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    await advance(1_000)
    observer.disconnect()

    expect(listCalls().length).toBe(before + 1)
    expect(within(rowOf('PRE-LIVE')).getByText('En Route')).toBeDefined()
    expect(sawLoading).toBe(false)
  })

  it('asks for the same page and filters the operator is looking at', async () => {
    const server = { rows: [makeBooking()] }
    const { listCalls } = stubServer(server)
    renderList()
    await advance(400)
    fireEvent.click(screen.getByRole('button', { name: 'Past' }))
    await advance(400)
    const shown = listCalls().at(-1) as string
    expect(shown).toContain('horizon=past')

    await advance(30_000)
    expect(listCalls().at(-1)).toBe(shown)
    expect(listCalls().filter(u => u === shown).length).toBe(2)
  })

  it('makes no request while the tab is hidden and refreshes when the operator comes back', async () => {
    const server = { rows: [makeBooking({ status: 'assigned' })] }
    const { listCalls } = stubServer(server)
    renderList()
    await advance(400)
    const before = listCalls().length

    setVisibility('hidden')
    server.rows = [makeBooking({ status: 'completed' })]
    await advance(180_000)
    expect(listCalls().length).toBe(before)

    setVisibility('visible')
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(listCalls().length).toBe(before + 1)
    expect(within(rowOf('PRE-LIVE')).getByText('Completed')).toBeDefined()
  })

  it('keeps the rows on screen when a background refresh fails', async () => {
    const server: { rows: unknown[]; listStatus?: number } = { rows: [makeBooking({ status: 'assigned' })] }
    stubServer(server)
    renderList()
    await advance(400)

    server.listStatus = 500
    await advance(30_000)
    expect(within(rowOf('PRE-LIVE')).getByText('Assigned')).toBeDefined()

    server.listStatus = 200
    server.rows = [makeBooking({ status: 'on_location' })]
    await advance(30_000)
    expect(within(rowOf('PRE-LIVE')).getByText('On Location')).toBeDefined()
  })

  it('stops asking after the session ended (401)', async () => {
    const server: { rows: unknown[]; listStatus?: number } = { rows: [makeBooking()] }
    const { listCalls } = stubServer(server)
    renderList()
    await advance(400)

    server.listStatus = 401
    await advance(30_000)
    const after401 = listCalls().length
    await advance(120_000)
    expect(listCalls().length).toBe(after401)
  })

  it('updates the open panel and keeps it open with the same booking', async () => {
    const server = { rows: [makeBooking({ status: 'assigned' })] }
    stubServer(server)
    renderList()
    await advance(400)
    fireEvent.click(rowOf('PRE-LIVE'))
    await advance(0)
    const panel = screen.getByTestId('booking-panel')
    expect(within(panel).getByText(/Change from Assigned/)).toBeDefined()

    server.rows = [makeBooking({ status: 'en_route' })]
    await advance(30_000)
    expect(screen.getByTestId('booking-panel')).toBe(panel)
    expect(within(panel).getByText(/Change from En Route/)).toBeDefined()
  })

  it('waits while the panel holds unsaved input and never overwrites it', async () => {
    const server = { rows: [makeBooking({ status: 'assigned' })] }
    const { listCalls } = stubServer(server)
    renderList()
    await advance(400)
    fireEvent.click(rowOf('PRE-LIVE'))
    await advance(0)
    const panel = screen.getByTestId('booking-panel')
    const priceInput = panel.querySelector('input[type="number"]') as HTMLInputElement
    fireEvent.change(priceInput, { target: { value: '1500' } })
    await advance(0)
    const before = listCalls().length

    server.rows = [makeBooking({ status: 'en_route' })]
    await advance(90_000)
    expect(listCalls().length).toBe(before)
    expect(priceInput.value).toBe('1500')
    expect(screen.getByTestId('booking-panel')).toBe(panel)
  })
})

describe('BookingsTable refresh while the New Booking form is open', () => {
  it('makes no request while the host is paused and catches up when the form closes', async () => {
    const server = { rows: [makeBooking({ status: 'assigned' })] }
    const { listCalls } = stubServer(server)
    const view = render(
      <BookingPanelProvider paused={false}>
        <BookingsTable />
      </BookingPanelProvider>,
    )
    await advance(400)
    view.rerender(
      <BookingPanelProvider paused>
        <BookingsTable />
      </BookingPanelProvider>,
    )
    const before = listCalls().length

    server.rows = [makeBooking({ status: 'en_route' })]
    await advance(120_000)
    expect(listCalls().length).toBe(before)
    expect(within(rowOf('PRE-LIVE')).getByText('Assigned')).toBeDefined()

    view.rerender(
      <BookingPanelProvider paused={false}>
        <BookingsTable />
      </BookingPanelProvider>,
    )
    await advance(0)
    expect(listCalls().length).toBe(before + 1)
    expect(within(rowOf('PRE-LIVE')).getByText('En Route')).toBeDefined()
  })
})

describe('DriverAssignmentSection background refresh', () => {
  function assignment(overrides: Record<string, unknown> = {}) {
    return {
      id: 'a1',
      driver_id: 'd1',
      status: 'pending',
      trip_token: 'tok',
      trip_progress: null,
      trip_note: null,
      trip_progress_updated_at: null,
      drivers: { name: 'Karel Novak', email: 'karel@example.com' },
      ...overrides,
    }
  }

  function stubAssignment(server: { assignment: unknown; status?: number }) {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.endsWith('/assignment')) {
        const status = server.status ?? 200
        return Promise.resolve({
          ok: status === 200,
          status,
          json: () => Promise.resolve({ assignment: server.assignment }),
        })
      }
      if (url === '/api/admin/drivers') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              data: [
                { id: 'd1', name: 'Karel Novak', active: true },
                { id: 'd2', name: 'Petr Svoboda', active: true },
              ],
            }),
        })
      }
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) })
    })
    vi.stubGlobal('fetch', fetchMock)
    const assignmentCalls = () => fetchMock.mock.calls.filter(c => (c[0] as string).endsWith('/assignment')).length
    return { assignmentCalls }
  }

  it('shows "accepted" after the driver accepts the offer, without a reload', async () => {
    const server = { assignment: assignment({ status: 'pending' }) as unknown }
    stubAssignment(server)
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" />)
    await advance(0)
    expect(screen.getByText('pending')).toBeDefined()

    server.assignment = assignment({ status: 'accepted' })
    await advance(30_000)
    expect(screen.getByText('accepted')).toBeDefined()
    expect(screen.queryByText('pending')).toBeNull()
  })

  it('shows a decline the same way', async () => {
    const server = { assignment: assignment({ status: 'pending' }) as unknown }
    stubAssignment(server)
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" />)
    await advance(0)
    server.assignment = assignment({ status: 'declined' })
    await advance(30_000)
    expect(screen.getByText('declined')).toBeDefined()
  })

  it('refreshes at once when the booking status changes and shows the trip step', async () => {
    const server = { assignment: assignment({ status: 'accepted' }) as unknown }
    const { assignmentCalls } = stubAssignment(server)
    const view = render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" />)
    await advance(0)
    const before = assignmentCalls()

    server.assignment = assignment({ status: 'accepted', trip_progress: 'en_route' })
    view.rerender(<DriverAssignmentSection bookingId="b1" bookingStatus="en_route" />)
    await advance(0)
    expect(assignmentCalls()).toBe(before + 1)
    expect(screen.getByText('En Route')).toBeDefined()
  })

  // Phase 98 replaced the inline picker by the assign dialog, so "a reassignment in progress" is the open dialog:
  // while it is open nothing is refreshed under the operator's hands.
  it('keeps a reassignment in progress: nothing is refreshed while the assign dialog is open', async () => {
    const server = { assignment: assignment({ status: 'pending' }) as unknown }
    const { assignmentCalls } = stubAssignment(server)
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" />)
    await advance(0)
    fireEvent.click(screen.getByRole('button', { name: 'Change driver' }))
    expect(screen.getByRole('dialog')).toBeDefined()
    const before = assignmentCalls()

    server.assignment = assignment({ status: 'accepted' })
    await advance(60_000)
    expect(assignmentCalls()).toBe(before)
    expect(screen.getByRole('dialog')).toBeDefined()
    expect(screen.queryByText('accepted')).toBeNull()
  })

  it('makes no request while the tab is hidden, and none for a finished booking', async () => {
    const server = { assignment: assignment() as unknown }
    const { assignmentCalls } = stubAssignment(server)
    const view = render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" />)
    await advance(0)
    const before = assignmentCalls()
    setVisibility('hidden')
    await advance(120_000)
    expect(assignmentCalls()).toBe(before)
    setVisibility('visible')

    view.rerender(<DriverAssignmentSection bookingId="b1" bookingStatus="completed" />)
    await advance(120_000)
    expect(assignmentCalls()).toBe(before)
  })

  it('keeps what is shown when a refresh fails', async () => {
    const server: { assignment: unknown; status?: number } = { assignment: assignment({ status: 'accepted' }) }
    stubAssignment(server)
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" />)
    await advance(0)
    server.status = 500
    await advance(30_000)
    expect(screen.getByText('accepted')).toBeDefined()
    expect(screen.getByText('Karel Novak')).toBeDefined()
  })
})
