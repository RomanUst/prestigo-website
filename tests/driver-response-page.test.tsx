import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render } from '@testing-library/react'

// Phase 96 plan 96-12 (RECV-04, NOTE-02; D-05, T-96-35, T-96-53): the legacy driver accept page reads passengers,
// phones and notes only through loadDriverReservationContent. The fake database below records every select string,
// so a client contact column on the page's own select is caught, and it serves the real loader for the fake-clock cases.

type Row = Record<string, unknown>

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  selects: [] as Array<{ table: string; select: string | null }>,
  override: null as null | (() => Promise<unknown>),
}))

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: () => ({
    from(table: string) {
      const rec = { table, select: null as string | null }
      h.selects.push(rec)
      const eqs: Array<[string, unknown]> = []
      const rows = (): Row[] => {
        let list = h.tables[table] ?? []
        for (const [col, val] of eqs) {
          if (col === 'id' || col === 'booking_id' || col === 'token') list = list.filter((r) => r[col] === val)
        }
        return list
      }
      const builder: Record<string, unknown> = {
        select(cols: string) {
          rec.select = cols
          return builder
        },
        eq(col: string, val: unknown) {
          eqs.push([col, val])
          return builder
        },
        neq: () => builder,
        in: () => builder,
        order: () => builder,
        single: () => {
          const row = rows()[0]
          return Promise.resolve(row ? { data: row, error: null } : { data: null, error: { message: 'no rows' } })
        },
        maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
        then(ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) {
          return Promise.resolve({ data: rows(), error: null }).then(ok, bad)
        },
      }
      return builder
    },
  }),
}))

vi.mock('@/app/(internal)/driver/response/DriverResponseClient', () => ({
  default: function DriverResponseClient() {
    return <div data-testid="accept-decline" />
  },
}))

const loaderSpy = vi.hoisted(() => vi.fn())
vi.mock('@/lib/reservation-content', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/reservation-content')>()
  return {
    ...real,
    loadDriverReservationContent: (input: { bookingId: string; nowMs: number }) => {
      loaderSpy(input)
      return h.override ? h.override() : real.loadDriverReservationContent(input)
    },
  }
})

import DriverResponsePage from '@/app/(internal)/driver/response/page'

const MIN = 60 * 1000
// 2027-03-10 10:00 UTC = 11:00 in Prague (CET); pickup minus one hour is 10:00 Prague.
const PICKUP_ISO = '2027-03-10T10:00:00Z'
const P = Date.parse(PICKUP_ISO)
const TOKEN = 'accept-token-1'
const BOOKING = 'b1'
const PHONE_A = '+420 111 222 333'
const PHONE_B = '+420 444 555 666'

function seed(opts: { bookingStatus?: string; bookingDriverId?: string | null; gnet?: boolean; clientPhone?: string; notes?: Row[]; passengers?: Row[]; isTest?: boolean } = {}) {
  const gnet = opts.gnet ?? true
  h.tables = {
    driver_assignments: [
      {
        id: 'a1',
        token: TOKEN,
        status: 'pending',
        token_used_at: null,
        token_expires_at: '2035-01-01T00:00:00Z',
        booking_id: BOOKING,
        driver_id: 'd1',
      },
    ],
    drivers: [{ id: 'd1', name: 'Pavel' }],
    bookings: [
      {
        id: BOOKING,
        booking_source: gnet ? 'gnet' : 'site',
        status: opts.bookingStatus ?? 'assigned',
        driver_id: opts.bookingDriverId === undefined ? 'd1' : opts.bookingDriverId,
        pickup_utc: PICKUP_ISO,
        pickup_date: '2027-03-10',
        pickup_time: '11:00',
        origin_address: 'Airport',
        destination_address: 'Hotel Alcron',
        amount_czk: 2500,
        passengers: 2,
        booked_minutes: null,
        client_first_name: gnet ? 'GNet' : 'Karel',
        client_last_name: gnet ? 'Partner' : 'Novak',
        client_phone: opts.clientPhone ?? (gnet ? 'unknown' : PHONE_A),
        special_requests: 'OFFICE ONLY LINE: account A-100',
        // A row without the column is not a test trip.
        ...(opts.isTest === undefined ? {} : { is_test: opts.isTest }),
      },
    ],
    booking_passengers:
      opts.passengers ??
      (gnet
        ? [
            { booking_id: BOOKING, position: 1, first_name: 'Eva', middle_name: null, last_name: 'Stone', phone: PHONE_A, phones: [PHONE_A] },
            { booking_id: BOOKING, position: 2, first_name: null, middle_name: null, last_name: null, phone: PHONE_B, phones: [PHONE_B] },
          ]
        : []),
    booking_notes: opts.notes ?? [],
    booking_location_parts: [],
  }
}

