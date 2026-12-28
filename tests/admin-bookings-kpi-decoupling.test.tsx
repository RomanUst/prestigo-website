import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

// DISP-04/D-05 guard: the two KPI counters (TODAY count, THIS WEEK revenue)
// in components/admin/BookingsWorkspace.tsx keep their own independent
// date-scoped /api/admin/bookings fetches (explicit startDate/endDate+limit,
// NO horizon param) and must stay decoupled from BookingsTable's ephemeral
// segmented-control horizon state. Toggling the segment must not trigger any
// additional fetch to either KPI URL pattern, and the rendered KPI values
// must not change.

function kpiRange(url: string): { start: string | null; end: string | null } | null {
  // KPI fetches: .../api/admin/bookings?startDate=X&endDate=Y&limit=100 — the 100 limit
  // distinguishes them from BookingsTable's own list fetch (limit=20).
  if (!url.includes('/api/admin/bookings') || !url.endsWith('&limit=100')) return null
  const params = new URL(url, 'http://x').searchParams
  return { start: params.get('startDate'), end: params.get('endDate') }
}

function isKpiTodayUrl(url: string): boolean {
  const r = kpiRange(url)
  return r !== null && r.start === r.end
}

function isKpiWeekUrl(url: string): boolean {
  const r = kpiRange(url)
  return r !== null && r.start !== r.end
}

