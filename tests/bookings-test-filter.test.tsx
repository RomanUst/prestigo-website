// Phase 100 plan 17 (D-12, D-13): the TEST chip and the "Test bookings" filter of the bookings list.
// Nothing renders in a browser here: layout rules are asserted on styles, and jsdom shows the desktop table and the
// mobile cards at once when the window is narrow.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import BookingsTable from '@/components/admin/BookingsTable'
import { BookingPanelProvider } from '@/components/admin/BookingPanelProvider'
import type { AdminBooking } from '@/components/admin/bookingTypes'

// AddressInput is a next-intl consumer; the trip-edit panel mounts it.
vi.mock('@/components/booking/AddressInput', () => ({ default: () => null }))

const width = window.innerWidth

afterEach(() => {
  vi.unstubAllGlobals()
  Object.defineProperty(window, 'innerWidth', { value: width, writable: true })
})

function row(id: string, over: Partial<AdminBooking> = {}): AdminBooking {
  return {
    id,
    booking_reference: `PRE-${id.toUpperCase()}`,
    booking_source: 'gnet',
    pickup_date: '2027-10-31',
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
    passengers: 2,
    luggage: 2,
    status: 'confirmed',
    leg: 'outbound',
    linked_booking_id: null,
    payment_state: 'none',
    gnet: null,
    ...over,
  } as unknown as AdminBooking
}

/** The list answers every list request with the rows the test gives for that URL. */
function stubList(rowsFor: (url: string) => AdminBooking[], totalOver?: number) {
  const calls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(String(url))
      const rows = String(url).startsWith('/api/admin/bookings?') ? rowsFor(String(url)) : []
      return { ok: true, status: 200, json: async () => ({ bookings: rows, total: totalOver ?? rows.length }) } as unknown as Response
    }),
  )
  return { listCalls: () => calls.filter(u => u.startsWith('/api/admin/bookings?')) }
}

function renderTable(mobile = false, onFiltersChange?: (filters: Record<string, string>) => void) {
  Object.defineProperty(window, 'innerWidth', { value: mobile ? 375 : 1440, writable: true })
  return render(
    <BookingPanelProvider>
      <BookingsTable onFiltersChange={onFiltersChange} />
    </BookingPanelProvider>,
  )
}

const desktop = () => screen.getByTestId('desktop-table')
const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

describe('BookingsTable: the TEST chip (S1)', () => {
  const rows = [row('t1', { is_test: true }), row('f1', { is_test: false }), row('m1')]

  it('T1: a test booking has the chip in the list row and in the mobile card, the others have none', async () => {
    stubList(() => rows)
    renderTable(true)

    for (const [area, prefix] of [
      ['desktop-table', 'test-badge'],
      ['mobile-cards', 'test-badge-mobile'],
    ]) {
      await waitFor(() => expect(within(screen.getByTestId(area)).getByTestId(`${prefix}-t1`).textContent).toBe('TEST'))
      expect(within(screen.getByTestId(area)).queryByTestId(`${prefix}-f1`)).toBeNull()
      expect(within(screen.getByTestId(area)).queryByTestId(`${prefix}-m1`)).toBeNull()
    }
    expect(screen.getAllByText('TEST')).toHaveLength(2)
  })

  it('T2: the chip follows the GNet badge and is not in the Status cell', async () => {
    stubList(() => rows)
    renderTable(true)

    await waitFor(() => expect(within(desktop()).getByTestId('test-badge-t1')).toBeDefined())
    const chip = within(desktop()).getByTestId('test-badge-t1')
    expect(follows(within(desktop()).getByTestId('gnet-badge-t1'), chip)).toBe(true)

    const headers = Array.from(desktop().querySelectorAll('th')).map(th => th.textContent)
    const cell = chip.closest('td') as HTMLTableCellElement
    expect(cell.cellIndex).toBe(headers.indexOf('Ref'))
    expect(cell.cellIndex).not.toBe(headers.indexOf('Status'))

    const mobile = screen.getByTestId('mobile-cards')
    expect(
      follows(within(mobile).getByTestId('gnet-badge-mobile-t1'), within(mobile).getByTestId('test-badge-mobile-t1')),
    ).toBe(true)
  })

  it('T3: the reference cell wraps, so the chip drops under the reference in a tight column', async () => {
    stubList(() => rows)
    renderTable()

    await waitFor(() => expect(within(desktop()).getByTestId('test-badge-t1')).toBeDefined())
    const wrapper = within(desktop()).getByTestId('test-badge-t1').parentElement as HTMLElement
    expect(wrapper.textContent).toContain('PRE-T1')
    expect(wrapper.style.display).toBe('inline-flex')
    expect(wrapper.style.flexWrap).toBe('wrap')
    expect(wrapper.style.alignItems).toBe('center')
    expect(wrapper.style.rowGap).toBe('4px')
  })
})

