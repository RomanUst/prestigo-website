/**
 * Phase 100: everything the GNet exchange log decides without a database - what a kind is, what a stored row holds,
 * how large a body may be and how an exchange is described. Pure and client-safe: no server imports, no I/O.
 * The writers live in lib/gnet-exchange-writer.ts, the readers in lib/gnet-exchange-read.ts.
 *
 * Nothing here reads a header: a Farm In trace has no header field and a push attempt has no token field (D-20).
 */

import { stripUnsafeText } from '@/lib/gnet-farmin-schema'

// == Kinds ===========================================================================================================

export const INBOUND_EXCHANGE_KINDS = ['new', 'update', 'cancel', 'quote', 'invalid'] as const
export type InboundExchangeKind = (typeof INBOUND_EXCHANGE_KINDS)[number]

/** One per kind of ledger row (gnet_status_pushes.kind), and position_push: a driver position has no ledger row. */
export const OUTBOUND_EXCHANGE_KINDS = ['status_push', 'status_update', 'position_push'] as const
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
  position_push: 'Driver position',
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

export const REDACTED_MARKER = '[redacted]'
export const NOT_STORED_MARKER = '[not stored]'
export const TOO_DEEP_MARKER = '[too deep]'
/** The one key every unknown key of a body without a booking is stored under. */
export const UNKNOWN_KEY_PLACEHOLDER = '[unknown key]'
/**
 * A key that starts with this is ours. The credential filter renames an incoming one, so no body from outside can hold
 * a marker of ours.
 */
export const RESERVED_KEY_PREFIX = '$prestigo'
/** The key of the "too large" marker. */
export const TOO_LARGE_MARKER_KEY = `${RESERVED_KEY_PREFIX}_too_large` as const
/** Containers below this many levels are replaced by TOO_DEEP_MARKER and never recursed into. */
const MAX_DEPTH = 64

/**
 * Short words are compared whole, or with one word of the key (GNET_PW, gnetUid, webhookKey): as substrings they would
 * catch "passengers", "author" and "monkey". A key that ends in "pw" or "pwd" (GNETPW) is a credential too.
 */
const CREDENTIAL_WORDS = new Set(['auth', 'key', 'login', 'pass', 'pw', 'pwd', 'uid', 'username'])
/** Long enough to mean a credential wherever they stand in a key. */
const CREDENTIAL_PARTS = [
  'accesskey', 'apikey', 'authorization', 'bearer', 'cookie', 'credential', 'gnetuid', 'jwt', 'passphrase', 'passwd',
  'password', 'privatekey', 'secret', 'session', 'signature', 'token',
]

/**
 * A Basic or Bearer credential anywhere in a text: the word, then at least 12 characters of the token alphabet, so
 * "Basic sedan" is not one. Only the credential is replaced. One rule for a stored value and for redactText.
 */
const SCHEME_CREDENTIAL = /\b((?:basic|bearer)\s+)[A-Za-z0-9._~+/=-]{12,}/gi

function redactSchemes(text: string): string {
  return text.replace(SCHEME_CREDENTIAL, `$1${REDACTED_MARKER}`)
}

/** The names whose value is replaced in a text. */
const PAIR_NAMES =
  'authorization|token|password|passwd|passphrase|secret(?:[ _-]?key)?|(?:api|access|private|webhook)[ _-]?key|' +
  'signature|cookie|session(?:[ _-]?id)?|jwt|pwd|pw'

/**
 * A name, a colon or an equals sign, a value. The first group is everything that stays: the name, the sign, a Basic or
 * Bearer word. Then one of: a value in a quote escaped by backslashes (JSON held in a JSON text), in double quotes, in
 * single quotes (each also when the closing quote was cut off), or bare up to the next separator. No quantifier in here
 * can backtrack over a long run: the text is up to 64000 characters of someone else's writing.
 */
