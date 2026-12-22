/**
 * Sends one driver position to GNet's location service (Phase 101, D-19..D-22). SERVER ONLY: it reads the token
 * module, so no client component may ever import it.
 *
 * The location service is another host than the status API (GNET_LOCATION_URL, default
 * https://location.grdd.net/api/GGPS.svc). The time on the wire is OUR clock at the moment the position arrived
 * (A-04: GNet defines the field as the device's time; the difference is bounded by the 60 second age limit of the
 * fix). GNet's optional fields (status, chauffeur name, phone, ids of the other kind) are deliberately not sent (D-21).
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
 * A refused token (401, D-19, A-01). A sign-in needs TWO permissions: the assignment's (renewAllowed, an input - this
 * module does not know the assignment) and the account's (the guard). The cache is read again first, because the status
 * push may have renewed the token a moment ago: a different token is used for the one repeat and nobody signs in. GNet
 * gives the same legacy token back to a user who already has one, so a renewal that returns the refused token is not
 * followed by a repeat. At most one repeat and one sign-in per call. Whatever happens after a 401 - a failed renewal,
 * a failed repeat, the deadline - the result is http_401: the refusal is known and it is what the database must store.
 *
 * The order of a send: the address (https only), the cached token, (no token: guard, sign-in), one POST, and after a
 * 401 with permission: the cache again, (same or no token: guard, forced sign-in), one repeat.
 *
 * The whole send ends within 8 seconds and starts no request of its own after that. A request already inside the token
 * module cannot be recalled, which is why the guard is taken first.
 */
import { getGnetToken, readCachedGnetToken } from '@/lib/gnet-token'
import { REDACTED_MARKER } from '@/lib/gnet-exchange-log'
import { buildPositionWireBody, type PositionWireBody } from '@/lib/gnet-position-rules'

const DEFAULT_LOCATION_URL = 'https://location.grdd.net/api/GGPS.svc'
/** Cut-off of one request to the location service. */
const REQUEST_TIMEOUT_MS = 3_000
/** The whole send, the token and a sign-in included. */
const SEND_DEADLINE_MS = 8_000
const LOGIN_GUARD_KEY = 'prestigo:gnet:position:login'
const LOGIN_GUARD_SECONDS = 900
const LOGIN_GUARD_TIMEOUT_MS = 1_000
const ANSWER_MAX_CHARS = 2000

export interface PositionSendInput {
  transactionId: string
  lat: number
  lng: number
  /** When our server received the position. */
  receivedAt: Date
  /** The per-assignment permission to renew a refused token (A-01). This module does not know the assignment. */
  renewAllowed: boolean
}

/** Lower-case letters, digits and underscore, at most 40 characters: the database column refuses anything else. */
export type PositionFailureCode =
  | 'http_401' // GNet refused the token
  | 'bad_answer'
  | 'config'
  | 'token' // the sign-in this call made failed
  | 'token_wait' // no cached token and no permission to sign in now
  | 'timeout'

interface PositionSendFacts {
  /** When this send started. */
  startedAt: Date
  /** True only when a sign-in made by this call succeeded. */
  renewed: boolean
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

function failed(
  state: SendState,
  code: PositionFailureCode,
  httpStatus: number | null = null,
  answerText: string | null = null,
): PositionSendResult {
  return { delivered: false, code, httpStatus, startedAt: state.startedAt, renewed: state.renewed, answerText }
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
 * The account-wide permission for one sign-in in 15 minutes: true only when Upstash answered a clear OK. It is never
 * released.
 */
async function takeSignInGuard(state: SendState): Promise<boolean> {
  if (state.expired || state.guardAsked) return false
  state.guardAsked = true
  const url = process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN
  if (!url || !token) return false
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(['SET', LOGIN_GUARD_KEY, '1', 'NX', 'EX', LOGIN_GUARD_SECONDS]),
      cache: 'no-store',
      signal: AbortSignal.timeout(LOGIN_GUARD_TIMEOUT_MS),
    })
    if (!res.ok) return false
    const data = (await res.json()) as { result?: unknown } | null
    return data?.result === 'OK'
  } catch {
    return false
  }
}

/** One POST, no retry. Never throws. */
async function post(state: SendState, url: string, token: string, body: PositionWireBody): Promise<PositionSendResult> {
  let status: number
  let text: string
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    status = res.status
    text = await res.text().catch(() => '')
  } catch {
    return failed(state, 'timeout')
  }
  const answerText = text === '' ? null : withoutToken(text, token).slice(0, ANSWER_MAX_CHARS)
  if (status === 200 && saysOk(text)) {
    return { delivered: true, httpStatus: status, startedAt: state.startedAt, renewed: state.renewed, answerText }
  }
  return failed(state, status === 401 ? 'http_401' : 'bad_answer', status, answerText)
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
  const body = buildPositionWireBody(input)
  const first = await post(state, url, token, body)
  if (first.delivered || first.code !== 'http_401') return first

  state.refusal = { answerText: first.answerText }
  if (!input.renewAllowed) return refused(state)
  const other = await tokenForRepeat(state, token)
  if (!other || state.expired) return refused(state)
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
