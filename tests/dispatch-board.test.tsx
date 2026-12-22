// Phase 90 plan 07 (DISP-01, DISP-02, DISP-04, DISP-05): the kanban board.
// Pointer gestures are not driven in jsdom (RESEARCH Pitfall 10); the decision logic, the card menu and the
// DndContext handlers are tested instead, and the drag feel is checked by the owner on the deployed admin.
import type React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, within, cleanup } from '@testing-library/react'
import { BookingPanelProvider } from '@/components/admin/BookingPanelProvider'
import { DispatchBoard } from '@/components/admin/dispatch/DispatchBoard'
import {
  BOARD_COLUMNS,
  columnDropState,
  groupByColumn,
  resolveDrop,
} from '@/components/admin/dispatch/boardModel'
import type { AdminBooking } from '@/components/admin/bookingTypes'
import { UI_TRANSITIONS } from '@/lib/booking-transitions'
import { overCapacityHelper } from '@/lib/reservation-display'
import { BoardCardOverlay, FlagRow, flagsOf, type CardFlag } from '@/components/admin/dispatch/BoardCard'
import { TEST_MARK_TITLE } from '@/lib/gnet-test-flag'

interface BoardOpts {
  truncated?: boolean
  drivers?: unknown[]
  /** A non-200 answer for every dispatch request. */
  dispatchStatus?: number
}

// TripEditPanel (inside the panel) mounts AddressInput, a next-intl consumer.
vi.mock('@/components/booking/AddressInput', () => ({
  default: () => null,
}))

// Pointer gestures are not driven in jsdom (Pitfall 10). DndContext and useDroppable are wrapped (real behaviour kept)
// so a test can read the props the board gave them and call its drag handlers directly.
interface DndProps {
  onDragStart: (e: { active: { id: string } }) => void
  onDragEnd: (e: { active: { id: string }; over: { id: string } | null }) => void
  onDragCancel: () => void
  sensors: { sensor: { name?: string }; options: { activationConstraint?: Record<string, number> } }[]
}
const dnd = vi.hoisted(() => ({
  props: null as null | DndProps,
  droppables: new Map<string, { id: string; disabled?: boolean }>(),
  draggables: new Map<string, { id: string; disabled?: boolean }>(),
  // DragOverlay shows its children only for dnd-kit's own active drag, which these tests do not start: capture them.
  overlayMounted: false,
  overlayChildren: undefined as unknown,
}))
vi.mock('@dnd-kit/core', async importOriginal => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>()
  const React = await import('react')
  return {
    ...actual,
    DndContext: (props: React.ComponentProps<typeof actual.DndContext>) => {
      dnd.props = props as unknown as DndProps
      return React.createElement(actual.DndContext, props)
    },
    DragOverlay: (props: React.ComponentProps<typeof actual.DragOverlay>) => {
      dnd.overlayMounted = true
      dnd.overlayChildren = props.children
      return React.createElement(actual.DragOverlay, props)
    },
    useDroppable: (args: Parameters<typeof actual.useDroppable>[0]) => {
      dnd.droppables.set(String(args.id), { id: String(args.id), disabled: args.disabled })
      return actual.useDroppable(args)
    },
    useDraggable: (args: Parameters<typeof actual.useDraggable>[0]) => {
      dnd.draggables.set(String(args.id), { id: String(args.id), disabled: args.disabled })
      return actual.useDraggable(args)
    },
  }
})

const DISPATCH_TODAY = '/api/admin/bookings/dispatch?startDate=2027-10-31&endDate=2027-10-31'

function makeBooking(overrides: Partial<AdminBooking> = {}): AdminBooking {
  return {
    id: 'b1',
    booking_reference: 'PRE-DEFAULT',
    booking_source: 'online',
    pickup_date: '2027-10-31',
    pickup_time: '10:00',
    pickup_utc: '2027-10-31T08:00:00Z',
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
    created_at: '2027-10-01T10:00:00Z',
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

interface FetchCall {
  url: string
  method: string
  body: unknown
}

interface FetchStub {
  calls: FetchCall[]
  dispatchCalls: () => FetchCall[]
  patchCalls: () => FetchCall[]
  setRows: (rows: AdminBooking[]) => void
  /** The next PATCH answers with this (held until `release` is called when `hold` is true). */
  patchAnswer: { status: number; body: unknown }
  holdPatch: () => () => void
}

function jsonResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response
}

function installFetch(initialRows: AdminBooking[], opts: BoardOpts = {}): FetchStub {
  let rows = initialRows
  let release: (() => void) | null = null
  let gate: Promise<void> | null = null
  const stub: FetchStub = {
    calls: [],
    dispatchCalls: () => stub.calls.filter(c => c.url.startsWith('/api/admin/bookings/dispatch')),
    patchCalls: () => stub.calls.filter(c => c.url === '/api/admin/bookings' && c.method === 'PATCH'),
    setRows: next => {
      rows = next
    },
    patchAnswer: { status: 200, body: { ok: true } },
    holdPatch: () => {
      gate = new Promise<void>(resolve => {
        release = resolve
      })
      return () => release?.()
    },
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      stub.calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      if (url.startsWith('/api/admin/bookings/dispatch')) {
        if (opts.dispatchStatus && opts.dispatchStatus !== 200) return jsonResponse(opts.dispatchStatus, { error: 'x' })
        return jsonResponse(200, { bookings: rows, truncated: opts.truncated ?? false })
      }
      if (url === '/api/admin/bookings' && method === 'PATCH') {
        if (gate) await gate
        return jsonResponse(stub.patchAnswer.status, stub.patchAnswer.body)
      }
      if (url.startsWith('/api/admin/drivers')) {
        return jsonResponse(200, { data: opts.drivers ?? [] })
      }
      return jsonResponse(200, {})
    }),
  )
  return stub
}

const flush = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })

async function renderBoard(rows: AdminBooking[], opts: BoardOpts = {}) {
  const stub = installFetch(rows, opts)
  render(
    <BookingPanelProvider>
      <DispatchBoard search="" tripType="all" />
    </BookingPanelProvider>,
  )
  await flush()
  await flush()
  return stub
}

function columnRefs(status: string): string[] {
  const col = screen.getByTestId(`board-column-${status}`)
  return within(col)
    .queryAllByTestId('board-card')
    .map(card => card.getAttribute('data-reference') ?? '')
}

