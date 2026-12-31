// Phase 94 plan 94-05 (DCAB-12; D-09): web push transport for the driver cabinet.
// Phase 106 (PUSH-01, PUSH-06, PUSH-07): the one sender of alerts to drivers, for the app and the web.
//
// Server-only, Node runtime only (web-push does not run on the edge runtime). Email stays the guaranteed channel:
// without the three VAPID variables nothing goes to a browser, and a send never throws into its caller (the
// offer notification of 94-09 runs it inside after()). The three variables are read on every call, never cached at
// module level, so a fresh Vercel env works without a rebuild.
//
// Never log an endpoint, a key, a token or a payload: a failed send logs a status or a code only.

import webpush from 'web-push'
import { readEnv } from '@/lib/env'
import { DEVICE_GONE, sendAppAlert, tokenHash } from '@/lib/driver-alerts/expo'
import {
  claimAlert,
  forgetToken,
  recordDeliveries,
  recordOutcome,
  type AlertChannel,
  type AppDevice,
  type DriverAlertRef,
} from '@/lib/driver-alerts/store'

export interface DriverPushPayload {
  title: string
  body: string
  url: string
  tag: string
  /** The event, for the record. Title and body must hold no passenger name and no phone number (PUSH-07). */
  alert: DriverAlertRef
}

// Minimal structural type of the service client, like lib/driver-cabinet/auth.ts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ServiceClient = { from: (table: string) => any }

const DEFAULT_URL = '/driver/offers'
// Same-origin /driver/ paths only: no scheme, no protocol-relative start, no traversal, no backslash.
const SAFE_URL_RE = /^\/driver\/[A-Za-z0-9._~\-/?=&#%]*$/

export function pushConfigured(): boolean {
  return Boolean(readEnv('VAPID_PUBLIC_KEY') && readEnv('VAPID_PRIVATE_KEY') && readEnv('VAPID_SUBJECT'))
}

export function vapidPublicKey(): string | null {
  return readEnv('VAPID_PUBLIC_KEY') ?? null
}

function safeUrl(url: unknown): string {
  if (typeof url !== 'string' || url.length > 500) return DEFAULT_URL
  if (!SAFE_URL_RE.test(url) || url.includes('..') || url.includes('//')) return DEFAULT_URL
  return url
}

interface SubscriptionRow {
  id: string
  endpoint: string
  p256dh: string
  auth: string
}

interface Reach {
  /** Something could not be read: "nobody to send to" is then not known to be true. */
  failed: boolean
  devices: AppDevice[]
  subscriptions: SubscriptionRow[]
}

/**
 * PUSH-07: who may be reached at this moment. Null when the driver is not enabled. Nobody, with `failed`, when that
 * could not be read. App: phones with a token whose session has not ended. Web: the stored browsers, only while the driver
 * has a web session that has not ended.
 */
async function loadReach(supabase: ServiceClient, driverId: string): Promise<Reach | null> {
  const driver = await supabase.from('drivers').select('id, cabinet_enabled').eq('id', driverId).maybeSingle()
  // Nothing is sent on a failed read, but the office has to hear that this alert reached nobody.
  if (driver.error) return { failed: true, devices: [], subscriptions: [] }
  if (driver.data?.cabinet_enabled !== true) return null

  const now = new Date().toISOString()
  const [devices, webSessions, subscriptions] = await Promise.all([
    supabase
      .from('driver_devices')
      .select('id, push_token, driver_sessions!inner(driver_id, client, expires_at)')
      .eq('driver_id', driverId),
    supabase
      .from('driver_sessions')
      .select('id')
      .eq('driver_id', driverId)
      .eq('client', 'web')
      .gt('expires_at', now)
      .limit(1),
    pushConfigured()
      ? supabase.from('driver_push_subscriptions').select('id, endpoint, p256dh, auth').eq('driver_id', driverId)
      : { data: [], error: null },
  ])
  if (devices.error) console.error('[driver-push] devices read failed')

  type DeviceRow = {
    id: string
    push_token: string | null
    driver_sessions: { driver_id: string; client: string; expires_at: string } | null
  }
  const live = devices.error ? [] : ((devices.data ?? []) as DeviceRow[])
  const signedInOnWeb = !webSessions.error && (webSessions.data ?? []).length > 0
  return {
    failed: Boolean(devices.error || webSessions.error || subscriptions.error),
    devices: live.flatMap((row) => {
      const session = row.driver_sessions
      const ok =
        row.push_token &&
        session?.client === 'app' &&
        session.driver_id === driverId &&
        Date.parse(session.expires_at) > Date.now()
      return ok ? [{ id: row.id, token: row.push_token as string }] : []
    }),
    subscriptions:
      signedInOnWeb && !subscriptions.error && Array.isArray(subscriptions.data)
        ? (subscriptions.data as SubscriptionRow[])
        : [],
  }
}

/** One notification to every stored browser. A 404 or 410 answer deletes that subscription row. */
async function sendWeb(
  supabase: ServiceClient,
  rows: SubscriptionRow[],
  payload: DriverPushPayload,
): Promise<{ sent: number; pruned: number }> {
  webpush.setVapidDetails(
    readEnv('VAPID_SUBJECT') as string,
    readEnv('VAPID_PUBLIC_KEY') as string,
    readEnv('VAPID_PRIVATE_KEY') as string,
  )
  const message = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: safeUrl(payload.url),
    tag: payload.tag,
  })

  const settled = await Promise.allSettled(
    rows.map((row) =>
      webpush.sendNotification(
        { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
        message,
        { TTL: 3600, urgency: 'high' },
      ),
    ),
  )

  let sent = 0
  let pruned = 0
  for (let i = 0; i < settled.length; i += 1) {
    const outcome = settled[i]
    if (outcome.status === 'fulfilled') {
      sent += 1
      continue
    }
    const statusCode = (outcome.reason as { statusCode?: unknown } | null)?.statusCode
    if (statusCode === 404 || statusCode === 410) {
      try {
        await supabase.from('driver_push_subscriptions').delete().eq('id', rows[i].id)
        pruned += 1
      } catch {
        // A failed prune is retried by the next dead answer.
      }
    } else {
      console.error('[driver-push] send failed', { statusCode: typeof statusCode === 'number' ? statusCode : null })
    }
  }
  return { sent, pruned }
}