const CREDENTIAL_PAIR = new RegExp(
  String.raw`((?:${PAIR_NAMES})(?:\\*["'])?\s*[:=]\s*(?:(?:basic|bearer)[ \t]+)?)` +
    String.raw`(?:(\\+["'])((?:[^"'\\\r\n]|\\(?![\\"']))*)` +
    String.raw`|(")([^"\\]*(?:\\[\s\S][^"\\]*)*)` +
    String.raw`|(')([^'\\]*(?:\\[\s\S][^'\\]*)*)` +
    String.raw`|()([^\s,;&<}"']+))`,
  'gi',
)

/**
 * D-20: values of our own that must not be stored, under whatever key they stand. Exact, case-sensitive replacement, no
 * pattern is built from a value; the longest goes first, so a value inside another one leaves no rest of it behind.
 */
function replaceValues(text: string, values: readonly string[]): string {
  return [...values]
    .filter((value) => value !== '')
    .sort((a, b) => b.length - a.length)
    .reduce((out, value) => out.split(value).join(REDACTED_MARKER), text)
}

/**
 * The second line of defence for a text that no key filter can see into (an HTML or plain error page, a cut answer):
 * the value of a credential-like pair, every Basic or Bearer credential and every text listed in `secrets` is
 * replaced, the rest stays as it was. It is a pattern, so a credential written in a form it does not know stays. Never
 * throws.
 */
export function redactText(text: string, secrets: readonly string[] = []): string {
  // The listed values go first: a pattern that cut one of them in two would leave the rest unrecognised.
  return redactSchemes(replaceValues(text, secrets))
    .replace(CREDENTIAL_PAIR, (match: string, kept: string, ...groups: unknown[]) => {
      // Four forms of (opening quote, value); exactly one pair is set.
      for (let i = 0; i < 8; i += 2) {
        const value = groups[i + 1]
        if (typeof value === 'string') return value ? `${kept}${groups[i] as string}${REDACTED_MARKER}` : match
      }
      return match
    })
}

/** Lower case without "_", "-", "." and spaces. */
function normaliseKey(key: string): string {
  return key.toLowerCase().replace(/[_\-.\s]/g, '')
}

const WORD_BREAK = /[_\-.\s]+|(?<=[a-z0-9])(?=[A-Z])/
const ACRONYM_BREAK = /[_\-.\s]+|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/

function isCredentialKey(key: string): boolean {
  const whole = normaliseKey(key)
  if (CREDENTIAL_PARTS.some((part) => whole.includes(part))) return true
  if (CREDENTIAL_WORDS.has(whole) || whole.endsWith('pw') || whole.endsWith('pwd')) return true
  // The words of "gnet_pw" and "gnetPw", then also with an acronym split from the word after it ("HTTPAuth").
  const words = [...key.split(WORD_BREAK), ...key.split(ACRONYM_BREAK)]
  return words.some((word) => CREDENTIAL_WORDS.has(word.toLowerCase()))
}

/** Postgres refuses U+0000 and lone surrogates; one of them in GNet's answer would lose the whole row. */
function cleanText(text: string): string {
  return stripUnsafeText(text) as string
}

/**
 * jsonb stores 1e308 or 1e-300 with all their digits, while the writer's cap counts the short form: a few hundred of
 * them would pass the cap and be refused by the size CHECK of migration 122, and the row would be lost. So a number
 * outside the plain range is stored as its short text form. Infinity is left alone: JSON writes it as null.
 */
function storedNumber(value: number): number | string {
  const size = Math.abs(value)
  const long = Number.isFinite(value) && (size >= 1e21 || (size !== 0 && size < 1e-6))
  return long ? String(value) : value
}

// Object.fromEntries defines own properties, so a "__proto__" key stays a plain key and never sets a prototype.
function redactAt(value: unknown, depth: number, secrets: readonly string[]): unknown {
  if (typeof value === 'string') return redactSchemes(replaceValues(cleanText(value), secrets))
  if (typeof value === 'number') {
    const stored = storedNumber(value)
    const text = String(stored)
    return replaceValues(text, secrets) === text ? stored : REDACTED_MARKER
  }
  if (value === null || typeof value !== 'object') return value
  if (depth >= MAX_DEPTH) return TOO_DEEP_MARKER
  if (Array.isArray(value)) return value.map((item) => redactAt(item, depth + 1, secrets))
  return Object.fromEntries(
    Object.entries(value).map(([rawKey, inner]) => {
      const name = replaceValues(cleanText(rawKey), secrets)
      const key = name.startsWith(RESERVED_KEY_PREFIX) ? UNKNOWN_KEY_PLACEHOLDER : name
      return [key, isCredentialKey(key) ? REDACTED_MARKER : redactAt(inner, depth + 1, secrets)]
    }),
  )
}

