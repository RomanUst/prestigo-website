import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react'
import type { ExchangeLogRow } from '@/lib/gnet-exchange-log'

// Phase 100-24 (D-30, A-04, S12): the Exchange log tab of the admin "GNet" section. Read-only. Transaction ids,
// messages and bodies are stored partner text: they reach the page as text only. Every request is stubbed.

const nav = vi.hoisted(() => ({ pathname: '/admin/gnet/exchange-log' }))

vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
}))

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode
    href: string
    [k: string]: unknown
  }) => (
    <a href={href} {...(props as React.AnchorHTMLAttributes<HTMLAnchorElement>)}>
      {children}
    </a>
  ),
}))

import GnetTabs from '@/components/admin/gnet/GnetTabs'
import GnetExchangeLogPanel from '@/components/admin/gnet/GnetExchangeLogPanel'
import GnetExchangeLogPage from '@/app/(internal)/admin/(dashboard)/gnet/exchange-log/page'
import { formatExchangeTime } from '@/components/admin/gnet/pushTime'

const API = '/api/admin/gnet/exchange-log'
const HELPER =
  'Every request GNet sent us and every status we sent to GNet, newest first. A request that did not become a booking is kept without passenger details.'
const LOAD_ERROR = 'Could not load the exchange log. Refresh to retry.'

function row(over: Partial<ExchangeLogRow> & { id: string }): ExchangeLogRow {
  return {
    at: '2026-12-22T13:30:05.000000+00:00',
    direction: 'in',
    kind: 'new',
    transactionId: 'TX-1',
    httpStatus: 200,
    success: true,
    message: null,
    erased: false,
    bookingReference: null,
    ...over,
  }
}

function response(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response
}

const page = (rows: ExchangeLogRow[], nextCursor: string | null = null) => response({ rows, nextCursor })

const fetchMock = vi.fn()

