import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

// after() callbacks are collected so a test can run them after the "answer".
const afterCallbacks: Array<() => unknown> = []
let afterShouldThrow = false

const { mockCreateClient, mockFrom, mockInsert, mockSelect, mockEq, mockMaybeSingle } = vi.hoisted(() => ({
  mockCreateClient: vi.fn(),
  mockFrom: vi.fn(),
  mockInsert: vi.fn(),
  mockSelect: vi.fn(),
  mockEq: vi.fn(),
  mockMaybeSingle: vi.fn(),
}))

vi.mock('next/server', () => ({
  after: (cb: () => unknown) => {
    if (afterShouldThrow) throw new Error('after() was called outside a request scope: Jane Passenger')
    afterCallbacks.push(cb)
  },
}))

vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: mockCreateClient }))

import { recordInboundExchange, recordOutboundExchanges, recordPositionExchange } from '@/lib/gnet-exchange-writer'
import {
  TOO_LARGE_MARKER_KEY,
  buildInboundRow,
  buildOutboundRow,
  buildPositionRow,
  newFarmInTrace,
  type ExchangeAttempt,
  type FarmInTrace,
  type PositionExchangeInput,
} from '@/lib/gnet-exchange-log'

const RECEIVED_AT = new Date('2026-12-22T10:00:00.123Z')
const BOOKING_ID = '3b0f2c1e-5d3a-4e8b-9c7d-1a2b3c4d5e6f'

const requestBody = {
  transactionId: 'tx-001',
  passengers: [{ firstName: 'Jane', lastName: 'Passenger', phoneNumber: '+420777000111' }],
  notes: [{ type: 'DRIVER', message: 'Call Peter Booker on +420777000222' }],
  preferredVehicleType: 'SEDAN',
}

const answerBody = { success: false, message: 'Vehicle type SEDAN is not offered' }

function trace(over: Partial<FarmInTrace> = {}): FarmInTrace {
  return {
    ...newFarmInTrace(),
    authenticated: true,
    kind: 'new',
    transactionId: 'tx-001',
    bookingId: BOOKING_ID,
    requestBody,
    receivedAt: RECEIVED_AT,
    ...over,
  }
}

const logged: unknown[][] = []

const OWN_SECRET_VARS = ['GNET_WEBHOOK_KEY', 'GNET_WEBHOOK_SECRET', 'GNET_UID', 'GNET_PW'] as const

async function flushAfter(): Promise<void> {
  const callbacks = afterCallbacks.splice(0)
  await Promise.all(callbacks.map((cb) => cb()))
}

/** The one row the writer inserted. */
function insertedRow(): Record<string, unknown> {
  expect(mockInsert).toHaveBeenCalledTimes(1)
  return mockInsert.mock.calls[0][0] as Record<string, unknown>
}

async function record(t: FarmInTrace, res: Response | null): Promise<Record<string, unknown>> {
  recordInboundExchange(t, res)
  await flushAfter()
  return insertedRow()
}

