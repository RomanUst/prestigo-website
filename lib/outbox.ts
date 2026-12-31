import { after } from 'next/server'
import { Client } from '@upstash/qstash'
import { createSupabaseServiceClient } from '@/lib/supabase'

// Outbox helpers (Phase 81). Rows carry ids only — never PII. Delivery to the
// CRM happens in the QStash-invoked dispatcher; this module only schedules the
// push and is the single TypeScript write path into the outbox.

export type OutboxEventType =
  | 'lead.inquiry'
  | 'lead.booking'
  | 'lead.purge'
  | 'sync.booking'
  | 'sync.signup'
  | 'sync.espo'
  | 'sync.chatwoot'
  | 'erase.person'
  | 'hook.chat_intake'
  | 'hook.chat_resolve'
  | 'hook.chat_label'
  | 'hook.chat_contact'
  | 'hook.espo_contact'
  | 'alert.no_show'
  | 'alert.custom_tour'
  | 'alert.contact_inquiry'
  | 'alert.change_request'
  | 'alert.driver_deletion'
  | 'gnet.price'
  | 'gnet.push'
export type OutboxLeadStatus = 'new' | 'in_process' | 'converted' | 'dead'

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const INQUIRY_KEY = new RegExp(`^lead\\.inquiry:(${UUID})$`)
const PURGE_KEY = new RegExp(`^lead\\.purge:(${UUID})$`)
const BOOKING_KEY = new RegExp(`^lead\\.booking:(${UUID}):(new|in_process|converted|dead)$`)

// Phase 82: 'sync.<kind>:<uuid>:<bucket tag>' (the tag keeps a later change from colliding with an earlier row).
const SYNC_KEY = new RegExp(`^(sync\\.(?:booking|signup|espo|chatwoot)):(${UUID}):([a-z0-9]{1,24})$`)
const ERASE_KEY = new RegExp(`^erase\\.person:(${UUID})$`)
// Phase 83: inbound webhook rows. Ids only; the tag shapes are parsed by parseHookTag:
//   c<n> (intake, label) | c<n>r<epoch> (resolve) | c<n>b<bucket> (chat contact) | b<bucket>m<1-7> (espo contact)
const HOOK_KEY = new RegExp(
  `^(hook\\.(?:chat_intake|chat_resolve|chat_label|chat_contact|espo_contact)):(${UUID}):([a-z0-9]{1,24})$`,
)
// Phase 87 (D-16 b): 'alert.no_show:<bookingId>:r<epoch seconds of the driver's request>'. The epoch tag
// makes a second request after a cleared one a row of its own (a plain key would swallow it).
const ALERT_NO_SHOW_KEY = new RegExp(`^alert\\.no_show:(${UUID}):(r\\d{9,12})$`)
// Phase 93 (D-18, D-19): 'alert.custom_tour:<inquiryId>'. One row per request, so the key has no tag.
const ALERT_CUSTOM_TOUR_KEY = new RegExp(`^alert\\.custom_tour:(${UUID})$`)
// 'alert.contact_inquiry:<inquiryId>': a contact-form inquiry -> a Chatwoot conversation. One row per inquiry.
const ALERT_CONTACT_INQUIRY_KEY = new RegExp(`^alert\\.contact_inquiry:(${UUID})$`)
// 'alert.change_request:<requestId>': a manage-link change request -> a Chatwoot conversation. One row per request.
const ALERT_CHANGE_REQUEST_KEY = new RegExp(`^alert\\.change_request:(${UUID})$`)
// Phase 105 (plan 105-13): 'alert.driver_deletion:<driverId>:d<day number>'. The day makes two taps at the same moment
// one row; lib/driver-deletion.ts keeps later repeats out.
const ALERT_DRIVER_DELETION_KEY = new RegExp(`^alert\\.driver_deletion:(${UUID}):(d\\d{5,6})$`)

// Phase 95 (plan 95-08, D-15): 'gnet.price:<bookingId>' is the first price job (enqueued by the gnet_intake_new
// RPC); 'gnet.price:<bookingId>:u<epoch seconds>' is a re-price row of its own.
// Phase 99 (plan 99-03, D-18): 'gnet.price:<bookingId>:c<epoch seconds>' is a reference figure run.
const GNET_PRICE_KEY = new RegExp(`^gnet\\.price:(${UUID})(?::([uc]\\d{9,12}))?$`)

