import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

// after() callbacks are collected so a test can run them after the "answer".
const afterCallbacks: Array<() => unknown> = []
let afterShouldThrow = false

const { mockCreateClient, mockFrom, mockInsert } = vi.hoisted(() => ({
  mockCreateClient: vi.fn(),
  mockFrom: vi.fn(),
  mockInsert: vi.fn(),
}))

vi.mock('next/server', () => ({
  after: (cb: () => unknown) => {
    if (afterShouldThrow) throw new Error('after() was called outside a request scope: Jane Passenger')
    afterCallbacks.push(cb)
  },
}))

vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: mockCreateClient }))

import { recordInboundExchange } from '@/lib/gnet-exchange-writer'
import { buildInboundRow, newFarmInTrace, type FarmInTrace } from '@/lib/gnet-exchange-log'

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
  mockFrom.mockReturnValue({ insert: mockInsert })
  mockCreateClient.mockReturnValue({ from: mockFrom })
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push([level, ...args])
    })
  }
})

afterEach(() => {
  vi.restoreAllMocks()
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
    expect(mockFrom.mock.calls).toEqual([['gnet_exchange_log']])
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
    expect(row.request_body).toEqual({ truncated: true, bytes: JSON.stringify(big).length })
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