beforeEach(() => {
  afterCallbacks.length = 0
  afterShouldThrow = false
  logged.length = 0
  mockCreateClient.mockReset()
  mockFrom.mockReset()
  mockInsert.mockReset()
  mockInsert.mockResolvedValue({ error: null })
  // The one read of the writer: select anonymised_at of the booking. By default the booking is not erased.
  mockSelect.mockReset()
  mockEq.mockReset()
  mockMaybeSingle.mockReset()
  mockSelect.mockReturnValue({ eq: mockEq })
  mockEq.mockReturnValue({ maybeSingle: mockMaybeSingle })
  mockMaybeSingle.mockResolvedValue({ data: { anonymised_at: null }, error: null })
  mockFrom.mockImplementation((table: string) => (table === 'bookings' ? { select: mockSelect } : { insert: mockInsert }))
  // No credential of ours unless a case sets one, whatever the environment of the run holds.
  for (const name of OWN_SECRET_VARS) vi.stubEnv(name, '')
  mockCreateClient.mockReturnValue({ from: mockFrom })
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push([level, ...args])
    })
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('recordInboundExchange: after the answer', () => {
  it('returns nothing, clones the answer at call time and schedules exactly one after() callback', () => {
    const res = Response.json(answerBody)
    const clone = vi.spyOn(res, 'clone')
    const returned = recordInboundExchange(trace(), res)

    expect(returned).toBeUndefined()
    expect(clone).toHaveBeenCalledTimes(1)
    expect(afterCallbacks).toHaveLength(1)
    // Nothing is read or written before the callback runs.
    expect(mockCreateClient).not.toHaveBeenCalled()
    expect(mockInsert).not.toHaveBeenCalled()
  })

  it('inserts one gnet_exchange_log row, built from the trace and the answer, with the service client', async () => {
    const t = trace()
    const res = Response.json(answerBody)
    const row = await record(t, res)

    expect(mockCreateClient).toHaveBeenCalledTimes(1)
    expect(mockFrom.mock.calls).toEqual([['bookings'], ['gnet_exchange_log']])
    expect(row).toEqual(buildInboundRow(t, { status: 200, body: answerBody }))
    expect(row).toMatchObject({
      direction: 'in', kind: 'new', booking_id: BOOKING_ID, transaction_id: 'tx-001', http_status: 200,
    })
    expect(logged).toEqual([])
  })

  it('leaves the answer readable for the caller, also after the row was written', async () => {
    const res = Response.json(answerBody, { status: 200 })
    await record(trace(), res)
    expect(await res.json()).toEqual(answerBody)
  })

  it('an answer that was already sent can still be recorded: the copy is taken at call time', async () => {
    const res = Response.json(answerBody)
    recordInboundExchange(trace(), res)
    await res.text()
    await flushAfter()
    expect(insertedRow().response_body).toEqual(answerBody)
  })

  it('an answer that is not JSON is stored as no answer body', async () => {
    const row = await record(trace(), new Response('Unauthorized', { status: 503 }))
    expect(row.response_body).toBeNull()
    expect(row.http_status).toBe(503)
    expect(logged).toEqual([])
  })

  it('with no answer (the handler threw) the row says http 500, exception', async () => {
    const row = await record(trace(), null)
    expect(row).toMatchObject({ http_status: 500, message: 'exception', success: false, response_body: null })
  })

  it('created_at is the time the request arrived, not the time of the write', async () => {
    const row = await record(trace(), Response.json(answerBody))
    expect(row.created_at).toBe(RECEIVED_AT.toISOString())
  })
})

describe('recordInboundExchange: what the row holds', () => {
  it('with a booking the bodies are stored in full', async () => {
    const row = await record(trace(), Response.json(answerBody))
    expect(row.request_body).toEqual(requestBody)
    expect(row.response_body).toEqual(answerBody)
  })

  it('without a booking the request loses names and note texts and our own answer keeps its message', async () => {
    const row = await record(trace({ bookingId: null }), Response.json(answerBody))
    const request = JSON.stringify(row.request_body)
    for (const personal of ['Jane', 'Passenger', '+420777000111', 'Peter', 'Booker', '+420777000222']) {
      expect(request).not.toContain(personal)
    }
    expect(request).toContain('tx-001')
    expect((row.response_body as { message: string }).message).toBe(answerBody.message)
  })

  it('without a booking an address is not stored and the account number of the sender is', async () => {
    const body = {
      transactionId: 'tx-001',
      account: { accountNumber: 'AC-77', accountName: 'Jane Passenger' },
      locations: { pickup: { address: 'Vinohradska 12, Praha', time: '2099-05-10T14:30:00' } },
    }
    const row = await record(trace({ bookingId: null, requestBody: body }), Response.json(answerBody))
    expect(row.request_body).toEqual({
      transactionId: 'tx-001',
      account: { accountNumber: 'AC-77', accountName: '[not stored]' },
      locations: { pickup: { address: '[not stored]', time: '2099-05-10T14:30:00' } },
    })
  })

  it('a key named like a credential is stored redacted', async () => {
    const row = await record(
      trace({ requestBody: { transactionId: 'tx-001', password: 'hunter2', nested: { api_key: 'abc123' } } }),
      Response.json(answerBody),
    )
    expect(row.request_body).toEqual({ transactionId: 'tx-001', password: '[redacted]', nested: { api_key: '[redacted]' } })
  })

  it('a body above the cap is stored as the truncated marker', async () => {
    const big = { transactionId: 'tx-001', filler: 'x'.repeat(70_000) }
    const row = await record(trace({ requestBody: big }), Response.json(answerBody))
    expect(row.request_body).toEqual({ [TOO_LARGE_MARKER_KEY]: true, bytes: JSON.stringify(big).length })
  })
})

