// @vitest-environment node
import { readFileSync } from 'node:fs'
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
  buildPositionRow,
  capBody,
  exchangeKindLabel,
  exchangeResult,
  isErasedExchange,
  newFarmInTrace,
  outboundExchangeKind,
  redactCredentials,
  redactText,
  scrubUnlinkedBody,
  NOT_STORED_MARKER,
  REDACTED_MARKER,
  TOO_DEEP_MARKER,
  UNKNOWN_KEY_PLACEHOLDER,
  RESERVED_KEY_PREFIX,
  TOO_LARGE_MARKER_KEY,
  UNLINKED_ANSWER_PATHS,
  UNLINKED_KNOWN_KEYS,
  UNLINKED_REQUEST_PATHS,
  safeExchangeId,
  isCodeValue,
  isCountValue,
  isIdValue,
  isTimeValue,
  type ExchangeAttempt,
  type FarmInTrace,
  type PositionExchangeInput,
} from '@/lib/gnet-exchange-log'
import { GnetPayloadSchema } from '@/lib/gnet-farmin-schema'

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

/** The stored form of a body above the cap. */
const tooLarge = (bytes: number) => ({ [TOO_LARGE_MARKER_KEY]: true, bytes })

describe('kinds and labels', () => {
  it('names the inbound and the outbound kinds', () => {
    expect(INBOUND_EXCHANGE_KINDS).toEqual(['new', 'update', 'cancel', 'quote', 'invalid'])
    expect(OUTBOUND_EXCHANGE_KINDS).toEqual(['status_push', 'status_update', 'position_push'])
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
      position_push: 'Driver position',
    })
  })

  it('shows a kind without a label as stored, with _ read as a space', () => {
    expect(exchangeKindLabel('status_push')).toBe('Status')
    expect(exchangeKindLabel('position_push')).toBe('Driver position')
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
    expect(capBody(sized(EXCHANGE_BODY_MAX_BYTES + 1))).toEqual(tooLarge(64001))
  })

  it('counts UTF-8 bytes, not characters', () => {
    const value = { a: 'é'.repeat(32000) }
    expect(capBody(value)).toEqual(tooLarge(64008))
  })

  it('marks a body that is too large under a reserved key and keeps the byte count, nothing else', () => {
    const marker = capBody(sized(EXCHANGE_BODY_MAX_BYTES + 1)) as Record<string, unknown>
    expect(Object.keys(marker)).toEqual([TOO_LARGE_MARKER_KEY, 'bytes'])
    expect(TOO_LARGE_MARKER_KEY.startsWith(RESERVED_KEY_PREFIX)).toBe(true)
    expect(RESERVED_KEY_PREFIX).toBe('$prestigo')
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
    expect(row.request_body).toEqual(tooLarge(70008))
  })

  it('cleans its own message and transaction id of what Postgres refuses', () => {
    const row = buildInboundRow(trace({ transactionId: 'tx\u0000-\ud8001' }), {
      status: 200,
      body: { success: false, message: 'no\u0000pe \udc00done' },
    })
    expect(row.transaction_id).toBe('tx-1')
    expect(row.message).toBe('nope done')
  })

  it('measures the transaction id after the cleaning', () => {
    const id = `${'t'.repeat(200)}\u0000`
    expect(buildInboundRow(trace({ transactionId: id }), OK_ANSWER).transaction_id).toBe('t'.repeat(200))
  })
})

describe('buildInboundRow: the scrub option (plan 100-36, SWR-02)', () => {
  const personal = {
    transactionId: 'tx-1',
    passengers: [{ firstName: 'Jane', lastName: 'Passenger', phoneNumber: '+420777000111', email: 'jane@example.com' }],
    notes: [{ type: 'DRIVER', message: 'Call Peter Booker' }],
    locations: { pickup: { address: 'Vinohradska 12, Praha' } },
  }
  const linked = trace({ kind: 'update', requestBody: personal })

  it('scrubs both bodies of a row with a booking like those of a row without one; the link stays', () => {
    const scrubbed = buildInboundRow(linked, OK_ANSWER, { scrub: true })
    const unlinked = buildInboundRow({ ...linked, bookingId: null }, OK_ANSWER)

    expect(scrubbed.request_body).toEqual(unlinked.request_body)
    expect(scrubbed.response_body).toEqual(unlinked.response_body)
    for (const value of ['Jane', 'Passenger', '+420777000111', 'jane@example.com', 'Peter', 'Vinohradska']) {
      expect(JSON.stringify(scrubbed)).not.toContain(value)
    }
    expect({ ...scrubbed, request_body: null, response_body: null }).toEqual({
      ...buildInboundRow(linked, OK_ANSWER), request_body: null, response_body: null,
    })
    expect(scrubbed).toMatchObject({ booking_id: 'b-1', transaction_id: 'tx-1' })
  })

  it('keeps the transaction id of the booking also when it is not in id shape', () => {
    const row = buildInboundRow({ ...linked, transactionId: 'tx 1 of the partner' }, OK_ANSWER, { scrub: true })
    expect(row.transaction_id).toBe('tx 1 of the partner')
  })

  it('without options, or with scrub false, the row is the one of today', () => {
    const plain = buildInboundRow(linked, OK_ANSWER)
    expect(plain.request_body).toEqual(personal)
    expect(buildInboundRow(linked, OK_ANSWER, {})).toEqual(plain)
    expect(buildInboundRow(linked, OK_ANSWER, { scrub: false })).toEqual(plain)
  })
})

