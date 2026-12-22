import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within, fireEvent, act } from '@testing-library/react'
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
  'Every request GNet sent us and every status we sent to GNet, newest first. A request that did not become a booking is kept without passenger details, addresses and notes.'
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

  it.each([
    ['null', null],
    ['a row with kind null', { ...row({ id: 'bad' }), kind: null }],
  ])('reads a page that holds %s as a load error, with no table row (UWR-03)', async (_name, bad) => {
    fetchMock.mockResolvedValueOnce(response({ rows: [row({ id: 'r1' }), bad], nextCursor: null }))
    render(<GnetExchangeLogPanel />)
    expect(await screen.findByRole('alert')).toHaveTextContent(LOAD_ERROR)
    expect(screen.queryAllByTestId(/^gnet-log-row-/)).toHaveLength(0)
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

// ---------------------------------------------------------------------------------------------
// Task 2: search, the unlinked filter, paging and the row detail
// ---------------------------------------------------------------------------------------------

const searchField = () => screen.getByRole('textbox', { name: 'Transaction ID' }) as HTMLInputElement
const unlinkedBox = () => screen.getByRole('checkbox', { name: 'Only requests without a booking' }) as HTMLInputElement
const button = (name: string) => screen.getByRole('button', { name })
const press = (name: string) => fireEvent.click(button(name))
const rowIds = () =>
  screen.queryAllByTestId(/^gnet-log-row-/).map((tr) => tr.getAttribute('data-testid')!.replace('gnet-log-row-', ''))

function type(value: string) {
  fireEvent.change(searchField(), { target: { value } })
}

/** A full page of 50 rows, newest first, each as light as a row can be: no transaction id, booking or message. */
const fullPage = (prefix: string) =>
  Array.from({ length: 50 }, (_, i) => row({ id: `${prefix}${i}`, transactionId: null }))

/**
 * For the cases that render a full page. The default of 5 seconds was passed when the whole suite ran in parallel.
 * In them a button is found by its text: a role query over 50 rows and more is the slow part.
 */
const FULL_PAGE_TIMEOUT = 15_000
const pressText = (text: string) => fireEvent.click(screen.getByText(text))

/** A request that stays open until the returned function is called. */
function holdNext() {
  let finish: (res: Response) => void = () => {}
  fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (finish = resolve)))
  return async (res: Response) => {
    await act(async () => finish(res))
  }
}

describe('GnetExchangeLogPanel: search by transaction id (T27)', () => {
  it('has a named, limited field with its helper, and no Clear search before a search', async () => {
    await renderLog([row({ id: 'r1' })])
    const field = searchField()
    expect(field.getAttribute('placeholder')).toBe('Paste a transaction ID')
    expect(field.maxLength).toBe(200)
    expect(document.getElementById(field.getAttribute('aria-describedby')!)).toHaveTextContent('Exact match only.')
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull()
  })

  it('sends nothing while typing and the trimmed value once on submit', async () => {
    await renderLog([row({ id: 'r1' })])
    type('  TX')
    type('  TX-42 & co  ')
    expect(urls()).toEqual([API])

    fetchMock.mockResolvedValueOnce(page([row({ id: 'found' })]))
    fireEvent.submit(searchField().closest('form')!)
    await loaded()
    expect(urls()).toEqual([API, `${API}?tx=TX-42+%26+co`])
    expect(searchField().value).toBe('TX-42 & co')
    expect(rowIds()).toEqual(['found'])
    expect(button('Search').getAttribute('type')).toBe('submit')
  })

  it('shows Clear search while a search is active, reloads without it and puts the focus in the field', async () => {
    await renderLog([row({ id: 'r1' })])
    type('TX-42')
    fetchMock.mockResolvedValueOnce(page([]))
    press('Search')
    await loaded()
    expect(screen.getByText('No exchange with this transaction ID')).toBeInTheDocument()
    expect(screen.getByText('The match is exact. Check the ID or clear the search.')).toBeInTheDocument()

    fetchMock.mockResolvedValueOnce(page([row({ id: 'r1' })]))
    press('Clear search')
    await loaded()
    expect(urls()[2]).toBe(API)
    expect(searchField().value).toBe('')
    expect(document.activeElement).toBe(searchField())
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull()
    expect(rowIds()).toEqual(['r1'])
  })

  it('sends nothing for an empty search when none is active, and reloads without it when one is', async () => {
    await renderLog([row({ id: 'r1' })])
    type('   ')
    press('Search')
    expect(urls()).toEqual([API])

    type('TX-1')
    fetchMock.mockResolvedValueOnce(page([]))
    press('Search')
    await loaded()
    type('')
    fetchMock.mockResolvedValueOnce(page([]))
    press('Search')
    await loaded()
    expect(urls()).toEqual([API, `${API}?tx=TX-1`, API])
  })
})