describe('recordInboundExchange: never throws', () => {
  /** Exactly one console.error line with a code and no body text, and nothing on any other level. */
  function expectOneCodeLine(code: string): void {
    expect(logged).toEqual([['error', `[gnet/exchange-log] write failed code=${code}`]])
  }

  it('an insert that answers an error is logged with its code only', async () => {
    mockInsert.mockResolvedValue({ error: { code: '23514', message: 'row contains Jane Passenger' } })
    recordInboundExchange(trace(), Response.json(answerBody))
    await expect(flushAfter()).resolves.toBeUndefined()
    expectOneCodeLine('23514')
  })

  it('an insert that throws is logged with a code only', async () => {
    mockInsert.mockRejectedValue(new Error('fetch failed: Jane Passenger'))
    recordInboundExchange(trace(), Response.json(answerBody))
    await expect(flushAfter()).resolves.toBeUndefined()
    expectOneCodeLine('exception')
  })

  it('a client that cannot be created is logged with a code only', async () => {
    mockCreateClient.mockImplementation(() => { throw new Error('missing env') })
    recordInboundExchange(trace(), Response.json(answerBody))
    await expect(flushAfter()).resolves.toBeUndefined()
    expectOneCodeLine('exception')
  })

  it('after() outside a request scope does not throw into the caller', () => {
    afterShouldThrow = true
    expect(() => recordInboundExchange(trace(), Response.json(answerBody))).not.toThrow()
    expect(mockInsert).not.toHaveBeenCalled()
    expectOneCodeLine('schedule')
  })

  it('an answer that cannot be cloned does not throw into the caller', async () => {
    const res = Response.json(answerBody)
    await res.text() // a consumed body makes clone() throw
    expect(() => recordInboundExchange(trace(), res)).not.toThrow()
    await flushAfter()
    expect(mockInsert).not.toHaveBeenCalled()
    expectOneCodeLine('schedule')
  })

  it('a clone whose body cannot be read is logged with a code only and writes no half row', async () => {
    const res = Response.json(answerBody)
    vi.spyOn(res, 'clone').mockReturnValue({
      status: 200,
      text: async () => { throw new Error('stream error: Jane Passenger') },
    } as unknown as Response)
    recordInboundExchange(trace(), res)
    await expect(flushAfter()).resolves.toBeUndefined()
    expect(mockInsert).not.toHaveBeenCalled()
    expectOneCodeLine('exception')
  })
})

// == An erased booking (plan 100-36, SWR-02, D-24) and the bound of the inbound write (SIN-03) =======================

const PERSONAL_BODY = {
  transactionId: 'tx-001',
  passengers: [{ firstName: 'Jane', lastName: 'Passenger', phoneNumber: '+420777000111', email: 'jane@example.com' }],
  notes: [{ type: 'DRIVER', message: 'Call Peter Booker on +420777000222' }],
  locations: { pickup: { address: 'Vinohradska 12, Praha', time: '2099-05-10T14:30:00' } },
  preferredVehicleType: 'SEDAN',
}
const PERSONAL_VALUES = [
  'Jane', 'Passenger', '+420777000111', 'jane@example.com', 'Peter', 'Booker', '+420777000222', 'Vinohradska',
]

function expectScrubbed(row: Record<string, unknown>): void {
  const text = JSON.stringify([row.request_body, row.response_body])
  for (const personal of PERSONAL_VALUES) expect(text).not.toContain(personal)
  expect(row).toMatchObject({ booking_id: BOOKING_ID, transaction_id: 'tx-001' })
}

const erased = { data: { anonymised_at: '2026-12-01T08:00:00.000Z' }, error: null }
const personalTrace = (over: Partial<FarmInTrace> = {}) => trace({ requestBody: PERSONAL_BODY, ...over })
const erasedCheckLine = (code: string) => ['error', `[gnet/exchange-log] erased_check failed code=${code}`]
const writeFailedLine = (code: string) => ['error', `[gnet/exchange-log] write failed code=${code}`]

