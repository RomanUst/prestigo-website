// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  EXCHANGE_BODY_MAX_BYTES,
  EXCHANGE_KIND_LABELS,
  EXCHANGE_MESSAGE_MAX_CHARS,
  INBOUND_EXCHANGE_KINDS,
  OUTBOUND_EXCHANGE_KINDS,
  bodyView,
  buildInboundRow,
  buildOutboundRow,
  capBody,
  exchangeKindLabel,
  exchangeResult,
  isErasedExchange,
  newFarmInTrace,
  outboundExchangeKind,
  type ExchangeAttempt,
  type FarmInTrace,
} from '@/lib/gnet-exchange-log'

const RECEIVED = new Date('2026-12-22T09:15:30.123Z')

function trace(over: Partial<FarmInTrace> = {}): FarmInTrace {
  return {
    authenticated: true,
    kind: 'new',
    transactionId: 'tx-1',
    bookingId: 'b-1',
    requestBody: { transactionId: 'tx-1', preferredVehicleType: 'SEDAN' },
    receivedAt: RECEIVED,
    ...over,
  }
}

const OK_ANSWER = { status: 200, body: { success: true, reservationId: 'PRG-1', totalAmount: '', transactionId: 'tx-1' } }

function attempt(over: Partial<ExchangeAttempt> = {}): ExchangeAttempt {
  return {
    startedAt: RECEIVED,
    body: { status: 'ASSIGNED', resNo: 'PRG-1' },
    httpStatus: 200,
    ok: true,
    responseText: '{"success":true}',
    ...over,
  }
}

const outbound = (over: Partial<Parameters<typeof buildOutboundRow>[0]> = {}) =>
  buildOutboundRow({
    bookingId: 'b-1',
    transactionId: 'tx-1',
    kind: 'status',
    code: 'ASSIGNED',
    attempt: attempt(),
    ...over,
  })

describe('kinds and labels', () => {
  it('names the inbound and the outbound kinds', () => {
    expect(INBOUND_EXCHANGE_KINDS).toEqual(['new', 'update', 'cancel', 'quote', 'invalid'])
    expect(OUTBOUND_EXCHANGE_KINDS).toEqual(['status_push', 'status_update'])
  })

  it.each([...INBOUND_EXCHANGE_KINDS, ...OUTBOUND_EXCHANGE_KINDS])(
    '%s fits the column pattern and has a label',
    (kind) => {
      expect(kind).toMatch(/^[a-z_]{1,40}$/)
      expect(EXCHANGE_KIND_LABELS[kind]).toBeTruthy()
    },
  )

  it('uses the labels of the UI contract', () => {
    expect(EXCHANGE_KIND_LABELS).toEqual({
      new: 'New reservation',
      update: 'Update',
      cancel: 'Cancel',
      quote: 'Quote',
      invalid: 'Invalid request',
      status_push: 'Status',
      status_update: 'Details update',
    })
  })

  it('shows a kind without a label as stored, with _ read as a space', () => {
    expect(exchangeKindLabel('status_push')).toBe('Status')
    expect(exchangeKindLabel('some_new_kind')).toBe('some new kind')
    expect(exchangeKindLabel('constructor')).toBe('constructor')
  })

  it('has one outbound kind per kind of ledger row', () => {
    expect(outboundExchangeKind('status')).toBe('status_push')
    expect(outboundExchangeKind('update')).toBe('status_update')
  })
})

describe('newFarmInTrace', () => {
  it('starts unauthenticated, invalid and empty', () => {
    const t = newFarmInTrace()
    expect(t).toEqual({
      authenticated: false,
      kind: 'invalid',
      transactionId: null,
      bookingId: null,
      requestBody: undefined,
      receivedAt: expect.any(Date),
    })
  })
})

