/**
 * Sends one driver position to GNet's location service and records what came of it (Phase 101, D-19..D-29). SERVER
 * ONLY: it reads the token module and uses the service client, so no client component may ever import it. sendPosition
 * is the send; relayPosition is the send, its record and its evidence.
 *
 * The location service is another host than the status API (GNET_LOCATION_URL, default
 * https://location.grdd.net/api/GGPS.svc). The time on the wire is OUR clock at the moment the position arrived
 * (A-04: GNet defines the field as the device's time; the difference is bounded by the 60 second age limit of the
 * fix). GNet's optional fields (status, chauffeur name, phone, ids of the other kind) are deliberately not sent (D-21).
 *
 * The account slot (D-24, A-05). GNet allows one call per second and does not say whether it counts per reservation,
 * per login or per company, so there is ONE slot for the whole account: a single plain command (SET NX PX 1000), not
 * the rate limiter, whose script is billed as several. It is taken as the LAST step before EACH request to the location
 * service, with the token already in hand, so it spaces the requests that reach GNet and not the moments a send began:
 * a slow cache read or a sign-in cannot bring two requests of our account closer than a second. What is left: the second
 * counts from when Upstash set the key and the request starts when the answer is back, so the gap can be shorter by
 * the difference between two such answers (normally milliseconds, never a full second). It fails CLOSED towards GNet:
 * a taken slot is slot_busy; an error, an answer that is not ok or not a clear OK, an answer slower than one second or
 * no Upstash at all is slot_unavailable. In both cases nothing goes to the location service and the position is
 * dropped, not delayed, although its token was read (or signed in for) already. An Upstash outage therefore pauses
 * positions; the driver was answered before the send started and the status push takes another route. Without Upstash
 * configured a send ends as token_wait when no token is in memory (there is no sign-in guard either) and as
 * slot_unavailable when one is: nothing is requested anywhere.
 *
 * Upstash cost of one relayed position: one limiter check in the route, one cache read, one slot. A repeat after a 401
 * adds one cache read and one slot.
 *
 * The token (A-15). GNet's login refuses after 10 sign-ins in 15 minutes, counts successful ones, and the status push
 * depends on the same login and the same cached token. So this file reads the shared token from the cache only, and it
 * signs in ONLY after it has taken one account-wide guard (SET NX, 900 seconds). Every answer but a clear OK means
 * "not mine": taken, unreadable, slow or not configured all mean no sign-in. The guard is taken BEFORE the sign-in and
 * is never given back, also when the sign-in fails or is still running at the deadline: an attempt counts whatever
 * its outcome, and a pause written after the fact could be lost. This file never writes or removes the shared token.
 *
 * What a taken guard costs: positions are dropped until a token is in the cache again (the status push puts one there
 * whenever it signs in). The status push itself is never affected.
 *
 * A refused token (401, D-19, A-01). A sign-in needs TWO permissions: the assignment's (renewAllowed, an input - the
 * sender does not know the assignment) and the account's (the guard). The cache is read again first, because the status
 * push may have renewed the token a moment ago: a different token is used for the one repeat and nobody signs in. GNet
 * gives the same legacy token back to a user who already has one, so a renewal that returns the refused token is not
 * followed by a repeat. At most one repeat and one sign-in per call. The repeat is a request of its own and takes a
 * slot of its own: with the slot held or unreadable it is not waited for and not sent. The first request holds the slot
 * for a second, so a repeat goes out only when the renewal took longer than that; otherwise the renewed token is in the
 * cache and the next position uses it. Whatever happens after a 401 - a failed renewal, no slot, a failed repeat, the
 * deadline - the result is http_401: the refusal is known and it is what the database must store.
 *
 * The order of a send: the address (https only, no request); the cached token (no token: guard, sign-in); the 4-second
 * check; the account slot; the 4-second check again; one POST. After a 401 with permission: the cache again (same or no
 * token: guard, forced sign-in); a slot of its own; one repeat.
 *
 * The whole send ends within 8 seconds and starts no request of its own after that. A request already inside the token
 * module cannot be recalled, which is why the guard is taken first.
 *
 * Freshness (Pitfall 15). The first request to the location service is not started when more than 4 seconds have
 * passed since the position arrived (a slow cache, a sign-in or a slow slot took them): the send ends as late and the
 * next position replaces it. The rule is checked before the slot is asked for, so a late position takes no slot, and
 * again after it. So a first request ends at most about 7 seconds after the position arrived. The rule does not apply
 * to the one repeat after a 401: it starts before the 8 second deadline and has its own 3 second cut-off.
 *
 * Nothing is retried (D-19): a 4xx is http_ plus the status, a 5xx is http_5xx, a 3xx is redirect, a request with no
 * answer is network or timeout, any other answer that is not a delivery is bad_answer. Only the 4xx codes are refusals
 * by GNet. A redirect is NEVER followed: fetch would keep the token header on the way, and a 307 or 308 the coordinates
 * too, so both go to the configured host only. sendPosition writes no log line.
 *
 * The relay (D-26, D-29, A-07). After the send, ONE call of public.driver_position_result under a 2 second budget, then
 * a masked exchange-log row only when the database answers that this was the first delivery or the first refusal of the
 * assignment AND GNet answered the send (there is an HTTP status): at most two rows per assignment. The database decides
 * which code is a refusal. A lost outcome write costs one fact and one log line: nothing is tried again and no sign-in
 * can follow from it, because the account's guard is taken before a sign-in.
 *
 * WHAT THE RELAY RECORDS (A-01). The database starts the assignment's 15 minute renewal pause on a recorded http_401
 * when none is running; a 401 inside a running pause does not extend it.
 *   (a) not delivered and GNet answered 401: a failure with http_401;
 *   (b) delivered, GNet answered 401 and a sign-in was made: a delivery WITH http_401, so the pause starts although the
 *       repeat succeeded;
 *   (c) delivered, GNet answered 401 and no sign-in was made (the repeat used a token the status push had just
 *       renewed): a plain delivery;
 *   (d) delivered without a 401 (a sign-in only because the cache was empty, too): a plain delivery.
 * Every other failure is recorded with its own code. The flags do not say what a sign-in was for: a sign-in for an empty
 * cache whose fresh token is then refused, with a repeat on a token renewed by someone else, counts as (b).
 *
 * The relay writes one log line when a position was not delivered or its outcome was not recorded: codes and the booking
 * id, never a coordinate, a credential, GNet's text or another id (D-27). A recorded delivery writes none.
 */
