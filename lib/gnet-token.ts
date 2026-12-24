/**
 * GNet auth token cache (CLIENT-01).
 * Server-only. Uses Upstash Redis REST API directly (no SDK), mirroring lib/flight-cache.ts.
 * In-memory fallback when Upstash env vars are unset.
 */

const TOKEN_KEY = 'prestigo:gnet:token'
const TOKEN_TTL = 3500 // seconds — 100s safety margin under GNet's 3600s TTL
// Cut-off for each token request. Defined here on purpose: gnet-client imports this module, not the reverse.
export const GNET_TOKEN_TIMEOUT_MS = 10_000
// Cut-off for each Upstash call (cache read, cache write). A read that times out counts as a miss and a write that
// times out falls back to the in-memory token, so the cache can slow a send by this long at most, never stall it.
export const GNET_UPSTASH_TIMEOUT_MS = 3_000

/**
 * MISSING_CREDENTIALS and AUTH_FAILED are sign-in problems (a refusal, D-11a: the operator is told). NETWORK_ERROR
 * and PARSE_ERROR are an outage of a login service: retried like any transient failure, no sign-in alert.
 */
export type GnetTokenErrorCode =
  | 'MISSING_CREDENTIALS'
  | 'AUTH_FAILED'
  | 'NETWORK_ERROR'
  | 'PARSE_ERROR'

export class GnetTokenError extends Error {
  public readonly code: GnetTokenErrorCode
  public readonly cause?: unknown
  constructor(code: GnetTokenErrorCode, message: string, cause?: unknown) {
    super(message)
    this.name = 'GnetTokenError'
    this.code = code
    this.cause = cause
  }
}

// ── In-memory fallback ──────────────────────────────────────────────────────
let memToken: { token: string; expiresAt: number } | null = null

