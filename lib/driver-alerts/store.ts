// Phase 106 (PUSH-04, PUSH-05, PUSH-06): the record of an alert (migration 127).
//
// The row is written before anything is sent. UNIQUE (driver_id, event_key) makes it the claim that stops a second alert
// about one event, on any channel and from any caller. No text and no personal data is stored. Server-only; nothing here
// throws, and a log line holds a code only.

import { pickupInstantMs } from '@/lib/prague-date'
import type { AlertKind } from '@/shared/driver-api'
import { tokenHash, type SendResult } from './expo'

// Minimal structural type of the service client, like lib/driver-cabinet/push.ts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ServiceClient = { from: (table: string) => any }

/** What an alert is about. eventKey comes from alertKey, so that two callers name one event alike. */
export interface DriverAlertRef {
  kind: AlertKind
  bookingId: string
  assignmentId: string | null
  eventKey: string
}

export type AlertChannel = 'app' | 'web' | 'none'

/** The names of events. The office and a partner share `cancel`: one trip is cancelled once. */
export const alertKey = {
  offer: (assignmentId: string) => `offer:${assignmentId}`,
  cancel: (assignmentId: string) => `cancel:${assignmentId}`,
  removed: (assignmentId: string) => `removed:${assignmentId}`,
  partnerChange: (eventId: string) => `partner-change:${eventId}`,
  /** `at` tells a change from the same change made again later. */
  officeChange: (assignmentId: string, at: string) => `edit:${assignmentId}:${at}`,
  vehicle: (assignmentId: string, vehicleId: string, at: string) => `vehicle:${assignmentId}:${vehicleId}:${at}`,
  /** The pickup is part of the name: a trip that moved is announced again for its new time. */
  evening: (assignmentId: string, pickupAt: string) => `evening:${assignmentId}:${pickupAt}`,
  twoHours: (assignmentId: string, pickupAt: string) => `2h:${assignmentId}:${pickupAt}`,
}

const MINUTE = 60_000
/** D-02: the office is warned after this long, sooner when the pickup is near. */
export const WARN_AFTER_MS = 30 * MINUTE
export const WARN_AFTER_URGENT_MS = 10 * MINUTE
export const URGENT_PICKUP_MS = 4 * 60 * MINUTE
/** D-13: a claim that was never sent may be taken over after this long. */
export const CLAIM_TAKEOVER_MS = 2 * MINUTE

/** D-15: only these are warned about. */
const WARNED_KINDS: ReadonlySet<AlertKind> = new Set(['offer', 'trip_changed', 'vehicle_changed'])
const REMINDER_KINDS: ReadonlySet<AlertKind> = new Set(['reminder_evening', 'reminder_2h'])

export function warnDueAt(nowMs: number, pickupMs: number | null): string {
  const urgent = pickupMs !== null && pickupMs - nowMs < URGENT_PICKUP_MS
  return new Date(nowMs + (urgent ? WARN_AFTER_URGENT_MS : WARN_AFTER_MS)).toISOString()
}

const codeOf = (error: unknown): string => String((error as { code?: unknown } | null)?.code ?? 'unknown')
const failed = (step: string, code: string) => console.error(`[driver-alerts] ${step} failed code=${code}`)

/** When the office is to be warned about this alert; null when it is not. An unreadable booking counts as not near. */
async function warningFor(
  supabase: ServiceClient,
  ref: DriverAlertRef,
  channel: AlertChannel,
  nowMs: number,
): Promise<string | null> {
  if (channel === 'none' || !WARNED_KINDS.has(ref.kind)) return null
  try {
    const { data, error } = await supabase
      .from('bookings')
      .select('pickup_utc, pickup_date, pickup_time, is_demo')
      .eq('id', ref.bookingId)
      .maybeSingle()
    if (error) failed('booking read', codeOf(error))
    if (data?.is_demo === true) return null
    return warnDueAt(nowMs, data ? pickupInstantMs(data) : null)
  } catch {
    failed('booking read', 'exception')
    return warnDueAt(nowMs, null)
  }
}

/**
 *   claimed     send it, and record the outcome on this id
 *   duplicate   this event was already sent, or is being sent: send nothing
 *   unrecorded  the record could not be written. Send it anyway: a lost alert is worse than an untracked one
 *   refused     as unrecorded, for a reminder: it would be sent again by every run of the job
 */
export type Claim = { kind: 'claimed'; id: string } | { kind: 'duplicate' } | { kind: 'unrecorded' } | { kind: 'refused' }