import { getGnetToken, readCachedGnetToken } from '@/lib/gnet-token'
import { REDACTED_MARKER } from '@/lib/gnet-exchange-log'
import { recordPositionExchange } from '@/lib/gnet-exchange-writer'
import { buildPositionWireBody, type PositionWireBody } from '@/lib/gnet-position-rules'
import { createSupabaseServiceClient } from '@/lib/supabase'

const DEFAULT_LOCATION_URL = 'https://location.grdd.net/api/GGPS.svc'
/** Cut-off of one request to the location service. */
const REQUEST_TIMEOUT_MS = 3_000
/** The whole send, the token and a sign-in included. */
const SEND_DEADLINE_MS = 8_000
/** A position older than this is not worth the first request. */
const MAX_WAIT_MS = 4_000
const SLOT_KEY = 'prestigo:gnet:position:slot'
/** How long one position holds the account's slot. */
const SLOT_MS = 1_000
/** A slot that takes longer to ask for than it lasts is worthless. */
const SLOT_TIMEOUT_MS = 1_000
const LOGIN_GUARD_KEY = 'prestigo:gnet:position:login'
const LOGIN_GUARD_SECONDS = 900
const LOGIN_GUARD_TIMEOUT_MS = 1_000
const ANSWER_MAX_CHARS = 2000
/** The write of the outcome: its wait and the abort of its database request. */
const RECORD_TIMEOUT_MS = 2_000

export interface PositionSendInput {
  transactionId: string
  lat: number
  lng: number
  /** When our server received the position. */
  receivedAt: Date
  /** The per-assignment permission to renew a refused token (A-01). The sender does not know the assignment. */
  renewAllowed: boolean
}

/**
 * Every code of a send that did not deliver. Lower-case letters, digits and underscore, at most 40 characters: the
 * database column refuses anything else.
 */
