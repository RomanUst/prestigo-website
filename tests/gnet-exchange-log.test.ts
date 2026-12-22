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
  UNLINKED_REQUEST_PATHS,
  isCodeValue,
  isCountValue,
  isIdValue,
  isTimeValue,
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
    expect(leaves(out)).toHaveLength(9)
    expect(new Set(leaves(out))).toEqual(new Set([NOT_STORED_MARKER]))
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

  it('holds only the keys of our own answer on the answer list', () => {
    expect([...UNLINKED_KEEP_KEYS_ANSWER]).toEqual(['success', 'message', 'reservationId', 'transactionId', 'totalAmount'])
    const answer = { success: true, message: 'ok', reservationId: 'PRG-1', transactionId: 't', totalAmount: '10.00' }
    expect(scrubUnlinkedBody(answer, 'answer')).toEqual(answer)
    expect(scrubUnlinkedBody({ name: 'Mr Smith' }, 'answer')).toEqual({ name: NOT_STORED_MARKER })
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