describe('GnetExchangeLogPanel: the empty state of each filter combination (UWR-06)', () => {
  const NO_EXCHANGE = 'No exchange with this transaction ID'

  it.each([
    {
      name: 'no filter',
      search: false,
      unlinked: false,
      heading: 'No exchanges recorded yet',
      body: 'Every request from GNet and every status we send appears here from now on.',
    },
    {
      name: 'the checkbox alone',
      search: false,
      unlinked: true,
      heading: 'No requests without a booking',
      body: 'Refused reservations, quotes and invalid requests appear here.',
    },
    {
      name: 'a search alone',
      search: true,
      unlinked: false,
      heading: NO_EXCHANGE,
      body: 'The match is exact. Check the ID or clear the search.',
    },
    {
      name: 'a search and the checkbox',
      search: true,
      unlinked: true,
      heading: 'No request without a booking has this transaction ID',
      body: 'The match is exact. Untick "Only requests without a booking" to see an exchange that became a booking.',
    },
  ])('$name says what the empty table means', async ({ search, unlinked, heading, body }) => {
    await renderLog([])
    if (unlinked) {
      fetchMock.mockResolvedValueOnce(page([]))
      fireEvent.click(unlinkedBox())
      await loaded()
    }
    if (search) {
      type('TX-42')
      fetchMock.mockResolvedValueOnce(page([]))
      press('Search')
      await loaded()
    }
    expect(screen.getByText(heading)).toBeInTheDocument()
    expect(screen.getByText(body)).toBeInTheDocument()
    // With both filters on the exchange may exist: the checkbox hides it, so the tab must not deny it.
    expect(screen.queryAllByText(NO_EXCHANGE)).toHaveLength(heading === NO_EXCHANGE ? 1 : 0)
  })
})

describe('GnetExchangeLogPanel: only requests without a booking, and Refresh log', () => {
  // Its own time-out: a full page of 50 rows.
  it('adds unlinked=1, reloads from the newest row and removes it again', async () => {
    await renderLog(fullPage('a'), 'CURSOR-1')
    fetchMock.mockResolvedValueOnce(page([]))
    fireEvent.click(unlinkedBox())
    await loaded()
    expect(unlinkedBox().checked).toBe(true)
    expect(urls()[1]).toBe(`${API}?unlinked=1`)
    expect(screen.getByText('No requests without a booking')).toBeInTheDocument()
    expect(screen.getByText('Refused reservations, quotes and invalid requests appear here.')).toBeInTheDocument()

    fetchMock.mockResolvedValueOnce(page([row({ id: 'r1' })]))
    fireEvent.click(unlinkedBox())
    await loaded()
    expect(urls()[2]).toBe(API)
  }, FULL_PAGE_TIMEOUT)

  it('reloads the first page with the current filters', async () => {
    await renderLog([row({ id: 'r1' })])
    type('TX-1')
    fetchMock.mockResolvedValueOnce(page([row({ id: 'r1' })], 'CURSOR-1'))
    press('Search')
    await loaded()
    fetchMock.mockResolvedValueOnce(page([]))
    fireEvent.click(unlinkedBox())
    await loaded()
    fetchMock.mockResolvedValueOnce(page([row({ id: 'r2' })]))
    press('Refresh log')
    await loaded()
    expect(urls().slice(2)).toEqual([`${API}?tx=TX-1&unlinked=1`, `${API}?tx=TX-1&unlinked=1`])
    expect(rowIds()).toEqual(['r2'])
  })

  it('keeps the rows when a refresh fails, and drops them when the failed load had another filter', async () => {
    await renderLog([row({ id: 'r1' })])
    fetchMock.mockResolvedValueOnce(response({}, 500))
    press('Refresh log')
    expect(await screen.findByRole('alert')).toHaveTextContent(LOAD_ERROR)
    expect(rowIds()).toEqual(['r1'])

    fetchMock.mockResolvedValueOnce(response({}, 500))
    fireEvent.click(unlinkedBox())
    await loaded()
    expect(screen.getByRole('alert')).toHaveTextContent(LOAD_ERROR)
    expect(rowIds()).toEqual([])
  })

  it('drops the answer of a load that a newer filter replaced', async () => {
    const finishFirst = holdNext()
    render(<GnetExchangeLogPanel />)
    fetchMock.mockResolvedValueOnce(page([row({ id: 'unlinked' })]))
    fireEvent.click(unlinkedBox())
    await loaded()
    await finishFirst(page([row({ id: 'stale' })]))
    expect(rowIds()).toEqual(['unlinked'])
  })
})

