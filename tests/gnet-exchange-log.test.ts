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
  redactCredentials,
  scrubUnlinkedBody,
  NOT_STORED_MARKER,
  REDACTED_MARKER,
  TOO_DEEP_MARKER,
  UNLINKED_KEEP_KEYS_ANSWER,
  UNLINKED_KEEP_KEYS_REQUEST,
  type ExchangeAttempt,
  type FarmInTrace,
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

  it.each([
    'Basic dXNlcjpwYXNz',
    'Bearer abc.def.ghi',
    'bearer abc',
    '  BASIC dXNlcjpwYXNz  ',
    'Bearer eyJhbGciOiJIUzI1NiJ9.e30.sig was refused',
  ])('redacts the value %s whatever its key', (value) => {
    expect(redactCredentials({ note: value, list: [value] })).toEqual({ note: REDACTED_MARKER, list: [REDACTED_MARKER] })
    expect(redactCredentials(value)).toBe(REDACTED_MARKER)
  })

  it.each(['Basic transfer to the airport', 'Bearer of this voucher', 'Basic', 'We need a basic sedan'])(
    'keeps the sentence "%s"',
    (value) => {
      expect(redactCredentials({ note: value })).toEqual({ note: value })
    },
  )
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

const location = (prefix: string) =>
  [
    'address', 'lat', 'lon', 'locationType', 'country', 'city', 'state', 'zipCode', 'landmark', 'time',
    'flightInfo.airlineCode', 'flightInfo.flightNumber',
  ].map((key) => `${prefix}.${key}`)

// The keys of the GNet payload that carry no personal data: they are the evidence of a refused request and a quote.
const KEPT_PATHS = [
  'griddID', 'transactionId', 'preferredVehicleType', 'runType', 'totalTripDuration', 'passengerCount',
  'reservationType', 'luggageCount',
  ...location('locations.pickup'),
  ...location('locations.dropOff'),
  ...location('locations.stops[]'),
  'affiliateReservation.requesterResNo', 'affiliateReservation.providerResNo', 'affiliateReservation.requesterId',
  'affiliateReservation.providerId', 'affiliateReservation.action',
]

// Names, phones, e-mails and free note text.
const PERSONAL_PATHS = [
  'notes[].context', 'notes[].message',
  'passengers[].firstName', 'passengers[].middleName', 'passengers[].lastName', 'passengers[].email',
  'passengers[].phoneNumber', 'passengers[].phones[].number', 'passengers[].phones[].type',
  'passengers[].commentsForDriver', 'passengers[].commentsForDispatcher',
  'locations.pickup.specialInstructions', 'locations.dropOff.specialInstructions',
  'locations.stops[].specialInstructions', 'specialInstructions', 'namesignInstructions',
  'account.accountName', 'account.callerName',
]

// Not personal, but not needed as evidence either: not on the list, so not stored.
const OTHER_PATHS = ['account.accountNumber', 'affiliateReservation.status']