/**
 * D-20: a copy of `value` with every credential and every text listed in `secrets` replaced. The key stays, so the
 * redaction is visible; only a key with the reserved prefix is renamed.
 */
export function redactCredentials(value: unknown, secrets: readonly string[] = []): unknown {
  return redactAt(value, 0, secrets)
}

export type ScrubSide = 'request' | 'answer'

// == The scrub of an exchange without a booking =====================================================================

/** Whether one plain value may be stored for a path. */
export type ValueShape = (value: unknown) => boolean

const ID_TEXT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/
const CODE_TEXT = /^[A-Za-z0-9_-]{1,50}$/
const COUNT_TEXT = /^\d{1,6}(?:\.\d{1,3})?$/
const COUNT_LIMIT = 1_000_000
// The date and time the Farm In route reads (parsePickupDateTime), closed at the end: the route looks only at the
// start, but here the whole value is stored.
const DATE_TIME_TEXT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})?)?$/
const CLOCK_TEXT = /^\d{2}:\d{2}(?::\d{2})?$/

/** A reservation number or an id: no space and no at-sign, or a whole number. */
export function isIdValue(value: unknown): boolean {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0
  return typeof value === 'string' && ID_TEXT.test(value)
}

/** A type, a status or an action: one word. */
export function isCodeValue(value: unknown): boolean {
  return typeof value === 'string' && CODE_TEXT.test(value)
}

/** A number below a million, so a phone number sent as a number is not one. */
export function isCountValue(value: unknown): boolean {
  if (typeof value === 'number') return Math.abs(value) < COUNT_LIMIT
  return typeof value === 'string' && COUNT_TEXT.test(value)
}

/** A date with a clock time, or a clock time, and nothing else. */
export function isTimeValue(value: unknown): boolean {
  return typeof value === 'string' && (DATE_TIME_TEXT.test(value) || CLOCK_TEXT.test(value))
}

/**
 * A-04: everything a request without a booking keeps. A path is written from the root; a list adds no step, so one
 * entry covers every stop.
 */
export const UNLINKED_REQUEST_PATHS: Readonly<Record<string, ValueShape>> = {
  transactionId: isIdValue,
  griddID: isIdValue,
  preferredVehicleType: isCodeValue,
  reservationType: isCodeValue,
  runType: isCodeValue,
  totalTripDuration: isCountValue,
  passengerCount: isCountValue,
  luggageCount: isCountValue,
  'affiliateReservation.requesterResNo': isIdValue,
  'affiliateReservation.providerResNo': isIdValue,
  'affiliateReservation.requesterId': isIdValue,
  'affiliateReservation.providerId': isIdValue,
  'affiliateReservation.status': isCodeValue,
  'affiliateReservation.action': isCodeValue,
  'account.accountNumber': isIdValue,
  'locations.pickup.time': isTimeValue,
  'locations.dropOff.time': isTimeValue,
  'locations.stops.time': isTimeValue,
  'locations.pickup.locationType': isCodeValue,
  'locations.dropOff.locationType': isCodeValue,
  'locations.stops.locationType': isCodeValue,
}

const AMOUNT_TEXT = /^(?:\d+(?:\.\d{1,2})?)?$/

/**
 * A-04: everything OUR answer keeps. "message" is our own fixed text (cleaned like every string) and totalAmount our
 * own quoted price, empty when a reply carries none.
 */