describe('GnetExchangeLogPanel: Show 50 older', () => {
  // Its own time-out: 50 rows and more, rendered several times; slow when the whole suite runs in parallel.
  it('sends the cursor with the filters, appends without a duplicate and ends with End of the log.', async () => {
    await renderLog(fullPage('a'))
    fetchMock.mockResolvedValueOnce(page(fullPage('a'), 'CUR/1='))
    fireEvent.click(unlinkedBox())
    await loaded()

    fetchMock.mockResolvedValueOnce(page([row({ id: 'a49' }), row({ id: 'older' })], 'CUR-2'))
    pressText('Show 50 older')
    await loaded()
    expect(urls()[2]).toBe(`${API}?unlinked=1&cursor=CUR%2F1%3D`)
    expect(rowIds()).toEqual([...fullPage('a').map((r) => r.id), 'older'])
    expect(screen.queryByText('End of the log.')).toBeNull()

    fetchMock.mockResolvedValueOnce(page([row({ id: 'oldest' })]))
    pressText('Show 50 older')
    await loaded()
    expect(urls()[3]).toBe(`${API}?unlinked=1&cursor=CUR-2`)
    expect(rowIds().slice(-2)).toEqual(['older', 'oldest'])
    expect(screen.queryByText('Show 50 older')).toBeNull()
    expect(screen.getByText('End of the log.')).toBeInTheDocument()
  }, FULL_PAGE_TIMEOUT)

  it('shows neither the button nor the end line for a first page shorter than a full page', async () => {
    await renderLog([row({ id: 'r1' })])
    expect(screen.queryByRole('button', { name: 'Show 50 older' })).toBeNull()
    expect(screen.queryByText('End of the log.')).toBeNull()
  })

  // Its own time-out: a full page of 50 rows.
  it('reads Loading... and is disabled while the older page runs; the rows stay', async () => {
    await renderLog(fullPage('a'), 'CUR-1')
    const finish = holdNext()
    pressText('Show 50 older')
    expect(screen.getByText('Loading...')).toBeDisabled()
    pressText('Loading...')
    expect(urls()).toHaveLength(2)
    expect(rowIds()).toHaveLength(50)
    await finish(page([row({ id: 'older' })]))
    expect(rowIds()).toHaveLength(51)
  }, FULL_PAGE_TIMEOUT)

  // Its own time-out: a full page of 50 rows.
  it('keeps the rows and the button when an older page fails, and tries again', async () => {
    await renderLog(fullPage('a'), 'CUR-1')
    fetchMock.mockResolvedValueOnce(response({ error: 'DB read failed' }, 500))
    pressText('Show 50 older')
    const failure = await screen.findByText('Could not load older exchanges. Try again.')
    expect(failure.getAttribute('role')).toBe('alert')
    expect(rowIds()).toHaveLength(50)

    fetchMock.mockResolvedValueOnce(page([row({ id: 'older' })]))
    pressText('Show 50 older')
    await loaded()
    expect(screen.queryByText('Could not load older exchanges. Try again.')).toBeNull()
    expect(rowIds()).toHaveLength(51)
    expect(urls()[2]).toBe(`${API}?cursor=CUR-1`)
  }, FULL_PAGE_TIMEOUT)

  it('keeps the rows on screen when an older page holds one bad element (UWR-03)', async () => {
    await renderLog([row({ id: 'r1' })], 'CUR-1')
    fetchMock.mockResolvedValueOnce(response({ rows: [row({ id: 'older' }), null], nextCursor: null }))
    press('Show 50 older')
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load older exchanges. Try again.')
    expect(rowIds()).toEqual(['r1'])
    expect(button('Show 50 older')).toBeInTheDocument()
  })

  // Its own time-out: a full page of 50 rows.
  it('drops an older page that arrives after the log was reloaded', async () => {
    await renderLog(fullPage('a'), 'CUR-1')
    const finish = holdNext()
    pressText('Show 50 older')
    fetchMock.mockResolvedValueOnce(page([row({ id: 'fresh' })]))
    pressText('Refresh log')
    await loaded()
    await finish(page([row({ id: 'late' })]))
    expect(rowIds()).toEqual(['fresh'])
  }, FULL_PAGE_TIMEOUT)
})

