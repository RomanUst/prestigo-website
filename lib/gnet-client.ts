/**
 * GNet outbound client (CLIENT-02).
 * Server-only. Wraps providerUpdateStatusByTransactionId / ByResNo with typed errors and retry-on-401.
 */

import { getGnetToken, GnetTokenError, GNET_TOKEN_TIMEOUT_MS, GNET_UPSTASH_TIMEOUT_MS } from '@/lib/gnet-token'
import { GNET_PRICE_CURRENCY } from '@/lib/gnet-push-state'
import { EXCHANGE_BODY_MAX_BYTES, REDACTED_MARKER, redactText } from '@/lib/gnet-exchange-log'

export type GnetStatus =
  | 'CONFIRMED'
  | 'ASSIGNED'
  | 'EN_ROUTE'
  | 'ON_LOCATION'
  | 'PASSENGER_ON_BOARD'
  | 'COMPLETE'
  | 'CLOSE'
  | 'CANCEL'
  | 'REJECT'
  | 'NO_SHOW'

export type GnetClientErrorCode =
  | 'API_ERROR'
  | 'NETWORK_ERROR'
  | 'PARSE_ERROR'
  | 'AUTH_FAILED'
  /** A required setting is missing (GNET_GRIDDID): an operator problem, not a refusal by GNet. */
  | 'MISSING_CONFIG'

export class GnetClientError extends Error {
  public readonly code: GnetClientErrorCode
  public readonly status?: number
  public readonly cause?: unknown
  constructor(code: GnetClientErrorCode, message: string, status?: number, cause?: unknown) {
    super(message)
    this.name = 'GnetClientError'
    this.code = code
    this.status = status
    this.cause = cause
  }
}

function gnetBaseUrl(): string {
  const base = process.env.GNET_API_URL?.replace(/\\n$/, '').trim() ?? 'https://api.grdd.net/Platform.svc'
  return base.replace(/\/$/, '')
}

/** Every GNet request is cut off after this long, so a hung call never holds a lease or an invocation. */
export const GNET_HTTP_TIMEOUT_MS = 10_000

/**
 * The longest one pushGnetStatus call can take, the sum of every bounded step on its worst path:
 *  - 3 status POSTs (the first, the retry after a 401 with a forced token, the retry after a non-GUID 400 with a
 *    forced token), each under GNET_HTTP_TIMEOUT_MS, body read included;
 *  - 3 token fetches (the first token and the two forced ones), each a Gateway request then a Core request under
 *    GNET_TOKEN_TIMEOUT_MS apiece, then the Upstash write of the new token under GNET_UPSTASH_TIMEOUT_MS;
 *  - 1 Upstash cache read of the first token under GNET_UPSTASH_TIMEOUT_MS.
 * GNET_PUSH_LEASE_SECONDS (lib/gnet-push-state.ts) must exceed this; tests/gnet-push-state.test.ts pins the margin.
 */
export const GNET_STATUS_PUSH_MAX_MS =
  3 * GNET_HTTP_TIMEOUT_MS + 3 * (2 * GNET_TOKEN_TIMEOUT_MS + GNET_UPSTASH_TIMEOUT_MS) + GNET_UPSTASH_TIMEOUT_MS

// docs.grdd.dev: the version path segment must be V1.
const GNET_API_VERSION = 'V1'

/** Driver block of GRDD's statusUpdateObj. Every value is a string on the wire. */
export type GnetChauffeur = {
  chauffeurId?: string
  firstName?: string
  lastName?: string
  phoneNumber?: string
}

/** Vehicle block of GRDD's statusUpdateObj. */
export type GnetVehicle = {
  make?: string
  model?: string
  plateNo?: string
  vColor?: string
  vehicleType?: string
  /**
   * year and vehicleId are documented provider-update Vehicle keys; plateNo and vColor are the repo-proven callback
   * keys (FI-14 passed with them), RESEARCH R1/A3. year is a string like every wire value.
   */
  year?: string
  vehicleId?: string
}

/** One charge line of GRDD's statusUpdateObj; fee is a string amount. */
export type GnetFee = {
  type: string
  code: string
  description: string
  fee: string
  currency: string
}

