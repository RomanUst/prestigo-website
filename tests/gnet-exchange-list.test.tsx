import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, within, fireEvent, act } from '@testing-library/react'
import { isBodyView, isExchangeLogRow, isExchangeRow, type BodyView, type ExchangeRow } from '@/lib/gnet-exchange-log'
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

  it('compares the two days in September too, whose short name no date parser has to know', () => {
    list([], '2026-09-01', '2026-09-30T23:00:00+00:00')
    expect(screen.getByText('No exchange recorded for this booking.')).toBeTruthy()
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

// == JSON on demand ===================================================================================================

const TIME = '22 Dec 2026, 14:30:05'
const showName = (line: string) => `Show JSON: ${line}, New reservation, ${TIME}`
const hideName = (line: string) => `Hide JSON: ${line}, New reservation, ${TIME}`
const copyName = (line: string) => `Copy JSON: ${line}, New reservation, ${TIME}`

const json = (value: unknown): BodyView => ({ state: 'json', value })

function answerWith(request: BodyView, answer: BodyView) {
  return { ok: true, status: 200, json: async () => ({ request, answer }) }
}

const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })
}

const box = (side: 'request' | 'answer', id = 'r1') => screen.queryByTestId(`gnet-exchange-json-${id}-${side}`)

const writeText = vi.fn()

function stubClipboard() {
  writeText.mockReset()
  writeText.mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
}