beforeEach(() => {
  vi.useFakeTimers()
  // 2027-10-30T22:30Z is 00:30 on 31 October in Prague (CEST): "today" in Prague is already the 31st.
  vi.setSystemTime(new Date('2027-10-30T22:30:00Z'))
  Object.defineProperty(window, 'innerWidth', { value: 1440, writable: true, configurable: true })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('DispatchBoard - tracer', () => {
  it('first fetch is today in Prague and ten columns appear in the D-05 order', async () => {
    const stub = await renderBoard([])
    expect(stub.dispatchCalls()[0].url).toBe(DISPATCH_TODAY)
    const ids = screen.getAllByTestId(/^board-column-/).map(el => el.getAttribute('data-testid'))
    expect(ids).toEqual([
      'board-column-unpaid',
      'board-column-pending',
      'board-column-confirmed',
      'board-column-assigned',
      'board-column-en_route',
      'board-column-on_location',
      'board-column-on_board',
      'board-column-completed',
      'board-column-cancelled',
      'board-column-no_show',
    ])
  })

  it('sorts a column by pickup instant with the reference as tie-break', async () => {
    await renderBoard([
      makeBooking({ id: 'x1', booking_reference: 'PRE-B', status: 'en_route', pickup_utc: '2027-10-31T10:00:00Z' }),
      makeBooking({ id: 'x2', booking_reference: 'PRE-C', status: 'en_route', pickup_utc: '2027-10-31T08:00:00Z' }),
      makeBooking({ id: 'x3', booking_reference: 'PRE-A', status: 'en_route', pickup_utc: '2027-10-31T08:00:00Z' }),
    ])
    expect(columnRefs('en_route')).toEqual(['PRE-A', 'PRE-C', 'PRE-B'])
  })

  it('the menu of an en_route card lists Open and the UI_TRANSITIONS targets and nothing else', async () => {
    await renderBoard([makeBooking({ id: 'x1', booking_reference: 'PRE-A', status: 'en_route' })])
    fireEvent.click(screen.getByRole('button', { name: 'Actions for PRE-A' }))
    const menu = screen.getByRole('menu')
    const items = within(menu).getAllByRole('menuitem').map(el => el.textContent)
    expect(items).toEqual(['Open', 'Move to On Location', 'Move to Cancelled', 'Move to Completed'])
  })

  it('Move to On Location sends the PATCH with expected_status and the card moves only after the answer', async () => {
    const stub = await renderBoard([makeBooking({ id: 'x1', booking_reference: 'PRE-A', status: 'en_route' })])
    const releasePatch = stub.holdPatch()
    fireEvent.click(screen.getByRole('button', { name: 'Actions for PRE-A' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to On Location' }))
    await flush()

    expect(stub.patchCalls()).toHaveLength(1)
    expect(stub.patchCalls()[0].body).toEqual({ id: 'x1', status: 'on_location', expected_status: 'en_route' })
    // pending: no optimistic move
    expect(columnRefs('en_route')).toEqual(['PRE-A'])
    expect(columnRefs('on_location')).toEqual([])

    releasePatch()
    await flush()
    expect(columnRefs('en_route')).toEqual([])
    expect(columnRefs('on_location')).toEqual(['PRE-A'])
    expect(screen.getByTestId('move-toast').textContent).toContain('PRE-A moved to On Location')
  })

  it('a 409 status_conflict keeps the card where it is, shows the conflict line and refetches at once', async () => {
    const stub = await renderBoard([makeBooking({ id: 'x1', booking_reference: 'PRE-A', status: 'en_route' })])
    stub.patchAnswer = { status: 409, body: { error: 'status_conflict', currentStatus: 'on_location' } }
    const before = stub.dispatchCalls().length
    fireEvent.click(screen.getByRole('button', { name: 'Actions for PRE-A' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to On Location' }))
    await flush()
    await flush()

    expect(columnRefs('en_route')).toEqual(['PRE-A'])
    const card = within(screen.getByTestId('board-column-en_route')).getByTestId('board-card')
    expect(card.textContent).toContain('This booking was just changed to On Location by the driver')
    expect(stub.dispatchCalls().length).toBe(before + 1)
    expect(stub.dispatchCalls().at(-1)?.url).toBe(DISPATCH_TODAY)
  })

  it('a click on the card body opens the shared side panel for that booking', async () => {
    await renderBoard([makeBooking({ id: 'x1', booking_reference: 'PRE-A', status: 'en_route' })])
    fireEvent.click(screen.getByTestId('board-card'))
    await flush()
    const panel = screen.getByTestId('booking-panel')
    expect(panel.getAttribute('aria-label')).toBe('Booking PRE-A')
  })
})

describe('boardModel - grouping', () => {
  it('has the ten D-05 columns in flow order', () => {
    expect([...BOARD_COLUMNS]).toEqual([
      'unpaid',
      'pending',
      'confirmed',
      'assigned',
      'en_route',
      'on_location',
      'on_board',
      'completed',
      'cancelled',
      'no_show',
    ])
  })

  it('puts two bookings with the same pickup instant in the same column ordered by reference', () => {
    const grouped = groupByColumn([
      makeBooking({ id: '1', booking_reference: 'PRE-2', status: 'confirmed', pickup_utc: '2027-10-31T08:00:00Z' }),
      makeBooking({ id: '2', booking_reference: 'PRE-1', status: 'confirmed', pickup_utc: '2027-10-31T08:00:00Z' }),
    ])
    expect(grouped.confirmed.map(b => b.booking_reference)).toEqual(['PRE-1', 'PRE-2'])
  })

  it('gives the same order for the same data after every poll', () => {
    const rows = [
      makeBooking({ id: '1', booking_reference: 'PRE-3', status: 'pending', pickup_utc: '2027-10-31T09:00:00Z' }),
      makeBooking({ id: '2', booking_reference: 'PRE-1', status: 'pending', pickup_utc: '2027-10-31T07:00:00Z' }),
      makeBooking({ id: '3', booking_reference: 'PRE-2', status: 'pending', pickup_utc: '2027-10-31T07:00:00Z' }),
    ]
    const first = groupByColumn(rows).pending.map(b => b.id)
    const second = groupByColumn([...rows].reverse()).pending.map(b => b.id)
    expect(second).toEqual(first)
  })
})

describe('boardModel - drop decision', () => {
  const statuses = BOARD_COLUMNS as readonly string[]

  it('resolveDrop equals the column exactly when UI_TRANSITIONS allows it, for every status and every column', () => {
    for (const s of statuses) {
      for (const c of statuses) {
        const allowed = (UI_TRANSITIONS[s] ?? []).includes(c)
        expect(resolveDrop({ status: s }, c), `${s} -> ${c}`).toBe(allowed ? c : null)
      }
    }
  })

  it("resolveDrop is null for no target and for the card's own column", () => {
    expect(resolveDrop({ status: 'en_route' }, null)).toBeNull()
    expect(resolveDrop({ status: 'en_route' }, undefined)).toBeNull()
    expect(resolveDrop({ status: 'en_route' }, 'en_route')).toBeNull()
  })

  it('columnDropState is idle without a drag, allowed for a UI_TRANSITIONS target and blocked otherwise', () => {
    expect(columnDropState('confirmed', null)).toBe('idle')
    expect(columnDropState('on_location', 'en_route')).toBe('allowed')
    expect(columnDropState('confirmed', 'en_route')).toBe('blocked')
    // confirmed -> completed is hidden from the UI even though the server would allow it
    expect(columnDropState('completed', 'confirmed')).toBe('blocked')
  })
})

describe('DispatchBoard - drag and drop', () => {
  const enRoute = () => makeBooking({ id: 'x1', booking_reference: 'PRE-A', status: 'en_route' })

  beforeEach(() => {
    dnd.props = null
    dnd.droppables.clear()
  })

  it('uses PointerSensor distance 6 and TouchSensor delay 250 tolerance 8, and no keyboard sensor', async () => {
    await renderBoard([enRoute()])
    const sensors = dnd.props?.sensors ?? []
    expect(sensors).toHaveLength(2)
    expect(sensors[0].options.activationConstraint).toEqual({ distance: 6 })
    expect(sensors[1].options.activationConstraint).toEqual({ delay: 250, tolerance: 8 })
  })

  it('marks only the UI_TRANSITIONS columns allowed while a card is dragged, and disables every other droppable', async () => {
    await renderBoard([enRoute()])
    act(() => dnd.props?.onDragStart({ active: { id: 'x1' } }))
    const allowed = ['on_location', 'cancelled', 'completed']
    for (const status of BOARD_COLUMNS) {
      const col = screen.getByTestId(`board-column-${status}`)
      const expected = allowed.includes(status) ? 'allowed' : 'blocked'
      expect(col.getAttribute('data-drop'), status).toBe(expected)
      expect(dnd.droppables.get(status)?.disabled, status).toBe(expected === 'blocked')
    }
  })

  it('shows a drag overlay copy while dragging and removes it on cancel', async () => {
    await renderBoard([enRoute()])
    // permanently mounted: present (empty) before any drag
    expect(dnd.overlayMounted).toBe(true)
    expect(dnd.overlayChildren).toBeNull()
    act(() => dnd.props?.onDragStart({ active: { id: 'x1' } }))
    const copy = dnd.overlayChildren as React.ReactElement<{ booking: { booking_reference: string } }>
    expect(copy.props.booking.booking_reference).toBe('PRE-A')
    act(() => dnd.props?.onDragCancel())
    expect(dnd.overlayChildren).toBeNull()
  })

  it('does not poll while a card is dragged', async () => {
    const stub = await renderBoard([enRoute()])
    const before = stub.dispatchCalls().length
    act(() => dnd.props?.onDragStart({ active: { id: 'x1' } }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })
    expect(stub.dispatchCalls().length).toBe(before)
  })

  it('a cancelled drag clears the state and polling resumes with one catch-up fetch', async () => {
    const stub = await renderBoard([enRoute()])
    const before = stub.dispatchCalls().length
    act(() => dnd.props?.onDragStart({ active: { id: 'x1' } }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })
    act(() => dnd.props?.onDragCancel())
    await flush()
    expect(stub.dispatchCalls().length).toBe(before + 1)
    expect(screen.getByTestId('board-column-on_location').getAttribute('data-drop')).toBe('idle')
  })

  it('a drop on an allowed column sends one PATCH with expected_status and clears the drag', async () => {
    const stub = await renderBoard([enRoute()])
    act(() => dnd.props?.onDragStart({ active: { id: 'x1' } }))
    act(() => dnd.props?.onDragEnd({ active: { id: 'x1' }, over: { id: 'on_location' } }))
    await flush()
    expect(stub.patchCalls()).toHaveLength(1)
    expect(stub.patchCalls()[0].body).toEqual({ id: 'x1', status: 'on_location', expected_status: 'en_route' })
    expect(screen.getByTestId('board-column-on_location').getAttribute('data-drop')).toBe('idle')
    expect(columnRefs('on_location')).toEqual(['PRE-A'])
  })

  it('a drop on a blocked column, on no column or on the own column sends nothing', async () => {
    const stub = await renderBoard([enRoute()])
    for (const over of [{ id: 'confirmed' }, null, { id: 'en_route' }]) {
      act(() => dnd.props?.onDragStart({ active: { id: 'x1' } }))
      act(() => dnd.props?.onDragEnd({ active: { id: 'x1' }, over }))
      await flush()
    }
    expect(stub.patchCalls()).toHaveLength(0)
    expect(columnRefs('en_route')).toEqual(['PRE-A'])
  })

  it('a drop on cancelled opens the cancel dialog instead of sending a status change', async () => {
    const stub = await renderBoard([enRoute()])
    act(() => dnd.props?.onDragStart({ active: { id: 'x1' } }))
    act(() => dnd.props?.onDragEnd({ active: { id: 'x1' }, over: { id: 'cancelled' } }))
    await flush()
    expect(stub.patchCalls()).toHaveLength(0)
    expect(screen.getByRole('radiogroup')).toBeDefined()
    expect(columnRefs('en_route')).toEqual(['PRE-A'])
  })
})

describe('DispatchBoard - terminal rails', () => {
  const onBoard = () => makeBooking({ id: 'x9', booking_reference: 'PRE-Z', status: 'on_board' })
  const done = () => makeBooking({ id: 'x8', booking_reference: 'PRE-DONE', status: 'completed' })

  beforeEach(() => {
    dnd.props = null
    dnd.droppables.clear()
  })

  it('completed, cancelled and no_show start collapsed with their counts and expand on click', async () => {
    await renderBoard([done(), onBoard()])
    for (const status of ['completed', 'cancelled', 'no_show']) {
      const rail = screen.getByTestId(`board-column-${status}`)
      expect(within(rail).getByRole('button').getAttribute('aria-expanded')).toBe('false')
    }
    expect(screen.getByTestId('board-count-completed').textContent).toBe('1')
    expect(screen.getByTestId('board-count-cancelled').textContent).toBe('0')
    expect(columnRefs('completed')).toEqual([])

    fireEvent.click(within(screen.getByTestId('board-column-completed')).getByRole('button'))
    expect(within(screen.getByTestId('board-column-completed')).getByRole('button', { expanded: true })).toBeDefined()
    expect(columnRefs('completed')).toEqual(['PRE-DONE'])
  })

  it('a collapsed rail is marked allowed during a drag of an on_board card and accepts the drop', async () => {
    const stub = await renderBoard([onBoard()])
    act(() => dnd.props?.onDragStart({ active: { id: 'x9' } }))
    expect(screen.getByTestId('board-column-completed').getAttribute('data-drop')).toBe('allowed')
    expect(screen.getByTestId('board-column-cancelled').getAttribute('data-drop')).toBe('allowed')
    expect(screen.getByTestId('board-column-no_show').getAttribute('data-drop')).toBe('blocked')
    expect(dnd.droppables.get('completed')?.disabled).toBe(false)
    expect(within(screen.getByTestId('board-column-completed')).getByRole('button').getAttribute('aria-expanded')).toBe('false')

    act(() => dnd.props?.onDragEnd({ active: { id: 'x9' }, over: { id: 'completed' } }))
    await flush()
    expect(stub.patchCalls()).toHaveLength(1)
    expect(stub.patchCalls()[0].body).toEqual({ id: 'x9', status: 'completed', expected_status: 'on_board' })
  })
})

describe('DispatchBoard - card content (D-06)', () => {
  const card = (reference: string) => {
    const found = screen.getAllByTestId('board-card').find(el => el.getAttribute('data-reference') === reference)
    if (!found) throw new Error(`no card ${reference}`)
    return found
  }

  it('shows the driver name, vehicle label, payment badge, client and the amount from amount_czk', async () => {
    await renderBoard(
      [
        makeBooking({
          id: 'c1',
          booking_reference: 'PRE-C1',
          status: 'assigned',
          driver_id: 'd1',
          payment_mode: 'card_hold',
          payment_state: 'authorized',
          amount_czk: 5000,
        }),
      ],
      { drivers: [{ id: 'd1', name: 'Jan Novak' }] },
    )
    const c = card('PRE-C1')
    expect(c.textContent).toContain('Jan Novak')
    expect(c.textContent).toContain('Business')
    expect(c.textContent).toContain('Hold active')
    expect(c.textContent).toContain('Ivan Petrov')
    expect(within(c).getByTestId('board-amount').textContent).toBe(`${new Intl.NumberFormat('cs-CZ').format(5000)} CZK`)
    expect(c.textContent).toContain('Prague Airport to Old Town Square')
  })

  it('shows the Prague time of the pickup instant and never the raw pickup_time text', async () => {
    // 08:00Z on 31 October 2027 is 09:00 in Prague (summer time ended at 01:00Z that night); pickup_time says 10:00.
    await renderBoard([
      makeBooking({ id: 'c1', booking_reference: 'PRE-T', status: 'confirmed', pickup_utc: '2027-10-31T08:00:00Z', pickup_time: '10:00' }),
    ])
    const c = card('PRE-T')
    expect(c.textContent).toContain('09:00')
    expect(c.textContent).not.toContain('10:00')
  })

  it('says Not assigned without a driver and Assigned driver for an unknown driver id', async () => {
    await renderBoard(
      [
        makeBooking({ id: 'c1', booking_reference: 'PRE-N', status: 'confirmed', driver_id: null }),
        makeBooking({ id: 'c2', booking_reference: 'PRE-U', status: 'assigned', driver_id: 'unknown' }),
      ],
      { drivers: [{ id: 'd1', name: 'Jan Novak' }] },
    )
    expect(card('PRE-N').textContent).toContain('Not assigned')
    expect(card('PRE-U').textContent).toContain('Assigned driver')
  })

  it('shows the no-show chip on an on_location card with an open request', async () => {
    await renderBoard([
      makeBooking({ id: 'c1', booking_reference: 'PRE-NS', status: 'on_location', no_show_requested_at: '2027-10-31T07:00:00Z' }),
    ])
    expect(within(card('PRE-NS')).getByTestId('no-show-chip')).toBeDefined()
  })

  it('does not list a cancelled booking; the Cancelled rail stays as a drop target with count 0', async () => {
    await renderBoard([
      makeBooking({ id: 'c1', booking_reference: 'PRE-GONE', status: 'cancelled' }),
      makeBooking({ id: 'c2', booking_reference: 'PRE-LIVE', status: 'confirmed' }),
    ])
    expect(screen.getByTestId('board-count-cancelled').textContent).toBe('0')
    fireEvent.click(within(screen.getByTestId('board-column-cancelled')).getByRole('button'))
    expect(screen.queryByText('PRE-GONE')).toBeNull()
    expect(card('PRE-LIVE')).toBeDefined()
  })

  it('shows the Fee decision badge for a pending fee case', async () => {
    await renderBoard([makeBooking({ id: 'c1', booking_reference: 'PRE-F', status: 'cancelled', fee_case_status: 'pending' })])
    fireEvent.click(within(screen.getByTestId('board-column-cancelled')).getByRole('button'))
    expect(within(card('PRE-F')).getByText('Fee decision')).toBeDefined()
  })

  it('shows the Cash chip while cash is not confirmed and not after cash_settled', async () => {
    await renderBoard([
      makeBooking({ id: 'c1', booking_reference: 'PRE-CASH', status: 'assigned', payment_mode: 'cash_guarantee', payment_state: 'card_saved' }),
      makeBooking({ id: 'c2', booking_reference: 'PRE-PAID', status: 'assigned', payment_mode: 'cash_guarantee', payment_state: 'cash_settled' }),
    ])
    expect(within(card('PRE-CASH')).getByText('Cash')).toBeDefined()
    expect(within(card('PRE-PAID')).queryByText('Cash')).toBeNull()
    expect(within(card('PRE-PAID')).getByText('Paid in cash')).toBeDefined()
  })

  it('shows a GNet chip and no Fee decision badge for a partner booking', async () => {
    await renderBoard([
      makeBooking({ id: 'c1', booking_reference: 'PRE-G', status: 'assigned', booking_source: 'gnet', fee_case_status: 'pending' }),
    ])
    expect(within(card('PRE-G')).getByTestId('board-gnet-c1')).toBeDefined()
    expect(within(card('PRE-G')).queryByText('Fee decision')).toBeNull()
  })

  it('collapses more than three flags into a +N chip whose title lists the hidden ones', () => {
    const flags: CardFlag[] = ['A', 'B', 'C', 'D'].map(l => ({ key: l, label: `Flag ${l}`, node: <span>{`Flag ${l}`}</span> }))
    render(<FlagRow flags={flags} />)
    expect(screen.queryByText('Flag D')).toBeNull()
    expect(screen.getByText('Flag C')).toBeDefined()
    const more = screen.getByTestId('board-flag-more')
    expect(more.textContent).toBe('+1')
    expect(more.getAttribute('title')).toBe('Flag D')
  })

  it('shows three flags without a +N chip', async () => {
    await renderBoard([
      makeBooking({
        id: 'c1',
        booking_reference: 'PRE-3',
        status: 'on_location',
        booking_source: 'gnet',
        no_show_requested_at: '2027-10-31T07:00:00Z',
        payment_mode: 'cash_guarantee',
        payment_state: 'card_saved',
      }),
    ])
    const c = card('PRE-3')
    expect(within(c).getByTestId('no-show-chip')).toBeDefined()
    expect(within(c).getByTestId('board-gnet-c1')).toBeDefined()
    expect(within(c).queryByTestId('board-flag-more')).toBeNull()
  })
})

describe('DispatchBoard - range bar (D-07)', () => {
  it('Tomorrow refetches with tomorrow in Prague and 7 days with a seven day window', async () => {
    const stub = await renderBoard([])
    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }))
    await flush()
    expect(stub.dispatchCalls().at(-1)?.url).toBe('/api/admin/bookings/dispatch?startDate=2027-11-01&endDate=2027-11-01')
    expect(screen.getByRole('button', { name: 'Tomorrow' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: '7 days' }))
    await flush()
    expect(stub.dispatchCalls().at(-1)?.url).toBe('/api/admin/bookings/dispatch?startDate=2027-10-31&endDate=2027-11-06')
    fireEvent.click(screen.getByRole('button', { name: 'Today' }))
    await flush()
    expect(stub.dispatchCalls().at(-1)?.url).toBe(DISPATCH_TODAY)
  })

  it('a custom range over 62 days shows the error and does not fetch; a valid one fetches', async () => {
    const stub = await renderBoard([])
    const before = stub.dispatchCalls().length
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }))
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2027-10-01' } })
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2027-12-02' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    await flush()
    expect(screen.getByText('Choose a range of up to 62 days.')).toBeDefined()
    expect(stub.dispatchCalls().length).toBe(before)

    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2027-10-15' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    await flush()
    expect(screen.queryByText('Choose a range of up to 62 days.')).toBeNull()
    expect(stub.dispatchCalls().at(-1)?.url).toBe('/api/admin/bookings/dispatch?startDate=2027-10-01&endDate=2027-10-15')
  })

  it('shows the Prague day before the time when the range covers several days', async () => {
    await renderBoard([
      makeBooking({ id: 'c1', booking_reference: 'PRE-D', status: 'confirmed', pickup_utc: '2027-11-02T08:00:00Z' }),
    ])
    fireEvent.click(screen.getByRole('button', { name: '7 days' }))
    await flush()
    expect(screen.getByTestId('board-card').textContent).toContain('2 Nov 09:00')
  })
})

describe('DispatchBoard - states', () => {
  it('an expired session shows the sign-in line with a link to /admin/login', async () => {
    await renderBoard([], { dispatchStatus: 401 })
    expect(screen.getByText(/Your admin session has ended\./).textContent).toBe('Your admin session has ended. Sign in again.')
    expect(screen.getByRole('link', { name: 'Sign in again.' }).getAttribute('href')).toBe('/admin/login')
    expect(screen.queryByText('No bookings in this range.')).toBeNull()
  })

  it('a failed load says it keeps retrying', async () => {
    await renderBoard([], { dispatchStatus: 500 })
    expect(screen.getByText('Could not load bookings. Retrying every 30 seconds.')).toBeDefined()
  })

  it('a truncated answer says only the first 500 bookings are shown', async () => {
    await renderBoard([makeBooking({ status: 'confirmed' })], { truncated: true })
    expect(screen.getByText('Showing the first 500 bookings in this range. Narrow the range to see all.')).toBeDefined()
  })

  it('an empty range shows one line and all ten columns with count 0', async () => {
    await renderBoard([])
    expect(screen.getAllByText('No bookings in this range.')).toHaveLength(1)
    expect(screen.getAllByTestId(/^board-column-/)).toHaveLength(10)
    for (const status of BOARD_COLUMNS) {
      expect(screen.getByTestId(`board-count-${status}`).textContent).toBe('0')
    }
  })

  it('shows a loading line while the first load runs', () => {
    installFetch([])
    render(
      <BookingPanelProvider>
        <DispatchBoard search="" tripType="all" />
      </BookingPanelProvider>,
    )
    expect(screen.getByText('Loading bookings…')).toBeDefined()
    expect(screen.queryByText('No bookings in this range.')).toBeNull()
  })
})

describe('DispatchBoard - phone layout', () => {
  beforeEach(() => {
    dnd.draggables.clear()
    Object.defineProperty(window, 'innerWidth', { value: 375, writable: true, configurable: true })
  })

  it('shows one column at a time with a Column picker listing every status with its count', async () => {
    await renderBoard([
      makeBooking({ id: 'm1', booking_reference: 'PRE-M1', status: 'confirmed' }),
      makeBooking({ id: 'm2', booking_reference: 'PRE-M2', status: 'en_route' }),
    ])
    const picker = screen.getByLabelText('Column') as HTMLSelectElement
    const options = Array.from(picker.options).map(o => o.textContent)
    expect(options).toHaveLength(10)
    expect(options).toContain('Confirmed (1)')
    expect(options).toContain('En Route (1)')
    expect(options).toContain('Cancelled (0)')
    expect(screen.getAllByTestId(/^board-column-/)).toHaveLength(1)
    expect(columnRefs('confirmed')).toEqual(['PRE-M1'])

    fireEvent.change(picker, { target: { value: 'en_route' } })
    expect(screen.getAllByTestId(/^board-column-/)).toHaveLength(1)
    expect(columnRefs('en_route')).toEqual(['PRE-M2'])
  })

  it('cards are not draggable on a phone, and the menu still moves them', async () => {
    const stub = await renderBoard([makeBooking({ id: 'm2', booking_reference: 'PRE-M2', status: 'en_route' })])
    fireEvent.change(screen.getByLabelText('Column'), { target: { value: 'en_route' } })
    expect(dnd.draggables.get('m2')?.disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Actions for PRE-M2' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to On Location' }))
    await flush()
    expect(stub.patchCalls()).toHaveLength(1)
    expect(stub.patchCalls()[0].body).toEqual({ id: 'm2', status: 'on_location', expected_status: 'en_route' })
  })

  it('cards are draggable on a wide screen', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 1440, writable: true, configurable: true })
    await renderBoard([makeBooking({ id: 'm2', booking_reference: 'PRE-M2', status: 'en_route' })])
    expect(dnd.draggables.get('m2')?.disabled).toBe(false)
    expect(screen.queryByLabelText('Column')).toBeNull()
  })
})