export const UNLINKED_ANSWER_PATHS: Readonly<Record<string, ValueShape>> = {
  success: (value) => typeof value === 'boolean',
  message: (value) => typeof value === 'string',
  reservationId: isIdValue,
  transactionId: isIdValue,
  totalAmount: (value) =>
    typeof value === 'number' ? Number.isFinite(value) : typeof value === 'string' && AMOUNT_TEXT.test(value),
  currency: isCodeValue,
}

/**
 * The key names a body without a booking may show: the keys of the GNet payload schema (a test compares the two) and
 * the keys of our own answers. Any other key can be a surname or an e-mail, so it is stored as
 * UNKNOWN_KEY_PLACEHOLDER. A known name says nothing about its value: what stays is decided by the path tables.
 */
export const UNLINKED_KNOWN_KEYS: readonly string[] = [
  // the payload
  'griddID', 'transactionId', 'preferredVehicleType', 'locations', 'runType', 'totalTripDuration', 'notes',
  'passengerCount', 'passengers', 'reservationType', 'luggageCount', 'specialInstructions', 'namesignInstructions',
  'account', 'affiliateReservation',
  // locations and flight
  'pickup', 'dropOff', 'stops', 'address', 'lat', 'lon', 'locationType', 'country', 'city', 'state', 'zipCode',
  'landmark', 'time', 'flightInfo', 'airlineCode', 'flightNumber',
  // notes and passengers
  'context', 'message', 'firstName', 'middleName', 'lastName', 'email', 'phoneNumber', 'phones', 'number', 'type',
  'commentsForDriver', 'commentsForDispatcher',
  // account and affiliate reservation
  'accountName', 'accountNumber', 'callerName', 'requesterResNo', 'providerResNo', 'requesterId', 'providerId',
  'status', 'action',
  // our own answers
  'success', 'reservationId', 'totalAmount', 'currency', 'error',
]

const KNOWN_KEYS: ReadonlySet<string> = new Set(UNLINKED_KNOWN_KEYS.map(normaliseKey))

type PathTable = ReadonlyMap<string, ValueShape>

/** The table with every step of a path normalised. A step never holds a ".", so the joined path is unambiguous. */
function pathTable(paths: Readonly<Record<string, ValueShape>>): PathTable {
  return new Map(
    Object.entries(paths).map(([path, shape]) => [path.split('.').map(normaliseKey).join('.'), shape]),
  )
}

const TABLES: Record<ScrubSide, PathTable> = {
  request: pathTable(UNLINKED_REQUEST_PATHS),
  answer: pathTable(UNLINKED_ANSWER_PATHS),
}

/** `path` is the way from the root ("" is the root itself), or null below a place where nothing may be kept. */
type ScrubAt = { table: PathTable; path: string | null; depth: number }

function scrubAt(value: unknown, { table, path, depth }: ScrubAt): unknown {
  if (value === null || value === undefined) return value
  if (typeof value === 'object') {
    if (depth >= MAX_DEPTH) return TOO_DEEP_MARKER
    // A listed path holds one plain value: whatever sits in an object or a list there is replaced.
    const open = path !== null && !table.has(path) ? path : null
    if (Array.isArray(value)) return value.map((item) => scrubAt(item, { table, path: open, depth: depth + 1 }))
    return Object.fromEntries(
      Object.entries(value).map(([rawKey, inner]) => {
        const name = cleanText(rawKey)
        const step = normaliseKey(name)
        if (!KNOWN_KEYS.has(step)) return [UNKNOWN_KEY_PLACEHOLDER, NOT_STORED_MARKER]
        const under = open === null ? null : open === '' ? step : `${open}.${step}`
        return [name, scrubAt(inner, { table, path: under, depth: depth + 1 })]
      }),
    )
  }
  if (value === REDACTED_MARKER || value === TOO_DEEP_MARKER) return value
  const shape = path === null ? undefined : table.get(path)
  const leaf = typeof value === 'string' ? cleanText(value) : value
  return shape?.(leaf) ? leaf : NOT_STORED_MARKER
}

/**
 * A-04: for a body of an exchange without a booking. Such a row is never erased and never purged, so it must hold
 * nothing personal. A value stays only when its path is listed and the value has the shape of that path; everything
 * else is replaced by the "not stored" marker, so an unknown key is replaced by default. A known key keeps its name,
 * an unknown one is stored under the placeholder with the marker. List lengths stay.
 */