beforeEach(() => {
  nav.pathname = '/admin/gnet/exchange-log'
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const urls = () => fetchMock.mock.calls.map((call) => String(call[0]))
const tableRow = (id: string) => screen.getByTestId(`gnet-log-row-${id}`)
const loaded = () => waitFor(() => expect(screen.queryByText('Loading...')).toBeNull())

async function renderLog(rows: ExchangeLogRow[], nextCursor: string | null = null) {
  fetchMock.mockResolvedValueOnce(page(rows, nextCursor))
  const view = render(<GnetExchangeLogPanel />)
  await loaded()
  return view
}

describe('GnetTabs: the third tab (S12)', () => {
  it('has three route links, Exchange log marked as the current page on its path', () => {
    render(<GnetTabs />)
    const links = within(screen.getByRole('navigation', { name: 'GNet sections' })).getAllByRole('link')
    expect(links.map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
      ['Partners', '/admin/gnet/partners'],
      ['Vehicle types', '/admin/gnet/vehicle-types'],
      ['Exchange log', '/admin/gnet/exchange-log'],
    ])
    expect(links.map((l) => l.getAttribute('aria-current'))).toEqual([null, null, 'page'])
  })
})

describe('the Exchange log page', () => {
  it('renders the panel, which asks for the first page with no cursor and no filter', async () => {
    fetchMock.mockResolvedValueOnce(page([]))
    render(<GnetExchangeLogPage />)
    await loaded()
    expect(screen.getByText(HELPER)).toBeInTheDocument()
    expect(screen.getByText('Times are Prague time.')).toBeInTheDocument()
    expect(urls()).toEqual([API])
  })
})

describe('GnetExchangeLogPanel: the table', () => {
  it('has the six columns as column headers', async () => {
    await renderLog([row({ id: 'r1' })])
    const heads = screen.getAllByRole('columnheader')
    expect(heads.map((h) => h.textContent)).toEqual([
      'Time',
      'Exchange',
      'Transaction ID',
      'Booking',
      'Answer',
      'Details',
    ])
    for (const head of heads) expect(head.getAttribute('scope')).toBe('col')
  })

  it('shows the time, the direction and kind in words, the transaction id and the answer', async () => {
    const message = 'Vehicle type is not available'
    await renderLog([
      row({ id: 'r1', httpStatus: 422, success: false, message, transactionId: 'TX-9' }),
      row({ id: 'r2', direction: 'out', kind: 'status_update', httpStatus: null, success: false }),
    ])
    const first = within(tableRow('r1'))
    const time = first.getByText(formatExchangeTime('2026-12-22T13:30:05.000000+00:00'))
    expect(time.tagName).toBe('TIME')
    expect(time.getAttribute('datetime')).toBe('2026-12-22T13:30:05.000000+00:00')
    expect(first.getByText('From GNet · New reservation')).toBeInTheDocument()
    expect(first.getByTitle('TX-9')).toHaveTextContent('TX-9')
    expect(first.getByText('HTTP 422')).toBeInTheDocument()
    expect(first.getByText('Refused')).toBeInTheDocument()
    expect(first.getByTitle(message)).toHaveTextContent(message)

    const second = within(tableRow('r2'))
    expect(second.getByText('To GNet · Details update')).toBeInTheDocument()
    expect(second.getByText('No HTTP answer')).toBeInTheDocument()
    expect(second.getByText('No answer')).toBeInTheDocument()
  })

  it('keeps the order the server sent (newest first)', async () => {
    await renderLog([
      row({ id: 'new', at: '2026-12-22T11:00:00+00:00' }),
      row({ id: 'old', at: '2026-12-21T11:00:00+00:00' }),
    ])
    expect(screen.getAllByTestId(/^gnet-log-row-/).map((tr) => tr.getAttribute('data-testid'))).toEqual([
      'gnet-log-row-new',
      'gnet-log-row-old',
    ])
  })

  it('links a row with a booking to the bookings list and shows No booking without a link otherwise (T26)', async () => {
    await renderLog([
      row({ id: 'linked', bookingReference: 'PRG-20261222-AB12CD' }),
      row({ id: 'odd', bookingReference: 'A B&c=1' }),
      row({ id: 'none', bookingReference: null, transactionId: null }),
    ])
    const link = within(tableRow('linked')).getByRole('link')
    expect(link.getAttribute('href')).toBe('/admin/bookings?search=PRG-20261222-AB12CD')
    expect(link).toHaveTextContent('PRG-20261222-AB12CD')
    expect(link.getAttribute('aria-label')).toBe('Open booking PRG-20261222-AB12CD in the bookings list')
    expect(within(tableRow('odd')).getByRole('link').getAttribute('href')).toBe('/admin/bookings?search=A%20B%26c%3D1')

    const none = within(tableRow('none'))
    expect(none.getByText('No booking')).toBeInTheDocument()
    expect(none.getByText('-')).toBeInTheDocument()
    expect(none.queryByRole('link')).toBeNull()
  })

  it('shows markup in a transaction id or a message as text and creates no element', async () => {
    const tx = '<img src=x onerror=alert(1)>'
    const message = '<script>alert(2)</script> <a href="https://evil.example">open</a>'
    const { container } = await renderLog([row({ id: 'r1', transactionId: tx, message })])
    expect(within(tableRow('r1')).getByText(tx)).toBeInTheDocument()
    expect(within(tableRow('r1')).getByText(message)).toBeInTheDocument()
    expect(container.querySelector('img, script, a')).toBeNull()
  })

  it('uses no raw-HTML prop and sends no write request', () => {
    const source = readFileSync(join(process.cwd(), 'components/admin/gnet/GnetExchangeLogPanel.tsx'), 'utf8')
    expect(source).not.toContain('dangerouslySetInnerHTML')
    expect(source).not.toMatch(/method\s*:/)
  })
})

describe('GnetExchangeLogPanel: states', () => {
  it('shows Loading... until the first page is in', async () => {
    let finish: (res: Response) => void = () => {}
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (finish = resolve)))
    render(<GnetExchangeLogPanel />)
    expect(screen.getByText('Loading...')).toBeInTheDocument()
    finish(page([row({ id: 'r1' })]))
    await loaded()
    expect(tableRow('r1')).toBeInTheDocument()
  })

  it('shows the load error with a retry that asks again', async () => {
    fetchMock.mockResolvedValueOnce(response({ error: 'DB read failed' }, 500))
    render(<GnetExchangeLogPanel />)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(LOAD_ERROR)
    expect(screen.queryByText('No exchanges recorded yet')).toBeNull()

    fetchMock.mockResolvedValueOnce(page([row({ id: 'r1' })]))
    fireEvent.click(within(alert).getByRole('button', { name: 'Refresh log' }))
    await loaded()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(tableRow('r1')).toBeInTheDocument()
    expect(urls()).toEqual([API, API])
  })

  it('treats a lost connection and an answer without rows as a load error', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    const { unmount } = render(<GnetExchangeLogPanel />)
    expect(await screen.findByRole('alert')).toHaveTextContent(LOAD_ERROR)
    unmount()

    fetchMock.mockResolvedValueOnce(response({}))
    render(<GnetExchangeLogPanel />)
    expect(await screen.findByRole('alert')).toHaveTextContent(LOAD_ERROR)
  })

  it('says that nothing is recorded yet on an empty log', async () => {
    await renderLog([])
    expect(screen.getByText('No exchanges recorded yet')).toBeInTheDocument()
    expect(
      screen.getByText('Every request from GNet and every status we send appears here from now on.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show 50 older' })).toBeNull()
    expect(screen.queryByText('End of the log.')).toBeNull()
  })
})