export type PositionFailureCode =
  | `http_${number}` // a 4xx status: GNet refused this position (http_401 a refused token)
  | 'http_5xx' // GNet's service failed
  | 'redirect' // a 3xx answer, never followed: the address setting is wrong or the service moved
  | 'network' // the request got no answer
  | 'timeout' // the 3 second cut-off of a request, or the 8 second deadline
  | 'bad_answer' // any other answer that is not a delivery
  | 'config' // the address of the location service is not https
  | 'token' // the sign-in this call made failed
  | 'token_wait' // no cached token and no permission to sign in now
  | 'slot_busy' // another position holds the account's slot of this second
  | 'slot_unavailable' // the slot could not be read: nothing is sent
  | 'late' // the position waited more than 4 seconds before its first request

interface PositionSendFacts {
  /** When this send started. */
  startedAt: Date
  /** True only when a sign-in made by this call succeeded. It does not say why: an empty cache needs one too. */
  renewed: boolean
  /** True only when the location service answered 401 during this send, whatever happened after it. */
  unauthorized: boolean
  /** GNet's answer with the token taken out, cut to 2000 characters, or null when there is none. */
  answerText: string | null
}

export type PositionSendResult =
  | ({ delivered: true; httpStatus: number } & PositionSendFacts)
  | ({ delivered: false; code: PositionFailureCode; httpStatus: number | null } & PositionSendFacts)

interface SendState {
  startedAt: Date
  renewed: boolean
  /** Set when the deadline has passed: nothing starts after that. */
  expired: boolean
  /** The guard is asked for at most once per send. */
  guardAsked: boolean
  /** Set when GNet answered 401: from then on a send that is not delivered ends as http_401. */
  refusal: { answerText: string | null } | null
}

/** The facts every result carries. */
function facts(state: SendState, answerText: string | null): PositionSendFacts {
  return { startedAt: state.startedAt, renewed: state.renewed, unauthorized: state.refusal !== null, answerText }
}

function failed(
  state: SendState,
  code: PositionFailureCode,
  httpStatus: number | null = null,
  answerText: string | null = null,
): PositionSendResult {
  return { delivered: false, code, httpStatus, ...facts(state, answerText) }
}

/** The end of a send that GNet refused and that no repeat delivered. */
function refused(state: SendState): PositionSendResult {
  return failed(state, 'http_401', 401, state.refusal?.answerText ?? null)
}

/** The save address, or null when the setting is not https. */
function saveUrl(): string | null {
  const base = process.env.GNET_LOCATION_URL?.replace(/\\n$/, '').trim() ?? DEFAULT_LOCATION_URL
  return base.startsWith('https://') ? `${base.replace(/\/$/, '')}/saveGPScache` : null
}

/**
 * Should GNet write our token back, in any letter case, it is taken out. A "token" of letters only is a message, not
 * a credential: it stays (the rule of the status client).
 */
function withoutToken(text: string, token: string): string {
  if (token.length < 8 || /^[A-Za-z ]+$/.test(token)) return text
  return text.replace(new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), REDACTED_MARKER)
}

/** GNet's success answer is a JSON object whose status is OK. */
function saysOk(text: string): boolean {
  try {
    const body: unknown = JSON.parse(text)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return false
    const { status } = body as { status?: unknown }
    return typeof status === 'string' && status.toUpperCase() === 'OK'
  } catch {
    return false
  }
}

/**
 * One SET NX. 'taken' only when Upstash answered a clear OK, 'held' when it answered that the key is already there,
 * 'unknown' for everything else: no Upstash configured, an error, an answer too late.
 */
async function setIfAbsent(key: string, expiry: ['EX' | 'PX', number], timeoutMs: number): Promise<'taken' | 'held' | 'unknown'> {
  const url = process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN
  if (!url || !token) return 'unknown'
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(['SET', key, '1', 'NX', ...expiry]),
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return 'unknown'
    const data = (await res.json()) as { result?: unknown } | null
    if (data?.result === 'OK') return 'taken'
    return data?.result === null ? 'held' : 'unknown'
  } catch {
    return 'unknown'
  }
}