// Phase 95 plan 11 (MAP-01, D-08, D-14, D-15): the board card carries the Substitution flag and the price marker.
describe('DispatchBoard - GNet flags (Phase 95 plan 11)', () => {
  const card = (reference: string) => {
    const found = screen.getAllByTestId('board-card').find(el => el.getAttribute('data-reference') === reference)
    if (!found) throw new Error(`no card ${reference}`)
    return found
  }
  const gnetInfo = (over: Partial<NonNullable<AdminBooking['gnet']>> = {}): NonNullable<AdminBooking['gnet']> => ({
    requested_vehicle_type: 'SUV',
    mapped_vehicle_class: 'business_van',
    mapping_exact: false,
    price_calc_state: 'done',
    partner: { id: 'p1', name: 'Acme', account_number: 'A-1', review_state: 'to_review', is_service_record: false },
    ...over,
  })
  const gnetBooking = (over: Partial<AdminBooking> = {}) =>
    makeBooking({ id: 'g1', booking_reference: 'PRE-GN', status: 'assigned', booking_source: 'gnet', vehicle_class: 'business_van', gnet: gnetInfo(), ...over })

  it('flagsOf appends Substitution after GNet when the class is a substitution', () => {
    expect(flagsOf(gnetBooking()).map(f => f.key)).toEqual(['gnet', 'gnet-substitution'])
  })

  it('flagsOf has no Substitution flag for an exact mapping, a missing type or a site booking', () => {
    expect(flagsOf(gnetBooking({ gnet: gnetInfo({ mapping_exact: true }) })).map(f => f.key)).toEqual(['gnet'])
    expect(flagsOf(gnetBooking({ gnet: gnetInfo({ requested_vehicle_type: null }) })).map(f => f.key)).toEqual(['gnet'])
    expect(flagsOf(makeBooking({ id: 's1' })).map(f => f.key)).toEqual([])
  })

  it('renders the Substitution chip on the card and no New partner chip or Requested line', async () => {
    await renderBoard([gnetBooking()])
    const c = card('PRE-GN')
    expect(within(c).getByTestId('board-gnet-g1')).toBeDefined()
    expect(within(c).getByText('Substitution')).toBeDefined()
    expect(within(c).queryByText('New partner')).toBeNull()
    expect(c.textContent).not.toContain('Requested')
  })

  it('shows the price marker in board-amount instead of 0 CZK for an unpriced GNet booking', async () => {
    await renderBoard([gnetBooking({ amount_eur: null, amount_czk: 0, gnet: gnetInfo({ price_calc_state: 'failed' }) })])
    const amount = within(card('PRE-GN')).getByTestId('board-amount')
    expect(amount.textContent).toBe('Price not calculated')
    expect(card('PRE-GN').textContent).not.toContain('0 CZK')
  })

  it('shows the normal amount for a priced GNet booking', async () => {
    await renderBoard([gnetBooking({ amount_eur: 150, amount_czk: 3750 })])
    expect(within(card('PRE-GN')).getByTestId('board-amount').textContent).toBe(`${new Intl.NumberFormat('cs-CZ').format(3750)} CZK`)
  })

  it('keeps the +N collapse working and the marker visible when five flags apply', async () => {
    await renderBoard([
      gnetBooking({
        status: 'on_location',
        no_show_requested_at: '2027-10-31T07:00:00Z',
        payment_mode: 'cash_guarantee',
        payment_state: 'card_saved',
        amount_eur: null,
        amount_czk: 0,
        gnet: gnetInfo({ price_calc_state: 'failed' }),
      }),
    ])
    const c = card('PRE-GN')
    const more = within(c).getByTestId('board-flag-more')
    expect(more.textContent).toBe('+1')
    expect(more.getAttribute('title')).toBe('Substitution')
    expect(within(c).getByTestId('board-amount').textContent).toBe('Price not calculated')
  })

  it('leaves the pickup time of a GNet card at the stored wall clock with no zone text (D-14)', async () => {
    await renderBoard([gnetBooking({ pickup_utc: '2027-10-31T08:00:00Z', pickup_time: '10:00' })])
    const c = card('PRE-GN')
    expect(c.textContent).toContain('09:00')
    expect(c.textContent).not.toMatch(/local time|\bUTC\b|\bGMT\b|Europe\/|America\//)
  })

  it('driver line keeps the dispatched class only', async () => {
    await renderBoard([gnetBooking()])
    const line = within(card('PRE-GN')).getByTestId('board-driver-line')
    expect(line.textContent).toContain('Business Van')
    expect(line.textContent).not.toContain('SUV')
  })
})

// Phase 96 plan 15 (RECV-04, D-03, D-04): the lead passenger with +N and the derived Over seat limit flag.
describe('DispatchBoard - reservation passengers and seat limit (Phase 96 plan 15)', () => {
  const card = (reference: string) => {
    const found = screen.getAllByTestId('board-card').find(el => el.getAttribute('data-reference') === reference)
    if (!found) throw new Error(`no card ${reference}`)
    return found
  }
  const person = (position: number, firstName: string | null, lastName: string | null) => ({
    position,
    firstName,
    middleName: null,
    lastName,
    email: null,
    phones: [],
  })
  const reservation = (passengers: NonNullable<AdminBooking['reservation']>['passengers']): NonNullable<AdminBooking['reservation']> => ({
    passengers,
    nameSign: null,
    locationParts: { pickup: null, dropoff: null },
    notes: [],
  })
  const gnetBooking = (over: Partial<AdminBooking> = {}) =>
    makeBooking({
      id: 'g1',
      booking_reference: 'PRE-RV',
      status: 'assigned',
      booking_source: 'gnet',
      vehicle_class: 'business',
      client_first_name: 'GNet',
      client_last_name: 'Partner',
      passengers: 2,
      ...over,
    })

  it('shows the lead passenger and +N, with N from the larger of the count and the named rows', async () => {
    await renderBoard([
      gnetBooking({
        passengers: 5,
        reservation: reservation([person(1, 'Anna', 'Novak'), person(2, null, null), person(3, null, null)]),
      }),
    ])
    expect(card('PRE-RV').textContent).toContain('Anna Novak +4')
  })

  it('shows the name alone for one passenger and +N from the rows when they outnumber the count', async () => {
    await renderBoard([
      gnetBooking({ id: 'g2', booking_reference: 'PRE-ONE', passengers: 1, reservation: reservation([person(1, 'Anna', 'Novak')]) }),
      gnetBooking({
        id: 'g3',
        booking_reference: 'PRE-ROWS',
        passengers: 1,
        reservation: reservation([person(1, 'Anna', 'Novak'), person(2, 'Petr', 'Svoboda')]),
      }),
    ])
    expect(within(card('PRE-ONE')).queryByText(/\+\d/)).toBeNull()
    expect(card('PRE-ONE').textContent).toContain('Anna Novak')
    expect(card('PRE-ROWS').textContent).toContain('Anna Novak +1')
  })

  it('never shows GNet or Partner: a placeholder GNet booking reads Name not given', async () => {
    await renderBoard([gnetBooking({ passengers: 1, reservation: null })])
    const c = card('PRE-RV')
    expect(c.textContent).toContain('Name not given')
    expect(c.textContent).not.toContain('Partner')
  })

  it('keeps a site booking name unchanged, with no +N', async () => {
    await renderBoard([makeBooking({ id: 's1', booking_reference: 'PRE-SITE', passengers: 3 })])
    expect(card('PRE-SITE').textContent).toContain('Ivan Petrov')
    expect(card('PRE-SITE').textContent).not.toContain('Ivan Petrov +')
  })

  it('flags Over seat limit after Substitution only for a GNet booking over the live class seats', () => {
    const over = gnetBooking({
      passengers: 4,
      gnet: {
        requested_vehicle_type: 'SUV',
        mapped_vehicle_class: 'business',
        mapping_exact: false,
        price_calc_state: 'done',
        partner: { id: 'p1', name: 'Acme', account_number: 'A-1', review_state: 'to_review', is_service_record: false },
      },
    })
    expect(flagsOf(over).map(f => f.key)).toEqual(['gnet', 'gnet-substitution', 'gnet-over-capacity'])
    expect(flagsOf(gnetBooking({ passengers: 3 })).map(f => f.key)).toEqual(['gnet'])
    expect(flagsOf(makeBooking({ id: 's1', passengers: 9 })).map(f => f.key)).toEqual([])
  })

  it('renders the chip with the helper sentence as its title, and changing the class clears it at once', () => {
    const over = gnetBooking({ passengers: 4, vehicle_class: 'business' })
    const { rerender } = render(<FlagRow flags={flagsOf(over)} />)
    const chip = screen.getByTestId('board-gnet-over-capacity-g1')
    expect(chip.textContent).toBe('Over seat limit')
    expect(chip.getAttribute('title')).toBe(overCapacityHelper(4, 'business'))
    rerender(<FlagRow flags={flagsOf({ ...over, vehicle_class: 'business_van' })} />)
    expect(screen.queryByTestId('board-gnet-over-capacity-g1')).toBeNull()
    rerender(<FlagRow flags={flagsOf({ ...over, vehicle_class: 'business' })} />)
    expect(screen.getByTestId('board-gnet-over-capacity-g1')).toBeDefined()
  })

  it('uses the larger of the stated count and the passenger rows for the flag and its title (WR-05)', () => {
    const rowsOf = (n: number) =>
      reservation(Array.from({ length: n }, (_, i) => person(i + 1, `First${i + 1}`, `Last${i + 1}`)))
    // stated 1, five rows, 3-seat class: flagged, and the title counts five
    const over = gnetBooking({ passengers: 1, vehicle_class: 'business', reservation: rowsOf(5) })
    expect(flagsOf(over).map(f => f.key)).toEqual(['gnet', 'gnet-over-capacity'])
    render(<FlagRow flags={flagsOf(over)} />)
    const chip = screen.getByTestId('board-gnet-over-capacity-g1')
    expect(chip.getAttribute('title')).toBe(overCapacityHelper(5, 'business'))
    expect(chip.getAttribute('title')).toContain('More passengers than seats: 5 passengers')
    // the stated count alone still counts when it is the larger one
    expect(flagsOf(gnetBooking({ passengers: 4, reservation: rowsOf(2) })).map(f => f.key)).toContain('gnet-over-capacity')
    // rows that fit the seats, or no rows at all, behave as before
    expect(flagsOf(gnetBooking({ passengers: 1, reservation: rowsOf(3) })).map(f => f.key)).toEqual(['gnet'])
    expect(flagsOf(gnetBooking({ passengers: 3, reservation: null })).map(f => f.key)).toEqual(['gnet'])
    // a site booking never shows it, even with many rows
    expect(flagsOf(makeBooking({ id: 's1', passengers: 1, reservation: rowsOf(9) })).map(f => f.key)).toEqual([])
  })

  it('collapses the fourth flag into +1 whose title names Over seat limit', async () => {
    await renderBoard([
      gnetBooking({
        passengers: 4,
        payment_mode: 'cash_guarantee',
        payment_state: 'card_saved',
        gnet: {
          requested_vehicle_type: 'SUV',
          mapped_vehicle_class: 'business',
          mapping_exact: false,
          price_calc_state: 'done',
          partner: { id: 'p1', name: 'Acme', account_number: 'A-1', review_state: 'to_review', is_service_record: false },
        },
      }),
    ])
    const c = card('PRE-RV')
    const more = within(c).getByTestId('board-flag-more')
    expect(more.textContent).toBe('+1')
    expect(more.getAttribute('title')).toBe('Over seat limit')
    expect(within(c).queryByTestId('board-gnet-over-capacity-g1')).toBeNull()
  })
})

// Phase 98 plan 16 (D-02, D-06): the driver line names the car and the amber chip marks a driver with no car.
describe('DispatchBoard - assigned vehicle (Phase 98 plan 16)', () => {
  const card = (reference: string) => {
    const found = screen.getAllByTestId('board-card').find(el => el.getAttribute('data-reference') === reference)
    if (!found) throw new Error(`no card ${reference}`)
    return found
  }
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
  const drivers = [{ id: 'd1', name: 'Jan' }]
  const NO_VEHICLE_TITLE = 'Vehicle not chosen. Open the booking and choose one.'

  it('reads "{Driver} · {Short label}" when the assignment carries a vehicle, with no chip', async () => {
    await renderBoard(
      [makeBooking({ id: 'v1', booking_reference: 'PRE-V1', status: 'assigned', driver_id: 'd1', trip_vehicle: eClass })],
      { drivers },
    )
    const c = card('PRE-V1')
    expect(within(c).getByTestId('board-driver-line').textContent).toBe('Jan · E-Class · 1AB 2345')
    expect(within(c).queryByTestId('board-no-vehicle-v1')).toBeNull()
  })

  it('reads "{Driver} · {Class label}" with the amber No vehicle chip when a driver has no vehicle', async () => {
    await renderBoard(
      [makeBooking({ id: 'v2', booking_reference: 'PRE-V2', status: 'assigned', driver_id: 'd1', trip_vehicle: null })],
      { drivers },
    )
    const c = card('PRE-V2')
    expect(within(c).getByTestId('board-driver-line').textContent).toBe('Jan · Business')
    const chip = within(c).getByTestId('board-no-vehicle-v2')
    expect(chip.textContent).toBe('No vehicle')
    expect(chip.getAttribute('title')).toBe(NO_VEHICLE_TITLE)
  })

  it('says "Vehicle not read", not "No vehicle", when the vehicle read failed', async () => {
    await renderBoard(
      [
        makeBooking({
          id: 'v7',
          booking_reference: 'PRE-V7',
          status: 'assigned',
          driver_id: 'd1',
          trip_vehicle: null,
          trip_vehicle_unread: true,
        }),
        makeBooking({
          id: 'v8',
          booking_reference: 'PRE-V8',
          status: 'completed',
          driver_id: 'd1',
          trip_vehicle: null,
          trip_vehicle_unread: true,
        }),
      ],
      { drivers },
    )
    const c = card('PRE-V7')
    const chip = within(c).getByTestId('board-vehicle-unread-v7')
    expect(chip.textContent).toBe('Vehicle not read')
    expect(chip.getAttribute('title')).toBe('Could not read the assigned vehicle. Reload the bookings list.')
    expect(within(c).queryByTestId('board-no-vehicle-v7')).toBeNull()
    expect(c.textContent).not.toContain('No vehicle')
    // A trip that is over showed no chip before and shows none now.
    expect(screen.queryByTestId('board-vehicle-unread-v8')).toBeNull()
  })

  it('shows no chip on a terminal card, an unassigned card, or a row whose list read carried no trip_vehicle', async () => {
    await renderBoard(
      [
        makeBooking({ id: 'v3', booking_reference: 'PRE-V3', status: 'completed', driver_id: 'd1', trip_vehicle: null }),
        makeBooking({ id: 'v4', booking_reference: 'PRE-V4', status: 'confirmed', driver_id: null, trip_vehicle: null }),
        makeBooking({ id: 'v5', booking_reference: 'PRE-V5', status: 'assigned', driver_id: 'd1' }),
      ],
      { drivers },
    )
    expect(screen.queryByTestId('board-no-vehicle-v3')).toBeNull()
    expect(screen.queryByTestId('board-no-vehicle-v4')).toBeNull()
    expect(screen.queryByTestId('board-no-vehicle-v5')).toBeNull()
    expect(within(card('PRE-V4')).getByTestId('board-driver-line').textContent).toBe('Not assigned · Business')
  })

  it('flagsOf appends no-vehicle after the GNet flags', () => {
    const b = makeBooking({ id: 'g9', status: 'assigned', booking_source: 'gnet', driver_id: 'd1', trip_vehicle: null })
    expect(flagsOf(b).map(f => f.key)).toEqual(['gnet', 'no-vehicle'])
  })

  // UI-SPEC S9 populated backstop: choosing a vehicle clears the chip on the next read of the board.
  it('removes the chip when a refetch brings the vehicle the office just chose', async () => {
    const stub = await renderBoard(
      [makeBooking({ id: 'v6', booking_reference: 'PRE-V6', status: 'assigned', driver_id: 'd1', trip_vehicle: null })],
      { drivers },
    )
    expect(screen.getByTestId('board-no-vehicle-v6')).toBeDefined()

    stub.setRows([makeBooking({ id: 'v6', booking_reference: 'PRE-V6', status: 'assigned', driver_id: 'd1', trip_vehicle: eClass })])
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000)
    })

    expect(screen.queryByTestId('board-no-vehicle-v6')).toBeNull()
    expect(within(card('PRE-V6')).getByTestId('board-driver-line').textContent).toBe('Jan · E-Class · 1AB 2345')
  })
})