describe('BookingsWorkspace — KPI decoupling guard (Phase 65 Plan 04, DISP-04/D-05)', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { value: 1024, writable: true })
    window.dispatchEvent(new Event('resize'))
  })

  function stubFetch() {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (typeof url !== 'string') {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) })
      }
      if (url.includes('/api/admin/settings')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            notification_flags: {},
            dispatch_default_horizon: 'future',
            dispatch_horizon_days: 7,
          }),
        })
      }
      if (isKpiTodayUrl(url)) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({
          total: 6,
          // 5 real trips + 1 cancelled: the cancelled one must not count.
          bookings: [...Array.from({ length: 5 }, () => ({ status: 'confirmed', amount_czk: 100 })), { status: 'cancelled', amount_czk: 100 }],
          page: 0,
          limit: 100,
        }) })
      }
      if (isKpiWeekUrl(url)) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            total: 3,
            // The cancelled 5000 must stay out of the week's revenue.
            bookings: [{ status: 'completed', amount_czk: 1000 }, { status: 'confirmed', amount_czk: 2000 }, { status: 'cancelled', amount_czk: 5000 }],
            page: 0,
            limit: 100,
          }),
        })
      }
      if (url.includes('/api/admin/bookings')) {
        // BookingsTable's own list fetch (limit=20, carries horizon param)
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ bookings: [], total: 0, page: 0, limit: 20 }) })
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) })
    })
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('BookingsWorkspace fetches /api/admin/settings on mount and passes defaultHorizon/horizonDays to BookingsTable', async () => {
    const fetchMock = stubFetch()
    const { default: BookingsWorkspace } = await import('@/components/admin/BookingsWorkspace')
    render(<BookingsWorkspace initialView="list" initialCalendarView="week" />)

    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => typeof url === 'string' && url.includes('/api/admin/settings'))).toBe(true)
    })
    // BookingsTable's list fetch reflects the persisted default (future) once hydrated
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => typeof url === 'string' && url.includes('horizon=future'))).toBe(true)
    })
  })

  it('the two KPI fetches never carry a horizon param', async () => {
    const fetchMock = stubFetch()
    const { default: BookingsWorkspace } = await import('@/components/admin/BookingsWorkspace')
    render(<BookingsWorkspace initialView="list" initialCalendarView="week" />)

    await waitFor(() => {
      const kpiCalls = fetchMock.mock.calls.filter(([url]) => typeof url === 'string' && (isKpiTodayUrl(url) || isKpiWeekUrl(url)))
      expect(kpiCalls.length).toBeGreaterThanOrEqual(2)
    })
    const kpiCalls = fetchMock.mock.calls.filter(([url]) => typeof url === 'string' && (isKpiTodayUrl(url) || isKpiWeekUrl(url)))
    kpiCalls.forEach(([url]) => {
      expect((url as string)).not.toContain('horizon=')
    })
  })

  // Phase 100 plan 17 (T7, D-13): robot runs never inflate the two cards, whatever the list filter says.
  it('both KPI fetches always carry test=hide, and the list filter does not touch them', async () => {
    const fetchMock = stubFetch()
    const { default: BookingsWorkspace } = await import('@/components/admin/BookingsWorkspace')
    render(<BookingsWorkspace initialView="list" initialCalendarView="week" />)

    const urls = () => fetchMock.mock.calls.map(([url]) => url as string)
    const kpi = () => urls().filter(u => isKpiTodayUrl(u) || isKpiWeekUrl(u))
    const lists = () => urls().filter(u => u.startsWith('/api/admin/bookings?page='))

    await waitFor(() => expect(kpi()).toHaveLength(2))
    await waitFor(() => expect(lists().length).toBeGreaterThan(0))
    for (const url of kpi()) expect(new URL(url, 'http://x').searchParams.get('test')).toBe('hide')
    expect(new URL(lists()[0], 'http://x').searchParams.has('test')).toBe(false)

    fireEvent.click(await screen.findByRole('button', { name: 'Only test' }))
    await waitFor(() => expect(lists().at(-1)).toContain('test=only'))

    expect(kpi()).toHaveLength(2)
    for (const url of kpi()) expect(new URL(url, 'http://x').searchParams.get('test')).toBe('hide')
  })

  it('CR-01 regression: a persisted horizon that differs from the hardcoded "future" fallback is honored on initial load, not silently dropped', async () => {
    // Distinct from stubFetch() above — settings resolves with 'all', which
    // is NOT the same value as BookingsTable's hardcoded 'future' prop
    // default. Prior to the CR-01 fix, BookingsTable mounted synchronously
    // (seeding its ephemeral horizon state from the hardcoded 'future'
    // fallback via useState) before this async settings fetch could ever
    // resolve, so its list fetch would carry horizon=future regardless of
    // what settings actually returned.
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (typeof url !== 'string') {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) })
      }
      if (url.includes('/api/admin/settings')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            notification_flags: {},
            dispatch_default_horizon: 'all',
            dispatch_horizon_days: 7,
          }),
        })
      }
      if (isKpiTodayUrl(url)) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ total: 0, bookings: [], page: 0, limit: 100 }) })
      }
      if (isKpiWeekUrl(url)) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ total: 0, bookings: [], page: 0, limit: 100 }) })
      }
      if (url.includes('/api/admin/bookings')) {
        // BookingsTable's own list fetch (limit=20)
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ bookings: [], total: 0, page: 0, limit: 20 }) })
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) })
    })
    vi.stubGlobal('fetch', fetchMock)

    const { default: BookingsWorkspace } = await import('@/components/admin/BookingsWorkspace')
    render(<BookingsWorkspace initialView="list" initialCalendarView="week" />)

    await waitFor(() => {
      const listCalls = fetchMock.mock.calls.filter(
        ([url]) => typeof url === 'string' && url.includes('/api/admin/bookings') && !isKpiTodayUrl(url) && !isKpiWeekUrl(url),
      )
      expect(listCalls.length).toBeGreaterThan(0)
    })

    const listCalls = fetchMock.mock.calls.filter(
      ([url]) => typeof url === 'string' && url.includes('/api/admin/bookings') && !isKpiTodayUrl(url) && !isKpiWeekUrl(url),
    )
    // Every list fetch must carry the persisted 'all' horizon — never the
    // hardcoded 'future' fallback that CR-01 exposed.
    listCalls.forEach(([url]) => {
      expect(url as string).toContain('horizon=all')
    })
    expect(listCalls.some(([url]) => (url as string).includes('horizon=future'))).toBe(false)
  })

  it('toggling the segmented control issues exactly one additional list fetch and ZERO additional KPI fetches; todayCount/weekRevenue stay unchanged', async () => {
    const fetchMock = stubFetch()
    const { default: BookingsWorkspace } = await import('@/components/admin/BookingsWorkspace')
    render(<BookingsWorkspace initialView="list" initialCalendarView="week" />)

    // Wait for both KPI values to render
    await waitFor(() => {
      expect(screen.getByText('5')).toBeDefined()
    })
    await waitFor(() => {
      expect(screen.getByText(/^3\s000 CZK$/)).toBeDefined()
    })

    const kpiCallCountBefore = fetchMock.mock.calls.filter(
      ([url]) => typeof url === 'string' && (isKpiTodayUrl(url) || isKpiWeekUrl(url))
    ).length
    expect(kpiCallCountBefore).toBe(2)

    const listCallCountBefore = fetchMock.mock.calls.filter(
      ([url]) => typeof url === 'string' && url.includes('/api/admin/bookings') && !isKpiTodayUrl(url) && !isKpiWeekUrl(url)
    ).length

    // Toggle Future -> Past in BookingsTable
    const pastSegment = await screen.findByRole('button', { name: 'Past' })
    fireEvent.click(pastSegment)

    await waitFor(() => {
      const listCallCountAfter = fetchMock.mock.calls.filter(
        ([url]) => typeof url === 'string' && url.includes('/api/admin/bookings') && !isKpiTodayUrl(url) && !isKpiWeekUrl(url)
      ).length
      expect(listCallCountAfter).toBe(listCallCountBefore + 1)
    })

    // KPI call count must stay exactly 2 (no additional KPI fetch fired by the toggle)
    const kpiCallCountAfter = fetchMock.mock.calls.filter(
      ([url]) => typeof url === 'string' && (isKpiTodayUrl(url) || isKpiWeekUrl(url))
    ).length
    expect(kpiCallCountAfter).toBe(2)

    // Rendered KPI values are unchanged
    expect(screen.getByText('5')).toBeDefined()
    expect(screen.getByText(/^3\s000 CZK$/)).toBeDefined()
  })

  // A page left open kept the numbers of the moment it was opened: a booking created later was missing from the week.
  it('reads both cards again when the page comes back on screen', async () => {
    const fetchMock = stubFetch()
    const { default: BookingsWorkspace } = await import('@/components/admin/BookingsWorkspace')
    render(<BookingsWorkspace initialView="list" initialCalendarView="week" />)

    const kpi = () => fetchMock.mock.calls.map(([url]) => url as string).filter(u => isKpiTodayUrl(u) || isKpiWeekUrl(u))
    await waitFor(() => expect(kpi()).toHaveLength(2))

    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => expect(kpi()).toHaveLength(4))
    for (const url of kpi()) expect(new URL(url, 'http://x').searchParams.get('test')).toBe('hide')
  })

  it('asks for the Prague week from Monday to Sunday', async () => {
    const fetchMock = stubFetch()
    const { default: BookingsWorkspace } = await import('@/components/admin/BookingsWorkspace')
    render(<BookingsWorkspace initialView="list" initialCalendarView="week" />)

    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => typeof url === 'string' && isKpiWeekUrl(url))).toBe(true))
    const week = kpiRange(fetchMock.mock.calls.map(([url]) => url as string).find(isKpiWeekUrl)!)!
    const day = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay()
    expect(day(week.start!)).toBe(1)
    expect(day(week.end!)).toBe(0)
    expect((Date.parse(week.end!) - Date.parse(week.start!)) / 86_400_000).toBe(6)
  })
})