describe('GnetExchangeEntry: JSON on demand', () => {
  beforeEach(() => {
    stubClipboard()
    fetchMock.mockResolvedValue(answerWith(json({ action: 'NEW', passengers: [1] }), json({ success: true })))
  })

  it('loads both bodies of the row with one request on the first press; later presses only open and close', async () => {
    list([row({ id: 'r1' })])
    const show = screen.getByRole('button', { name: showName('Received') })
    expect(show.getAttribute('aria-expanded')).toBe('false')
    const region = document.getElementById(show.getAttribute('aria-controls') as string)
    expect(region).toBeTruthy()
    expect(box('request')).toBeNull()
    expect(screen.queryByRole('button', { name: /Copy JSON/ })).toBeNull()

    await press(showName('Received'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/admin/gnet/exchange-log/r1')
    expect(screen.getByRole('button', { name: hideName('Received') }).getAttribute('aria-expanded')).toBe('true')
    expect(region?.contains(box('request'))).toBe(true)
    expect(box('answer')).toBeNull()

    await press(showName('We answered'))
    expect(box('answer')?.textContent).toBe(JSON.stringify({ success: true }, null, 2))
    await press(hideName('Received'))
    expect(box('request')).toBeNull()
    await press(showName('Received'))
    expect(box('request')).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('shows the body indented inside a scrolling pre that the keyboard reaches (T25)', async () => {
    list([row({ id: 'r1' })])
    await press(showName('Received'))
    const pre = box('request') as HTMLElement
    expect(pre.tagName).toBe('PRE')
    expect(pre.textContent).toBe(JSON.stringify({ action: 'NEW', passengers: [1] }, null, 2))
    expect(pre.style.maxHeight).toBe('320px')
    expect(pre.style.overflow).toBe('auto')
    expect(pre.style.whiteSpace).toBe('pre-wrap')
    expect(pre.getAttribute('tabindex')).toBe('0')
    expect(pre.getAttribute('aria-label')).toBe(`JSON: Received, New reservation, ${TIME}`)
  })

  it('creates no element from markup or script text in a body (T20)', async () => {
    const hostile = { note: '<img src=x onerror=alert(1)>', other: '<script>alert(2)</script>', link: 'https://x.test' }
    fetchMock.mockResolvedValue(answerWith(json(hostile), json('<script>alert(3)</script>')))
    const { container } = list([row({ id: 'r1' })])
    await press(showName('Received'))
    await press(showName('We answered'))
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('a')).toBeNull()
    expect(box('request')?.textContent).toContain('<img src=x onerror=alert(1)>')
    expect(box('request')?.textContent).toContain('<script>alert(2)</script>')
    expect(box('request')?.children).toHaveLength(0)
    expect(box('answer')?.children).toHaveLength(0)
  })

  it('shows a body stored as text as that text, not as a quoted JSON string', async () => {
    fetchMock.mockResolvedValue(answerWith(json({}), json('<html>\n"502"')))
    list([row({ id: 'r1' })])
    await press(showName('We answered'))
    expect(box('answer')?.textContent).toBe('<html>\n"502"')
  })

  it('copies exactly the text of the pre and says Copied for two seconds (T23)', async () => {
    vi.useFakeTimers()
    try {
      list([row({ id: 'r1' })])
      await press(showName('Received'))
      await press(copyName('Received'))
      expect(writeText).toHaveBeenCalledTimes(1)
      expect(writeText.mock.calls[0][0]).toBe(box('request')?.textContent)
      expect(screen.getByText('Copied')).toBeTruthy()
      expect(screen.queryByText('Copy JSON')).toBeNull()
      act(() => {
        vi.advanceTimersByTime(2000)
      })
      expect(screen.getByRole('button', { name: copyName('Received') }).textContent).toBe('Copy JSON')
      expect(screen.queryByRole('status')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('says Copy failed when the clipboard refuses, and keeps the JSON', async () => {
    writeText.mockRejectedValue(new Error('denied'))
    list([row({ id: 'r1' })])
    await press(showName('Received'))
    await press(copyName('Received'))
    expect(screen.getByText('Copy failed')).toBeTruthy()
    expect(box('request')).toBeTruthy()
  })

  it.each([
    ['none', { state: 'none' }, 'No body recorded.'],
    ['too_large', { state: 'too_large', bytes: 70001 }, 'Too large to store (70001 bytes). Not recorded.'],
    ['erased', { state: 'erased' }, ERASED],
  ] as [string, BodyView, string][])('shows a sentence and no copy button for the body state %s', async (_s, view, text) => {
    fetchMock.mockResolvedValue(answerWith(view, json({ success: true })))
    list([row({ id: 'r1' })])
    await press(showName('Received'))
    expect(screen.getByText(text)).toBeTruthy()
    expect(box('request')).toBeNull()
    expect(screen.queryByRole('button', { name: /Copy JSON/ })).toBeNull()
  })

  it('shows each legend line only when its marker is in the text', async () => {
    const redacted = '[redacted] is a value that looked like a credential. It was not stored.'
    const notStored =
      '[not stored] is a value we do not keep for a request without a booking or for an erased booking: passenger and contact details, addresses, notes and fields we do not know.'
    fetchMock.mockResolvedValue(answerWith(json({ token: '[redacted]' }), json({ name: '[not stored]' })))
    list([row({ id: 'r1' })])
    await press(showName('Received'))
    expect(screen.getByText(redacted)).toBeTruthy()
    expect(screen.queryByText(notStored)).toBeNull()
    await press(showName('We answered'))
    expect(screen.getByText(notStored)).toBeTruthy()
    expect(screen.getAllByText(redacted)).toHaveLength(1)
  })

  it('shows the error with a retry, keeps the entry, and asks again only on Try again', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ error: 'DB read failed' }) })
    list([row({ id: 'r1', message: 'kept' })])
    await press(showName('Received'))
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('Could not load this JSON.')
    expect(box('request')).toBeNull()
    expect(within(entry('r1')).getByText('HTTP 200')).toBeTruthy()
    expect(within(entry('r1')).getByText('kept')).toBeTruthy()
    await press('Try again')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(box('request')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('treats an answer of another shape as a load error', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ rows: [] }) })
    list([row({ id: 'r1' })])
    await press(showName('Received'))
    expect(screen.getByRole('alert').textContent).toContain('Could not load this JSON.')
  })

  it.each([
    ['json without a value', { state: 'json' }],
    ['too_large without a number of bytes', { state: 'too_large' }],
  ])('shows the load error for a body answer %s (UWR-03)', async (_name, view) => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ request: view, answer: json({ success: true }) }),
    })
    list([row({ id: 'r1' })])
    await press(showName('Received'))
    expect(screen.getByRole('alert').textContent).toContain('Could not load this JSON.')
    expect(box('request')).toBeNull()
    expect(screen.queryByText(/undefined/)).toBeNull()
  })

  it('names the JSON box as a group and adds no live region and no id (UIN-07, T17)', async () => {
    const ids = () => Array.from(document.querySelectorAll('[id]'), (el) => el.id).sort()
    list([row({ id: 'r1' })])
    const idsBefore = ids()
    const statusBefore = screen.queryAllByRole('status').length
    await press(showName('Received'))
    expect(screen.getByRole('group', { name: `JSON: Received, New reservation, ${TIME}` })).toBe(box('request'))
    expect(screen.queryAllByRole('status')).toHaveLength(statusBefore)
    expect(ids()).toEqual(idsBefore)
  })

  it('sends nothing for a second press while the request runs', async () => {
    let finish: (value: unknown) => void = () => {}
    fetchMock.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    list([row({ id: 'r1' })])
    await press(showName('Received'))
    expect(screen.getByText('Loading JSON...')).toBeTruthy()
    await press(showName('We answered'))
    await press(hideName('Received'))
    await press(showName('Received'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => {
      finish(answerWith(json({ a: 1 }), json({ b: 2 })))
    })
    expect(box('request')).toBeTruthy()
    expect(box('answer')).toBeTruthy()
    expect(screen.queryByText('Loading JSON...')).toBeNull()
  })

  it('opens both boxes at once with one request when asked to (the log tab)', async () => {
    await act(async () => {
      render(
        <ol>
          <GnetExchangeEntry row={row({ id: 'r1' })} defaultOpen />
        </ol>,
      )
    })
    expect(box('request')).toBeTruthy()
    expect(box('answer')).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('asks for nothing for an erased row, opened by default or not', async () => {
    await act(async () => {
      render(
        <ol>
          <GnetExchangeEntry row={row({ id: 'r1', erased: true })} defaultOpen />
        </ol>,
      )
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('the guards of an answer (UWR-03)', () => {
  const full = row({ id: 'g1' })

  it('takes a full row, also with the four values that may be null', () => {
    expect(isExchangeRow(full)).toBe(true)
    expect(isExchangeRow({ ...full, httpStatus: null, success: null, message: null, transactionId: null })).toBe(true)
    expect(isExchangeRow({ ...full, direction: 'out' })).toBe(true)
  })

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a text', 'row'],
    ['an array', [full]],
    ['a row without id', { ...full, id: undefined }],
    ['a row with a number as time', { ...full, at: 1 }],
    ['a row with kind null', { ...full, kind: null }],
    ['a row with another direction', { ...full, direction: 'sideways' }],
    ['a row with an object as message', { ...full, message: {} }],
    ['a row with an object as transaction id', { ...full, transactionId: {} }],
    ['a row with a text as HTTP status', { ...full, httpStatus: '200' }],
    ['a row with a text as success', { ...full, success: 'yes' }],
    ['a row without the erased mark', { ...full, erased: undefined }],
  ])('refuses %s', (_name, value) => {
    expect(isExchangeRow(value)).toBe(false)
    expect(isExchangeLogRow(value)).toBe(false)
  })

  it('takes a log row only with a booking reference that is a text or null', () => {
    expect(isExchangeLogRow({ ...full, bookingReference: null })).toBe(true)
    expect(isExchangeLogRow({ ...full, bookingReference: 'PRG-1' })).toBe(true)
    expect(isExchangeLogRow(full)).toBe(false)
    expect(isExchangeLogRow({ ...full, bookingReference: 5 })).toBe(false)
    expect(isExchangeLogRow({ ...full, kind: null, bookingReference: null })).toBe(false)
  })

  it.each([
    { state: 'json', value: { a: 1 } },
    { state: 'json', value: 'cut text' },
    { state: 'json', value: null },
    { state: 'json', value: 0 },
    { state: 'none' },
    { state: 'too_large', bytes: 70001 },
    { state: 'erased' },
  ])('takes the body answer %j', (view) => {
    expect(isBodyView(view)).toBe(true)
  })

  it.each([
    null,
    'json',
    [],
    {},
    { state: 'other' },
    { state: 'json' },
    { state: 'too_large' },
    { state: 'too_large', bytes: '70001' },
    { state: 'too_large', bytes: Number.NaN },
  ])('refuses the body answer %j', (view) => {
    expect(isBodyView(view)).toBe(false)
  })
})

describe('GnetExchangeList source (T21)', () => {
  it('uses no raw-HTML prop', () => {
    const source = readFileSync(join(__dirname, '..', 'components/admin/gnet/GnetExchangeList.tsx'), 'utf8')
    expect(source).not.toContain('dangerouslySetInnerHTML')
    expect(source).not.toContain('innerHTML')
  })
})