describe('GnetExchangeLogPanel: one request per press', () => {
  it('sends a search or a refresh once while it runs', async () => {
    await renderLog([row({ id: 'r1' })])
    type('TX-1')
    const finishSearch = holdNext()
    press('Search')
    press('Search')
    fireEvent.submit(searchField().closest('form')!)
    expect(urls()).toHaveLength(2)
    await finishSearch(page([row({ id: 'r1' })]))

    const finishRefresh = holdNext()
    press('Refresh log')
    press('Refresh log')
    expect(urls()).toHaveLength(3)
    await finishRefresh(page([row({ id: 'r1' })]))
  })
})

describe('GnetExchangeLogPanel: the row detail', () => {
  const bodies = () =>
    response({
      request: { state: 'json', value: { action: 'NEW', name: '[not stored]' } },
      answer: { state: 'json', value: { success: false } },
    })
  const toggle = (id: string) => within(tableRow(id)).getByRole('button', { name: /JSON: / })
  const detail = (id: string) => document.getElementById(`gnet-log-detail-${id}`)

  it('adds one row under the row with the exchange entry and both JSON boxes', async () => {
    await renderLog([row({ id: 'r1' }), row({ id: 'r2' })])
    const time = formatExchangeTime('2026-12-22T13:30:05.000000+00:00')
    const first = toggle('r1')
    expect(first).toHaveTextContent('Show JSON')
    expect(first.getAttribute('aria-label')).toBe(`Show JSON: New reservation, ${time}`)
    expect(first.getAttribute('aria-expanded')).toBe('false')
    expect(detail('r1')).toBeNull()

    fetchMock.mockResolvedValueOnce(bodies())
    fireEvent.click(first)
    expect(await screen.findByTestId('gnet-exchange-json-r1-request')).toHaveTextContent('[not stored]')
    expect(screen.getByTestId('gnet-exchange-json-r1-answer')).toHaveTextContent('"success": false')
    expect(first).toHaveTextContent('Hide JSON')
    expect(first.getAttribute('aria-label')).toBe(`Hide JSON: New reservation, ${time}`)
    expect(first.getAttribute('aria-expanded')).toBe('true')
    expect(first.getAttribute('aria-controls')).toBe('gnet-log-detail-r1')

    const added = detail('r1')!
    expect(tableRow('r1').nextElementSibling).toBe(added)
    expect(added.querySelector('td')!.colSpan).toBe(6)
    expect(within(added).getByTestId('gnet-exchange-r1')).toBeInTheDocument()
    expect(urls()[1]).toBe(`${API}/r1`)
    expect(detail('r2')).toBeNull()
  })

  it('asks for the bodies once per row, also after hiding and showing again', async () => {
    await renderLog([row({ id: 'r1' })])
    fetchMock.mockResolvedValueOnce(bodies())
    fireEvent.click(toggle('r1'))
    await screen.findByTestId('gnet-exchange-json-r1-request')

    fireEvent.click(toggle('r1'))
    expect(detail('r1')).not.toBeVisible()
    expect(toggle('r1').getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(toggle('r1'))
    expect(detail('r1')).toBeVisible()
    expect(urls()).toEqual([API, `${API}/r1`])
  })

  it('shows an erased exchange without asking for its bodies', async () => {
    await renderLog([row({ id: 'r1', erased: true })])
    fireEvent.click(toggle('r1'))
    expect(within(detail('r1')!).getAllByText('Removed by a data erasure request.')).toHaveLength(2)
    expect(urls()).toEqual([API])
  })

  it('closes the opened rows when the log is loaded again', async () => {
    await renderLog([row({ id: 'r1' })])
    fetchMock.mockResolvedValueOnce(bodies())
    fireEvent.click(toggle('r1'))
    await screen.findByTestId('gnet-exchange-json-r1-request')
    fetchMock.mockResolvedValueOnce(page([row({ id: 'r1' })]))
    press('Refresh log')
    await loaded()
    expect(detail('r1')).toBeNull()
    expect(toggle('r1').getAttribute('aria-expanded')).toBe('false')
  })

  // Its own time-out: 50 rows and an opened entry, rendered several times; slow when the whole suite runs in parallel.
  it('keeps an opened row when older rows are added', async () => {
    await renderLog(fullPage('a'), 'CUR-1')
    fetchMock.mockResolvedValueOnce(bodies())
    fireEvent.click(toggle('a0'))
    await screen.findByTestId('gnet-exchange-json-a0-request')
    fetchMock.mockResolvedValueOnce(page([row({ id: 'older' })]))
    pressText('Show 50 older')
    await screen.findByTestId('gnet-log-row-older')
    expect(screen.getByTestId('gnet-exchange-json-a0-request')).toBeVisible()
    expect(urls()).toHaveLength(3)
  }, FULL_PAGE_TIMEOUT)
})