// ── Upstash REST helpers (copied pattern from lib/flight-cache.ts) ──────────
async function upstashGet(key: string): Promise<string | null> {
  const url   = process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN
  if (!url || !token) return null
  try {
    const res = await fetch(`${url}/get/${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(GNET_UPSTASH_TIMEOUT_MS),
    })
    if (!res.ok) return null
    const data = await res.json() as { result: string | null }
    return data.result ?? null
  } catch {
    return null
  }
}

async function upstashSet(key: string, value: string, ttl: number): Promise<boolean> {
  const url   = process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN
  if (!url || !token) return false
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(['SET', key, value, 'EX', ttl]),
      cache: 'no-store',
      signal: AbortSignal.timeout(GNET_UPSTASH_TIMEOUT_MS),
    })
    return res.ok
  } catch {
    return false
  }
}

// A real token carries digits and dashes; a bare word is GNet's refusal ("Unauthorized").
const WORD_RE = /^[A-Za-z ]+$/

/** Short, secret-free description of an auth answer for error messages. */
function brief(value: unknown): string {
  const text = typeof value === 'string' ? value : ''
  return /^[A-Za-z .,]{1,80}$/.test(text) ? `"${text}"` : 'no usable text'
}

/**
 * getToken2 on the Platform API (API Gateway account). Returns the token, or a
 * description of why there is none — getToken2 answers 200 with the bare text
 * "Unauthorized" when the company has no Gateway account.
 */
async function fetchGatewayToken(uid: string, pw: string): Promise<{ token: string } | { reason: string }> {
  const url = process.env.GNET_AUTH_URL?.replace(/\\n$/, '').trim() ?? 'https://api.grdd.net/Platform.svc/getToken2'
  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid, pw }),
      cache: 'no-store',
      signal: AbortSignal.timeout(GNET_TOKEN_TIMEOUT_MS),
    })
  } catch (err) {
    throw new GnetTokenError('NETWORK_ERROR', 'GNet auth fetch failed', err)
  }
  if (!res.ok) return { reason: `getToken2 returned ${res.status}` }
  let body: unknown
  try {
    body = await res.json()
  } catch {
    return { reason: 'getToken2 response was not JSON' }
  }
  // GRDD's getToken2 returns the token as a bare JSON string (not { token: "..." }).
  // Accept both shapes for forward-compat.
  let token: unknown
  if (typeof body === 'string') {
    token = body
  } else if (body && typeof body === 'object' && 'token' in body) {
    token = (body as { token?: unknown }).token
  }
  if (typeof token !== 'string' || token.length === 0) return { reason: 'getToken2 response missing token' }
  if (WORD_RE.test(token)) return { reason: `getToken2 answered ${brief(token)}` }
  return { token }
}

/**
 * Core login (docs.grdd.dev/connect-api/get-token): the GNet username and password give
 * a `legacy` token, which is the one sent in the `token` header. Used when the Gateway
 * login gives no token.
 *
 * An outage is told apart from a refusal (plan 97-17, review WR-08): a failed or timed-out request, a 5xx, a 408
 * or a 429 answer throws NETWORK_ERROR, and a 2xx answer that is not JSON throws PARSE_ERROR. Both are retried
 * quietly and never raise the sign-in alert. Only a real refusal comes back as a `reason` (401 or 403,
 * success !== true, an email-code prompt, no legacy token) and ends as AUTH_FAILED.
 */
async function fetchCoreLegacyToken(uid: string, pw: string): Promise<{ token: string } | { reason: string }> {
  const url = process.env.GNET_CORE_TOKEN_URL?.replace(/\\n$/, '').trim() ?? 'https://core.grdd.net/api/token'
  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid, pw }),
      cache: 'no-store',
      signal: AbortSignal.timeout(GNET_TOKEN_TIMEOUT_MS),
    })
  } catch (err) {
    throw new GnetTokenError('NETWORK_ERROR', 'core login fetch failed', err)
  }
  const status = res.status
  if (status >= 500 || status === 408 || status === 429) {
    throw new GnetTokenError('NETWORK_ERROR', `core login returned ${status}`)
  }
  let body: { success?: unknown; legacy?: unknown; message?: unknown; mfaRequired?: unknown } | null = null
  try {
    body = await res.json()
  } catch {
    if (status >= 200 && status < 300) {
      throw new GnetTokenError('PARSE_ERROR', `core login returned ${status}, not JSON`)
    }
    return { reason: `core login returned ${status}, not JSON` }
  }
  if (body?.mfaRequired) return { reason: 'core login asks for an email code' }
  if (status < 200 || status >= 300 || body?.success !== true) {
    return { reason: `core login returned ${status} ${brief(body?.message)}` }
  }
  if (typeof body.legacy !== 'string' || body.legacy.length === 0) {
    return { reason: 'core login gave no legacy token' }
  }
  return { token: body.legacy }
}

async function fetchNewToken(): Promise<string> {
  const uid = process.env.GNET_UID?.replace(/\\n$/, '').trim()
  const pw  = process.env.GNET_PW?.replace(/\\n$/, '').trim()
  if (!uid || !pw) {
    throw new GnetTokenError('MISSING_CREDENTIALS', 'GNET_UID and GNET_PW must be set')
  }
  const gateway = await fetchGatewayToken(uid, pw)
  if ('token' in gateway) return gateway.token
  let core: { token: string } | { reason: string }
  try {
    core = await fetchCoreLegacyToken(uid, pw)
  } catch (err) {
    // The Core login is the working path, so its outage is the outage of the login: keep its code (retried, no
    // sign-in alert) and add the Gateway answer for the log.
    if (err instanceof GnetTokenError) {
      throw new GnetTokenError(err.code, `GNet login unavailable: ${gateway.reason}; ${err.message}`, err.cause ?? err)
    }
    throw err
  }
  if ('token' in core) {
    console.info('[gnet-token] using core legacy token', { gateway: gateway.reason })
    return core.token
  }
  // Both logins answered and neither gave a token: a refusal (D-11a).
  throw new GnetTokenError('AUTH_FAILED', `GNet login failed: ${gateway.reason}; ${core.reason}`)
}

/**
 * The shared token as the cache holds it: Upstash first, then the in-memory copy, null when neither has one. It never
 * signs in and never writes. Used by the driver position path (Phase 101, A-15, lib/gnet-position.ts), which may read
 * the shared token but may sign in only behind its own account-wide guard: GNet counts every sign-in towards a limit
 * the status push depends on.
 */
export async function readCachedGnetToken(): Promise<string | null> {
  const upstashHit = await upstashGet(TOKEN_KEY)
  if (upstashHit) return upstashHit
  if (memToken && memToken.expiresAt > Date.now()) return memToken.token
  return null
}

/**
 * Get a GNet auth token. Returns cached value when available.
 * Pass `force = true` to bypass cache (used by retry-on-401 in callers).
 */
export async function getGnetToken(force = false): Promise<string> {
  if (!force) {
    const upstashHit = await upstashGet(TOKEN_KEY)
    if (upstashHit) return upstashHit
    if (memToken && memToken.expiresAt > Date.now()) return memToken.token
  }
  const fresh = await fetchNewToken()
  const wroteUpstash = await upstashSet(TOKEN_KEY, fresh, TOKEN_TTL)
  if (!wroteUpstash) {
    memToken = { token: fresh, expiresAt: Date.now() + TOKEN_TTL * 1000 }
  }
  console.info('[gnet-token] token refreshed')
  return fresh
}