/**
 * Tell one driver about one event. The only sender of alerts to drivers.
 *
 * One event is one alert (PUSH-06): a repeat of the same event key sends nothing, and the event goes to one channel. The
 * app wins when the driver is signed in there with alerts on; the web is used when he is not, or when the push service
 * took the message for none of his phones. The outcome is kept in driver_alerts for the office.
 *
 * `sent` counts the phones or browsers whose service took it, `pruned` the browser rows removed. Never throws: the
 * email of the caller must go out whatever happens here.
 */
export async function sendDriverPush(
  supabase: ServiceClient,
  driverId: string,
  payload: DriverPushPayload,
): Promise<{ sent: number; pruned: number }> {
  const none = { sent: 0, pruned: 0 }
  let alertId: string | null = null
  let channel: AlertChannel = 'none'
  try {
    const reach = await loadReach(supabase, driverId)
    if (reach === null) return none
    const { devices, subscriptions } = reach

    // 'none' asks for no warning, so it is only for a driver who is known to have no phone and no browser.
    const unread = reach.failed && devices.length === 0 && subscriptions.length === 0
    channel = devices.length > 0 || unread ? 'app' : subscriptions.length > 0 ? 'web' : 'none'
    const claim = await claimAlert(supabase, driverId, payload.alert, channel)
    if (claim.kind === 'duplicate' || claim.kind === 'refused') return none
    alertId = claim.kind === 'claimed' ? claim.id : null
    if (channel === 'none') return none
    if (unread) {
      await recordOutcome(supabase, alertId, { channel, sent: false, accepted: false, code: 'read_failed' })
      return none
    }

    let code: string | null = null
    if (devices.length > 0) {
      const results = await sendAppAlert(
        devices.map((d) => d.token),
        {
          title: payload.title,
          body: payload.body,
          tag: payload.tag,
          kind: payload.alert.kind,
          data: { alertId, kind: payload.alert.kind, assignmentId: payload.alert.assignmentId },
        },
      )
      const taken = results.filter((r) => r.ok).length
      // The outcome first: it is what stops a second alert.
      const settled = taken > 0 || results.some((r) => !r.ok && r.unknown)
      if (settled) await recordOutcome(supabase, alertId, { channel: 'app', sent: true, accepted: false, code: null })
      await recordDeliveries(supabase, alertId, devices, results)
      for (let i = 0; i < results.length; i += 1) {
        const result = results[i]
        if (result.ok) continue
        code = result.code
        if (result.code === DEVICE_GONE) await forgetToken(supabase, devices[i].id, tokenHash(devices[i].token))
      }
      // Also when the answer was lost: the phone may have rung, so the web must not ring as well (PUSH-06).
      if (settled) return { sent: taken, pruned: 0 }
    }

    if (subscriptions.length > 0) {
      const web = await sendWeb(supabase, subscriptions, payload)
      await recordOutcome(supabase, alertId, {
        channel: 'web',
        sent: web.sent > 0,
        accepted: web.sent > 0,
        code: 'web_refused',
      })
      return web
    }
    await recordOutcome(supabase, alertId, { channel: 'app', sent: false, accepted: false, code })
    return none
  } catch {
    console.error('[driver-push] alert failed')
    await recordOutcome(supabase, alertId, { channel, sent: false, accepted: false, code: 'exception' })
    return none
  }
}