describe('recordInboundExchange: the booking is asked whether it is erased', () => {
  it('one read of anonymised_at by the booking id, inside the callback and not before', async () => {
    recordInboundExchange(personalTrace(), Response.json(answerBody))
    expect(mockCreateClient).not.toHaveBeenCalled()
    expect(mockSelect).not.toHaveBeenCalled()

    await flushAfter()
    expect(mockSelect.mock.calls).toEqual([['anonymised_at']])
    expect(mockEq.mock.calls).toEqual([['id', BOOKING_ID]])
    expect(mockMaybeSingle).toHaveBeenCalledTimes(1)
  })

  it('not erased: the row holds the full redacted bodies and nothing is logged', async () => {
    const row = await record(personalTrace(), Response.json(answerBody))
    expect(row.request_body).toEqual(PERSONAL_BODY)
    expect(row.response_body).toEqual(answerBody)
    expect(logged).toEqual([])
  })

  it('erased: no name, phone, e-mail, note or address; the link, the transaction id and the rest stay', async () => {
    mockMaybeSingle.mockResolvedValue(erased)
    const t = personalTrace({ kind: 'update' })
    const row = await record(t, Response.json(answerBody))

    expectScrubbed(row)
    expect(row).toEqual(buildInboundRow(t, { status: 200, body: answerBody }, { scrub: true }))
    expect(row).toMatchObject({ kind: 'update', http_status: 200, message: answerBody.message })
    expect(logged).toEqual([])
  })

  it('no booking row is found: scrubbed, and nothing is logged', async () => {
    mockMaybeSingle.mockResolvedValue({ data: null, error: null })
    expectScrubbed(await record(personalTrace(), Response.json(answerBody)))
    expect(logged).toEqual([])
  })

  it.each([
    ['the database answers an error', () => mockMaybeSingle.mockResolvedValue({
      data: null, error: { code: '42703', message: `column of ${BOOKING_ID} Jane Passenger` },
    }), '42703'],
    ['the error has no code', () => mockMaybeSingle.mockResolvedValue({
      data: null, error: { message: 'Jane Passenger' },
    }), 'unknown'],
    ['the read rejects', () => mockMaybeSingle.mockRejectedValue(new Error('fetch failed: Jane tx-001')), 'exception'],
    ['the read throws', () => mockSelect.mockImplementation(() => { throw new Error('no select for Jane') }), 'exception'],
  ])('the flag cannot be read (%s): scrubbed, with exactly one line', async (_name, arrange, code) => {
    arrange()
    expectScrubbed(await record(personalTrace(), Response.json(answerBody)))
    expect(logged).toEqual([erasedCheckLine(code)])
  })

  it('a failed read and a refused insert have one line each', async () => {
    mockMaybeSingle.mockResolvedValue({ data: null, error: { code: '42501' } })
    mockInsert.mockResolvedValue({ error: { code: '23514' } })
    await record(personalTrace(), Response.json(answerBody))
    expect(logged).toEqual([erasedCheckLine('42501'), writeFailedLine('23514')])
  })

  it('a trace without a booking makes no read at all', async () => {
    const row = await record(personalTrace({ bookingId: null }), Response.json(answerBody))
    expect(mockFrom.mock.calls).toEqual([['gnet_exchange_log']])
    expect(mockSelect).not.toHaveBeenCalled()
    expect(row.booking_id).toBeNull()
    expect(JSON.stringify(row.request_body)).not.toContain('Jane')
  })
})

