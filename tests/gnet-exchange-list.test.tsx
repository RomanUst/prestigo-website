import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import type { ExchangeRow } from '@/lib/gnet-exchange-log'
import { GnetExchangeList, GnetExchangeEntry } from '@/components/admin/gnet/GnetExchangeList'
import { formatExchangeTime, formatExchangeDate } from '@/components/admin/gnet/pushTime'

// Phase 100-23: the exchange list (S11). Bodies, messages and transaction ids are stored partner text: everything here
// proves they reach the admin page as text only. Every request is stubbed.

const ERASED = 'Removed by a data erasure request.'
const FOOTER = 'Statuses that are waiting or were never sent are not listed here. See GNet status delivery above.'

function row(over: Partial<ExchangeRow> & { id: string }): ExchangeRow {
  return {
    at: '2026-12-22T13:30:05.000000+00:00',
    direction: 'in',
    kind: 'new',
    transactionId: 'TX-1',
    httpStatus: 200,
    success: true,
    message: null,
    erased: false,
    ...over,
  }
}

function list(rows: ExchangeRow[] | null, logStartsOn: string | null = '2026-12-01', bookingCreatedAt?: string) {
  return render(
    <GnetExchangeList rows={rows} logStartsOn={logStartsOn} idSuffix="b1" bookingCreatedAt={bookingCreatedAt} />,
  )
}

const entry = (id: string) => screen.getByTestId(`gnet-exchange-${id}`)

const fetchMock = vi.fn()

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('formatExchangeTime (S11: Prague time with seconds)', () => {
  const zone = process.env.TZ

  afterEach(() => {
    process.env.TZ = zone
    vi.resetModules()
  })

  it('gives the Prague wall clock with year and seconds and no zone name, in winter and in summer', () => {
    expect(formatExchangeTime('2026-12-22T13:30:05.123456+00:00')).toBe('22 Dec 2026, 14:30:05')
    expect(formatExchangeTime('2026-07-01T22:00:09Z')).toBe('02 Jul 2026, 00:00:09')
    expect(formatExchangeDate('2026-12-01')).toBe('01 Dec 2026')
  })

  it('gives the same text for a browser set to another zone', async () => {
    process.env.TZ = 'Pacific/Auckland'
    vi.resetModules()
    const fresh = await import('@/components/admin/gnet/pushTime')
    expect(fresh.formatExchangeTime('2026-12-22T13:30:05Z')).toBe('22 Dec 2026, 14:30:05')
    expect(fresh.formatExchangeDate('2026-12-31T23:30:00Z')).toBe('01 Jan 2027')
  })

  it('gives the input back when it is not a date', () => {
    expect(formatExchangeTime('not a time')).toBe('not a time')
    expect(formatExchangeDate('not a date')).toBe('not a date')
  })
})

