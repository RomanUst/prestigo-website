// Phase 100 plan 17 (D-12, D-13): the TEST chip and the "Test bookings" filter of the bookings list.
// Nothing renders in a browser here: layout rules are asserted on styles, and jsdom shows the desktop table and the
// mobile cards at once when the window is narrow.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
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
function stubList(rowsFor: (url: string) => AdminBooking[]) {
  const calls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(String(url))
      const rows = String(url).startsWith('/api/admin/bookings?') ? rowsFor(String(url)) : []
      return { ok: true, status: 200, json: async () => ({ bookings: rows, total: rows.length }) } as unknown as Response
    }),
  )
  return { listCalls: () => calls.filter(u => u.startsWith('/api/admin/bookings?')) }
}

function renderTable(mobile = false) {
  Object.defineProperty(window, 'innerWidth', { value: mobile ? 375 : 1440, writable: true })
  return render(
    <BookingPanelProvider>
      <BookingsTable />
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