// Phase 100 plan 18 (D-12, A-12, T8): a test reservation says TEST on a row of its own, outside the flag budget.
describe('DispatchBoard - TEST mark (Phase 100 plan 18)', () => {
  const card = (reference: string) => {
    const found = screen.getAllByTestId('board-card').find(el => el.getAttribute('data-reference') === reference)
    if (!found) throw new Error(`no card ${reference}`)
    return found
  }
  // no-show, cash, gnet, substitution and no-vehicle: five flags.
  const fiveFlags = (over: Partial<AdminBooking> = {}) =>
    makeBooking({
      id: 't5',
      booking_reference: 'PRE-T5',
      booking_source: 'gnet',
      status: 'on_location',
      no_show_requested_at: '2027-10-31T07:00:00Z',
      payment_mode: 'cash_guarantee',
      payment_state: 'card_saved',
      driver_id: 'd1',
      trip_vehicle: null,
      vehicle_class: 'business_van',
      gnet: {
        requested_vehicle_type: 'SUV',
        mapped_vehicle_class: 'business_van',
        mapping_exact: false,
        price_calc_state: 'done',
        partner: { id: 'p1', name: 'Acme', account_number: 'A-1', review_state: 'to_review', is_service_record: false },
      },
      ...over,
    })

  it('puts TEST on its own row directly under the reference, above the route line and the flags', async () => {
    await renderBoard([makeBooking({ id: 't1', booking_reference: 'PRE-T1', is_test: true, booking_source: 'gnet' })])
    const c = card('PRE-T1')
    const mark = within(c).getByTestId('board-test-t1')
    expect(mark.textContent).toBe('TEST')
    expect(mark.querySelector('[title]')?.getAttribute('title')).toBe(TEST_MARK_TITLE)
    // A direct child of the card, between the header block (time, reference) and the route line.
    expect(mark.parentElement).toBe(c)
    expect(mark.previousElementSibling?.textContent).toContain('PRE-T1')
    expect(mark.nextElementSibling?.textContent).toBe('Prague Airport to Old Town Square')
    const flags = within(c).getByTestId('board-flags')
    expect(mark.compareDocumentPosition(flags) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(flags.textContent).not.toContain('TEST')
  })

  it('flagsOf has no key for the mark (T8)', () => {
    const keys = flagsOf(fiveFlags()).map(f => f.key)
    expect(keys).toHaveLength(5)
    expect(flagsOf(fiveFlags({ is_test: true })).map(f => f.key)).toEqual(keys)
    expect(flagsOf(makeBooking({ is_test: true }))).toEqual([])
  })

  it('a card with five flags still shows the mark, three flags and one +N (T8)', async () => {
    await renderBoard([fiveFlags({ is_test: true })])
    const c = card('PRE-T5')
    expect(within(c).getByTestId('board-test-t5').textContent).toBe('TEST')
    const more = within(c).getAllByTestId('board-flag-more')
    expect(more).toHaveLength(1)
    expect(more[0].textContent).toBe('+2')
    expect(more[0].getAttribute('title')).not.toContain('TEST')
    // Three flags and the +N chip.
    expect(within(c).getByTestId('board-flags').children).toHaveLength(4)
  })

  it('renders a booking that is not test exactly like one without the field', async () => {
    await renderBoard([fiveFlags()])
    const without = card('PRE-T5').innerHTML
    expect(screen.queryByTestId('board-test-t5')).toBeNull()
    cleanup()
    await renderBoard([fiveFlags({ is_test: false })])
    expect(screen.queryByTestId('board-test-t5')).toBeNull()
    expect(card('PRE-T5').innerHTML).toBe(without)
    expect(card('PRE-T5').textContent).not.toContain('TEST')
  })

  it('the drag overlay copy carries the mark too', () => {
    render(<BoardCardOverlay booking={makeBooking({ id: 't2', is_test: true })} driverName={null} />)
    expect(within(screen.getByTestId('board-card-overlay')).getByTestId('board-test-t2').textContent).toBe('TEST')
  })
})