async function renderPage() {
  const element = await DriverResponsePage({ searchParams: Promise.resolve({ token: TOKEN }) })
  return render(element)
}

function labelValuePairs(container: HTMLElement): Array<[string, string]> {
  const grid = container.querySelector('div[style*="grid"]')
  if (!grid) return []
  const spans = Array.from(grid.children).map((el) => el.textContent ?? '')
  const out: Array<[string, string]> = []
  for (let i = 0; i + 1 < spans.length; i += 2) out.push([spans[i], spans[i + 1]])
  return out
}

beforeEach(() => {
  h.selects = []
  h.override = null
  loaderSpy.mockClear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(P - 30 * MIN)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('accept page select (T-96-35)', () => {
  it('the booking select issued by the page has no client contact column and has status', async () => {
    seed()
    await renderPage()
    const bookingSelects = h.selects.filter((s) => s.table === 'bookings')
    // The page's own booking select is the first one; the loader's reads come after it.
    const own = bookingSelects[0].select ?? ''
    expect(own).not.toMatch(/client_phone|client_first_name|client_last_name|special_requests|client_email/)
    expect(own).toContain('status')
    expect(own).toContain('driver_id')
    expect(own).toContain('amount_czk')
  })

  it('the page source never names a client contact column', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'app/(internal)/driver/response/page.tsx'), 'utf8')
    expect(src).not.toMatch(/client_phone|special_requests|client_first_name|client_last_name/)
    expect(src).toContain('loadDriverReservationContent(')
    expect(src).toContain('TERMINAL_STATUSES')
  })
})

describe('ended trips (D-05, T-96-53)', () => {
  it.each(['completed', 'cancelled', 'no_show'])('a %s booking shows the invalid-link view and never calls the loader', async (status) => {
    seed({ bookingStatus: status })
    // Inside the window: without the early return the numbers would be shown.
    vi.setSystemTime(P - 30 * MIN)
    const { container } = await renderPage()
    expect(container.textContent).toContain('This link has expired or has already been used.')
    expect(container.textContent).not.toContain('111')
    expect(container.textContent).not.toContain('444')
    expect(container.textContent).not.toMatch(/Passenger|Phone|Price|Trip note|Eva/)
    expect(loaderSpy).not.toHaveBeenCalled()
  })

  it('a missing booking row also shows the invalid-link view', async () => {
    seed()
    h.tables.bookings = []
    const { container } = await renderPage()
    expect(container.textContent).toContain('This link has expired or has already been used.')
    expect(loaderSpy).not.toHaveBeenCalled()
  })
})