export function scrubUnlinkedBody(value: unknown, side: ScrubSide): unknown {
  return scrubAt(value, { table: TABLES[side], path: '', depth: 0 })
}

// == Size cap ========================================================================================================

/**
 * D-20: the writer's cap, measured on the compact JSON in UTF-8 bytes. The database limit is the CHECK of migration 122
 * (131072 bytes of the jsonb text form). This cap makes hitting the CHECK rare, not impossible: the text form adds
 * spaces. A number that jsonb would write out digit by digit is already a short text by then (storedNumber). A row the
 * CHECK refuses is not stored and the writer logs a code (D-21).
 */
export const EXCHANGE_BODY_MAX_BYTES = 64_000

export type TruncatedBody = { [TOO_LARGE_MARKER_KEY]: true; bytes: number }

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
  return bytes > EXCHANGE_BODY_MAX_BYTES
    ? ({ [TOO_LARGE_MARKER_KEY]: true, bytes } satisfies TruncatedBody)
    : value
}

// == Rows ============================================================================================================

/** The column limits of gnet_exchange_log (migration 107). */
export const EXCHANGE_MESSAGE_MAX_CHARS = 1000
const TRANSACTION_ID_MAX_CHARS = 200

/**
 * The cleaned id when `value` is a text in id shape, else null; never throws. For the transaction_id column of a row
 * without a booking, which is never erased: the writer uses it here, and the Farm In route uses it for a payload that
 * failed validation (plan 100-36).
 */
export function safeExchangeId(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const id = cleanText(value)
  return isIdValue(id) ? id : null
}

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

/** What the writer knows about a row and this module cannot find out. */
export type ExchangeRowOptions = {
  /** The booking of the row is erased (D-24): its bodies are stored like those of a row without a booking. */
  scrub?: boolean
  /** Values of our own credentials: replaced wherever they stand in a body or in the message (D-20). */
  secrets?: readonly string[]
}

/** D-20 and A-04: redacted always, scrubbed when there is no booking or the booking is erased, then capped. */
function storedBody(value: unknown, bookingId: string | null, side: ScrubSide, options: ExchangeRowOptions): unknown {
  const redacted = redactCredentials(value, options.secrets)
  return capBody(bookingId && !options.scrub ? redacted : scrubUnlinkedBody(redacted, side))
}

/** A row with a booking keeps the id it got, cleaned; one without holds an id shape or nothing. */
function storedTransactionId(id: string | null, bookingId: string | null): string | null {
  if (!bookingId) return safeExchangeId(id)
  const clean = id === null ? '' : cleanText(id)
  return clean && clean.length <= TRANSACTION_ID_MAX_CHARS ? clean : null
}

/** The row's time is passed in, so two late writes still list in the order of the exchange. */
function storedTime(at: Date): string {
  return (Number.isNaN(at.getTime()) ? new Date() : at).toISOString()
}

function field(body: unknown, key: string): unknown {
  return body !== null && typeof body === 'object' ? (body as Record<string, unknown>)[key] : undefined
}

export function buildInboundRow(
  trace: FarmInTrace,
  answer: InboundAnswer,
  options: ExchangeRowOptions = {},
): ExchangeLogInsert {
  const answerMessage = field(answer?.body, 'message')
  let message = typeof answerMessage === 'string' ? answerMessage : null
  if (answer === null) message = 'exception'
  else if (trace.requestBody === undefined) message = 'invalid_json'

  return {
    booking_id: trace.bookingId,
    transaction_id: storedTransactionId(trace.transactionId, trace.bookingId),
    direction: 'in',
    kind: trace.kind,
    http_status: answer === null ? 500 : answer.status,
    success: field(answer?.body, 'success') === true,
    // Cleaned here, whatever the caller did: Postgres would refuse the row. Cut by code points, which is what the
    // column CHECK counts.
    message:
      message === null
        ? null
        : Array.from(replaceValues(cleanText(message), options.secrets ?? []))
            .slice(0, EXCHANGE_MESSAGE_MAX_CHARS)
            .join(''),
    request_body: storedBody(trace.requestBody, trace.bookingId, 'request', options),
    response_body: storedBody(answer?.body, trace.bookingId, 'answer', options),
    created_at: storedTime(trace.receivedAt),
  }
}