describe('recordInboundExchange: the read and the insert share 2 seconds (SIN-03)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** Runs the callback and reports whether it has settled after `ms`. */
  function run(): { done: Promise<void>; isSettled: () => boolean } {
    recordInboundExchange(personalTrace(), Response.json(answerBody))
    let settled = false
    const done = flushAfter().then(() => { settled = true })
    return { done, isSettled: () => settled }
  }

  it.each([
    ['the read', () => mockMaybeSingle.mockReturnValue(new Promise(() => {}))],
    ['the insert', () => mockInsert.mockReturnValue(new Promise(() => {}))],
  ])('gives up when %s never answers, with one timeout line', async (_name, hang) => {
    hang()
    const { done, isSettled } = run()
    await vi.advanceTimersByTimeAsync(1999)
    expect(isSettled()).toBe(false)
    expect(logged).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    await expect(done).resolves.toBeUndefined()
    expect(logged).toEqual([writeFailedLine('timeout')])
  })

  it('the time of the read counts: 1.5 s of it leave the insert half a second', async () => {
    mockMaybeSingle.mockReturnValue(
      new Promise((resolve) => setTimeout(() => resolve({ data: { anonymised_at: null }, error: null }), 1500)),
    )
    // The timer of the insert starts when the insert is made, so after the read.
    mockInsert.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({ error: null }), 600)))
    const { done, isSettled } = run()
    await vi.advanceTimersByTimeAsync(2000)
    expect(isSettled()).toBe(true)
    await done
    expect(logged).toEqual([writeFailedLine('timeout')])
  })

  it('an insert that fails after the 2 seconds adds no second line', async () => {
    mockInsert.mockReturnValue(new Promise((_, reject) => setTimeout(() => reject(new Error('late Jane')), 5000)))
    const { done } = run()
    await vi.advanceTimersByTimeAsync(6000)
    await expect(done).resolves.toBeUndefined()
    expect(logged).toEqual([writeFailedLine('timeout')])
  })

  it('leaves no timer behind when both answer in time', async () => {
    const { done } = run()
    await done
    expect(vi.getTimerCount()).toBe(0)
    expect(logged).toEqual([])
  })
})

// == Outbound (plan 100-14, D-19, D-21) ==============================================================================

const SENT = {
  status: 'ASSIGNED',
  transactionId: 'tx-001',
  chauffeur: { firstName: 'Karel', phoneNumber: '+420777000333' },
  totalAmount: '88.84',
}

function attempt(over: Partial<ExchangeAttempt> = {}): ExchangeAttempt {
  return { startedAt: RECEIVED_AT, body: SENT, httpStatus: 200, ok: true, responseText: '{"success":true}', ...over }
}

function outbound(attempts: ExchangeAttempt[]) {
  return { bookingId: BOOKING_ID, transactionId: 'tx-001', kind: 'status' as const, code: 'ASSIGNED', attempts }
}

/** The rows of the one insert call. */
function insertedRows(): Array<Record<string, unknown>> {
  expect(mockInsert).toHaveBeenCalledTimes(1)
  return mockInsert.mock.calls[0][0] as Array<Record<string, unknown>>
}

describe('recordOutboundExchanges: one row per attempt', () => {
  it('inserts all attempts in one call, each built by buildOutboundRow', async () => {
    const attempts = [
      attempt({ httpStatus: 401, ok: false, responseText: 'Unauthorized' }),
      attempt({ startedAt: new Date('2026-12-22T10:00:01.000Z') }),
    ]
    await recordOutboundExchanges(outbound(attempts))

    expect(mockFrom.mock.calls).toEqual([['bookings'], ['gnet_exchange_log']])
    const rows = insertedRows()
    expect(rows).toEqual(
      attempts.map((a) =>
        buildOutboundRow({ bookingId: BOOKING_ID, transactionId: 'tx-001', kind: 'status', code: 'ASSIGNED', attempt: a }),
      ),
    )
    expect(rows.map((r) => r.created_at)).toEqual(['2026-12-22T10:00:00.123Z', '2026-12-22T10:00:01.000Z'])
    expect(logged).toEqual([])
  })

  it('stores what we sent, the answer as JSON or as text, the status and the outcome', async () => {
    await recordOutboundExchanges(
      outbound([
        attempt(),
        attempt({ httpStatus: 400, ok: false, responseText: 'Reservation not found' }),
        attempt({ httpStatus: null, ok: false, responseText: null }),
      ]),
    )
    expect(insertedRows().map((r) => [r.request_body, r.response_body, r.http_status, r.success])).toEqual([
      [SENT, { success: true }, 200, true],
      [SENT, 'Reservation not found', 400, false],
      [SENT, null, null, false],
    ])
  })

  it('a credential in the body or in the answer is stored redacted', async () => {
    await recordOutboundExchanges(
      outbound([attempt({ body: { ...SENT, token: 'secret-tok' }, responseText: '{"token":"secret-tok"}' })]),
    )
    expect(JSON.stringify(insertedRows())).not.toContain('secret-tok')
  })

  it('a status_update row for a ledger row of kind update', async () => {
    await recordOutboundExchanges({ ...outbound([attempt()]), kind: 'update', code: 'UPDATE' })
    expect(insertedRows()[0]).toMatchObject({ kind: 'status_update', direction: 'out', message: 'UPDATE OK' })
  })

  it('an empty list of attempts makes no database call', async () => {
    await expect(recordOutboundExchanges(outbound([]))).resolves.toBeUndefined()
    expect(mockCreateClient).not.toHaveBeenCalled()
    expect(logged).toEqual([])
  })
})