/**
 * One HTTP attempt of a status push, as an observer gets it (D-19, A-02). The token travels in a header only and this
 * type has no field for it (D-20).
 */
export type GnetHttpAttempt = {
  startedAt: Date
  /** The object that was serialised to the wire. */
  body: Record<string, unknown>
  /** null for a network failure: GNet gave no answer. */
  httpStatus: number | null
  ok: boolean
  /**
   * GNet's answer without our token, long enough to be parsed: cut only at the body cap of the exchange log.
   * '' when it could not be read; null when there was none.
   */
  responseText: string | null
}

/**
 * Optional parts of a status push.
 * transactionId: GNet's own id for the reservation. When present the push goes to
 *   providerUpdateStatusByTransactionId, which needs no griddID/resNo pairing.
 * providerResNo: our booking reference (GNet knows it as providerResNo).
 */
export type GnetPushDetails = {
  transactionId?: string | null
  providerResNo?: string | null
  chauffeur?: GnetChauffeur | null
  vehicle?: GnetVehicle | null
  /**
   * Charge lines that must add up to totalAmount. When a price is sent and no lines are given,
   * buildStatusBody adds one all-inclusive EUR line (gnetBaseFee); given lines are sent as they are.
   * Ignored when no price is sent.
   */
  fees?: GnetFee[] | null
  /**
   * Free text for the partner, the only documented text field of a status update. Used by REJECT
   * to carry the decline reason (plain text, see declineProviderNote). Omitted when blank.
   */
  providerNote?: string | null
  /**
   * Called once for every HTTP attempt, before the push returns or throws. It only watches: what it throws is
   * swallowed. It never reaches the wire, because buildStatusBody copies the fields of the body by name - keep it so.
   */
  onAttempt?: (attempt: GnetHttpAttempt) => void
}

/**
 * The one all-inclusive charge line of a price, in an explicit currency (D-18). fees[].currency is
 * the only currency field GNet documents, so every priced status body carries it.
 */
export function gnetBaseFee(totalAmount: string): GnetFee {
  return {
    type: 'CHARGE',
    code: 'base',
    description: 'Transfer, all inclusive',
    fee: totalAmount,
    currency: GNET_PRICE_CURRENCY,
  }
}

/**
 * The price as the wire string amount.toFixed(2), or null when it is not a positive finite number
 * (0, negative, NaN, empty, null). The total and the fee line share this one string, so the line
 * equals the total to the cent with no second rounding.
 */
function wireAmount(totalAmount: string | null): string | null {
  if (totalAmount === null || totalAmount === undefined) return null
  const n = typeof totalAmount === 'string' && totalAmount.trim() === '' ? NaN : Number(totalAmount)
  if (!Number.isFinite(n) || n <= 0) return null
  const fixed = n.toFixed(2)
  return fixed === '0.00' ? null : fixed
}