describe('a replaced driver (WR-03, D-05, T-96-62)', () => {
  it('assignment driver d1, booking driver d2: the invalid-link view, nothing of the trip, the loader is never called', async () => {
    seed({ bookingDriverId: 'd2' })
    // Inside the phone window: without the check the numbers would be shown.
    vi.setSystemTime(P - 30 * MIN)
    const { container } = await renderPage()
    expect(container.textContent).toContain('This link has expired or has already been used.')
    expect(container.textContent).not.toContain('111')
    expect(container.textContent).not.toContain('444')
    expect(container.textContent).not.toMatch(/Passenger|Phone|Price|Trip note|Eva|Pavel|Hotel Alcron/)
    expect(loaderSpy).not.toHaveBeenCalled()
  })

  it('a replaced driver is refused before the driver name is read', async () => {
    seed({ bookingDriverId: 'd2' })
    await renderPage()
    expect(h.selects.filter((s) => s.table === 'drivers')).toHaveLength(0)
  })

  it('a booking without a driver (driver_id null) still renders the trip', async () => {
    seed({ bookingDriverId: null })
    const { container } = await renderPage()
    expect(container.textContent).not.toContain('This link has expired or has already been used.')
    expect(loaderSpy).toHaveBeenCalledTimes(1)
    expect(labelValuePairs(container).filter(([l]) => l === 'Passenger')).toHaveLength(2)
  })

  it('a booking whose driver is the assignment driver renders the trip', async () => {
    seed({ bookingDriverId: 'd1' })
    const { container } = await renderPage()
    expect(container.textContent).not.toContain('This link has expired or has already been used.')
    expect(loaderSpy).toHaveBeenCalledTimes(1)
    expect(labelValuePairs(container).filter(([l]) => l === 'Phone').map(([, v]) => v)).toEqual([PHONE_A, PHONE_B])
  })
})

describe('passenger and phone rows (D-01, D-04, D-05)', () => {
  it('window open: one Passenger row per passenger, numbers, placeholder name', async () => {
    seed()
    const { container } = await renderPage()
    const pairs = labelValuePairs(container)
    expect(pairs.filter(([l]) => l === 'Passenger').map(([, v]) => v)).toEqual(['Eva Stone', 'Name not given'])
    expect(pairs.filter(([l]) => l === 'Phone').map(([, v]) => v)).toEqual([PHONE_A, PHONE_B])
    expect(container.textContent).not.toContain('Phone appears at')
    expect(container.textContent).not.toContain('Notes')
  })

  it('window closed (mocked view without phones): hint, no number', async () => {
    seed()
    h.override = async () => ({
      ok: true,
      isPartner: true,
      passengers: [{ name: 'Eva Stone' }, { name: 'Adam Stone' }],
      hasPhones: true,
      phonesUnlockAt: '13:30',
      nameSign: null,
      passengerCount: 2,
      notes: [],
      airport: { pickup: null, dropoff: null },
      bookedMinutes: null,
    })
    const { container } = await renderPage()
    const pairs = labelValuePairs(container)
    expect(pairs.filter(([l]) => l === 'Passenger')).toHaveLength(2)
    expect(pairs.filter(([l]) => l === 'Phone').map(([, v]) => v)).toEqual(['Phone appears at 13:30, one hour before pickup.'])
    expect(container.textContent).not.toMatch(/\+420/)
  })

  it('no number at all: the no-phone line', async () => {
    seed()
    h.override = async () => ({
      ok: true,
      isPartner: true,
      passengers: [{ name: 'Eva Stone', phones: [] }],
      hasPhones: false,
      phonesUnlockAt: null,
      nameSign: null,
      passengerCount: 1,
      notes: [],
      airport: { pickup: null, dropoff: null },
      bookedMinutes: null,
    })
    const { container } = await renderPage()
    const phones = labelValuePairs(container).filter(([l]) => l === 'Phone').map(([, v]) => v)
    expect(phones).toEqual(['No phone number was given. Contact the office.'])
  })

  it('a passenger without a number among others with numbers reads Phone not given', async () => {
    seed()
    h.override = async () => ({
      ok: true,
      isPartner: true,
      passengers: [
        { name: 'Eva Stone', phones: [PHONE_A] },
        { name: 'Adam Stone', phones: [] },
      ],
      hasPhones: true,
      phonesUnlockAt: null,
      nameSign: null,
      passengerCount: 2,
      notes: [],
      airport: { pickup: null, dropoff: null },
      bookedMinutes: null,
    })
    const { container } = await renderPage()
    const phones = labelValuePairs(container).filter(([l]) => l === 'Phone').map(([, v]) => v)
    expect(phones).toEqual([PHONE_A, 'Phone not given'])
  })

  it('a site booking is one synthetic passenger from the client fields, same gate', async () => {
    seed({ gnet: false })
    vi.setSystemTime(P - 61 * MIN)
    const closed = await renderPage()
    expect(labelValuePairs(closed.container).filter(([l]) => l === 'Passenger').map(([, v]) => v)).toEqual(['Karel Novak'])
    expect(closed.container.textContent).not.toContain('111')
    expect(closed.container.textContent).toContain('Phone appears at 10:00, one hour before pickup.')
    closed.unmount()

    vi.setSystemTime(P - 59 * MIN)
    const open = await renderPage()
    expect(labelValuePairs(open.container).filter(([l]) => l === 'Phone').map(([, v]) => v)).toEqual([PHONE_A])
  })
})