describe('capBody', () => {
  // {"a":"..."} is 8 bytes of frame around the value.
  const sized = (bytes: number) => ({ a: 'x'.repeat(bytes - 8) })

  it('gives no body for undefined and null', () => {
    expect(capBody(undefined)).toBeNull()
    expect(capBody(null)).toBeNull()
  })

  it('keeps a body of exactly the cap', () => {
    const value = sized(EXCHANGE_BODY_MAX_BYTES)
    expect(EXCHANGE_BODY_MAX_BYTES).toBe(64000)
    expect(capBody(value)).toBe(value)
  })

  it('replaces a body one byte above the cap', () => {
    expect(capBody(sized(EXCHANGE_BODY_MAX_BYTES + 1))).toEqual({ truncated: true, bytes: 64001 })
  })

  it('counts UTF-8 bytes, not characters', () => {
    const value = { a: 'é'.repeat(32000) }
    expect(capBody(value)).toEqual({ truncated: true, bytes: 64008 })
  })

  it('gives no body for a value that cannot be serialised, and never throws', () => {
    const cycle: Record<string, unknown> = {}
    cycle.self = cycle
    expect(capBody(cycle)).toBeNull()
    expect(capBody({ n: BigInt(1) })).toBeNull()
    expect(capBody(() => 1)).toBeNull()
  })
})

describe('buildInboundRow', () => {
  it('builds the row from the trace and the answer', () => {
    expect(buildInboundRow(trace(), OK_ANSWER)).toEqual({
      booking_id: 'b-1',
      transaction_id: 'tx-1',
      direction: 'in',
      kind: 'new',
      http_status: 200,
      success: true,
      message: null,
      request_body: { transactionId: 'tx-1', preferredVehicleType: 'SEDAN' },
      response_body: OK_ANSWER.body,
      created_at: '2026-12-22T09:15:30.123Z',
    })
  })

  it('takes success and the message from the answer', () => {
    const row = buildInboundRow(trace({ kind: 'cancel' }), {
      status: 503,
      body: { success: false, message: 'Internal error (cancel)' },
    })
    expect(row).toMatchObject({ kind: 'cancel', http_status: 503, success: false, message: 'Internal error (cancel)' })
  })

  it('is successful only when the answer says success === true', () => {
    expect(buildInboundRow(trace(), { status: 200, body: { success: 'true' } }).success).toBe(false)
    expect(buildInboundRow(trace(), { status: 200, body: null })).toMatchObject({
      success: false,
      message: null,
      response_body: null,
    })
  })

  it('cuts the message to the column limit', () => {
    const row = buildInboundRow(trace(), { status: 200, body: { success: false, message: 'm'.repeat(1500) } })
    expect(EXCHANGE_MESSAGE_MAX_CHARS).toBe(1000)
    expect(row.message).toHaveLength(1000)
  })

  it('stores no transaction id longer than the column limit', () => {
    expect(buildInboundRow(trace({ transactionId: 't'.repeat(200) }), OK_ANSWER).transaction_id).toHaveLength(200)
    expect(buildInboundRow(trace({ transactionId: 't'.repeat(201) }), OK_ANSWER).transaction_id).toBeNull()
  })

  it('records a handler that threw as 500 with the message "exception"', () => {
    expect(buildInboundRow(trace(), null)).toMatchObject({
      http_status: 500,
      success: false,
      message: 'exception',
      response_body: null,
    })
  })

  it('records a request that was not valid JSON with no body and the message "invalid_json"', () => {
    const row = buildInboundRow(
      trace({ kind: 'invalid', requestBody: undefined, transactionId: null, bookingId: null }),
      { status: 200, body: { success: false, message: 'Invalid JSON payload' } },
    )
    expect(row).toMatchObject({ kind: 'invalid', request_body: null, message: 'invalid_json', success: false })
  })

  it('stores a body above the cap as the marker', () => {
    const row = buildInboundRow(trace({ requestBody: { a: 'x'.repeat(70000) } }), OK_ANSWER)
    expect(row.request_body).toEqual({ truncated: true, bytes: 70008 })
  })
})