/** Wall-clock time in Prague as YYYY-MM-DDTHH:MM:SS (GNet's LocalTimestamp). */
function pragueLocalTimestamp(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Prague',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(d)
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? '00'
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}`
}

function buildStatusBody(
  gnetResNo: string,
  status: GnetStatus,
  totalAmount: string | null,
  griddID: string,
  details: GnetPushDetails,
): Record<string, unknown> {
  const now = new Date()
  const body: Record<string, unknown> = {
    status,
    // resNo is the provider's (our) reservation number; requesterResNo is the partner's.
    resNo: details.providerResNo || gnetResNo,
    requesterResNo: gnetResNo,
    griddID,
    // GNet's format: YYYY-MM-DDTHH:mm:ss, no offset or milliseconds.
    UTCtimestamp: now.toISOString().slice(0, 19),
    LocalTimestamp: pragueLocalTimestamp(now),
  }
  if (details.transactionId) body.transactionId = details.transactionId
  // The price goes out only when the caller passes a positive one (agreed, from confirmation on),
  // and it never travels without an explicit EUR line (D-18, STAT-03). No price: no fees either.
  const amount = wireAmount(totalAmount)
  if (amount !== null) {
    body.totalAmount = amount
    body.fees = details.fees?.length ? details.fees : [gnetBaseFee(amount)]
  }
  const note = typeof details.providerNote === 'string' ? details.providerNote.trim() : ''
  if (note) body.providerNote = note
  if (details.chauffeur) body.chauffeur = details.chauffeur
  if (details.vehicle) body.vehicle = details.vehicle
  return body
}

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The answer of one POST: its body is read once and shared by the observer and the error detail. */
type GnetAnswer = { status: number; ok: boolean; text: string }

/**
 * Never throws: a 2xx whose body cannot be read is still a delivered push. The fetch signal bounds the read.
 * A copy is read, so the response itself stays unused.
 */
async function readTextOnce(res: Response): Promise<string> {
  try {
    return await res.clone().text()
  } catch {
    return ''
  }
}

/**
 * Should GNet write our token back, in any letter case, it is taken out (D-20).
 * A "token" of letters only is a message getToken2 answered with, not a credential (see describeToken): it stays.
 */
function withoutToken(text: string, token: string): string {
  if (token.length < 8 || /^[A-Za-z ]+$/.test(token)) return text
  return text.replace(new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), REDACTED_MARKER)
}

/**
 * The answer as an observer gets it. It has to stay parseable, so the key filter of the exchange log can see its keys:
 * it is cut only at the body cap of the log, which replaces anything larger anyway.
 */
function observedText(text: string, token: string): string {
  return withoutToken(text, token).slice(0, EXCHANGE_BODY_MAX_BYTES)
}

/** Watching never changes delivery. */
function report(details: GnetPushDetails, attempt: GnetHttpAttempt): void {
  try {
    details.onAttempt?.(attempt)
  } catch {
    // A failing observer must not fail a delivered push: GNet would then receive it twice.
  }
}

async function postOnce(
  token: string,
  gnetResNo: string,
  status: GnetStatus,
  totalAmount: string | null,
  griddID: string,
  details: GnetPushDetails,
): Promise<GnetAnswer> {
  // Per GRDD docs: POST /providerUpdateStatusByTransactionId/{transactionId}/{version}
  // or, with no transaction id on file, /providerUpdateStatusByResNo/{griddID}/{resNo}/{version}.
  // In the ByResNo form both parts are the PROVIDER's: our GRiDD ID with OUR reservation number
  // (GNet: never mix one side's ID with the other side's number - that mix was the old 400).
  // Headers: token (NOT Bearer). Body: statusUpdateObj.
  const url = details.transactionId
    ? `${gnetBaseUrl()}/providerUpdateStatusByTransactionId/${encodeURIComponent(details.transactionId)}/${GNET_API_VERSION}`
    : `${gnetBaseUrl()}/providerUpdateStatusByResNo/${encodeURIComponent(griddID)}/${encodeURIComponent(details.providerResNo || gnetResNo)}/${GNET_API_VERSION}`
  const body = buildStatusBody(gnetResNo, status, totalAmount, griddID, details)
  const startedAt = new Date()
  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(GNET_HTTP_TIMEOUT_MS),
    })
  } catch (err) {
    report(details, { startedAt, body, httpStatus: null, ok: false, responseText: null })
    throw new GnetClientError('NETWORK_ERROR', 'GNet status push fetch failed', undefined, err)
  }
  const text = await readTextOnce(res)
  report(details, { startedAt, body, httpStatus: res.status, ok: res.ok, responseText: observedText(text, token) })
  return { status: res.status, ok: res.ok, text }
}

/**
 * Shape of the token for the error record, never the token itself. A value made of letters only
 * is not a credential but a message getToken2 answered with, so that text is kept.
 */
function describeToken(token: string): string {
  if (GUID_RE.test(token)) return 'token: guid'
  // Letters only (or with spaces): a word such as GNet's "InvalidToken", not a credential.
  if (/^[A-Za-z ]+$/.test(token)) return `token: not a guid, text "${token.slice(0, 80)}"`
  return `token: not a guid, ${token.length} chars`
}

/** Which GNet hosts the calls went to (GNET_API_URL / GNET_AUTH_URL can point at the test system). */
function describeHosts(): string {
  const host = (url: string): string => {
    try {
      return new URL(url).host
    } catch {
      return 'invalid url'
    }
  }
  const authUrl = process.env.GNET_AUTH_URL?.replace(/\\n$/, '').trim() ?? 'https://api.grdd.net/Platform.svc/getToken2'
  return `api ${host(gnetBaseUrl())}, auth ${host(authUrl)}`
}

/**
 * GNet's own explanation of a rejected push, trimmed for the log and last_push_error. It reaches the database and an
 * alert e-mail, so our token and every credential the text filter knows are taken out before the cut.
 */
function errorDetail(answer: string, token: string): string {
  const text = redactText(withoutToken(answer, token)).replace(/\s+/g, ' ').trim()
  return text ? `: ${text.slice(0, 300)}` : ''
}

/**
 * Push a status update to GNet for a given reservation.
 * totalAmount null = send no price (nothing agreed yet, or a cancellation).
 * Retries exactly once with a force-refreshed token on 401.
 * Throws GnetClientError on non-2xx; rethrows GnetTokenError unchanged.
 */
export async function pushGnetStatus(
  gnetResNo: string,
  status: GnetStatus,
  totalAmount: string | null,
  details: GnetPushDetails = {},
): Promise<void> {
  const griddID = process.env.GNET_GRIDDID?.replace(/\\n$/, '').trim()
  if (!griddID) {
    throw new GnetClientError('MISSING_CONFIG', 'GNET_GRIDDID env var is not set')
  }

  // First attempt — cached token path. GnetTokenError propagates without wrapping.
  let token: string
  try {
    token = await getGnetToken()
  } catch (err) {
    if (err instanceof GnetTokenError) throw err
    throw new GnetClientError('AUTH_FAILED', 'getGnetToken failed', undefined, err)
  }

  let res = await postOnce(token, gnetResNo, status, totalAmount, griddID, details)

  if (res.status === 401) {
    // Single retry with forced fresh token (Pitfall 2 — no recursion, no loop)
    let freshToken: string
    try {
      freshToken = await getGnetToken(true)
    } catch (err) {
      if (err instanceof GnetTokenError) throw err
      throw new GnetClientError('AUTH_FAILED', 'getGnetToken (retry) failed', undefined, err)
    }
    token = freshToken
    res = await postOnce(freshToken, gnetResNo, status, totalAmount, griddID, details)
    if (res.status === 401) {
      throw new GnetClientError('AUTH_FAILED', 'GNet auth rejected after token refresh', 401)
    }
  }

  // GNet looks the token up as a GUID. A cached value that is not one (a stale entry, or an
  // error text getToken2 answered with) makes every call fail with 400, never 401, so the 401
  // retry above does not cover it: fetch a fresh token once and try again.
  if (res.status === 400 && !GUID_RE.test(token)) {
    try {
      token = await getGnetToken(true)
    } catch (err) {
      if (err instanceof GnetTokenError) throw err
      throw new GnetClientError('AUTH_FAILED', 'getGnetToken (retry) failed', undefined, err)
    }
    res = await postOnce(token, gnetResNo, status, totalAmount, griddID, details)
  }

  if (!res.ok) {
    throw new GnetClientError(
      'API_ERROR',
      `GNet returned ${res.status}${errorDetail(res.text, token)} [${describeToken(token)}; ${describeHosts()}]`,
      res.status,
    )
  }
}

/**
 * Map a Prestigo booking status string to its GNet equivalent.
 * Phase 52 (STATUS-04-EXT) extended the map with assigned/en_route/on_location.
 * on_board and no_show use the codes published on docs.grdd.dev (status-codes).
 * Returns null for any unmapped status (e.g. 'pending') — caller MUST exit silently on null.
 */
const PRESTIGO_TO_GNET_STATUS: Record<string, GnetStatus> = {
  confirmed:   'CONFIRMED',
  assigned:    'ASSIGNED',
  en_route:    'EN_ROUTE',
  on_location: 'ON_LOCATION',
  on_board:    'PASSENGER_ON_BOARD',
  completed:   'COMPLETE',
  cancelled:   'CANCEL',
  no_show:     'NO_SHOW',
}

export function prestigoToGnetStatus(status: string): GnetStatus | null {
  return PRESTIGO_TO_GNET_STATUS[status] ?? null
}