// Phase 97 (plan 97-06): 'gnet.push:<bookingId>:s<epoch seconds>' is the status-push watchdog. The SQL functions
// gnet_push_plan / gnet_push_manual_resend (migration 111, plan 97-01) build the key; the tag keeps a later plan
// from colliding with an earlier, already completed row. Plan 97-16 (WR-05) adds two tags written by
// lib/gnet-push.ts when the plan RPC itself failed: p = re-plan the booking's current status, d = re-plan a driver
// or price update. The handler re-plans before it drains for those two; s stays drain-only.
const GNET_PUSH_KEY = new RegExp(`^gnet\\.push:(${UUID}):([spd]\\d{9,12})$`)

const MAX_DELAY_SECONDS = 604_800 // QStash free plan max delay: 7 days

export interface ParsedOutboxKey {
  eventType: OutboxEventType
  aggregateId: string
  leadStatus: OutboxLeadStatus | null
  /** Phase 82 sync keys only: the bucket tag (null for erase.person). Absent on lead.* keys. */
  tag?: string | null
}

export function parseOutboxKey(key: string): ParsedOutboxKey | null {
  if (typeof key !== 'string') return null
  let m = INQUIRY_KEY.exec(key)
  if (m) return { eventType: 'lead.inquiry', aggregateId: m[1], leadStatus: null }
  m = PURGE_KEY.exec(key)
  if (m) return { eventType: 'lead.purge', aggregateId: m[1], leadStatus: null }
  m = BOOKING_KEY.exec(key)
  if (m) {
    return {
      eventType: 'lead.booking',
      aggregateId: m[1],
      leadStatus: m[2] as OutboxLeadStatus,
    }
  }
  m = SYNC_KEY.exec(key)
  if (m) return { eventType: m[1] as OutboxEventType, aggregateId: m[2], leadStatus: null, tag: m[3] }
  m = ERASE_KEY.exec(key)
  if (m) return { eventType: 'erase.person', aggregateId: m[1], leadStatus: null, tag: null }
  m = HOOK_KEY.exec(key)
  if (m) return { eventType: m[1] as OutboxEventType, aggregateId: m[2], leadStatus: null, tag: m[3] }
  m = ALERT_NO_SHOW_KEY.exec(key)
  if (m) return { eventType: 'alert.no_show', aggregateId: m[1], leadStatus: null, tag: m[2] }
  m = ALERT_CUSTOM_TOUR_KEY.exec(key)
  if (m) return { eventType: 'alert.custom_tour', aggregateId: m[1], leadStatus: null }
  m = ALERT_CONTACT_INQUIRY_KEY.exec(key)
  if (m) return { eventType: 'alert.contact_inquiry', aggregateId: m[1], leadStatus: null }
  m = ALERT_CHANGE_REQUEST_KEY.exec(key)
  if (m) return { eventType: 'alert.change_request', aggregateId: m[1], leadStatus: null }
  m = ALERT_DRIVER_DELETION_KEY.exec(key)
  if (m) return { eventType: DRIVER_DELETION_EVENT, aggregateId: m[1], leadStatus: null, tag: m[2] }
  m = GNET_PRICE_KEY.exec(key)
  if (m) return { eventType: 'gnet.price', aggregateId: m[1], leadStatus: null, tag: m[2] ?? null }
  m = GNET_PUSH_KEY.exec(key)
  if (m) return { eventType: 'gnet.push', aggregateId: m[1], leadStatus: null, tag: m[2] }
  return null
}

/** The single builder of the GNet price outbox key (the parser above is its only reader). */
export function gnetPriceKey(bookingId: string, repriceAtMs?: number): string {
  return repriceAtMs === undefined
    ? `gnet.price:${bookingId}`
    : `gnet.price:${bookingId}:u${Math.floor(repriceAtMs / 1000)}`
}

/**
 * The single builder of the D-18 reference figure run, queued by the Farm In UPDATE when a locked price meets a
 * route, class or duration change. The parser above is its only reader.
 */