/**
 * The account-wide permission for one sign-in in 15 minutes: true only when Upstash answered a clear OK. It is never
 * released.
 */
async function takeSignInGuard(state: SendState): Promise<boolean> {
  if (state.expired || state.guardAsked) return false
  state.guardAsked = true
  return (await setIfAbsent(LOGIN_GUARD_KEY, ['EX', LOGIN_GUARD_SECONDS], LOGIN_GUARD_TIMEOUT_MS)) === 'taken'
}

/** The account's slot for the one request to the location service that follows at once. */
function takeSlot(): ReturnType<typeof setIfAbsent> {
  return setIfAbsent(SLOT_KEY, ['PX', SLOT_MS], SLOT_TIMEOUT_MS)
}

/** True when the position has waited too long to be worth its first request. */
function isLate(input: PositionSendInput): boolean {
  return Date.now() - input.receivedAt.getTime() > MAX_WAIT_MS
}

/** The code of an answer that is not a delivery. */
function codeFor(status: number): PositionFailureCode {
  if (status >= 300 && status < 400) return 'redirect'
  if (status >= 400 && status < 500) return `http_${status}`
  return status >= 500 && status < 600 ? 'http_5xx' : 'bad_answer'
}

/** One POST, no retry. Never throws. */
async function post(state: SendState, url: string, token: string, body: PositionWireBody): Promise<PositionSendResult> {
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  let status: number
  let text: string
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      // The token and the coordinates go to the configured host only.
      redirect: 'manual',
      signal,
    })
    // A runtime that hides the redirect answer says status 0: the same code, with no status to report.
    if (res.type === 'opaqueredirect') return failed(state, 'redirect')
    status = res.status
    text = await res.text().catch(() => '')
  } catch {
    return failed(state, signal.aborted ? 'timeout' : 'network')
  }
  const answerText = text === '' ? null : withoutToken(text, token).slice(0, ANSWER_MAX_CHARS)
  if (status === 200 && saysOk(text)) {
    return { delivered: true, httpStatus: status, ...facts(state, answerText) }
  }
  return failed(state, codeFor(status), status, answerText)
}

/**
 * The token for the one repeat after a 401, or null when there is none worth sending. Never clears or replaces the
 * shared token itself: the token module writes it only when the sign-in succeeded.
 */
async function tokenForRepeat(state: SendState, refusedToken: string): Promise<string | null> {
  if (state.expired) return null
  const cached = await readCachedGnetToken()
  if (cached && cached !== refusedToken) return cached
  if (!(await takeSignInGuard(state)) || state.expired) return null
  try {
    const fresh = await getGnetToken(true)
    state.renewed = true
    return fresh === refusedToken ? null : fresh
  } catch {
    return null
  }
}

async function deliver(state: SendState, input: PositionSendInput): Promise<PositionSendResult> {
  const url = saveUrl()
  if (!url) return failed(state, 'config')
  let token = await readCachedGnetToken()
  if (!token) {
    if (!(await takeSignInGuard(state))) return failed(state, 'token_wait')
    if (state.expired) return failed(state, 'timeout')
    try {
      // The module's ordinary call: it writes the shared token only when the sign-in succeeded.
      token = await getGnetToken()
    } catch {
      return failed(state, 'token')
    }
    state.renewed = true
  }
  if (state.expired) return failed(state, 'timeout')
  // A late position takes no slot: the second of another trip is not spent on it.
  if (isLate(input)) return failed(state, 'late')
  // Nothing but the two checks below may stand between the slot and the request it spaces.
  const slot = await takeSlot()
  if (slot !== 'taken') return failed(state, slot === 'held' ? 'slot_busy' : 'slot_unavailable')
  if (state.expired) return failed(state, 'timeout')
  if (isLate(input)) return failed(state, 'late')
  const body = buildPositionWireBody(input)
  const first = await post(state, url, token, body)
  if (first.delivered || first.code !== 'http_401') return first

  state.refusal = { answerText: first.answerText }
  if (!input.renewAllowed) return refused(state)
  const other = await tokenForRepeat(state, token)
  if (!other || state.expired) return refused(state)
  // Not waited for: with the slot of this second held, the next position uses the new token.
  if ((await takeSlot()) !== 'taken' || state.expired) return refused(state)
  const second = await post(state, url, other, body)
  return second.delivered ? second : refused(state)
}