export async function claimAlert(
  supabase: ServiceClient,
  driverId: string,
  ref: DriverAlertRef,
  channel: AlertChannel,
): Promise<Claim> {
  const nowMs = Date.now()
  const now = new Date(nowMs).toISOString()
  const unrecorded: Claim = REMINDER_KINDS.has(ref.kind) ? { kind: 'refused' } : { kind: 'unrecorded' }
  const warning = await warningFor(supabase, ref, channel, nowMs)
  try {
    const { data, error } = await supabase
      .from('driver_alerts')
      .insert({
        driver_id: driverId,
        booking_id: ref.bookingId,
        assignment_id: ref.assignmentId,
        kind: ref.kind,
        event_key: ref.eventKey,
        channel,
        created_at: now,
        claimed_at: now,
        warn_due_at: warning,
      })
      .select('id')
      .single()
    if (!error && data) return { kind: 'claimed', id: data.id as string }
    if (codeOf(error) !== '23505') {
      failed('claim', codeOf(error))
      return unrecorded
    }

    // The event is known. Only an attempt that ended without sending is repeated, and by one caller only.
    const known = await supabase
      .from('driver_alerts')
      .select('id, created_at, claimed_at, sent_at, seen_at, warn_due_at')
      .eq('driver_id', driverId)
      .eq('event_key', ref.eventKey)
      .maybeSingle()
    if (known.error || !known.data) return { kind: 'duplicate' }
    const row = known.data
    // A claim that was taken over before has another claimed_at than created_at: there is one repeat, not one per run.
    const repeated = Date.parse(row.claimed_at) !== Date.parse(row.created_at)
    if (row.sent_at || row.seen_at || repeated || nowMs - Date.parse(row.claimed_at) < CLAIM_TAKEOVER_MS) {
      return { kind: 'duplicate' }
    }
    const taken = await supabase
      .from('driver_alerts')
      .update({
        claimed_at: now,
        channel,
        failed_at: null,
        fail_code: null,
        warn_due_at: row.warn_due_at ?? warning,
      })
      .eq('id', row.id)
      .eq('claimed_at', row.claimed_at)
      .is('sent_at', null)
      .select('id')
    if (taken.error || !Array.isArray(taken.data) || taken.data.length === 0) return { kind: 'duplicate' }
    return { kind: 'claimed', id: row.id as string }
  } catch {
    failed('claim', 'exception')
    return unrecorded
  }
}

/** The end of an attempt: sent (and, on the web, taken by the push service at once), or failed on every phone. */
export async function recordOutcome(
  supabase: ServiceClient,
  alertId: string | null,
  outcome: { channel: AlertChannel; sent: boolean; accepted: boolean; code: string | null },
): Promise<void> {
  if (alertId === null) return
  const now = new Date().toISOString()
  const patch = outcome.sent
    ? { channel: outcome.channel, sent_at: now, ...(outcome.accepted ? { accepted_at: now } : {}) }
    : { channel: outcome.channel, failed_at: now, fail_code: outcome.code ?? 'unknown' }
  try {
    const { error } = await supabase.from('driver_alerts').update(patch).eq('id', alertId)
    if (error) failed('outcome', codeOf(error))
  } catch {
    failed('outcome', 'exception')
  }
}

export interface AppDevice {
  id: string
  token: string
}

/** One row per phone, so that the receipt can be asked for later. */
export async function recordDeliveries(
  supabase: ServiceClient,
  alertId: string | null,
  devices: AppDevice[],
  results: SendResult[],
): Promise<void> {
  if (alertId === null || devices.length === 0) return
  try {
    const { error } = await supabase.from('driver_alert_deliveries').insert(
      devices.map((device, i) => {
        const result = results[i]
        return {
          alert_id: alertId,
          device_id: device.id,
          token_hash: tokenHash(device.token),
          ticket_id: result.ok ? result.ticketId : null,
          state: result.ok ? 'sent' : result.unknown ? 'unknown' : 'failed',
          error_code: result.ok ? null : result.code,
        }
      }),
    )
    if (error) failed('deliveries', codeOf(error))
  } catch {
    failed('deliveries', 'exception')
  }
}

/** The app is gone from this phone: forget the token, unless the phone has got another one meanwhile (D-23). */
export async function forgetToken(supabase: ServiceClient, deviceId: string, hash: string): Promise<void> {
  try {
    const { data, error } = await supabase.from('driver_devices').select('id, push_token').eq('id', deviceId).maybeSingle()
    if (error) return failed('token read', codeOf(error))
    const token = (data as { push_token?: string | null } | null)?.push_token
    if (!token || tokenHash(token) !== hash) return
    const cleared = await supabase
      .from('driver_devices')
      .update({ push_token: null, updated_at: new Date().toISOString() })
      .eq('id', deviceId)
      .eq('push_token', token)
    if (cleared.error) failed('token clear', codeOf(cleared.error))
  } catch {
    failed('token clear', 'exception')
  }
}