describe('buildOutboundRow', () => {
  it('builds the row of one attempt', () => {
    expect(outbound()).toEqual({
      booking_id: 'b-1',
      transaction_id: 'tx-1',
      direction: 'out',
      kind: 'status_push',
      http_status: 200,
      success: true,
      message: 'ASSIGNED OK',
      request_body: { status: 'ASSIGNED', resNo: 'PRG-1' },
      response_body: { success: true },
      created_at: '2026-12-22T09:15:30.123Z',
    })
  })

  it('takes the kind of the ledger row', () => {
    expect(outbound({ kind: 'update' }).kind).toBe('status_update')
  })

  it('records a network failure with no status and no answer', () => {
    const row = outbound({ attempt: attempt({ httpStatus: null, ok: false, responseText: null }) })
    expect(row).toMatchObject({ http_status: null, success: false, message: 'ASSIGNED No answer', response_body: null })
  })

  it('records a refusal and keeps an answer that is not JSON as a string', () => {
    const row = outbound({ attempt: attempt({ httpStatus: 400, ok: false, responseText: 'Bad Request: nope' }) })
    expect(row).toMatchObject({
      http_status: 400,
      success: false,
      message: 'ASSIGNED Failed',
      response_body: 'Bad Request: nope',
    })
  })

  it('stores no answer body for an empty answer text', () => {
    expect(outbound({ attempt: attempt({ responseText: '' }) }).response_body).toBeNull()
  })

  it('never takes the answer of GNet as the message', () => {
    const row = outbound({ attempt: attempt({ responseText: '{"message":"Mr Smith"}' }) })
    expect(row.message).toBe('ASSIGNED OK')
  })

  it('does not throw on a start time that is not a date', () => {
    expect(() => outbound({ attempt: attempt({ startedAt: new Date('nonsense') }) })).not.toThrow()
  })
})

describe('exchangeResult', () => {
  it.each([
    ['in', true, 200, 'OK'],
    ['in', false, 200, 'Refused'],
    ['in', false, 422, 'Refused'],
    ['in', false, 500, 'Error'],
    ['in', false, 503, 'Error'],
    ['in', null, null, 'Error'],
    ['out', true, 200, 'OK'],
    ['out', false, null, 'No answer'],
    ['out', false, 400, 'Failed'],
    ['out', false, 500, 'Failed'],
  ] as const)('%s success=%s status=%s -> %s', (direction, success, httpStatus, word) => {
    expect(exchangeResult({ direction, success, httpStatus })).toBe(word)
  })
})

describe('isErasedExchange', () => {
  it('is true only when request, answer and message are all empty', () => {
    expect(isErasedExchange({ request_body: null, response_body: null, message: null })).toBe(true)
    expect(isErasedExchange({ request_body: null, response_body: null, message: '' })).toBe(true)
  })

  it.each([
    { request_body: {}, response_body: null, message: null },
    { request_body: null, response_body: 'text', message: null },
    { request_body: null, response_body: null, message: 'invalid_json' },
    { request_body: false, response_body: null, message: null },
  ])('is false for %o', (row) => {
    expect(isErasedExchange(row)).toBe(false)
  })
})

describe('bodyView', () => {
  it('says erased for an erased row, whatever is stored', () => {
    expect(bodyView(null, true)).toEqual({ state: 'erased' })
    expect(bodyView({ a: 1 }, true)).toEqual({ state: 'erased' })
  })

  it('says none without a body', () => {
    expect(bodyView(null, false)).toEqual({ state: 'none' })
    expect(bodyView(undefined, false)).toEqual({ state: 'none' })
  })

  it('says too_large for the truncation marker, with the byte count', () => {
    expect(bodyView({ truncated: true, bytes: 70008 }, false)).toEqual({ state: 'too_large', bytes: 70008 })
  })

  it.each([
    [{ a: 1 }],
    [{ truncated: true }],
    [{ truncated: true, bytes: 'many' }],
    [{ truncated: true, bytes: 5, other: 1 }],
    ['text'],
    [0],
    [false],
    [[1, 2]],
  ])('returns %o as json', (value) => {
    expect(bodyView(value, false)).toEqual({ state: 'json', value })
  })
})