/** Sends one position. Returns a result within 8 seconds, never throws. */
export async function sendPosition(input: PositionSendInput): Promise<PositionSendResult> {
  const state: SendState = { startedAt: new Date(), renewed: false, expired: false, guardAsked: false, refusal: null }
  // A send that did not finish: the known refusal wins over the reason it stopped.
  const stopped = (code: PositionFailureCode) => (state.refusal ? refused(state) : failed(state, code))
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<PositionSendResult>((resolve) => {
    timer = setTimeout(() => {
      state.expired = true
      resolve(stopped('timeout'))
    }, SEND_DEADLINE_MS)
  })
  try {
    return await Promise.race([deliver(state, input).catch(() => stopped('bad_answer')), deadline])
  } finally {
    clearTimeout(timer)
  }
}

export interface PositionRelayInput extends PositionSendInput {
  assignmentId: string
  bookingId: string
}

/** The code stored with the outcome, null for a plain delivery: cases (a) to (d) of the header. */
function recordedCode(sent: PositionSendResult): PositionFailureCode | null {
  if (!sent.delivered) return sent.unauthorized ? 'http_401' : sent.code
  return sent.unauthorized && sent.renewed ? 'http_401' : null
}

/** Whether this outcome is the first of its kind for the assignment, or the code of why it was not recorded. */
type Recorded = { firstOfKind: boolean } | { failure: string }

/** One call of public.driver_position_result, given up after 2 seconds. Never rejects, never tries again. */
async function recordOutcome(assignmentId: string, delivered: boolean, code: string | null): Promise<Recorded> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const budget = new Promise<Recorded>((resolve) => {
    timer = setTimeout(() => resolve({ failure: 'timeout' }), RECORD_TIMEOUT_MS)
  })
  const write = async (): Promise<Recorded> => {
    // The signal cancels the database request: a slow database is not left with running position calls.
    const signal = AbortSignal.timeout(RECORD_TIMEOUT_MS)
    const { data, error } = await createSupabaseServiceClient()
      .rpc('driver_position_result', { p_assignment_id: assignmentId, p_delivered: delivered, p_error: code })
      .abortSignal(signal)
    if (error) return { failure: signal.aborted ? 'timeout' : error.code || 'unknown' }
    const answer = data as { status?: unknown; first_delivered?: unknown; first_refused?: unknown } | null
    if (answer?.status !== 'recorded') return { failure: 'bad_answer' }
    return { firstOfKind: answer.first_delivered === true || answer.first_refused === true }
  }
  try {
    return await Promise.race([write().catch((): Recorded => ({ failure: 'exception' })), budget])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The one call the position route runs after its answer: send, record what GNet said, and write the masked log row of
 * the first delivery and the first refusal. Never rejects, queues nothing and tries nothing again: a position is
 * worthless after a minute and GNet keeps only the latest (D-19, D-23).
 */
export async function relayPosition(input: PositionRelayInput): Promise<void> {
  const { assignmentId, bookingId } = input
  try {
    const sent = await sendPosition(input)
    const code = recordedCode(sent)
    const outcome = await recordOutcome(assignmentId, sent.delivered, code)
    const lost = 'failure' in outcome ? `record=${outcome.failure} ` : ''
    if (!sent.delivered) console.error(`[gnet/position] not delivered code=${code} ${lost}booking=${bookingId}`)
    else if (lost) console.error(`[gnet/position] delivered, not recorded ${lost}booking=${bookingId}`)
    // A row only for an answer of GNet (an HTTP status), and only for the first of its kind.
    if (sent.httpStatus !== null && 'firstOfKind' in outcome && outcome.firstOfKind) {
      await recordPositionExchange({
        bookingId,
        transactionId: input.transactionId,
        locationDateTime: buildPositionWireBody(input).locationDateTime,
        startedAt: sent.startedAt,
        httpStatus: sent.httpStatus,
        ok: sent.delivered,
        answerText: sent.answerText,
      })
    }
  } catch {
    // Nothing above rejects by contract, and the writer logs its own failures. This keeps the promise of this function.
  }
}