/** The value of a JSON text, or undefined when the text is not JSON (JSON has no undefined of its own). */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/**
 * GNet's answer is stored as data. JSON is parsed, also JSON held in a JSON text (one level), so the key filter sees
 * its keys. What is still a text afterwards (an error page, a cut answer) is redacted as text.
 */
function parseAnswerText(text: string | null, secrets?: readonly string[]): unknown {
  if (!text) return null
  let value = parseJson(text)
  if (typeof value === 'string') value = parseJson(value) ?? value
  if (value === undefined) value = text
  return typeof value === 'string' ? redactText(cleanText(value), secrets) : value
}

export function buildOutboundRow(
  input: {
    bookingId: string | null
    transactionId: string | null
    /** The kind and the push code of the ledger row. */
    kind: 'status' | 'update'
    code: string
    attempt: ExchangeAttempt
  },
  options: ExchangeRowOptions = {},
): ExchangeLogInsert {
  const { bookingId, attempt } = input
  const result = exchangeResult({ direction: 'out', success: attempt.ok, httpStatus: attempt.httpStatus })
  return {
    booking_id: bookingId,
    transaction_id: storedTransactionId(input.transactionId, bookingId),
    direction: 'out',
    kind: outboundExchangeKind(input.kind),
    http_status: attempt.httpStatus,
    success: attempt.ok,
    // Our own words only; GNet's text never becomes the message.
    message: `${input.code} ${result}`,
    // A push always has a booking; should one ever lack it, both bodies take the stricter request side.
    request_body: storedBody(attempt.body, bookingId, 'request', options),
    response_body: storedBody(parseAnswerText(attempt.responseText, options.secrets), bookingId, 'request', options),
    created_at: storedTime(attempt.startedAt),
  }
}

/**
 * What is known about one driver position that was sent on (Phase 101, D-29). It has NO field for a latitude or a
 * longitude: that, and not a later scrub, is what keeps a position out of the log (D-26, D-27).
 */
export type PositionExchangeInput = {
  bookingId: string
  transactionId: string
  /** The time that went on the wire: YYYY-MM-DDTHH:MM:SSZ. */
  locationDateTime: string
  /** When the send started. */
  startedAt: Date
  /** null when the request got no answer. */
  httpStatus: number | null
  ok: boolean
  answerText: string | null
}

/** The form of the time on the wire. */
const POSITION_TIME_TEXT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/
const POSITION_ERROR_MAX_CHARS = 200
/**
 * A number with a decimal point or comma, which is what a coordinate looks like in a sentence. The look-behind keeps
 * the pattern from starting again inside a run of digits, so it stays linear.
 */
const DECIMAL_NUMBER = /-?(?:(?<!\d)\d+[.,]\d+|\.\d+)/g

/**
 * The reason GNet gives, with every decimal number replaced. Masked before it is cut, so a cut cannot leave the front
 * part of a number. The cut counts code points.
 */
function keptErrorText(text: string): string {
  const masked = redactText(text).replace(DECIMAL_NUMBER, REDACTED_MARKER)
  return Array.from(masked).slice(0, POSITION_ERROR_MAX_CHARS).join('')
}

/** D-27: all that is kept of GNet's answer to a position - a key, and what is stored of its value. */
const POSITION_ANSWER_KEEP: Readonly<Record<string, (value: unknown) => string>> = {
  status: (value) => (isCodeValue(value) ? (value as string) : NOT_STORED_MARKER),
  error: (value) => (typeof value === 'string' ? keptErrorText(value) : NOT_STORED_MARKER),
}

/**
 * GNet's answer is parsed and redacted like every other answer, then cut by the keep-list: an answer that echoes the
 * request cannot store a position. An unknown key loses its name too, because a name can hold a number. An answer that
 * is not a JSON object is not stored.
 */