describe('the secrets option of the row builders (plan 100-36, SIN-01)', () => {
  const SECRET = 'Invented+Value.(1)$'
  const LONGER = `${SECRET}-and-more`
  const options = { secrets: [SECRET, LONGER] }
  const body = {
    transactionId: 'tx-1',
    note: `before ${SECRET} after ${SECRET}`,
    other: LONGER,
    [`name ${SECRET}`]: 'kept',
    list: [{ anything: SECRET }],
  }
  const cleaned = {
    transactionId: 'tx-1',
    note: 'before [redacted] after [redacted]',
    other: '[redacted]',
    'name [redacted]': 'kept',
    list: [{ anything: '[redacted]' }],
  }

  it('replaces every occurrence in every text of the inbound bodies and of our message', () => {
    const row = buildInboundRow(
      trace({ requestBody: body }),
      { status: 200, body: { success: false, message: `Vehicle type ${SECRET} is not offered` } },
      options,
    )
    expect(row.request_body).toEqual(cleaned)
    expect(row.response_body).toEqual({ success: false, message: 'Vehicle type [redacted] is not offered' })
    expect(row.message).toBe('Vehicle type [redacted] is not offered')
  })

  it('does the same for the body we sent and for a JSON, a wrapped and a text answer', () => {
    const row = (responseText: string) =>
      buildOutboundRow(
        { bookingId: 'b-1', transactionId: 'tx-1', kind: 'status', code: 'ASSIGNED', attempt: attempt({ body, responseText }) },
        options,
      )
    expect(row(JSON.stringify(body)).request_body).toEqual(cleaned)
    expect(row(JSON.stringify(body)).response_body).toEqual(cleaned)
    expect(row(JSON.stringify(JSON.stringify(body))).response_body).toEqual(cleaned)
    expect(row(`Error near ${SECRET}.`).response_body).toBe('Error near [redacted].')
    expect(row(`password=${LONGER} rest`).response_body).toBe('password=[redacted] rest')
  })

  it('replaces a number that writes out one of the values', () => {
    const row = buildInboundRow(trace({ requestBody: { a: 1234567890, b: 12 } }), OK_ANSWER, { secrets: ['1234567890'] })
    expect(row.request_body).toEqual({ a: '[redacted]', b: 12 })
  })

  it('also holds for a row that is scrubbed', () => {
    const row = buildInboundRow(trace({ requestBody: { transactionId: SECRET } }), OK_ANSWER, {
      secrets: [SECRET],
      scrub: true,
    })
    expect(row.request_body).toEqual({ transactionId: '[redacted]' })
  })

  it('is exact and case-sensitive, and an empty text in the list changes nothing', () => {
    const request = { note: SECRET.toLowerCase(), other: 'plain' }
    const row = buildInboundRow(trace({ requestBody: request }), OK_ANSWER, { secrets: ['', SECRET] })
    expect(row.request_body).toEqual(request)
  })

  it('without the option the builders are the ones of today', () => {
    const t = trace({ requestBody: body })
    expect(buildInboundRow(t, OK_ANSWER).request_body).toEqual(body)
    expect(buildInboundRow(t, OK_ANSWER, { secrets: [] })).toEqual(buildInboundRow(t, OK_ANSWER))
    expect(redactText(`Error near ${SECRET}.`)).toBe(`Error near ${SECRET}.`)
    expect(redactCredentials(body)).toEqual(body)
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

// == An answer of GNet in every form (SWR-03) ========================================================================
// Every credential value below is invented.

const answered = (responseText: string) => outbound({ attempt: attempt({ responseText }) }).response_body

describe('buildOutboundRow: a long, wrapped or non-JSON answer keeps no credential', () => {
  it('parses a long JSON answer and filters a key deep inside', () => {
    const long = { error: 'x'.repeat(10000), debug: { server: { password: 'inv3nted-pw' } } }
    expect(answered(JSON.stringify(long))).toEqual({
      error: long.error,
      debug: { server: { password: REDACTED_MARKER } },
    })
  })

  it('unwraps a JSON text that holds JSON and filters the inner object', () => {
    const inner = JSON.stringify({ token: 'inv3nted-token', password: 'inv3nted-pw', note: 'kept' })
    expect(answered(JSON.stringify(inner))).toEqual({
      token: REDACTED_MARKER,
      password: REDACTED_MARKER,
      note: 'kept',
    })
  })

  it('redacts a JSON text that holds a plain text', () => {
    expect(answered(JSON.stringify('login failed, password=inv3nted-pw'))).toBe(
      `login failed, password=${REDACTED_MARKER}`,
    )
  })

  it('keeps a JSON text without a credential as it was', () => {
    expect(answered('"OK"')).toBe('OK')
  })

  it('redacts an HTML error page as text and leaves the rest unchanged', () => {
    const page = [
      '<html><body><h1>Request Error</h1>',
      '<pre>password=inv3nted-pw',
      '"token":"inv3nted-token"',
      'Authorization: Basic aW52ZW50ZWQ6c2VjcmV0',
      'sent Bearer inv3nted.cred3ntial-value </pre></body></html>',
    ].join('\n')
    expect(answered(page)).toBe(
      [
        '<html><body><h1>Request Error</h1>',
        `<pre>password=${REDACTED_MARKER}`,
        `"token":"${REDACTED_MARKER}"`,
        `Authorization: Basic ${REDACTED_MARKER}`,
        `sent Bearer ${REDACTED_MARKER} </pre></body></html>`,
      ].join('\n'),
    )
  })

  it('redacts a cut JSON text', () => {
    const cut = '{"error":"x","debug":{"password":"inv3nted-pw","headers":{"token":"inv3nted-tok'
    expect(answered(cut)).toBe(
      `{"error":"x","debug":{"password":"${REDACTED_MARKER}","headers":{"token":"${REDACTED_MARKER}`,
    )
  })

  it('redacts a cut JSON text that was encoded twice', () => {
    const cut = JSON.stringify(JSON.stringify({ password: 'inv3nted pw', keep: 1 })).slice(0, -1)
    expect(answered(cut)).not.toContain('inv3nted')
    expect(answered(cut)).toContain(REDACTED_MARKER)
    expect(answered(cut)).toContain('keep')
  })

  it('stores an answer above the body cap as the marker', () => {
    expect(answered('a'.repeat(70000))).toEqual(tooLarge(70002))
  })
})

describe('redactText: the credentials of a text', () => {
  it.each(['', 'Reservation not found', 'passengers: 3', 'We need a basic sedan', 'password is wrong'])(
    'gives "%s" back unchanged',
    (text) => {
      expect(redactText(text)).toBe(text)
    },
  )

  it.each([
    ['password=inv3nted-pw', `password=${REDACTED_MARKER}`],
    ['PASSWD : inv3nted-pw', `PASSWD : ${REDACTED_MARKER}`],
    ['{"token":"inv3nted","keep":1}', `{"token":"${REDACTED_MARKER}","keep":1}`],
    ["pw='inv3nted with spaces' next", `pw='${REDACTED_MARKER}' next`],
    ['{\\"password\\":\\"inv3nted pw\\"}', `{\\"password\\":\\"${REDACTED_MARKER}\\"}`],
    ['"secret":"inv3nted \\" still the secret","a":1', `"secret":"${REDACTED_MARKER}","a":1`],
    ['"Authorization":"Basic aW52ZW50ZWQ6c2VjcmV0"', `"Authorization":"${REDACTED_MARKER}"`],
    ['Authorization: Basic aW52ZW50ZWQ6c2VjcmV0', `Authorization: Basic ${REDACTED_MARKER}`],
    ['authorization=inv3nted', `authorization=${REDACTED_MARKER}`],
    ['access_token=inv3nted&page=2', `access_token=${REDACTED_MARKER}&page=2`],
    ['X-API-KEY: inv3nted', `X-API-KEY: ${REDACTED_MARKER}`],
    ['GNET_PW=inv3nted; GNET_UID=1', `GNET_PW=${REDACTED_MARKER}; GNET_UID=1`],
    [
      'pwd: a1x; secret=b2x&api_key=c3x, api key = d4x',
      `pwd: ${REDACTED_MARKER}; secret=${REDACTED_MARKER}&api_key=${REDACTED_MARKER}, api key = ${REDACTED_MARKER}`,
    ],
    [
      'Bearer abcdefghijkl in the middle token=inv3nted',
      `Bearer ${REDACTED_MARKER} in the middle token=${REDACTED_MARKER}`,
    ],
    ['token=inv3nted and Basic abcdefghijkl', `token=${REDACTED_MARKER} and Basic ${REDACTED_MARKER}`],
    [
      'passphrase=a1x private_key: b2x accessKey=c3x webhook-key=d4x secretKey=e5x',
      `passphrase=${REDACTED_MARKER} private_key: ${REDACTED_MARKER} accessKey=${REDACTED_MARKER} ` +
        `webhook-key=${REDACTED_MARKER} secretKey=${REDACTED_MARKER}`,
    ],
    ['Set-Cookie: inv3nted; Path=/', `Set-Cookie: ${REDACTED_MARKER}; Path=/`],
    ['sessionId=inv3nted&jwt=inv3nted', `sessionId=${REDACTED_MARKER}&jwt=${REDACTED_MARKER}`],
    ['"signature": "inv3nted"', `"signature": "${REDACTED_MARKER}"`],
  ])('cleans %s', (text, cleaned) => {
    expect(redactText(text)).toBe(cleaned)
  })

  it('does not throw and does not stall on a long hostile text', () => {
    for (const unit of ['\\', ' ', 'pw', 'token ', 'password="', 'Bearer ', '"\\']) {
      const text = `token:${unit.repeat(Math.ceil(64000 / unit.length))}`
      expect(() => redactText(text)).not.toThrow()
    }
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
  it('is true only when request, answer and message are all NULL', () => {
    expect(isErasedExchange({ request_body: null, response_body: null, message: null })).toBe(true)
    expect(isErasedExchange({})).toBe(true)
  })

  it.each([
    { request_body: {}, response_body: null, message: null },
    { request_body: null, response_body: 'text', message: null },
    { request_body: null, response_body: null, message: 'invalid_json' },
    { request_body: null, response_body: null, message: '' },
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
    expect(bodyView(tooLarge(70008), false)).toEqual({ state: 'too_large', bytes: 70008 })
  })

  it.each([
    [{ a: 1 }],
    [{ truncated: true, bytes: 5 }],
    [{ [TOO_LARGE_MARKER_KEY]: true }],
    [{ [TOO_LARGE_MARKER_KEY]: true, bytes: 'many' }],
    [{ [TOO_LARGE_MARKER_KEY]: 'yes', bytes: 5 }],
    [{ [TOO_LARGE_MARKER_KEY]: true, bytes: 5, other: 1 }],
    ['text'],
    [0],
    [false],
    [[1, 2]],
  ])('returns %o as json', (value) => {
    expect(bodyView(value, false)).toEqual({ state: 'json', value })
  })
})

// == The reserved form cannot come from outside (SIN-06, UIN-06) =====================================================

describe('a body of an outside party cannot imitate the too-large marker', () => {
  const imitation = { [TOO_LARGE_MARKER_KEY]: true, bytes: 5 }
  const renamed = { [UNKNOWN_KEY_PLACEHOLDER]: true, bytes: 5 }

  it('renames an incoming key with the reserved prefix at any depth', () => {
    const input = { list: [{ deep: imitation }], [RESERVED_KEY_PREFIX]: 'x', [`$pres\u0000tigo_other`]: 1 }
    const out = redactCredentials(input) as Record<string, unknown>
    expect(Object.keys(out)).toEqual(['list', UNKNOWN_KEY_PLACEHOLDER])
    expect(out.list).toEqual([{ deep: renamed }])
  })

  it('stores an imitation in an answer of GNet as json under the placeholder', () => {
    const row = outbound({ attempt: attempt({ responseText: JSON.stringify(imitation) }) })
    expect(row.response_body).toEqual(renamed)
    expect(bodyView(row.response_body, false)).toEqual({ state: 'json', value: renamed })
  })

  it('stores an imitation in a request as json, with and without a booking', () => {
    expect(buildInboundRow(trace({ requestBody: imitation }), OK_ANSWER).request_body).toEqual(renamed)
    const unlinked = buildInboundRow(trace({ requestBody: imitation, bookingId: null }), OK_ANSWER).request_body
    expect(bodyView(unlinked, false).state).toBe('json')
    expect(Object.keys(unlinked as object)).not.toContain(TOO_LARGE_MARKER_KEY)
  })
})

// == Credential keys (D-20) ==========================================================================================

describe('redactCredentials: keys that name a credential', () => {
  it('uses the fixed markers', () => {
    expect([REDACTED_MARKER, NOT_STORED_MARKER, TOO_DEEP_MARKER]).toEqual(['[redacted]', '[not stored]', '[too deep]'])
  })

  it.each([
    'Authorization', 'AUTHORIZATION', 'x-auth-token', 'access_token', 'refresh-token', 'Password', 'client_secret',
    'apiKey', 'api-key', 'X-API-KEY', 'uid', 'UID', 'pw', 'credentials', 'GNET_PW', 'GNET_UID', 'gnetPw', 'auth',
    'pass', 'pwd', 'p.w.d', 'Api Key', 'pass\u0000word',
  ])('replaces the value of %s and keeps the key', (key) => {
    const out = redactCredentials({ [key]: 'hunter2' }) as Record<string, unknown>
    expect(Object.values(out)).toEqual([REDACTED_MARKER])
    expect(Object.keys(out)).toEqual([key.replace('\u0000', '')])
  })

  it.each(['passengers', 'passengerName', 'passengerCount', 'author', 'griddID', 'transactionId', 'pickup', 'status'])(
    'keeps the value of %s',
    (key) => {
      expect(redactCredentials({ [key]: 'value' })).toEqual({ [key]: 'value' })
    },
  )

  it('works at any depth, inside arrays and for a key that appears twice', () => {
    const input = { token: 'a', list: [{ deep: { token: 'b', keep: 1 } }, [{ password: 'c' }]] }
    expect(redactCredentials(input)).toEqual({
      token: REDACTED_MARKER,
      list: [{ deep: { token: REDACTED_MARKER, keep: 1 } }, [{ password: REDACTED_MARKER }]],
    })
  })

  it('replaces an object or an array under a credential key as a whole', () => {
    expect(redactCredentials({ credentials: { user: 'u', value: 'v' }, secret: ['a', 'b'], token: null })).toEqual({
      credentials: REDACTED_MARKER,
      secret: REDACTED_MARKER,
      token: REDACTED_MARKER,
    })
  })

  // SIN-01: the names a credential usually has.
  it.each([
    'passwd', 'PassWd', 'passphrase', 'PASS_PHRASE', 'privateKey', 'Private Key', 'accessKey', 'access_key',
    'signature', 'X-Signature', 'cookie', 'Set-Cookie', 'session', 'sessionId', 'sessions', 'X.Session.Id', 'jwt', 'JWT',
    'bearer', 'username', 'userName', 'user_name', 'GNET_USERNAME', 'login', 'loginCount', 'key', 'KEY', 'webhookKey',
    'GNET_WEBHOOK_KEY', 'apiKey', 'APIKey', 'GNETPW', 'GNETUID', 'DBPWD', 'HTTPAuth',
  ])('replaces the value of the credential key %s', (key) => {
    expect(redactCredentials({ [key]: 'inv3nted' })).toEqual({ [key]: REDACTED_MARKER })
  })

  it.each([
    'passengers', 'passengerCount', 'author', 'monkey', 'keyboard', 'keynote', 'transactionId', 'griddID', 'guid', 'uuid',
    'requesterId', 'providerId', 'status', 'action',
  ])('is not a credential key: %s', (key) => {
    expect(redactCredentials({ [key]: 'inv3nted' })).toEqual({ [key]: 'inv3nted' })
  })

  // SIN-02: a credential shape is needed, it may stand anywhere, and only the credential is replaced.
  it.each([
    'Basic sedan', 'Basic transfer', 'basic  package', 'Bearer of good news', 'Basic transfer to the airport',
    'Bearer of this voucher', 'Basic', 'We need a basic sedan', 'bearer abc',
  ])('keeps the value "%s"', (value) => {
    expect(redactCredentials({ note: value })).toEqual({ note: value })
  })

  it.each([
    ['Basic dXNlcjpwYXNzd29yZA==', `Basic ${REDACTED_MARKER}`],
    ['  BASIC dXNlcjpwYXNz  ', `  BASIC ${REDACTED_MARKER}  `],
    ['Authorization: Basic dXNlcjpwYXNzd29yZA==', `Authorization: Basic ${REDACTED_MARKER}`],
    ['x Basic dXNlcjpwYXNzd29yZA==', `x Basic ${REDACTED_MARKER}`],
    ['Bearer abcdefghijkl.mnopqrstuvwx', `Bearer ${REDACTED_MARKER}`],
    ['Bearer eyJhbGciOiJIUzI1NiJ9.e30.sig was refused', `Bearer ${REDACTED_MARKER} was refused`],
    [
      'Basic dXNlcjpwYXNzd29yZA== then Bearer abcdefghijklmnop end',
      `Basic ${REDACTED_MARKER} then Bearer ${REDACTED_MARKER} end`,
    ],
  ])('cuts the credential out of "%s" whatever its key', (value, cleaned) => {
    expect(redactCredentials({ note: value, list: [value] })).toEqual({ note: cleaned, list: [cleaned] })
    expect(redactCredentials(value)).toBe(cleaned)
  })

  // SIN-04: jsonb keeps every digit of these, so the writer's cap would not see their real size.
  it.each([
    [1e308, '1e+308'],
    [-1e300, '-1e+300'],
    [1e21, '1e+21'],
    [1e-300, '1e-300'],
    [-5e-7, '-5e-7'],
  ])('stores the number %s as its short text form', (value, text) => {
    expect(redactCredentials({ n: value, list: [value] })).toEqual({ n: text, list: [text] })
  })

  it.each([0, 12, 1.5, -12, 123456789012, 0.001, 0.000001, 1e20])('keeps %s a number', (value) => {
    expect(redactCredentials({ n: value })).toEqual({ n: value })
  })

  it('a body of 430 huge numbers is stored and stays far below the database limit', () => {
    const row = buildInboundRow(trace({ requestBody: { values: new Array(430).fill(1e308) } }), OK_ANSWER)
    expect((row.request_body as { values: unknown[] }).values).toHaveLength(430)
    expect(JSON.stringify(row.request_body).length).toBeLessThan(10000)
  })
})

// == The no-booking scrub (A-04) =====================================================================================

type Schema = { shape?: Record<string, Schema>; element?: Schema; unwrap?: () => Schema }

/** Every leaf path the payload schema declares, arrays written as "[]". */
function leafPaths(schema: Schema, path = ''): string[] {
  if (schema.shape) {
    return Object.entries(schema.shape).flatMap(([key, inner]) => leafPaths(inner, path ? `${path}.${key}` : key))
  }
  if (schema.element) return leafPaths(schema.element, `${path}[]`)
  if (schema.unwrap) return leafPaths(schema.unwrap(), path)
  return [path]
}

/** A payload holding one distinct sentinel at every leaf path. */
function payloadOf(paths: string[]): Record<string, unknown> {
  const root: Record<string, unknown> = {}
  for (const path of paths) {
    const parts = path.split('.')
    let at = root
    parts.forEach((part, i) => {
      const list = part.endsWith('[]')
      const key = list ? part.slice(0, -2) : part
      if (i === parts.length - 1) {
        at[key] = `<${path}>`
        return
      }
      if (list) at = ((at[key] ??= [{}]) as Record<string, unknown>[])[0]
      else at = (at[key] ??= {}) as Record<string, unknown>
    })
  }
  return root
}

// The allow-list of a request without a booking: path, a value in its shape, a value that is not (SWR-01).
const LISTED: ReadonlyArray<readonly [string, unknown, unknown]> = [
  ['transactionId', 'tx-9', 'john smith'],
  ['griddID', 'GRDD-1', 'jsmith@example.com'],
  ['preferredVehicleType', 'SEDAN', 'a black car for Mr Smith'],
  ['reservationType', 'QUOTE', 'for John Smith'],
  ['runType', 'P2P', 'call John'],
  ['totalTripDuration', 90, 'three hours with Smith'],
  ['passengerCount', '2', 'two'],
  ['luggageCount', 3, 'Smith bags'],
  ['affiliateReservation.requesterResNo', 'R-100:2', 'Smith/John 2027'],
  ['affiliateReservation.providerResNo', 'PRG-20261222-ABC', 'John Smith'],
  ['affiliateReservation.requesterId', 12345, 'jsmith@example.com'],
  ['affiliateReservation.providerId', 'prg.1', 'Mr Smith'],
  ['affiliateReservation.status', 'CONFIRMED', 'waiting for Mr Smith'],
  ['affiliateReservation.action', 'CANCEL', 'cancel, Smith is ill'],
  ['account.accountNumber', 'AC-77', 'John Smith'],
  ['locations.pickup.time', '2099-05-10T23:30', 'after lunch'],
  ['locations.dropOff.time', '23:30', 'when Mr Smith lands'],
  ['locations.stops[].time', '2099-05-10T23:30:00', 'John'],
  ['locations.pickup.locationType', 'AIRPORT', 'home of John Smith'],
  ['locations.dropOff.locationType', 'address', 'Smith house'],
  ['locations.stops[].locationType', 'HOTEL', "mum's flat"],
]
const LISTED_PATHS = LISTED.map(([path]) => path)

/** An object holding `value` at `path`; "[]" makes a list of one. */
function at(path: string, value: unknown): Record<string, unknown> {
  const root: Record<string, unknown> = {}
  const parts = path.split('.')
  let node = root
  parts.forEach((part, i) => {
    const list = part.endsWith('[]')
    const key = list ? part.slice(0, -2) : part
    if (i === parts.length - 1) node[key] = list ? [value] : value
    else if (list) node = (node[key] = [{}] as Record<string, unknown>[])[0]
    else node = node[key] = {} as Record<string, unknown>
  })
  return root
}

/** Every leaf of a scrubbed value. */
function leaves(value: unknown): unknown[] {
  if (value === null || typeof value !== 'object') return [value]
  return Object.values(value).flatMap(leaves)
}

/** A payload of the schema with a good value at every listed path and `<path>` everywhere else. */
function fullPayload(paths: string[]): Record<string, unknown> {
  const payload = payloadOf(paths)
  for (const [path, good] of LISTED) {
    const parts = path.split('.')
    let node: Record<string, unknown> = payload
    for (const part of parts.slice(0, -1)) {
      node = part.endsWith('[]')
        ? (node[part.slice(0, -2)] as Record<string, unknown>[])[0]
        : (node[part] as Record<string, unknown>)
    }
    node[parts[parts.length - 1]] = good
  }
  return payload
}

const request = (value: unknown) => scrubUnlinkedBody(value, 'request')

describe('scrubUnlinkedBody: the allow-list of a request (path and shape)', () => {
  const paths = leafPaths(GnetPayloadSchema as unknown as Schema)
  const unlisted = paths.filter((path) => !LISTED_PATHS.includes(path))

  it('has exactly the 21 paths of the contract', () => {
    expect(Object.keys(UNLINKED_REQUEST_PATHS).sort()).toEqual(LISTED_PATHS.map((p) => p.replace('[]', '')).sort())
    expect(LISTED).toHaveLength(21)
  })

  it('lists only paths the payload schema declares', () => {
    for (const path of LISTED_PATHS) expect(paths).toContain(path)
  })

  it.each(LISTED)('keeps %s in its shape', (path, good) => {
    expect(request(at(path, good))).toEqual(at(path, good))
  })

  it.each(LISTED)('replaces %s when the value has another shape', (path, _good, bad) => {
    expect(request(at(path, bad))).toEqual(at(path, NOT_STORED_MARKER))
  })

  // "Smithers" passes the id and the code shape, so only the path can be what replaces it.
  it.each(unlisted)('replaces the unlisted schema field %s', (path) => {
    expect(request(at(path, 'Smithers'))).toEqual(at(path, NOT_STORED_MARKER))
  })

  it('decides a full payload: listed values stay, every other leaf is the marker, arrays keep their length', () => {
    const payload = fullPayload(paths)
    const out = request(payload)
    const stored = JSON.stringify(out)
    for (const [, good] of LISTED) expect(stored).toContain(JSON.stringify(good))
    for (const path of unlisted) expect(stored).not.toContain(`<${path}>`)
    expect(leaves(out).filter((leaf) => leaf !== NOT_STORED_MARKER)).toHaveLength(LISTED.length)
    expect(leaves(out)).toHaveLength(leaves(payload).length)
  })

  it('stores none of the values of the review probe', () => {
    const body = {
      locations: {
        pickup: {
          address: 'John Smith, Vinohradska 12, apt 4, Praha',
          landmark: 'Ring bell NOVAK, tel +420 777 123 456',
          city: 'Mr Smith',
          zipCode: 'John',
        },
      },
      affiliateReservation: { requesterResNo: 'Smith/John 2027', requesterId: 'jsmith@example.com' },
      leadPassenger: { address: 'lead home' },
      traveler: { address: 'traveler home', city: 'c' },
    }
    const out = request(body)
    // 4 pickup values, 2 reservation values and the one entry the two unknown containers collapse into.
    expect(leaves(out)).toHaveLength(7)
    expect(new Set(leaves(out))).toEqual(new Set([NOT_STORED_MARKER]))
    expect(JSON.stringify(out)).not.toMatch(/Smith|NOVAK|777|lead|traveler|John|example/i)
  })

  it.each([
    'passengers', 'leadPassenger', 'passengerInfo', 'traveler', 'guest', 'customer', 'contact', 'booker', 'caller',
    'xq7Invented',
  ])('replaces every leaf of a person container under %s, listed keys included', (key) => {
    const person = {
      address: 'Home 1', transactionId: 'tx-9', time: '23:30', message: 'hi', success: true,
      locations: { pickup: { time: '23:30' } },
    }
    for (const body of [{ [key]: person }, { [key]: [person] }]) {
      expect(leaves(request(body))).toEqual(expect.arrayContaining([NOT_STORED_MARKER]))
      expect(new Set(leaves(request(body)))).toEqual(new Set([NOT_STORED_MARKER]))
    }
  })

  it('replaces the leaves of an object or an array under a listed path', () => {
    const body = { transactionId: ['tx-9', 'tx-10'], locations: { pickup: { time: { at: '23:30' } } } }
    const out = request(body)
    expect(leaves(out)).toHaveLength(3)
    expect(new Set(leaves(out))).toEqual(new Set([NOT_STORED_MARKER]))
  })

  it.each(['+420 777 123 456', '777-123-456', '00420777123456'])('replaces the phone number %s as a time', (phone) => {
    for (const path of ['locations.pickup.time', 'locations.dropOff.time', 'locations.stops[].time']) {
      expect(request(at(path, phone))).toEqual(at(path, NOT_STORED_MARKER))
    }
  })

  it.each([
    '2099-05-10T23:30 call 777123456',
    '2099-05-10T23:30:00 Smith',
    '2099-05-10T23:30:00.1234567Z',
    '2099-05-10T23:30:00\n777123456',
    '2099-05-10T23:30\n',
    '2099-05-10 23:30',
    '23:30 call John',
  ])('replaces %j as a time', (value) => {
    expect(isTimeValue(value)).toBe(false)
  })

  it.each([
    '2099-05-10T23:30', '2099-05-10T23:30:00', '2099-05-10T23:30:00.123Z', '2099-05-10T23:30:00+02:00',
    '2099-05-10T23:30:00-0500', '23:30', '23:30:59',
  ])('keeps the time %s', (value) => {
    expect(isTimeValue(value)).toBe(true)
    expect(request(at('locations.pickup.time', value))).toEqual(at('locations.pickup.time', value))
  })

  it('keeps every pickup time the Farm In tests send', () => {
    const source = readFileSync('tests/gnet-farmin.test.ts', 'utf8')
    const times = source.match(/\d{4}-\d{2}-\d{2}T[^'"`]+/g) ?? []
    expect(times.length).toBeGreaterThan(5)
    expect(times.filter((value) => !isTimeValue(value))).toEqual([])
  })

  it('answers the id shape at its edges', () => {
    expect(isIdValue('a'.repeat(200))).toBe(true)
    expect(isIdValue('a'.repeat(201))).toBe(false)
    expect(isIdValue(12345)).toBe(true)
    for (const bad of ['', '-abc', '.abc', 'a b', 'a@b', 'a/b', 1.5, -1, 1e308, true, null, {}]) {
      expect(isIdValue(bad)).toBe(false)
    }
  })

  it('answers the code shape at its edges', () => {
    expect(isCodeValue('VAN_MINI-2')).toBe(true)
    expect(isCodeValue('a'.repeat(50))).toBe(true)
    for (const bad of ['a'.repeat(51), '', 'a b', 'a.b', 'a@b', 7, true]) expect(isCodeValue(bad)).toBe(false)
  })

  it('answers the count shape at its edges', () => {
    for (const good of [0, 3, 2.5, 90, '0', '999999', '1.125']) expect(isCountValue(good)).toBe(true)
    // 420777123456 is a phone number sent as a JSON number.
    for (const bad of ['1000000', '1.1234', '', 'two', '1e3', ' 2', Infinity, NaN, 420777123456, true, null]) {
      expect(isCountValue(bad)).toBe(false)
    }
  })

  it('compares paths without case and separators', () => {
    const body = { TRANSACTION_ID: 't', Locations: { 'drop-off': { Location_Type: 'AIRPORT' } } }
    expect(request(body)).toEqual(body)
  })

  it('leaves null and keeps the redaction marker', () => {
    expect(request({ transactionId: null })).toEqual({ transactionId: null })
    expect(request({ locations: { pickup: { landmark: REDACTED_MARKER, address: null } } })).toEqual({
      locations: { pickup: { landmark: REDACTED_MARKER, address: null } },
    })
  })

  it('replaces a value that is not an object at all', () => {
    for (const value of ['tx-9', 7, true]) expect(request(value)).toBe(NOT_STORED_MARKER)
    expect(request(null)).toBeNull()
  })

  it('stores the request of a row without a booking through this scrub, and a linked one as it is', () => {
    const body = { transactionId: 'tx-9', locations: { pickup: { address: 'Home 1', time: '23:30' } } }
    expect(buildInboundRow(trace({ bookingId: null, requestBody: body }), OK_ANSWER).request_body).toEqual({
      transactionId: 'tx-9',
      locations: { pickup: { address: NOT_STORED_MARKER, time: '23:30' } },
    })
    expect(buildInboundRow(trace({ requestBody: body }), OK_ANSWER).request_body).toEqual(body)
  })

})

const answerSide = (value: unknown) => scrubUnlinkedBody(value, 'answer')

// Our own answer: key, a value in its shape, a value that is not.
const ANSWER_LISTED: ReadonlyArray<readonly [string, unknown, unknown]> = [
  ['success', true, 'true'],
  ['message', 'Pickup time is in the past', 42],
  ['reservationId', 'PRG-20261222-ABC', 'John Smith'],
  ['transactionId', 'tx-9', 'jsmith@example.com'],
  ['totalAmount', '88.84', '88.84 for Mr Smith'],
  ['currency', 'EUR', 'euro please'],
]

describe('scrubUnlinkedBody: the allow-list of our own answer', () => {
  it('has exactly the six paths of the contract', () => {
    expect(Object.keys(UNLINKED_ANSWER_PATHS).sort()).toEqual(ANSWER_LISTED.map(([path]) => path).sort())
  })

  it.each(ANSWER_LISTED)('keeps %s in its shape', (path, good) => {
    expect(answerSide({ [path]: good })).toEqual({ [path]: good })
  })

  it.each(ANSWER_LISTED)('replaces %s when the value has another shape', (path, _good, bad) => {
    expect(answerSide({ [path]: bad })).toEqual({ [path]: NOT_STORED_MARKER })
  })

  it('keeps a quote answer and a refusal whole', () => {
    const quote = { success: true, reservationId: 'PRG-1', totalAmount: '', transactionId: 't' }
    expect(answerSide(quote)).toEqual(quote)
    const refusal = { success: false, message: 'Vehicle type LIMO is not offered' }
    expect(answerSide(refusal)).toEqual(refusal)
  })

  it.each(['', '10', '10.5', 0, 88.84])('keeps the amount %j', (totalAmount) => {
    expect(answerSide({ totalAmount })).toEqual({ totalAmount })
  })

  it.each(['10.123', 'ten', ' 1', '1,00', NaN, Infinity])('replaces the amount %j', (totalAmount) => {
    expect(answerSide({ totalAmount })).toEqual({ totalAmount: NOT_STORED_MARKER })
  })

  it('replaces every added key', () => {
    expect(answerSide({ success: false, error: 'Smith', debug: 'Smith', 'Mr Smith': 'x' })).toEqual({
      success: false,
      error: NOT_STORED_MARKER,
      [UNKNOWN_KEY_PLACEHOLDER]: NOT_STORED_MARKER,
    })
  })

  it('keeps nothing of the answer paths below another key', () => {
    const out = answerSide({ passengers: [{ message: 'Mr Smith', transactionId: 't', success: true }] })
    expect(new Set(leaves(out))).toEqual(new Set([NOT_STORED_MARKER]))
  })
})

/** Every key name a schema declares, containers included. */
function keyNames(schema: Schema): string[] {
  if (schema.shape) return Object.entries(schema.shape).flatMap(([key, inner]) => [key, ...keyNames(inner)])
  if (schema.element) return keyNames(schema.element)
  if (schema.unwrap) return keyNames(schema.unwrap())
  return []
}

describe('scrubUnlinkedBody: key names', () => {
  const OWN_ANSWER_KEYS = [
    'success', 'message', 'reservationId', 'transactionId', 'totalAmount', 'currency', 'error',
  ]

  it('uses a fixed placeholder that is not a known key', () => {
    expect(UNKNOWN_KEY_PLACEHOLDER).toBe('[unknown key]')
    expect(UNLINKED_KNOWN_KEYS).not.toContain(UNKNOWN_KEY_PLACEHOLDER)
  })

  it('knows exactly the keys of the payload schema and of our own answers', () => {
    const declared = new Set([...keyNames(GnetPayloadSchema as unknown as Schema), ...OWN_ANSWER_KEYS])
    expect([...UNLINKED_KNOWN_KEYS].sort()).toEqual([...declared].sort())
  })

  it('keeps every key name of a full payload', () => {
    const payload = payloadOf(leafPaths(GnetPayloadSchema as unknown as Schema))
    const names = (value: unknown): string[] =>
      value === null || typeof value !== 'object'
        ? []
        : Object.entries(value).flatMap(([key, inner]) => [key, ...names(inner)])
    expect(names(request(payload))).toEqual(names(payload))
  })

  it('keeps a known name however it is written', () => {
    expect(Object.keys(request({ Pass_engers: [], 'FLIGHT-INFO': {} }) as object)).toEqual([
      'Pass_engers',
      'FLIGHT-INFO',
    ])
  })

  it.each([
    'Novakova', 'jsmith@example.com', '+420 777 123 456', 'call Mr Smith', 'leadPassenger', 'level', 'apiKey', '',
  ])('stores the unknown key %j under the placeholder with the marker', (key) => {
    for (const value of ['x', 7, null, { time: '23:30' }, ['tx-9']]) {
      expect(request({ [key]: value })).toEqual({ [UNKNOWN_KEY_PLACEHOLDER]: NOT_STORED_MARKER })
    }
  })

  it('collapses several unknown keys of one object into that one entry', () => {
    expect(request({ Novak: 'a', transactionId: 'tx-9', Smith: { address: 'b' } })).toEqual({
      [UNKNOWN_KEY_PLACEHOLDER]: NOT_STORED_MARKER,
      transactionId: 'tx-9',
    })
  })
})

describe('safeExchangeId', () => {
  it.each([
    ['tx-001', 'tx-001'],
    ['a'.repeat(200), 'a'.repeat(200)],
    ['GRDD_1.2:3', 'GRDD_1.2:3'],
    ['tx\u0000-1', 'tx-1'],
  ])('answers the cleaned text of %j', (value, expected) => {
    expect(safeExchangeId(value)).toBe(expected)
  })

  it.each<unknown>([
    'a'.repeat(201), '', 'John Smith', 'jsmith@example.com', '+420777123456', 'a/b', 12345, null, undefined, true,
    {}, ['tx-1'], Symbol('tx'), BigInt(1), { toString: () => { throw new Error('no') } },
  ])('answers null for case %#', (value) => {
    expect(safeExchangeId(value)).toBeNull()
  })
})

describe('the transaction id column', () => {
  const TYPED = 'Smith/John 2027'

  it('holds only an id in a row without a booking', () => {
    const unlinked = (transactionId: string) =>
      buildInboundRow(trace({ bookingId: null, transactionId }), OK_ANSWER).transaction_id
    expect(unlinked('tx-9')).toBe('tx-9')
    expect(unlinked(TYPED)).toBeNull()
    expect(outbound({ bookingId: null, transactionId: TYPED }).transaction_id).toBeNull()
    expect(outbound({ bookingId: null, transactionId: 'tx-9' }).transaction_id).toBe('tx-9')
  })

  it('holds the id as before in a row with a booking', () => {
    expect(buildInboundRow(trace({ transactionId: TYPED }), OK_ANSWER).transaction_id).toBe(TYPED)
    expect(outbound({ transactionId: TYPED }).transaction_id).toBe(TYPED)
  })
})

// The texts a partner could type; none has the shape of an id, a code, a count or a time.
const PROBES = [
  'John Smith', 'Vinohradska 12, apt 4', 'jsmith@example.com', '+420 777 123 456', 'Smith/John 2027',
  'Ring bell NOVAK',
]

/** Small seeded generator, so a failing case can be repeated. */
function generator(seed: number) {
  let state = seed
  const next = (n: number) => {
    state = (state * 48271) % 2147483647
    return state % n
  }
  const pick = <T,>(list: readonly T[]) => list[next(list.length)]
  const value = (depth: number): unknown => {
    const kind = depth > 4 ? 0 : next(4)
    if (kind === 1) return Array.from({ length: next(3) }, () => value(depth + 1))
    if (kind >= 2) {
      return Object.fromEntries(
        Array.from({ length: 1 + next(4) }, () => [
          next(4) === 0 ? pick(PROBES) : pick(UNLINKED_KNOWN_KEYS),
          value(depth + 1),
        ]),
      )
    }
    return pick(PROBES)
  }
  return value
}

describe('payloads that are not the shape of the schema', () => {
  it.each([
    ['a top-level array', ['John Smith', { transactionId: 'Jane Doe' }]],
    ['a text', 'John Smith'],
    ['a number', 420777123456],
    ['null', null],
    ['arrays of arrays', [[[['John Smith', [{ 'John Smith': 'x' }]]]]]],
    ['a __proto__ key', JSON.parse('{"__proto__":{"John Smith":"Jane Doe"},"runType":"Jane Doe"}')],
    ['70 levels', Array.from({ length: 70 }).reduce((inner) => ({ stops: inner, note: 'John Smith' }), 'Jane Doe')],
  ])('keeps no input text of %s', (_name, body) => {
    for (const side of ['request', 'answer'] as const) {
      const out = scrubUnlinkedBody(body, side)
      expect(JSON.stringify(out)).not.toMatch(/John|Jane|420777/)
      if (out !== null && typeof out === 'object' && !Array.isArray(out)) {
        expect(Object.getPrototypeOf(out)).toBe(Object.prototype)
      }
    }
  })

  it('keeps no probe text of 500 generated payloads', () => {
    const value = generator(20261222)
    let placed = 0
    for (let i = 0; i < 500; i += 1) {
      const body = value(0)
      const input = JSON.stringify(body)
      placed += PROBES.filter((probe) => input.includes(probe)).length
      const row = buildInboundRow(
        trace({ bookingId: null, requestBody: body, transactionId: PROBES[i % PROBES.length] }),
        null,
      )
      const stored = JSON.stringify(row)
      for (const probe of PROBES) expect(stored).not.toContain(probe)
    }
    expect(placed).toBeGreaterThan(500)
  })
})

describe('rows with and without a booking', () => {
  const request = { transactionId: 'tx-9', notes: [{ context: 'driver', message: 'Mr Smith +420 777 000 000' }] }
  const answer = { status: 200, body: { success: false, message: 'Invalid payload schema' } }

  it('stores no note text of a request that has no booking, and keeps our answer message', () => {
    const row = buildInboundRow(trace({ kind: 'invalid', bookingId: null, requestBody: request }), answer)
    expect(row.request_body).toEqual({
      transactionId: 'tx-9',
      notes: [{ context: NOT_STORED_MARKER, message: NOT_STORED_MARKER }],
    })
    expect(row.response_body).toEqual({ success: false, message: 'Invalid payload schema' })
    expect(row.message).toBe('Invalid payload schema')
    for (const personal of ['Smith', '777', '420']) expect(JSON.stringify(row)).not.toContain(personal)
  })

  it('scrubs a top-level message of a request and everything under notes of an answer', () => {
    const row = buildInboundRow(trace({ bookingId: null, requestBody: { message: 'Mr Smith' } }), {
      status: 200,
      body: { success: false, notes: [{ message: 'Mr Smith' }] },
    })
    expect(row.request_body).toEqual({ message: NOT_STORED_MARKER })
    expect(row.response_body).toEqual({ success: false, notes: [{ message: NOT_STORED_MARKER }] })
    expect(JSON.stringify(row)).not.toContain('Smith')
  })

  it('keeps the full bodies of a row with a booking, credentials excepted', () => {
    const row = buildInboundRow(trace({ requestBody: { ...request, apiKey: 'k-123' } }), answer)
    expect(row.request_body).toEqual({ ...request, apiKey: REDACTED_MARKER })
  })

  it('redacts both bodies of an attempt', () => {
    const row = outbound({ attempt: attempt({ body: { token: 'abc' }, responseText: '{"authToken":"xyz"}' }) })
    expect(row.request_body).toEqual({ token: REDACTED_MARKER })
    expect(row.response_body).toEqual({ authToken: REDACTED_MARKER })
  })

  it('scrubs both bodies of an attempt without a booking with the request side', () => {
    const row = outbound({
      bookingId: null,
      attempt: attempt({
        body: { chauffeur: { firstName: 'John' }, status: 'ASSIGNED' },
        responseText: '{"message":"Mr Smith","success":true}',
      }),
    })
    expect(row.request_body).toEqual({ [UNKNOWN_KEY_PLACEHOLDER]: NOT_STORED_MARKER, status: NOT_STORED_MARKER })
    expect(row.response_body).toEqual({ message: NOT_STORED_MARKER, success: NOT_STORED_MARKER })
    expect(outbound({ bookingId: null, attempt: attempt({ responseText: 'Mr Smith' }) }).response_body).toBe(
      NOT_STORED_MARKER,
    )
  })
})

// == Hostile shapes ==================================================================================================

/** `levels` objects inside one another, the innermost holding a leaf. */
function nest(levels: number): unknown {
  let value: unknown = 'leaf'
  for (let i = 0; i < levels; i += 1) value = { stops: value }
  return value
}

const AS_SENT = ['__proto__', 'constructor', 'prototype']

describe.each([
  ['redactCredentials', (value: unknown) => redactCredentials(value), AS_SENT],
  ['scrubUnlinkedBody request', (value: unknown) => scrubUnlinkedBody(value, 'request'), [UNKNOWN_KEY_PLACEHOLDER]],
  ['scrubUnlinkedBody answer', (value: unknown) => scrubUnlinkedBody(value, 'answer'), [UNKNOWN_KEY_PLACEHOLDER]],
])('hostile shapes: %s', (_name, walk, protoKeys) => {
  it('walks 64 levels and replaces anything deeper with one marker', () => {
    expect(JSON.stringify(walk(nest(64)))).not.toContain(TOO_DEEP_MARKER)
    const deep = JSON.stringify(walk(nest(65)))
    expect(deep).toContain(TOO_DEEP_MARKER)
    expect(deep).not.toContain('leaf')
    expect(deep.split('{').length - 1).toBe(64)
  })

  it('does not throw on 50000 characters of nested brackets', () => {
    const value = JSON.parse('['.repeat(25000) + ']'.repeat(25000))
    expect(() => JSON.stringify(walk(value))).not.toThrow()
    expect(JSON.stringify(walk(value))).toContain(TOO_DEEP_MARKER)
  })

  it.each([null, undefined, 0, 7, '', 'text', true, [], [null, 1, 'a'], {}])('does not throw on %o', (value) => {
    expect(() => walk(value)).not.toThrow()
  })

  it('never sets a prototype from __proto__, constructor or prototype', () => {
    const input = JSON.parse('{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":2}},"prototype":3}')
    const out = walk(input) as Record<string, unknown>
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype)
    expect(Object.keys(out)).toEqual(protoKeys)
    expect((out as { polluted?: unknown }).polluted).toBeUndefined()
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined()
  })

  it('never mutates the input and returns new objects', () => {
    const input = { token: 'a', notes: [{ message: 'b' }], list: [{ passengers: ['c'] }] }
    const before = JSON.stringify(input)
    const out = walk(input)
    expect(JSON.stringify(input)).toBe(before)
    expect(out).not.toBe(input)
  })

  it('removes the characters the database refuses, from keys and strings', () => {
    const out = JSON.stringify(walk({ 'mess\u0000age': 'a\u0000b\uD800', success: 'ok\uDC00', city: 'Brno 🚗\u0000' }))
    expect(out).not.toContain('\\u0000')
    expect(out).not.toMatch(/\\ud[89a-f]/i)
    expect(out).toContain('"message"')
  })
})

// == A driver position (Phase 101, D-26, D-27, D-29) =================================================================

function positionInput(over: Partial<PositionExchangeInput> = {}): PositionExchangeInput {
  return {
    bookingId: 'b-1',
    transactionId: 'tx-1',
    locationDateTime: '2026-12-22T09:15:30Z',
    startedAt: RECEIVED,
    httpStatus: 200,
    ok: true,
    answerText: '{"status":"OK"}',
    ...over,
  }
}

describe('buildPositionRow: one call to the location service, without the position', () => {
  it('builds the row of one send', () => {
    expect(buildPositionRow(positionInput())).toEqual({
      booking_id: 'b-1',
      transaction_id: 'tx-1',
      direction: 'out',
      kind: 'position_push',
      http_status: 200,
      success: true,
      message: 'POSITION OK',
      request_body: {
        transactionId: 'tx-1',
        latitude: REDACTED_MARKER,
        longitude: REDACTED_MARKER,
        locationDateTime: '2026-12-22T09:15:30Z',
      },
      response_body: { status: 'OK' },
      created_at: '2026-12-22T09:15:30.123Z',
    })
  })

  it('has no way to take a coordinate: extra properties of the input reach no column', () => {
    const extra = { lat: 50.712345, lng: 14.798765, latitude: 50.723456, longitude: 14.787654 }
    const text = JSON.stringify(buildPositionRow({ ...positionInput(), ...extra }))
    for (const value of Object.values(extra)) expect(text).not.toContain(String(value))
  })

  it.each([
    [true, 200, 'POSITION OK'],
    [false, 403, 'POSITION Failed'],
    [false, null, 'POSITION No answer'],
  ])('ok %s with status %s reads %s', (ok, httpStatus, message) => {
    const row = buildPositionRow(positionInput({ ok, httpStatus, answerText: null }))
    expect(row).toMatchObject({ success: ok, http_status: httpStatus, message, response_body: null })
  })

  it('does not throw on a start time that is not a date', () => {
    expect(() => buildPositionRow(positionInput({ startedAt: new Date('nonsense') }))).not.toThrow()
  })
})

const positionKept = (answerText: string | null, secrets?: string[]) =>
  buildPositionRow(positionInput({ ok: false, httpStatus: 400, answerText }), { secrets })

describe('buildPositionRow: what stays of GNet\'s answer', () => {
  const stored = (answer: unknown) => positionKept(JSON.stringify(answer)).response_body
  const unknown = { [UNKNOWN_KEY_PLACEHOLDER]: NOT_STORED_MARKER }

  it('keeps the error text', () => {
    expect(stored({ error: 'Trip not found' })).toEqual({ error: 'Trip not found' })
  })

  it('keeps the status word and no part of another key', () => {
    const row = positionKept(JSON.stringify({ status: 'OK', extra: { latitude: 50.123456 } }))
    expect(row.response_body).toEqual({ status: 'OK', ...unknown })
    expect(JSON.stringify(row)).not.toContain('50.123456')
    expect(JSON.stringify(row)).not.toContain('extra')
  })

  it('stores no name of an unknown key, so a key cannot carry a position either', () => {
    const row = positionKept(JSON.stringify({ '50.123456': '14.654321', Status: 'OK', latitude: 50.765432 }))
    expect(row.response_body).toEqual(unknown)
    for (const number of ['50.123456', '14.654321', '50.765432']) expect(JSON.stringify(row)).not.toContain(number)
  })

  it.each([
    ['latitude 50.123456 is invalid', `latitude ${REDACTED_MARKER} is invalid`],
    ['bad point -33.8688,151.2093.', `bad point ${REDACTED_MARKER},${REDACTED_MARKER}.`],
    ['bad point 50,123456', `bad point ${REDACTED_MARKER}`],
    ['lat=50.1 lon=14.4', `lat=${REDACTED_MARKER} lon=${REDACTED_MARKER}`],
    ['point .500001 rejected', `point ${REDACTED_MARKER} rejected`],
    ['code 403 for trip 7', 'code 403 for trip 7'],
  ])('masks every decimal number in the error text: %s', (error, kept) => {
    expect(stored({ error })).toEqual({ error: kept })
  })

  it('cuts a long error text to 200 characters, by code points', () => {
    const { error } = stored({ error: '😀'.repeat(300) }) as { error: string }
    expect(Array.from(error)).toHaveLength(200)
    expect(error).toBe('😀'.repeat(200))
  })

  it('masks before it cuts, so no part of a number at the cut survives', () => {
    const { error } = stored({ error: `${'x'.repeat(196)}50.123456` }) as { error: string }
    expect(error).not.toContain('50')
    expect(Array.from(error)).toHaveLength(200)
  })

  it('keeps no character the database refuses', () => {
    expect(stored({ error: 'no\u0000pe' })).toEqual({ error: 'nope' })
  })

  it.each([
    ['a sentence', 'Accepted at the pickup'],
    ['a number', 50.123456],
    ['an object', { latitude: 50.123456 }],
    ['a text with a decimal number', '50.123456'],
    ['51 characters', 'A'.repeat(51)],
  ])('does not keep a status that is %s', (_name, status) => {
    expect(stored({ status })).toEqual({ status: NOT_STORED_MARKER })
  })

  it.each([
    ['a number', 50.123456],
    ['an object', { latitude: 50.123456 }],
    ['a list', [50.123456]],
  ])('does not keep an error that is %s', (_name, error) => {
    expect(stored({ error })).toEqual({ error: NOT_STORED_MARKER })
  })

  it.each([
    ['plain text', 'Bad Request: 50.123456'],
    ['an HTML page', '<html><body>50.123456</body></html>'],
    ['a JSON array', '[{"latitude":50.123456}]'],
    ['a number', '50.123456'],
    ['a boolean', 'true'],
    ['a JSON text', '"50.123456"'],
    ['a cut answer', '{"error":"latitude 50.1234'],
  ])('does not store an answer that is %s', (_name, answerText) => {
    expect(positionKept(answerText).response_body).toBe(NOT_STORED_MARKER)
  })

  it.each([null, '', 'null'])('stores no answer for %j', (answerText) => {
    expect(positionKept(answerText).response_body).toBeNull()
  })

  it('reads an answer held in a JSON text like the object it is', () => {
    const wrapped = JSON.stringify(JSON.stringify({ error: 'Trip not found', latitude: 50.123456 }))
    expect(positionKept(wrapped).response_body).toEqual({ error: 'Trip not found', ...unknown })
  })

  it('replaces a value of our own credentials and a credential written out in the error', () => {
    const secret = 'uid-Invented-0003'
    const row = positionKept(JSON.stringify({ status: secret, error: `user ${secret} refused, password=inv3nted-pw` }), [
      secret,
    ])
    expect(row.response_body).toEqual({
      status: NOT_STORED_MARKER,
      error: `user ${REDACTED_MARKER} refused, password=${REDACTED_MARKER}`,
    })
    expect(JSON.stringify(row)).not.toContain(secret)
    expect(JSON.stringify(row)).not.toContain('inv3nted-pw')
  })

  it.each(['2026-12-22T09:15:30', '2026-12-22T09:15:30.123Z', '2026-12-22T09:15:30+01:00', '50.123456', ''])(
    'does not keep a locationDateTime of the form %j',
    (locationDateTime) => {
      const row = buildPositionRow(positionInput({ locationDateTime }))
      expect(row.request_body).toMatchObject({ locationDateTime: NOT_STORED_MARKER })
    },
  )

  it('stays under the body cap and holds no key of ours', () => {
    const huge = JSON.stringify({ error: 'x'.repeat(100_000), [TOO_LARGE_MARKER_KEY]: true, [`k${'y'.repeat(70_000)}`]: 1 })
    const row = buildPositionRow(positionInput({ transactionId: 't'.repeat(300), answerText: huge }))
    for (const body of [row.request_body, row.response_body]) {
      expect(capBody(body)).toBe(body)
      expect(JSON.stringify(body)).not.toContain(RESERVED_KEY_PREFIX)
    }
    expect(row.transaction_id).toBeNull()
    expect(row.request_body).toMatchObject({ transactionId: null })
  })
})
