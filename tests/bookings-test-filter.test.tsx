// Phase 100 plan 17 (D-12, D-13): the TEST chip and the "Test bookings" filter of the bookings list.
// Nothing renders in a browser here: layout rules are asserted on styles, and jsdom shows the desktop table and the
// mobile cards at once when the window is narrow.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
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