describe('GnetExchangeList: one list, oldest first (T22)', () => {
  it('orders by time, then id, whatever order the server sent', () => {
    list([
      row({ id: 'c', at: '2026-12-22T10:00:02+00:00' }),
      row({ id: 'b', at: '2026-12-22T10:00:01+00:00' }),
      row({ id: 'z', at: '2026-12-22T10:00:00.000002+00:00' }),
      row({ id: 'a', at: '2026-12-22T10:00:01+00:00' }),
      row({ id: 'y', at: '2026-12-22T10:00:00.000001+00:00' }),
    ])
    const ol = screen.getByTestId('gnet-exchange-list-b1')
    expect(ol.tagName).toBe('OL')
    const ids = Array.from(ol.children).map((li) => li.getAttribute('data-testid'))
    expect(ids).toEqual(['y', 'z', 'a', 'b', 'c'].map((id) => `gnet-exchange-${id}`))
  })

  it('shows the caption, the count and the footer, and asks for nothing on mount', () => {
    list([row({ id: 'r1' }), row({ id: 'r2' })])
    expect(screen.getByText('Times are Prague time.')).toBeTruthy()
    expect(screen.getByText('2 exchanges, oldest first.')).toBeTruthy()
    expect(screen.getByText(FOOTER)).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('counts one exchange in the singular', () => {
    list([row({ id: 'r1' })])
    expect(screen.getByText('1 exchange.')).toBeTruthy()
  })
})

describe('GnetExchangeEntry: the two lines of an exchange', () => {
  it('shows the time and the kind once, then Received and We answered with the status and the result', () => {
    list([row({ id: 'r1', success: false, httpStatus: 422, message: 'Pickup time is in the past' })])
    const li = entry('r1')
    expect(li.tagName).toBe('LI')
    const time = li.querySelector('time')
    expect(time?.getAttribute('datetime')).toBe('2026-12-22T13:30:05.000000+00:00')
    expect(li.querySelectorAll('time')).toHaveLength(1)
    expect(time?.textContent).toBe('22 Dec 2026, 14:30:05')
    expect(within(li).getAllByText('New reservation')).toHaveLength(1)
    expect(within(li).getByText('Received')).toBeTruthy()
    expect(within(li).getByText('We answered')).toBeTruthy()
    expect(within(li).getByText('HTTP 422')).toBeTruthy()
    expect(within(li).getByText('Refused')).toBeTruthy()
    expect(within(li).getByText('Pickup time is in the past')).toBeTruthy()
    expect(within(li).queryByText('We sent')).toBeNull()
  })

  it('shows We sent and GNet answered for an outbound row, and No answer without an HTTP status', () => {
    list([
      row({ id: 'r1', direction: 'out', kind: 'status_push', httpStatus: null, success: false, message: 'CON No answer' }),
      row({ id: 'r2', direction: 'out', kind: 'status_update', httpStatus: 500, success: false, at: '2026-12-22T14:00:00Z' }),
    ])
    const li = entry('r1')
    expect(within(li).getByText('We sent')).toBeTruthy()
    expect(within(li).getByText('GNet answered')).toBeTruthy()
    expect(within(li).getByText('Status')).toBeTruthy()
    expect(within(li).getByText('No HTTP answer')).toBeTruthy()
    expect(within(li).getByText('No answer')).toBeTruthy()
    expect(within(li).getByText('CON No answer')).toBeTruthy()
    expect(within(entry('r2')).getByText('Failed')).toBeTruthy()
    expect(within(entry('r2')).getByText('Details update')).toBeTruthy()
  })

  it('shows a kind without a label as stored, with "_" read as a space', () => {
    list([row({ id: 'r1', kind: 'new_kind_of_thing' })])
    expect(within(entry('r1')).getByText('new kind of thing')).toBeTruthy()
  })

  it('keeps time, kind, status and result of an erased row and shows the erasure sentence twice (T24)', () => {
    list([row({ id: 'r1', erased: true, message: 'left over' })])
    const li = entry('r1')
    expect(within(li).getByText('22 Dec 2026, 14:30:05')).toBeTruthy()
    expect(within(li).getByText('New reservation')).toBeTruthy()
    expect(within(li).getByText('HTTP 200')).toBeTruthy()
    expect(within(li).getByText('OK')).toBeTruthy()
    expect(within(li).getAllByText(ERASED)).toHaveLength(2)
    expect(within(li).queryByText('left over')).toBeNull()
    expect(within(li).queryByRole('button')).toBeNull()
  })

  it('shows a message and a kind that contain markup as text and creates no element', () => {
    const { container } = list([
      row({ id: 'r1', message: '<img src=x onerror=alert(1)>', kind: '<script>alert(2)</script>' }),
    ])
    expect(within(entry('r1')).getByText('<img src=x onerror=alert(1)>')).toBeTruthy()
    expect(within(entry('r1')).getByText('<script>alert(2)</script>')).toBeTruthy()
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('a')).toBeNull()
  })

  it('is exported for the log tab on its own', () => {
    render(
      <ol>
        <GnetExchangeEntry row={row({ id: 'solo' })} />
      </ol>,
    )
    expect(entry('solo').tagName).toBe('LI')
  })
})

describe('GnetExchangeList: empty and failure states', () => {
  it('says the log starts after this booking when the booking is older than the log', () => {
    list([], '2026-12-01', '2026-11-20T09:00:00+00:00')
    expect(
      screen.getByText('No exchange recorded. The log starts on 01 Dec 2026; this booking is older.'),
    ).toBeTruthy()
    expect(screen.getByText(FOOTER)).toBeTruthy()
    expect(screen.queryByTestId('gnet-exchange-list-b1')).toBeNull()
  })

  it('names the start day when the booking time is not given', () => {
    list([], '2026-12-01')
    expect(
      screen.getByText('No exchange recorded. The log starts on 01 Dec 2026; this booking is older.'),
    ).toBeTruthy()
  })

  it('does not call a booking older when it was made on or after the first day of the log', () => {
    list([], '2026-12-01', '2026-12-01T09:00:00+00:00')
    expect(screen.getByText('No exchange recorded for this booking.')).toBeTruthy()
    expect(
      screen.getByText('Recording is best effort. What was delivered is in GNet status delivery above.'),
    ).toBeTruthy()
    expect(screen.queryByText(/this booking is older/)).toBeNull()
  })

  it('says nothing is recorded yet when the log has no row', () => {
    list([], null)
    expect(
      screen.getByText(
        'No exchange has been recorded yet. The log starts with the first request after this release.',
      ),
    ).toBeTruthy()
    expect(screen.getByText(FOOTER)).toBeTruthy()
  })

  it('says the log could not be read when the rows are null', () => {
    list(null)
    expect(screen.getByText('Could not read the exchange log.')).toBeTruthy()
    expect(screen.queryByText(/No exchange/)).toBeNull()
    expect(screen.getByText(FOOTER)).toBeTruthy()
  })
})