export function gnetPriceCheckKey(bookingId: string, atMs: number): string {
  return `gnet.price:${bookingId}:c${Math.floor(atMs / 1000)}`
}

/** The TypeScript builder of the GNet push watchdog key (the SQL plan functions build the same shape). */
export function gnetPushKey(bookingId: string, atMs: number): string {
  return `gnet.push:${bookingId}:s${Math.floor(atMs / 1000)}`
}

/**
 * The TypeScript builder of the GNet push re-plan key (plan 97-16, WR-05): written when the plan RPC failed,
 * 'p' for a status transition and 'd' for a driver or price update. The parser above is its only reader.
 */
export function gnetPushReplanKey(bookingId: string, kind: 'status' | 'update', atMs: number): string {
  return `gnet.push:${bookingId}:${kind === 'update' ? 'd' : 'p'}${Math.floor(atMs / 1000)}`
}

/** The single builder of the custom-tour alert outbox key (the parser above is its only reader). */
export function customTourAlertKey(inquiryId: string): string {
  return `alert.custom_tour:${inquiryId}`
}

/** The single builder of the contact-inquiry Chatwoot outbox key (the parser above is its only reader). */
export function contactInquiryChatwootKey(inquiryId: string): string {
  return `alert.contact_inquiry:${inquiryId}`
}

/** The single builder of the change-request Chatwoot outbox key (the parser above is its only reader). */
export function changeRequestChatwootKey(requestId: string): string {
  return `alert.change_request:${requestId}`
}

export const DRIVER_DELETION_EVENT = 'alert.driver_deletion'

/** The single builder of the account deletion outbox key (the parser above is its only reader). */
export function driverDeletionKey(driverId: string, nowMs: number): string {
  return `${DRIVER_DELETION_EVENT}:${driverId}:d${Math.floor(nowMs / 86_400_000)}`
}

/** The single builder of the no-show alert outbox key (the parser above is its only reader). */
export function noShowAlertKey(bookingId: string, requestedAtMs: number): string {
  return `alert.no_show:${bookingId}:r${Math.floor(requestedAtMs / 1000)}`
}

export interface ParsedHookTag {
  conversationId?: number
  contactId?: number
  resolveEpoch?: number
  bucket?: number
  mask?: number
}

/** Parses a hook.* tag; null for any shape that is not one of the four the receiver emits. */
export function parseHookTag(tag: string | null | undefined): ParsedHookTag | null {
  if (typeof tag !== 'string') return null
  let m = /^c(\d{1,12})r(\d{9,12})$/.exec(tag)
  if (m) return { conversationId: Number(m[1]), resolveEpoch: Number(m[2]) }
  m = /^c(\d{1,12})b(\d{1,12})$/.exec(tag)
  if (m) return { contactId: Number(m[1]), bucket: Number(m[2]) }
  m = /^b(\d{1,12})m([1-7])$/.exec(tag)
  if (m) return { bucket: Number(m[1]), mask: Number(m[2]) }
  m = /^c(\d{1,12})$/.exec(tag)
  if (m) return { conversationId: Number(m[1]) }
  return null
}

/**
 * Bucketed key for a per-person / per-booking sync row. The row only becomes available when its
 * bucket has closed, so every change made inside the bucket is read by the one delivery, and a
 * change in the next bucket gets a row of its own (a plain key would swallow it).
 */
export function syncBucketKey(
  eventType: 'sync.espo' | 'sync.chatwoot',
  id: string,
  nowMs: number,
  bucketSeconds = 30,
): { key: string; availableAt: Date } {
  const tag = Math.floor(nowMs / 1000 / bucketSeconds)
  return {
    key: `${eventType}:${id}:${tag}`,
    availableAt: new Date((tag + 1) * bucketSeconds * 1000),
  }
}

export function inquiryOutboxKey(inquiryId: string): string {
  return `lead.inquiry:${inquiryId}`
}

// Lazy initialisation — avoids module-load crash when QSTASH_TOKEN is absent
let _qstash: Client | null = null
function getQStash(): Client {
  if (!_qstash) {
    _qstash = new Client({ token: process.env.QSTASH_TOKEN ?? '' })
  }
  return _qstash
}

