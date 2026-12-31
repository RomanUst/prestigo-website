// Phase 104 plan 104-03 (API-01, API-02; O-1): the session of the driver app.
//
// The same table as the web cabinet (driver_sessions), told apart by client = 'app'. The app holds the token and sends
// it as 'Authorization: Bearer'; the database keeps only its sha256. Nothing here reads or writes a cookie, so a
// cabinet session can never be used here and a request made by a browser on its own carries no identity.
//
// The token and code helpers are the cabinet's own, imported from lib/driver-cabinet/auth.ts.
// Never log a token or an email address. last_seen_at and app_version serve session validity and the update prompt
// only; they are shown on no office screen.

import { randomBytes } from 'node:crypto'
import { isDriverSessionTokenShape, sha256Hex } from '@/lib/driver-cabinet/auth'
import { APP_SESSION_IDLE_MS, APP_SESSION_TOUCH_MS } from '@/lib/driver-api/config'
import {
  APP_BUILD_HEADER,
  APP_PLATFORM_HEADER,
  APP_VERSION_HEADER,
  clientInfoSchema,
  type ClientInfo,
} from '@/shared/driver-api'

// Minimal structural type of the service client: the tests pass an in-memory stand-in.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ServiceClient = { from: (table: string) => any }

export interface AppSession {
  sessionId: string
  driverId: string
  /** The store reviewers' demo driver (plan 104-05 adds the column). */
  isDemo: boolean
}

/** 'none' means signed out. 'error' means we could not check, which must never be treated as signed out. */
export type AppSessionLookup = { kind: 'ok'; session: AppSession } | { kind: 'none' } | { kind: 'error' }

/** Longest version the column accepts (migration 126). A longer one is dropped, never a reason to refuse. */
const APP_VERSION_MAX = 20

function storedVersion(client: ClientInfo | null): string | null {
  return client && client.appVersion.length <= APP_VERSION_MAX ? client.appVersion : null
}

/** The build that is talking, from its three headers; null when any of them is missing or malformed. */
export function clientInfoFrom(request: Request): ClientInfo | null {
  const parsed = clientInfoSchema.safeParse({
    platform: request.headers.get(APP_PLATFORM_HEADER),
    appVersion: request.headers.get(APP_VERSION_HEADER),
    buildNumber: request.headers.get(APP_BUILD_HEADER),
  })
  return parsed.success ? parsed.data : null
}

/** The token of an Authorization header: the Bearer scheme in any letter case, then one 43-character token. */
export function bearerFrom(header: string | null): string | null {
  const token = header?.match(/^bearer +(\S+)$/i)?.[1]
  return isDriverSessionTokenShape(token) ? token : null
}

/** Always a fresh 256-bit token. Throws a fixed message when the row cannot be written. */
export async function createAppSession(
  supabase: ServiceClient,
  driverId: string,
  client: ClientInfo | null,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url')
  const now = Date.now()
  const expiresAt = new Date(now + APP_SESSION_IDLE_MS)
  const { error } = await supabase.from('driver_sessions').insert({
    driver_id: driverId,
    token_hash: sha256Hex(token),
    expires_at: expiresAt.toISOString(),
    client: 'app',
    app_version: storedVersion(client),
    last_seen_at: new Date(now).toISOString(),
  })
  if (error) throw new Error('driver app session insert failed')
  return { token, expiresAt }
}

interface SessionRow {
  id: string
  driver_id: string
  expires_at: string
  last_seen_at: string | null
  drivers: { cabinet_enabled: boolean; is_demo?: boolean | null } | null
}

// `reason` is a database error code or 'thrown', never a sign-in code.
function lookupFailed(reason: string): AppSessionLookup {
  console.error(`[driver-api/auth] session lookup failed code=${reason}`)
  return { kind: 'error' }
}

const errorCode = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : 'unknown'
}

/**
 * The sliding end (O-1): a use more than an hour after the last extension moves the end to 90 days from now. Two
 * requests at once may both write, with the same values. A failed write is logged and never changes the answer: the
 * session is still good until its stored end.
 */
async function extendSession(supabase: ServiceClient, row: SessionRow, request: Request): Promise<void> {
  const now = Date.now()
  const last = row.last_seen_at ? Date.parse(row.last_seen_at) : Number.NaN
  if (now - last <= APP_SESSION_TOUCH_MS) return

  const version = storedVersion(clientInfoFrom(request))
  try {
    const { error } = await supabase
      .from('driver_sessions')
      .update({
        last_seen_at: new Date(now).toISOString(),
        expires_at: new Date(now + APP_SESSION_IDLE_MS).toISOString(),
        ...(version ? { app_version: version } : {}),
      })
      .eq('id', row.id)
    if (error) console.error(`[driver-api/auth] session extend failed code=${errorCode(error)}`)
  } catch {
    console.error('[driver-api/auth] session extend failed code=thrown')
  }
}

/**
 * The signed-in driver of this request. Checked on every call: the session exists, is an app session, has not reached
 * its end, and the driver is still enabled, so disabling a driver cuts the app off on the very next request. A good
 * session is extended by its use.
 */
export async function findAppSession(supabase: ServiceClient, request: Request): Promise<AppSessionLookup> {
  const token = bearerFrom(request.headers.get('authorization'))
  if (!token) return { kind: 'none' }

  try {
    const { data, error } = await supabase
      .from('driver_sessions')
      .select('id, driver_id, expires_at, last_seen_at, drivers!inner(cabinet_enabled, is_demo)')
      .eq('token_hash', sha256Hex(token))
      .eq('client', 'app')
      .gt('expires_at', new Date().toISOString())
      .maybeSingle()
    if (error) return lookupFailed(errorCode(error))

    const row = data as SessionRow | null
    if (!row) return { kind: 'none' }
    if (row.drivers?.cabinet_enabled !== true) return { kind: 'none' }
    if (!(new Date(row.expires_at).getTime() > Date.now())) return { kind: 'none' }

    await extendSession(supabase, row, request)
    return {
      kind: 'ok',
      session: { sessionId: row.id, driverId: row.driver_id, isDemo: row.drivers.is_demo === true },
    }
  } catch {
    return lookupFailed('thrown')
  }
}

/** Sign-out: removes the app session of this token and no other. False when the database could not do it. */
export async function deleteAppSession(supabase: ServiceClient, token: string): Promise<boolean> {
  try {
    const { error } = await supabase
      .from('driver_sessions')
      .delete()
      .eq('token_hash', sha256Hex(token))
      .eq('client', 'app')
    if (error) console.error(`[driver-api/auth] session delete failed code=${errorCode(error)}`)
    return !error
  } catch {
    console.error('[driver-api/auth] session delete failed code=thrown')
    return false
  }
}
