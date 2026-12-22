/**
 * Sends one driver position to GNet's location service (Phase 101, D-19..D-22). SERVER ONLY: it reads the token
 * module, so no client component may ever import it.
 *
 * The location service is another host than the status API (GNET_LOCATION_URL, default
 * https://location.grdd.net/api/GGPS.svc). The time on the wire is OUR clock at the moment the position arrived
 * (A-04: GNet defines the field as the device's time; the difference is bounded by the 60 second age limit of the
 * fix). GNet's optional fields (status, chauffeur name, phone, ids of the other kind) are deliberately not sent (D-21).
 *
 * The token: this file reads the shared token from the cache and never signs in without the account-wide guard. It
 * never writes or removes the shared token itself. The status push depends on the same login and the same token.
 */
import { readCachedGnetToken } from '@/lib/gnet-token'
import { REDACTED_MARKER } from '@/lib/gnet-exchange-log'
import { buildPositionWireBody, type PositionWireBody } from '@/lib/gnet-position-rules'

const DEFAULT_LOCATION_URL = 'https://location.grdd.net/api/GGPS.svc'
/** Cut-off of one request to the location service. */
const REQUEST_TIMEOUT_MS = 3_000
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
export type PositionFailureCode = 'bad_answer' | 'config' | 'token' | 'timeout'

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
}

function failed(
  state: SendState,
  code: PositionFailureCode,
  httpStatus: number | null = null,
  answerText: string | null = null,
): PositionSendResult {
  return { delivered: false, code, httpStatus, startedAt: state.startedAt, renewed: state.renewed, answerText }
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
  return failed(state, 'bad_answer', status, answerText)
}

/** Sends one position. Returns a result, never throws. */
export async function sendPosition(input: PositionSendInput): Promise<PositionSendResult> {
  const state: SendState = { startedAt: new Date(), renewed: false }
  try {
    const url = saveUrl()
    if (!url) return failed(state, 'config')
    const token = await readCachedGnetToken()
    if (!token) return failed(state, 'token')
    return await post(state, url, token, buildPositionWireBody(input))
  } catch {
    return failed(state, 'bad_answer')
  }
}