describe('BookingsTable: the Test bookings filter (S2)', () => {
  const group = () => screen.getByRole('group', { name: 'Test bookings' })
  const chip = (name: string) => within(group()).getByRole('button', { name })
  const pressed = () =>
    within(group())
      .getAllByRole('button')
      .map(b => [b.textContent, b.getAttribute('aria-pressed')])
  const params = (url: string) => new URL(url, 'http://x').searchParams
  const HEADING = 'No test bookings'
  const BODY = 'Test bookings come from partners marked Test sender. Try Past or All, or switch back to With test.'

  async function lastRequest(listCalls: () => string[], expected: { test: string | null; page: string }) {
    await waitFor(() => {
      const last = params(listCalls().at(-1) as string)
      expect({ test: last.get('test'), page: last.get('page') }).toEqual(expected)
    })
  }

  it('T4: the group holds three chips and With test is pressed on mount', async () => {
    const stub = stubList(() => [row('f1')])
    renderTable()

    expect(pressed()).toEqual([
      ['With test', 'true'],
      ['Hide test', 'false'],
      ['Only test', 'false'],
    ])
    for (const button of within(group()).getAllByRole('button')) {
      expect(button.getAttribute('type')).toBe('button')
      expect(button.style.height).toBe('32px')
    }
    // The group comes after the Unpaid chip, behind a separator.
    const unpaid = screen.getByRole('button', { name: 'Unpaid' })
    expect(follows(unpaid, group())).toBe(true)
    expect((group().previousElementSibling as HTMLElement).style.width).toBe('1px')
    await waitFor(() => expect(stub.listCalls().length).toBeGreaterThan(0))
    expect(params(stub.listCalls()[0]).has('test')).toBe(false)
  })

  it('T5: Hide test and Only test reach the request from the first page; With test sends nothing', async () => {
    const stub = stubList(() => [row('f1')], 45)
    renderTable()
    const address = window.location.href
    const next = () => screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement
    const goToSecondPage = async (test: string | null) => {
      await waitFor(() => expect(next().disabled).toBe(false))
      fireEvent.click(next())
      await lastRequest(stub.listCalls, { test, page: '1' })
    }

    await goToSecondPage(null)
    fireEvent.click(chip('Hide test'))
    await lastRequest(stub.listCalls, { test: 'hide', page: '0' })
    expect(pressed().map(p => p[1])).toEqual(['false', 'true', 'false'])

    await goToSecondPage('hide')
    fireEvent.click(chip('Only test'))
    await lastRequest(stub.listCalls, { test: 'only', page: '0' })
    expect(pressed().map(p => p[1])).toEqual(['false', 'false', 'true'])

    await goToSecondPage('only')
    fireEvent.click(chip('With test'))
    await lastRequest(stub.listCalls, { test: null, page: '0' })
    expect(pressed().map(p => p[1])).toEqual(['true', 'false', 'false'])

    expect(window.location.href).toBe(address)
  })

  it('T6: Only test with no row says No test bookings, in the table and in the cards', async () => {
    const stub = stubList(url => (params(url).get('test') === 'only' ? [] : [row('f1')]))
    renderTable(true)
    await waitFor(() => expect(within(desktop()).getByText('PRE-F1')).toBeDefined())

    fireEvent.click(chip('Only test'))

    for (const area of ['desktop-table', 'mobile-cards']) {
      await waitFor(() => expect(within(screen.getByTestId(area)).getByText(HEADING)).toBeDefined())
      expect(within(screen.getByTestId(area)).getByText(BODY)).toBeDefined()
    }
    // It wins over the empty text of the Future segment.
    expect(screen.queryByText('No upcoming trips')).toBeNull()
    expect(params(stub.listCalls().at(-1) as string).get('horizon')).toBe('future')
  })

  it('T6: With test and Hide test keep the existing empty texts', async () => {
    const stub = stubList(() => [])
    renderTable()

    await waitFor(() => expect(screen.getByText('No upcoming trips')).toBeDefined())
    fireEvent.click(chip('Hide test'))
    await lastRequest(stub.listCalls, { test: 'hide', page: '0' })
    await waitFor(() => expect(screen.getByText('No upcoming trips')).toBeDefined())
    expect(screen.queryByText(HEADING)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Past' }))
    await waitFor(() => expect(screen.getByText('No bookings found.')).toBeDefined())
    expect(screen.queryByText(HEADING)).toBeNull()
  })

  it('the filter is the list own: the workspace filters carry only search and trip type', async () => {
    const stub = stubList(() => [row('f1')])
    const onFiltersChange = vi.fn()
    renderTable(false, onFiltersChange)
    await waitFor(() => expect(onFiltersChange).toHaveBeenCalled())

    fireEvent.click(chip('Only test'))
    await lastRequest(stub.listCalls, { test: 'only', page: '0' })

    for (const [filters] of onFiltersChange.mock.calls) {
      expect(filters).toEqual({ search: '', tripType: 'all' })
    }
  })
})

// SWR-04: the list route answers testFilterFallback when the database could not apply the test filter.
describe('BookingsTable: the test filter is unavailable (SWR-04)', () => {
  const HEADING = 'Test filter unavailable'
  const SENTENCE =
    'The database could not filter by test bookings. The rows on this page are filtered; the page count includes every booking. Reload the page to try again.'
  const group = () => screen.getByRole('group', { name: 'Test bookings' })
  const chip = (name: string) => within(group()).getByRole('button', { name })
  const sign = () => screen.queryByTestId('test-filter-unavailable')
  const params = (url: string) => new URL(url, 'http://x').searchParams

  type Answer = { status?: number; rows?: AdminBooking[]; extra?: Record<string, unknown> } | 'never'

  /** Like stubList, but the test decides the whole list answer: its status, its extra keys, or no answer at all. */
  function stubAnswers(answer: (url: string) => Answer) {
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const address = String(url)
        calls.push(address)
        if (!address.startsWith('/api/admin/bookings?')) {
          return { ok: true, status: 200, json: async () => ({ bookings: [], total: 0 }) } as unknown as Response
        }
        const given = answer(address)
        if (given === 'never') return new Promise<Response>(() => {})
        const { status = 200, rows = [row('t1', { is_test: true })], extra = {} } = given
        return {
          ok: status < 400,
          status,
          json: async () => ({ bookings: rows, total: 45, ...extra }),
        } as unknown as Response
      }),
    )
    return { listCalls: () => calls.filter(u => u.startsWith('/api/admin/bookings?')) }
  }

  const unfiltered = (url: string): Answer => (params(url).has('test') ? { extra: { testFilterFallback: true } } : {})
  const shown = () => waitFor(() => expect(sign()).not.toBeNull())

  it.each(['Only test', 'Hide test'])('%s: the sign stands after the chips and the rows are listed', async name => {
    stubAnswers(unfiltered)
    renderTable()
    await waitFor(() => expect(within(desktop()).getByText('PRE-T1')).toBeDefined())
    expect(sign()).toBeNull()

    fireEvent.click(chip(name))

    await shown()
    expect(within(sign() as HTMLElement).getByText(HEADING)).toBeDefined()
    expect(within(sign() as HTMLElement).getByText(SENTENCE)).toBeDefined()
    expect((sign() as HTMLElement).previousElementSibling?.contains(group())).toBe(true)
    await waitFor(() => expect(within(desktop()).getByText('PRE-T1')).toBeDefined())
  })

  it('goes away with the next answer that does not carry the flag', async () => {
    let flagged = true
    const stub = stubAnswers(url => (params(url).has('test') && flagged ? { extra: { testFilterFallback: true } } : {}))
    renderTable()
    fireEvent.click(chip('Only test'))
    await shown()

    flagged = false
    const next = screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement
    await waitFor(() => expect(next.disabled).toBe(false))
    fireEvent.click(next)

    await waitFor(() => expect(params(stub.listCalls().at(-1) as string).get('page')).toBe('1'))
    await waitFor(() => expect(sign()).toBeNull())
  })

  it('is gone at once on With test, before the next answer arrives', async () => {
    const stub = stubAnswers(url => (params(url).has('test') ? { extra: { testFilterFallback: true } } : 'never'))
    renderTable()
    fireEvent.click(chip('Only test'))
    await shown()

    fireEvent.click(chip('With test'))

    expect(sign()).toBeNull()
    await waitFor(() => expect(params(stub.listCalls().at(-1) as string).has('test')).toBe(false))
    expect(sign()).toBeNull()
  })

  it.each([
    ['false', { testFilterFallback: false }],
    ['missing', {}],
    ['the text "true"', { testFilterFallback: 'true' }],
    ['the number 1', { testFilterFallback: 1 }],
  ])('shows no sign when the flag is %s', async (_name, extra) => {
    const stub = stubAnswers(url => (params(url).has('test') ? { extra, rows: [row('t2', { is_test: true })] } : {}))
    renderTable()
    fireEvent.click(chip('Only test'))

    await waitFor(() => expect(within(desktop()).getByText('PRE-T2')).toBeDefined())
    expect(params(stub.listCalls().at(-1) as string).get('test')).toBe('only')
    expect(sign()).toBeNull()
  })

  it('a failed request does not add the sign', async () => {
    stubAnswers(url => (params(url).has('test') ? { status: 500, extra: { testFilterFallback: true } } : {}))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    renderTable()
    fireEvent.click(chip('Only test'))

    await waitFor(() => expect(within(desktop()).getByText(/Couldn.t load bookings/)).toBeDefined())
    expect(sign()).toBeNull()
    vi.mocked(console.error).mockRestore()
  })

  it('a failed background refresh keeps the rows and the sign', async () => {
    let fail = false
    const stub = stubAnswers(url => (fail ? { status: 500 } : unfiltered(url)))
    renderTable()
    fireEvent.click(chip('Only test'))
    await shown()
    await waitFor(() => expect(within(desktop()).getByText('PRE-T1')).toBeDefined())

    fail = true
    const before = stub.listCalls().length
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })

    expect(stub.listCalls().length).toBe(before + 1)
    expect(sign()).not.toBeNull()
    expect(within(desktop()).getByText('PRE-T1')).toBeDefined()
  })

  it.each([
    ['the table layout', false],
    ['the mobile card layout', true],
  ])('is there once in %s and adds no live region', async (_name, mobile) => {
    stubAnswers(unfiltered)
    renderTable(mobile)
    await waitFor(() => expect(within(desktop()).getByText('PRE-T1')).toBeDefined())
    const live = () => document.querySelectorAll('[role="status"], [role="alert"], [aria-live]').length
    const before = live()

    fireEvent.click(chip('Only test'))

    await shown()
    await waitFor(() => expect(within(desktop()).getByText('PRE-T1')).toBeDefined())
    expect(screen.getAllByTestId('test-filter-unavailable')).toHaveLength(1)
    expect(screen.queryByTestId('mobile-cards') !== null).toBe(mobile)
    const element = sign() as HTMLElement
    expect(screen.queryByTestId('mobile-cards')?.contains(element) ?? false).toBe(false)
    expect(desktop().contains(element)).toBe(false)
    expect(live()).toBe(before)
  })

  it('stands together with the empty state of Only test', async () => {
    stubAnswers(url => ({ ...(unfiltered(url) as object), rows: params(url).has('test') ? [] : [row('f1')] }))
    renderTable(true)
    await waitFor(() => expect(within(desktop()).getByText('PRE-F1')).toBeDefined())

    fireEvent.click(chip('Only test'))

    await shown()
    for (const area of ['desktop-table', 'mobile-cards']) {
      await waitFor(() => expect(within(screen.getByTestId(area)).getByText('No test bookings')).toBeDefined())
    }
    expect(sign()).not.toBeNull()
  })
})