describe('fake-clock boundary over the real loader (D-05)', () => {
  it('pickup - 61 min: no number anywhere in the markup; pickup - 59 min: both numbers', async () => {
    seed()
    vi.setSystemTime(P - 61 * MIN)
    const before = await renderPage()
    expect(before.container.innerHTML).not.toContain('111')
    expect(before.container.innerHTML).not.toContain('444')
    expect(before.container.textContent).toContain('Phone appears at 10:00, one hour before pickup.')
    before.unmount()

    vi.setSystemTime(P - 59 * MIN)
    const after = await renderPage()
    expect(after.container.textContent).toContain(PHONE_A)
    expect(after.container.textContent).toContain(PHONE_B)
    expect(loaderSpy).toHaveBeenLastCalledWith({ bookingId: BOOKING, nowMs: P - 59 * MIN })
  })
})

describe('notes (NOTE-02, D-09, D-10, T-96-37)', () => {
  it('one captioned row per driver-visible note; no Notes row', async () => {
    seed()
    h.override = async () => ({
      ok: true,
      isPartner: true,
      passengers: [{ name: 'Eva Stone', phones: [PHONE_A] }],
      hasPhones: true,
      phonesUnlockAt: null,
      nameSign: null,
      passengerCount: 1,
      notes: [
        { scope: 'trip', stopPosition: null, body: 'Gate 4' },
        { scope: 'stop', stopPosition: 2, body: 'Bags' },
      ],
      airport: { pickup: null, dropoff: null },
      bookedMinutes: null,
    })
    const { container } = await renderPage()
    const pairs = labelValuePairs(container)
    expect(pairs).toContainEqual(['Trip note', 'Gate 4'])
    expect(pairs).toContainEqual(['Stop 2 note', 'Bags'])
    expect(pairs.some(([l]) => l === 'Notes')).toBe(false)
    expect(pairs.some(([l]) => l === 'Price')).toBe(true)
  })

  it('over the real loader: affiliate, switched-off and context notes and the GNet special_requests never render', async () => {
    seed({
      notes: [
        { booking_id: BOOKING, scope: 'trip', stop_position: null, body: 'Gate 4', visible_to_driver: true },
        { booking_id: BOOKING, scope: 'affiliate', stop_position: null, body: 'AFFILIATE SECRET', visible_to_driver: true },
        { booking_id: BOOKING, scope: 'pickup', stop_position: null, body: 'SWITCHED OFF', visible_to_driver: false },
        { booking_id: BOOKING, scope: 'mystery', stop_position: null, body: 'UNKNOWN SCOPE', visible_to_driver: true },
      ],
    })
    const { container } = await renderPage()
    expect(container.textContent).toContain('Gate 4')
    for (const hidden of ['AFFILIATE SECRET', 'SWITCHED OFF', 'UNKNOWN SCOPE', 'OFFICE ONLY LINE', 'Affiliate note']) {
      expect(container.textContent).not.toContain(hidden)
    }
  })

  it('note bodies are text, never markup', async () => {
    seed()
    h.override = async () => ({
      ok: true,
      isPartner: true,
      passengers: [{ name: 'Eva Stone' }],
      hasPhones: false,
      phonesUnlockAt: null,
      nameSign: null,
      passengerCount: 1,
      notes: [{ scope: 'trip', stopPosition: null, body: '<img src=x onerror=alert(1)>' }],
      airport: { pickup: null, dropoff: null },
      bookedMinutes: null,
    })
    const { container } = await renderPage()
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>')
  })
})