function positionAnswer(text: string | null, secrets?: readonly string[]): unknown {
  const answer = redactCredentials(parseAnswerText(text, secrets), secrets)
  if (answer === null) return null
  if (typeof answer !== 'object' || Array.isArray(answer)) return NOT_STORED_MARKER
  return Object.fromEntries(
    Object.entries(answer).map(([key, value]) =>
      Object.prototype.hasOwnProperty.call(POSITION_ANSWER_KEEP, key)
        ? [key, POSITION_ANSWER_KEEP[key](value)]
        : [UNKNOWN_KEY_PLACEHOLDER, NOT_STORED_MARKER],
    ),
  )
}

/**
 * The row of one driver position. The request body is built here from its four keys and never taken from the wire
 * body: the two coordinates are the marker. The row holds no personal data whatever the state of the booking, so no
 * erased-booking read is needed for it.
 */
export function buildPositionRow(
  input: PositionExchangeInput,
  options: Pick<ExchangeRowOptions, 'secrets'> = {},
): ExchangeLogInsert {
  const { bookingId, httpStatus, ok } = input
  const transactionId = storedTransactionId(input.transactionId, bookingId)
  return {
    booking_id: bookingId,
    transaction_id: transactionId,
    direction: 'out',
    kind: 'position_push',
    http_status: httpStatus,
    success: ok,
    // Our own words only, like every outbound row.
    message: `POSITION ${exchangeResult({ direction: 'out', success: ok, httpStatus })}`,
    request_body: capBody({
      transactionId,
      latitude: REDACTED_MARKER,
      longitude: REDACTED_MARKER,
      locationDateTime: POSITION_TIME_TEXT.test(input.locationDateTime) ? input.locationDateTime : NOT_STORED_MARKER,
    }),
    response_body: capBody(positionAnswer(input.answerText, options.secrets)),
    created_at: storedTime(input.startedAt),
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

/**
 * D-24: a data erasure leaves the row and sets its request, answer and message to NULL. The list read asks the database
 * the same three IS NULL questions, so an empty text is not erased.
 */
export function isErasedExchange(row: {
  request_body?: unknown
  response_body?: unknown
  message?: string | null
}): boolean {
  return (row.request_body ?? null) === null && (row.response_body ?? null) === null && (row.message ?? null) === null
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
  const marked = field(stored, TOO_LARGE_MARKER_KEY) === true && typeof bytes === 'number'
  if (marked && Object.keys(stored as object).length === 2) return { state: 'too_large', bytes }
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

// == Checking an answer (100-38, UWR-03) =============================================================================
// The admin screens run these on what the admin API answered, before an element is read during render. They never throw.

type Fields = Record<string, unknown>

const isObject = (value: unknown): value is Fields => !!value && typeof value === 'object' && !Array.isArray(value)
const isTextOrNull = (value: unknown): boolean => value === null || typeof value === 'string'

/** Every value an entry prints or reads is checked: an object in one of them would throw as a React child. */
export function isExchangeRow(value: unknown): value is ExchangeRow {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    typeof value.at === 'string' &&
    typeof value.kind === 'string' &&
    (value.direction === 'in' || value.direction === 'out') &&
    isTextOrNull(value.transactionId) &&
    isTextOrNull(value.message) &&
    (value.httpStatus === null || typeof value.httpStatus === 'number') &&
    (value.success === null || typeof value.success === 'boolean') &&
    typeof value.erased === 'boolean'
  )
}

export function isExchangeLogRow(value: unknown): value is ExchangeLogRow {
  return isExchangeRow(value) && isTextOrNull((value as Fields).bookingReference)
}

/** A JSON answer cannot carry `undefined`, so a `json` state without a value is one whose key is missing. */
export function isBodyView(value: unknown): value is BodyView {
  if (!isObject(value)) return false
  if (value.state === 'none' || value.state === 'erased') return true
  if (value.state === 'too_large') return Number.isFinite(value.bytes)
  return value.state === 'json' && value.value !== undefined
}
