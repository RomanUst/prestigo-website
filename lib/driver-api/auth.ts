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
import { APP_SESSION_IDLE_MS } from '@/lib/driver-api/config'
import type { ClientInfo } from '@/shared/driver-api'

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

function lookupFailed(code: unknown): AppSessionLookup {
  console.error(`[driver-api/auth] session lookup failed code=${typeof code === 'string' ? code : 'unknown'}`)
  return { kind: 'error' }
}

/**
 * The signed-in driver of this request. Checked on every call: the session exists, is an app session, has not reached
 * its end, and the driver is still enabled, so disabling a driver cuts the app off on the very next request.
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
    if (error) return lookupFailed((error as { code?: unknown }).code)

    const row = data as SessionRow | null
    if (!row) return { kind: 'none' }
    if (row.drivers?.cabinet_enabled !== true) return { kind: 'none' }
    if (!(new Date(row.expires_at).getTime() > Date.now())) return { kind: 'none' }

    return {
      kind: 'ok',
      session: { sessionId: row.id, driverId: row.driver_id, isDemo: row.drivers.is_demo === true },
    }
  } catch {
    return lookupFailed('thrown')
  }
}
