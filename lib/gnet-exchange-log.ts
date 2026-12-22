/**
 * Phase 100: everything the GNet exchange log decides without a database - what a kind is, what a stored row holds,
 * how large a body may be and how an exchange is described. Pure and client-safe: no server imports, no I/O.
 * The writers live in lib/gnet-exchange-writer.ts, the readers in lib/gnet-exchange-read.ts.
 *
 * Nothing here reads a header: a Farm In trace has no header field and a push attempt has no token field (D-20).
 */

// == Kinds ===========================================================================================================

export const INBOUND_EXCHANGE_KINDS = ['new', 'update', 'cancel', 'quote', 'invalid'] as const
export type InboundExchangeKind = (typeof INBOUND_EXCHANGE_KINDS)[number]

/** One per kind of ledger row (gnet_status_pushes.kind). */
export const OUTBOUND_EXCHANGE_KINDS = ['status_push', 'status_update'] as const
export type OutboundExchangeKind = (typeof OUTBOUND_EXCHANGE_KINDS)[number]

export type ExchangeKind = InboundExchangeKind | OutboundExchangeKind
export type ExchangeDirection = 'in' | 'out'

/** Every value of gnet_exchange_log.kind the writers use (the column pattern is ^[a-z_]{1,40}$). */
export const EXCHANGE_KIND_LABELS: Record<ExchangeKind, string> = {
  new: 'New reservation',
  update: 'Update',
  cancel: 'Cancel',
  quote: 'Quote',
  invalid: 'Invalid request',
  status_push: 'Status',
  status_update: 'Details update',
}

/** A stored kind without a label is shown as stored, with "_" read as a space. */
export function exchangeKindLabel(kind: string): string {
  return Object.prototype.hasOwnProperty.call(EXCHANGE_KIND_LABELS, kind)
    ? EXCHANGE_KIND_LABELS[kind as ExchangeKind]
    : kind.replace(/_/g, ' ')
}

export function outboundExchangeKind(ledgerKind: 'status' | 'update'): OutboundExchangeKind {
  return ledgerKind === 'update' ? 'status_update' : 'status_push'
}

// == Redaction and scrub =============================================================================================

export type ScrubSide = 'request' | 'answer'

export function redactCredentials(value: unknown): unknown {
  return value
}

export function scrubUnlinkedBody(value: unknown, _side: ScrubSide): unknown {
  return value
}

// == Size cap ========================================================================================================

/**
 * D-20: the writer's cap, measured on the compact JSON in UTF-8 bytes. The database limit is the CHECK of migration 119
 * (131072 bytes of the jsonb text form). This cap makes hitting the CHECK rare, not impossible: the text form adds
 * spaces, and a number such as 1e308 is stored with all its digits. A row the CHECK refuses is not stored and the
 * writer logs a code (D-21).
 */
export const EXCHANGE_BODY_MAX_BYTES = 64_000

export type TruncatedBody = { truncated: true; bytes: number }

/** null means "no body". A body above the cap is replaced whole, never cut. Never throws. */
export function capBody(value: unknown): unknown {
  if (value === undefined || value === null) return null
  let json: string | undefined
  try {
    json = JSON.stringify(value)
  } catch {
    return null
  }
  if (json === undefined) return null
  const bytes = new TextEncoder().encode(json).length
  return bytes > EXCHANGE_BODY_MAX_BYTES ? ({ truncated: true, bytes } satisfies TruncatedBody) : value
}

// == Rows ============================================================================================================

/** The column limits of gnet_exchange_log (migration 107). */
export const EXCHANGE_MESSAGE_MAX_CHARS = 1000
const TRANSACTION_ID_MAX_CHARS = 200

/** What the Farm In route learns about one request while it handles it. */
export type FarmInTrace = {
  authenticated: boolean
  kind: InboundExchangeKind
  transactionId: string | null
  bookingId: string | null
  /** The parsed request; undefined when it was not valid JSON. */
  requestBody: unknown
  receivedAt: Date
}

export function newFarmInTrace(): FarmInTrace {
  return {
    authenticated: false,
    kind: 'invalid',
    transactionId: null,
    bookingId: null,
    requestBody: undefined,
    receivedAt: new Date(),
  }
}

/** Our answer to GNet as the writer read it; null when the handler threw. */
export type InboundAnswer = { status: number; body: unknown } | null

/** One HTTP attempt of a push, as the client's observer reports it. */
export type ExchangeAttempt = {
  startedAt: Date
  /** The object that was serialised to the wire. */
  body: unknown
  /** null for a network failure. */
  httpStatus: number | null
  ok: boolean
  responseText: string | null
}

/** One row as it is inserted into gnet_exchange_log. */
export type ExchangeLogInsert = {
  booking_id: string | null
  transaction_id: string | null
  direction: ExchangeDirection
  kind: ExchangeKind
  http_status: number | null
  success: boolean
  message: string | null
  request_body: unknown
  response_body: unknown
  created_at: string
}