describe('scrubUnlinkedBody: the keep-lists', () => {
  const paths = leafPaths(GnetPayloadSchema as unknown as Schema)

  it('decides every leaf the payload schema declares', () => {
    expect([...paths].sort()).toEqual([...KEPT_PATHS, ...PERSONAL_PATHS, ...OTHER_PATHS].sort())
  })

  it('keeps exactly the non-personal leaves of a full payload, with every key and array in place', () => {
    const payload = payloadOf(paths)
    const out = JSON.stringify(scrubUnlinkedBody(payload, 'request'))
    for (const path of KEPT_PATHS) expect(out).toContain(`<${path}>`)
    for (const path of [...PERSONAL_PATHS, ...OTHER_PATHS]) expect(out).not.toContain(`<${path}>`)
    // Same shape: only the values differ.
    expect(out.replace(/"(<[^"]*>|\[not stored\])"/g, '0')).toBe(JSON.stringify(payload).replace(/"<[^"]*>"/g, '0'))
  })

  it('puts neither message nor context on the request list', () => {
    const request = UNLINKED_KEEP_KEYS_REQUEST.map((k) => k.toLowerCase())
    expect(request).not.toContain('message')
    expect(request).not.toContain('context')
  })

  it('holds only the keys of our own answer on the answer list', () => {
    expect([...UNLINKED_KEEP_KEYS_ANSWER]).toEqual(['success', 'message', 'reservationId', 'transactionId', 'totalAmount'])
    const answer = { success: true, message: 'ok', reservationId: 'PRG-1', transactionId: 't', totalAmount: '10.00' }
    expect(scrubUnlinkedBody(answer, 'answer')).toEqual(answer)
    expect(scrubUnlinkedBody({ name: 'Mr Smith' }, 'answer')).toEqual({ name: NOT_STORED_MARKER })
  })

  it('compares keys without case and separators', () => {
    expect(scrubUnlinkedBody({ TRANSACTION_ID: 't', 'grid-d.id': 'g' }, 'request')).toEqual({
      TRANSACTION_ID: 't',
      'grid-d.id': 'g',
    })
  })

  it('replaces every other string, number and boolean leaf, and leaves null', () => {
    expect(scrubUnlinkedBody({ a: 'x', b: 1, c: false, d: null, e: ['y', 2], f: {} }, 'request')).toEqual({
      a: NOT_STORED_MARKER,
      b: NOT_STORED_MARKER,
      c: NOT_STORED_MARKER,
      d: null,
      e: [NOT_STORED_MARKER, NOT_STORED_MARKER],
      f: {},
    })
  })

  it('does not keep a value through an array or an object under a listed key', () => {
    expect(scrubUnlinkedBody({ address: ['Mr Smith'], time: { name: 'Mr Smith' } }, 'request')).toEqual({
      address: [NOT_STORED_MARKER],
      time: { name: NOT_STORED_MARKER },
    })
  })

  it.each([
    'notes', 'note', 'passengers', 'passenger', 'phones', 'phone', 'contact', 'emergencyContact', 'contact_info',
    'booker', 'bookerDetails', 'caller', 'callerName',
  ])('replaces everything under %s, listed keys included, on both sides', (key) => {
    const body = { [key]: [{ address: 'Home 1', message: 'call me', success: true, deeper: { city: 'Brno' } }] }
    const scrubbed = {
      [key]: [
        {
          address: NOT_STORED_MARKER,
          message: NOT_STORED_MARKER,
          success: NOT_STORED_MARKER,
          deeper: { city: NOT_STORED_MARKER },
        },
      ],
    }
    expect(scrubUnlinkedBody(body, 'request')).toEqual(scrubbed)
    expect(scrubUnlinkedBody(body, 'answer')).toEqual(scrubbed)
  })

  it('keeps the redaction marker visible', () => {
    expect(scrubUnlinkedBody(redactCredentials({ password: 'x' }), 'request')).toEqual({ password: REDACTED_MARKER })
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
    expect(row.request_body).toEqual({ chauffeur: { firstName: NOT_STORED_MARKER }, status: NOT_STORED_MARKER })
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
  for (let i = 0; i < levels; i += 1) value = { level: value }
  return value
}

describe.each([
  ['redactCredentials', (value: unknown) => redactCredentials(value)],
  ['scrubUnlinkedBody request', (value: unknown) => scrubUnlinkedBody(value, 'request')],
  ['scrubUnlinkedBody answer', (value: unknown) => scrubUnlinkedBody(value, 'answer')],
])('hostile shapes: %s', (_name, walk) => {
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

  it('treats __proto__, constructor and prototype as plain keys', () => {
    const input = JSON.parse('{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":2}},"prototype":3}')
    const out = walk(input) as Record<string, unknown>
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype)
    expect(Object.keys(out)).toEqual(['__proto__', 'constructor', 'prototype'])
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