describe('loader failure (fail closed)', () => {
  it('{ ok: false } renders no number and no note row', async () => {
    seed({
      notes: [{ booking_id: BOOKING, scope: 'trip', stop_position: null, body: 'Gate 4', visible_to_driver: true }],
    })
    h.override = async () => ({ ok: false })
    const { container } = await renderPage()
    const pairs = labelValuePairs(container)
    expect(pairs.some(([l]) => l === 'Phone')).toBe(false)
    expect(pairs.some(([l]) => /note/i.test(l))).toBe(false)
    expect(container.textContent).not.toMatch(/\+420|Gate 4/)
    expect(container.textContent).toContain('Passenger details could not be loaded. Contact the office.')
    // The route and the Price row are untouched.
    expect(pairs).toContainEqual(['From', 'Airport'])
    expect(pairs.some(([l]) => l === 'Price')).toBe(true)
  })

  it('a database failure inside the real loader renders no number', async () => {
    seed()
    h.tables.booking_passengers = []
    // The loader's own booking read is the second bookings query; drop the table only after the page read it.
    const real = h.tables.bookings
    Object.defineProperty(h.tables, 'bookings', {
      configurable: true,
      get: (() => {
        let reads = 0
        return () => (++reads > 1 ? [] : real)
      })(),
    })
    const { container } = await renderPage()
    expect(container.textContent).not.toMatch(/\+420/)
    expect(container.textContent).toContain('Passenger details could not be loaded. Contact the office.')
  })
})

describe('unchanged parts', () => {
  it('the Price row and the accept island still render', async () => {
    seed()
    const { container, getByTestId } = await renderPage()
    expect(getByTestId('accept-decline')).toBeTruthy()
    const price = labelValuePairs(container).find(([l]) => l === 'Price')
    expect(price?.[1]).toMatch(/Kč|CZK/)
  })
})

// Phase 100 plan 100-21 (CERT-01, D-10, S9): a driver without the cabinet sees the test mark on the accept page.
describe('test trip mark (D-10)', () => {
  it('the booking select of the page reads is_test', async () => {
    seed()
    await renderPage()
    const own = h.selects.filter((s) => s.table === 'bookings')[0].select ?? ''
    expect(own.split(',').map((c) => c.trim())).toContain('is_test')
  })

  it("a test trip has 'Booking / Test trip' as the first row and the rest of the grid unchanged", async () => {
    seed({ isTest: false })
    const plain = await renderPage()
    const plainRows = labelValuePairs(plain.container)
    plain.unmount()

    seed({ isTest: true })
    const test = await renderPage()
    const testRows = labelValuePairs(test.container)
    expect(testRows[0]).toEqual(['Booking', 'Test trip'])
    expect(testRows.slice(1)).toEqual(plainRows)
  })

  it.each([
    ['is_test false', { isTest: false }],
    ['no column', {}],
  ])('a trip that is not test has no such row (%s)', async (_name, opts) => {
    seed(opts)
    const { container } = await renderPage()
    const rows = labelValuePairs(container)
    expect(rows[0][0]).toBe('Date')
    expect(rows.map(([label]) => label)).not.toContain('Booking')
    expect(container.textContent ?? '').not.toContain('Test trip')
  })
})