/** D-20 and A-04: redacted always, scrubbed when there is no booking, then capped. */
function storedBody(value: unknown, bookingId: string | null, side: ScrubSide): unknown {
  const redacted = redactCredentials(value)
  return capBody(bookingId ? redacted : scrubUnlinkedBody(redacted, side))
}

function storedTransactionId(id: string | null): string | null {
  return id && id.length <= TRANSACTION_ID_MAX_CHARS ? id : null
}

/** The row's time is passed in, so two late writes still list in the order of the exchange. */
function storedTime(at: Date): string {
  return (Number.isNaN(at.getTime()) ? new Date() : at).toISOString()
}

function field(body: unknown, key: string): unknown {
  return body !== null && typeof body === 'object' ? (body as Record<string, unknown>)[key] : undefined
}

export function buildInboundRow(trace: FarmInTrace, answer: InboundAnswer): ExchangeLogInsert {
  const answerMessage = field(answer?.body, 'message')
  let message = typeof answerMessage === 'string' ? answerMessage : null
  if (answer === null) message = 'exception'
  else if (trace.requestBody === undefined) message = 'invalid_json'

  return {
    booking_id: trace.bookingId,
    transaction_id: storedTransactionId(trace.transactionId),
    direction: 'in',
    kind: trace.kind,
    http_status: answer === null ? 500 : answer.status,
    success: field(answer?.body, 'success') === true,
    // Cut by code points, which is what the column CHECK counts.
    message: message === null ? null : Array.from(message).slice(0, EXCHANGE_MESSAGE_MAX_CHARS).join(''),
    request_body: storedBody(trace.requestBody, trace.bookingId, 'request'),
    response_body: storedBody(answer?.body, trace.bookingId, 'answer'),
    created_at: storedTime(trace.receivedAt),
  }
}

/** GNet's answer is stored as data: parsed when it is JSON, else the text itself. */
function parseAnswerText(text: string | null): unknown {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

export function buildOutboundRow(input: {
  bookingId: string | null
  transactionId: string | null
  /** The kind and the push code of the ledger row. */
  kind: 'status' | 'update'
  code: string
  attempt: ExchangeAttempt
}): ExchangeLogInsert {
  const { bookingId, attempt } = input
  const result = exchangeResult({ direction: 'out', success: attempt.ok, httpStatus: attempt.httpStatus })
  return {
    booking_id: bookingId,
    transaction_id: storedTransactionId(input.transactionId),
    direction: 'out',
    kind: outboundExchangeKind(input.kind),
    http_status: attempt.httpStatus,
    success: attempt.ok,
    // Our own words only; GNet's text never becomes the message.
    message: `${input.code} ${result}`,
    // A push always has a booking; should one ever lack it, both bodies take the stricter request side.
    request_body: storedBody(attempt.body, bookingId, 'request'),
    response_body: storedBody(parseAnswerText(attempt.responseText), bookingId, 'request'),
    created_at: storedTime(attempt.startedAt),
  }
}

// == Reading =========================================================================================================

export type ExchangeResult = 'OK' | 'Refused' | 'Error' | 'Failed' | 'No answer'

/** The one result word every surface shows (100-UI-SPEC.md "Derived values"). */
export function exchangeResult(row: {
  direction: ExchangeDirection
  success: boolean | null
  httpStatus: number | null
}): ExchangeResult {
  if (row.success === true) return 'OK'
  if (row.direction === 'out') return row.httpStatus === null ? 'No answer' : 'Failed'
  return row.httpStatus !== null && row.httpStatus < 500 ? 'Refused' : 'Error'
}

/** D-24: a data erasure leaves the row and empties its request, answer and message. */
export function isErasedExchange(row: {
  request_body?: unknown
  response_body?: unknown
  message?: string | null
}): boolean {
  return (row.request_body ?? null) === null && (row.response_body ?? null) === null && !row.message
}

export type BodyView =
  | { state: 'json'; value: unknown }
  | { state: 'none' }
  | { state: 'too_large'; bytes: number }
  | { state: 'erased' }

/** What the admin is told about a stored body. Decided here, never guessed by the browser. */
export function bodyView(stored: unknown, rowErased: boolean): BodyView {
  if (rowErased) return { state: 'erased' }
  if (stored === null || stored === undefined) return { state: 'none' }
  const bytes = field(stored, 'bytes')
  if (field(stored, 'truncated') === true && typeof bytes === 'number' && Object.keys(stored as object).length === 2) {
    return { state: 'too_large', bytes }
  }
  return { state: 'json', value: stored }
}

/** A row of an exchange list; never carries a body. */
export type ExchangeRow = {
  id: string
  at: string
  direction: ExchangeDirection
  kind: string
  transactionId: string | null
  httpStatus: number | null
  success: boolean | null
  message: string | null
  erased: boolean
}

/** A row of the Exchange log tab. */
export type ExchangeLogRow = ExchangeRow & { bookingReference: string | null }