describe('recordOutboundExchanges: bounded and never rejecting', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  function expectOneCodeLine(code: string): void {
    expect(logged).toEqual([['error', `[gnet/exchange-log] write failed code=${code}`]])
  }

  async function settledAfter(ms: number, run: Promise<void>): Promise<boolean> {
    let settled = false
    void run.then(() => { settled = true })
    await vi.advanceTimersByTimeAsync(ms)
    return settled
  }

  it('gives up on an insert that never settles after 2 seconds, with one line', async () => {
    vi.useFakeTimers()
    mockInsert.mockReturnValue(new Promise(() => {}))
    const run = recordOutboundExchanges(outbound([attempt()]))

    expect(await settledAfter(1999, run)).toBe(false)
    expect(logged).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    await expect(run).resolves.toBeUndefined()
    expectOneCodeLine('timeout')
  })

  it('an insert that fails after the 2 seconds adds no second line', async () => {
    vi.useFakeTimers()
    mockInsert.mockReturnValue(new Promise((_, reject) => setTimeout(() => reject(new Error('late Karel')), 5000)))
    const run = recordOutboundExchanges(outbound([attempt()]))

    await vi.advanceTimersByTimeAsync(6000)
    await expect(run).resolves.toBeUndefined()
    expectOneCodeLine('timeout')
  })

  it('leaves no timer behind when the insert answers in time', async () => {
    vi.useFakeTimers()
    await recordOutboundExchanges(outbound([attempt()]))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('resolves on an insert error, with the code only', async () => {
    mockInsert.mockResolvedValue({ error: { code: '23514', message: 'row contains Karel' } })
    await expect(recordOutboundExchanges(outbound([attempt()]))).resolves.toBeUndefined()
    expectOneCodeLine('23514')
  })

  it('resolves on a thrown insert, with a code only', async () => {
    mockInsert.mockRejectedValue(new Error('fetch failed: +420777000333'))
    await expect(recordOutboundExchanges(outbound([attempt()]))).resolves.toBeUndefined()
    expectOneCodeLine('exception')
  })

  it('resolves when the client cannot be created', async () => {
    mockCreateClient.mockImplementation(() => { throw new Error('missing env') })
    await expect(recordOutboundExchanges(outbound([attempt()]))).resolves.toBeUndefined()
    expectOneCodeLine('exception')
  })
})

describe('recordOutboundExchanges: an erased booking (plan 100-36, SWR-02)', () => {
  const answer = '{"success":false,"message":"Unknown driver Karel +420777000333"}'
  const two = () => outbound([attempt({ httpStatus: 401, ok: false, responseText: answer }), attempt()])

  function expectScrubbedRows(): void {
    const rows = insertedRows()
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      const text = JSON.stringify([row.request_body, row.response_body])
      expect(text).not.toContain('Karel')
      expect(text).not.toContain('+420777000333')
      expect(row).toMatchObject({ booking_id: BOOKING_ID, transaction_id: 'tx-001', kind: 'status_push' })
    }
    expect(rows.map((r) => [r.http_status, r.message])).toEqual([[401, 'ASSIGNED Failed'], [200, 'ASSIGNED OK']])
  }

  it('every row of the call has scrubbed bodies and keeps the link, the status and our own message', async () => {
    mockMaybeSingle.mockResolvedValue(erased)
    const input = two()
    await recordOutboundExchanges(input)

    expectScrubbedRows()
    expect(insertedRows()).toEqual(
      input.attempts.map((a) =>
        buildOutboundRow(
          { bookingId: BOOKING_ID, transactionId: 'tx-001', kind: 'status', code: 'ASSIGNED', attempt: a },
          { scrub: true },
        ),
      ),
    )
    expect(logged).toEqual([])
  })

  it('the flag is read once per call, not once per attempt', async () => {
    await recordOutboundExchanges(two())
    expect(mockSelect.mock.calls).toEqual([['anonymised_at']])
    expect(mockEq.mock.calls).toEqual([['id', BOOKING_ID]])
    expect(mockMaybeSingle).toHaveBeenCalledTimes(1)
    expect(mockCreateClient).toHaveBeenCalledTimes(1)
  })

  it('not erased: full bodies and nothing logged', async () => {
    await recordOutboundExchanges(two())
    expect(insertedRows()[1].request_body).toEqual(SENT)
    expect(logged).toEqual([])
  })

  it.each([
    ['answers an error', () => mockMaybeSingle.mockResolvedValue({ data: null, error: { code: '42501' } }), '42501'],
    ['rejects', () => mockMaybeSingle.mockRejectedValue(new Error('fetch failed: Karel')), 'exception'],
  ])('a flag read that %s scrubs every row, with one line for the call', async (_name, arrange, code) => {
    arrange()
    await recordOutboundExchanges(two())
    expectScrubbedRows()
    expect(logged).toEqual([erasedCheckLine(code)])
  })

  it('a flag read that never answers ends in the code timeout inside the 2 seconds', async () => {
    vi.useFakeTimers()
    try {
      mockMaybeSingle.mockReturnValue(new Promise(() => {}))
      let settled = false
      const run = recordOutboundExchanges(two()).then(() => { settled = true })
      await vi.advanceTimersByTimeAsync(1999)
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await expect(run).resolves.toBeUndefined()
      expect(mockInsert).not.toHaveBeenCalled()
      expect(logged).toEqual([writeFailedLine('timeout')])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('our own credential values never reach a stored body (plan 100-36, SIN-01, D-20)', () => {
  const VALUES = {
    GNET_WEBHOOK_KEY: 'whk-Invented-0001',
    GNET_WEBHOOK_SECRET: 'whs-Invented-0002',
    GNET_UID: 'uid-Invented-0003',
    GNET_PW: 'pw+(Invented)$0004',
  }
  const [KEY, SECRET, UID, PW] = Object.values(VALUES)

  /** Each value as a whole value, inside a longer text and under a harmless key. */
  const holding = {
    transactionId: 'tx-001',
    reference: KEY,
    remark: `sent ${SECRET} twice`,
    nested: { list: [UID, `${PW};tail`] },
  }
  const cleaned = {
    transactionId: 'tx-001',
    reference: '[redacted]',
    remark: 'sent [redacted] twice',
    nested: { list: ['[redacted]', '[redacted];tail'] },
  }

  function setValues(): void {
    for (const [name, value] of Object.entries(VALUES)) vi.stubEnv(name, value)
  }

  function expectNoValue(stored: unknown): void {
    const text = JSON.stringify(stored)
    for (const value of Object.values(VALUES)) expect(text).not.toContain(value)
  }

  it('in the request and in our answer of an inbound exchange', async () => {
    setValues()
    const row = await record(trace({ requestBody: holding }), Response.json({ success: false, message: `no ${PW}` }))
    expect(row.request_body).toEqual(cleaned)
    expect(row.response_body).toEqual({ success: false, message: 'no [redacted]' })
    expectNoValue(row)
  })

  it('in the body we sent, in a JSON answer and in a text answer of a push', async () => {
    setValues()
    await recordOutboundExchanges(
      outbound([
        attempt({ body: holding, responseText: JSON.stringify(holding) }),
        attempt({ httpStatus: 500, ok: false, responseText: `<p>rejected ${UID} / ${PW}</p>` }),
      ]),
    )
    const rows = insertedRows()
    expect(rows[0].request_body).toEqual(cleaned)
    expect(rows[0].response_body).toEqual(cleaned)
    expect(rows[1].response_body).toBe('<p>rejected [redacted] / [redacted]</p>')
    expectNoValue(rows)
  })

  it('the values are read trimmed and without a trailing literal backslash-n, as the GNet client reads them', async () => {
    vi.stubEnv('GNET_UID', `  ${UID}\\n  `)
    const row = await record(trace({ requestBody: { reference: UID } }), Response.json(answerBody))
    expect(row.request_body).toEqual({ reference: '[redacted]' })
  })

  it.each([
    ['shorter than 8 characters', 'abc1234'],
    ['shorter than 8 characters once trimmed', '   abc12   '],
    ['empty', ''],
    ['unset', undefined],
  ])('a value that is %s is ignored', async (_name, value) => {
    for (const name of OWN_SECRET_VARS) vi.stubEnv(name, value)
    const body = { reference: 'abc1234 and abc12' }
    const row = await record(trace({ requestBody: body }), Response.json(answerBody))
    expect(row.request_body).toEqual(body)
    expect(logged).toEqual([])
  })

  it('a value of exactly 8 characters is replaced', async () => {
    vi.stubEnv('GNET_PW', 'abcd1234')
    const row = await record(trace({ requestBody: { reference: 'abcd1234' } }), Response.json(answerBody))
    expect(row.request_body).toEqual({ reference: '[redacted]' })
  })
})

// == A driver position (Phase 101, D-29) =============================================================================

function positionInput(over: Partial<PositionExchangeInput> = {}): PositionExchangeInput {
  return {
    bookingId: BOOKING_ID,
    transactionId: 'tx-001',
    locationDateTime: '2026-12-22T10:00:00Z',
    startedAt: RECEIVED_AT,
    httpStatus: 200,
    ok: true,
    answerText: '{"status":"OK"}',
    ...over,
  }
}

describe('recordPositionExchange: one masked row', () => {
  it('resolves to nothing and inserts exactly the row of buildPositionRow, with the service client', async () => {
    await expect(recordPositionExchange(positionInput())).resolves.toBeUndefined()

    expect(mockCreateClient).toHaveBeenCalledTimes(1)
    expect(insertedRow()).toEqual(buildPositionRow(positionInput()))
    expect(logged).toEqual([])
  })
})

describe('recordPositionExchange: bounded, never rejecting and nothing else touched', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('schedules no after() and reads no booking row', async () => {
    mockMaybeSingle.mockResolvedValue(erased)
    await recordPositionExchange(positionInput())
    expect(afterCallbacks).toEqual([])
    expect(mockFrom.mock.calls).toEqual([['gnet_exchange_log']])
    expect(mockSelect).not.toHaveBeenCalled()
  })

  it('replaces our own credential values in the stored answer', async () => {
    vi.stubEnv('GNET_PW', 'pw-Invented-0004')
    await recordPositionExchange(positionInput({ ok: false, httpStatus: 401, answerText: '{"error":"no pw-Invented-0004"}' }))
    expect(insertedRow().response_body).toEqual({ error: 'no [redacted]' })
  })

  it.each([
    ['an insert that answers an error', () => mockInsert.mockResolvedValue({ error: { code: '23514', message: 'tx-001' } }), '23514'],
    ['an insert that throws', () => mockInsert.mockRejectedValue(new Error('fetch failed: tx-001')), 'exception'],
    ['a client that cannot be created', () => mockCreateClient.mockImplementation(() => { throw new Error('missing env') }), 'exception'],
  ])('%s ends without a rejection, with one code line', async (_name, arrange, code) => {
    arrange()
    await expect(recordPositionExchange(positionInput())).resolves.toBeUndefined()
    expect(logged).toEqual([writeFailedLine(code)])
  })

  it('gives up on an insert that never settles after 2 seconds, with one timeout line', async () => {
    vi.useFakeTimers()
    mockInsert.mockReturnValue(new Promise(() => {}))
    let settled = false
    const run = recordPositionExchange(positionInput()).then(() => { settled = true })

    await vi.advanceTimersByTimeAsync(1999)
    expect(settled).toBe(false)
    expect(logged).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    await expect(run).resolves.toBeUndefined()
    expect(logged).toEqual([writeFailedLine('timeout')])
    expect(vi.getTimerCount()).toBe(0)
  })
})