/**
 * Publish `{ key }` to the dispatcher. Never throws; returns false (and logs a
 * payload-free line) when the site URL is missing or the publish fails.
 */
export async function publishOutboxDispatch(
  key: string,
  opts: { delaySeconds?: number; dedupSuffix?: string } = {},
): Promise<boolean> {
  // trim(): a stray newline in the env value changes the signed URL (QStash 401).
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim()
  if (!siteUrl) {
    console.error('[outbox] publish skipped code=no_site_url')
    return false
  }

  const delay = Math.min(
    Math.max(Math.floor(Number.isFinite(opts.delaySeconds) ? (opts.delaySeconds as number) : 0), 0),
    MAX_DELAY_SECONDS,
  )

  try {
    await getQStash().publishJSON({
      url: `${siteUrl}/api/integrations/dispatch`,
      body: { key },
      ...(delay > 0 ? { delay } : {}),
      ...(opts.dedupSuffix
        ? { deduplicationId: `${key}:${opts.dedupSuffix}`.replace(/[^A-Za-z0-9._-]/g, '_') }
        : {}),
    })
    return true
  } catch (err) {
    // Status and error class only (QstashError carries the HTTP status); never
    // the message, which can echo the request body or the key.
    const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : 'none'
    const name = err instanceof Error ? err.name.replace(/[^A-Za-z]/g, '').slice(0, 40) : 'unknown'
    console.error(`[outbox] publish failed code=publish_error status=${status} error=${name}`)
    return false
  }
}

/**
 * Schedule the publish to run after the response is sent. `after()` throws when
 * there is no request scope; that must never reach a route — the daily sweep
 * re-publishes any row that stays pending.
 */
export function dispatchAfterResponse(key: string): void {
  try {
    after(() => publishOutboxDispatch(key, { dedupSuffix: 'p' }))
  } catch {
    console.warn('[outbox] after() unavailable, sweep will re-arm')
  }
}

/**
 * Like dispatchAfterResponse, for rows that are not due immediately (hook.* rows carry their own
 * availability). Never throws: a lost publish is re-armed by the daily sweep.
 */
export function publishAfterResponse(
  key: string,
  opts: { delaySeconds?: number; dedupSuffix?: string } = {},
): void {
  try {
    after(() => publishOutboxDispatch(key, opts))
  } catch {
    console.warn('[outbox] after() unavailable, sweep will re-arm')
  }
}

/**
 * The only TypeScript write path into the outbox (through the outbox_enqueue RPC). Never throws. Tells the three
 * outcomes apart: 'inserted' (a new row), 'duplicate' (the key already existed: outbox_enqueue answers false
 * without an error, ON CONFLICT DO NOTHING) and 'error' (an RPC error or an exception: nothing was written).
 */
export async function enqueueOutboxEventOutcome(input: {
  eventType: string
  aggregateType: string
  aggregateId: string
  idempotencyKey: string
  availableAt?: Date
}): Promise<'inserted' | 'duplicate' | 'error'> {
  try {
    const supabase = createSupabaseServiceClient()
    const { data, error } = await supabase.rpc('outbox_enqueue', {
      p_event_type: input.eventType,
      p_aggregate_type: input.aggregateType,
      p_aggregate_id: input.aggregateId,
      p_key: input.idempotencyKey,
      p_available_at: (input.availableAt ?? new Date()).toISOString(),
    })
    if (error) {
      console.error('[outbox] enqueue failed code=rpc_error')
      return 'error'
    }
    return data === true ? 'inserted' : 'duplicate'
  } catch {
    console.error('[outbox] enqueue failed code=exception')
    return 'error'
  }
}

/**
 * Boolean form of enqueueOutboxEventOutcome: true only when a row was inserted; false on any error and when the
 * key already existed.
 */
export async function enqueueOutboxEvent(input: {
  eventType: string
  aggregateType: string
  aggregateId: string
  idempotencyKey: string
  availableAt?: Date
}): Promise<boolean> {
  return (await enqueueOutboxEventOutcome(input)) === 'inserted'
}