// A failed vehicle read leaves trip_vehicle null, as "no vehicle chosen" does: the line must tell them apart.
describe('BookingsTable: the assigned vehicle could not be read', () => {
  const UNREAD = 'Could not read the assigned vehicle. Reload the bookings list.'
  const rows = [
    row('u1', { status: 'assigned', driver_id: 'd1', trip_vehicle: null, trip_vehicle_unread: true }),
    row('n1', { status: 'assigned', driver_id: 'd1', trip_vehicle: null }),
    row('o1', { status: 'completed', driver_id: 'd1', trip_vehicle: null, trip_vehicle_unread: true }),
  ]

  it('says so in the list row and in the mobile card, and keeps "No vehicle" for a car that was not chosen', async () => {
    stubList(() => rows)
    renderTable(true)

    await waitFor(() => expect(within(desktop()).getByTestId('trip-vehicle-line-n1')).toBeDefined())
    for (const area of ['desktop-table', 'mobile-cards']) {
      const scope = within(screen.getByTestId(area))
      const unread = scope.getByTestId('trip-vehicle-line-u1')
      expect(unread.textContent).toBe(UNREAD)
      expect(unread.getAttribute('title')).toBeNull()
      expect(scope.getByTestId('trip-vehicle-line-n1').textContent).toBe('No vehicle')
      // A trip that is over showed no line before and shows none now.
      expect(scope.queryByTestId('trip-vehicle-line-o1')).toBeNull()
    }
  })
})
