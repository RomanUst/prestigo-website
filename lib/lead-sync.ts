import { parseOutboxKey, publishOutboxDispatch } from '@/lib/outbox'
import { createOutboxStore, OutboxStoreError, type OutboxRow, type OutboxStore } from '@/lib/outbox-store'
import {
  classifyEspoError,
  createSiteEspoClient,
  loadSiteEspoConfig,
  SiteEspoError,
  type SiteEspoClient,
  type SiteEspoConfig,
} from '@/lib/espocrm-client'
import {
  classifyChatwootError,
  createSiteChatwootClient,
  loadSiteChatwootConfig,
  SiteChatwootError,
  type SiteChatwootClient,
  type SiteChatwootConfig,
} from '@/lib/chatwoot-client'
import { breaker, retryLater, skip, type DispatchResult } from '@/lib/dispatch-outcomes'
import { createIdentityStore, type IdentityStore } from '@/lib/identity-store'
import type { ChatStore } from '@/lib/chat-store'
import { deliverHook } from '@/lib/hook-dispatch'
import { deliverResolve } from '@/lib/sync-resolve'
import { deliverEspoSync } from '@/lib/crm-sync'
import { deliverChatwootSync } from '@/lib/chatwoot-sync'
import { deliverErasure, type ErasureStripe } from '@/lib/erasure'
import { deliverNoShowAlert, type NoShowAlertDeps } from '@/lib/noshow-alert'
import { deliverCustomTourAlert, type CustomTourAlertDeps } from '@/lib/custom-tour-alert'
import { deliverContactInquiryToChatwoot, type ContactInquiryChatwootDeps } from '@/lib/contact-inquiry-chatwoot'
import { deliverChangeRequestToChatwoot, type ChangeRequestChatwootDeps } from '@/lib/change-request-chatwoot'
import { deliverDriverDeletionAlert, type DriverDeletionAlertDeps } from '@/lib/driver-deletion-alert'
import { deliverGnetPrice, type GnetPriceDeps } from '@/lib/gnet-price-deliver'
import { deliverGnetPush, type GnetPushDeliverDeps } from '@/lib/gnet-push-deliver'
import type { ErasureStore } from '@/lib/erasure-store'
import {
  buildLeadFromBooking,
  buildLeadFromInquiry,
  diffSyncOwned,
  isPurgeEligible,
  LEAD_ATTR,
  LEAD_STATUS_VALUE,
  leadRefForBooking,
  type LeadDraft,
} from '@/lib/lead-mapping'

/**
 * Outbox dispatcher (Phase 81): claim -> read source -> map -> upsert Lead -> complete.
 * Runs only when QStash calls /api/integrations/dispatch with a signed message.
 * State-convergent: the Lead is always looked up by cSupabaseRef before any write.
 * No Account, Contact or CBooking is ever written and no Lead is converted (D-09, D-11, D-12).
 */

export type { DispatchResult }

export interface DispatchDeps {
  store: OutboxStore
  crm: SiteEspoClient | null
  config: SiteEspoConfig | null
  publish: typeof publishOutboxDispatch
  now: () => Date
  /** Phase 82: identity resolver store (Supabase only, no CRM). */
  identity: IdentityStore
  /** Phase 82: Chatwoot contact sync. Its own config gate, independent of the EspoCRM one. */
  chatwoot: SiteChatwootClient | null
  /** Administrator client; used only for contact_merge (null when no admin token is configured). */
  chatwootAdmin: SiteChatwootClient | null
  chatwootConfig: SiteChatwootConfig | null
  /** Phase 82 (plan 82-12): erasure saga store; undefined = the Supabase RPC store. Tests inject a double. */
  erasure?: ErasureStore
  /** Phase 89 (plan 89-05): Stripe client slice for the erasure saga's Stripe step; undefined = the payments client. */
  erasureStripe?: ErasureStripe
  /** Phase 83 (plan 83-07): chat registry store; undefined = the Supabase RPC store. Tests inject a double. */
  chat?: ChatStore
  /** Phase 87 (plan 87-06): no-show alert store and operations conversation; undefined = Supabase / env. */
  noShowAlert?: NoShowAlertDeps
  /** Phase 93 (plan 93-30): custom-tour alert store and operations conversation; undefined = Supabase / env. */
  customTourAlert?: CustomTourAlertDeps
  contactInquiry?: ContactInquiryChatwootDeps
  /** Manage-link change request -> Chatwoot conversation; undefined = Supabase store and the operator mail. */
  changeRequest?: ChangeRequestChatwootDeps
  /** Phase 105 (plan 105-13): driver account deletion mail; undefined = Supabase and the operator mail. */
  driverDeletion?: DriverDeletionAlertDeps
  /** Phase 95 (plan 95-08): GNet price job store, distance and pricing; undefined = Supabase / Google / admin rates. */
  gnetPrice?: GnetPriceDeps
  /** Phase 97 (plan 97-06): GNet status push watchdog; undefined = the Supabase ledger and the live GNet client. */
  gnetPush?: GnetPushDeliverDeps
}

const LEASE_SECONDS = 120
const BUSY_DEFER_SECONDS = 30

function resolveDeps(deps: Partial<DispatchDeps>): DispatchDeps {
  const config = 'config' in deps ? (deps.config ?? null) : loadSiteEspoConfig()
  const crm = 'crm' in deps ? (deps.crm ?? null) : config ? createSiteEspoClient({ config }) : null
  const chatwootConfig = 'chatwootConfig' in deps ? (deps.chatwootConfig ?? null) : loadSiteChatwootConfig()
  const chatwoot =
    'chatwoot' in deps ? (deps.chatwoot ?? null) : chatwootConfig ? createSiteChatwootClient({ config: chatwootConfig }) : null
  const chatwootAdmin =
    'chatwootAdmin' in deps
      ? (deps.chatwootAdmin ?? null)
      : chatwootConfig
        ? createSiteChatwootClient({ config: chatwootConfig, admin: true })
        : null
  return {
    store: deps.store ?? createOutboxStore(),
    crm,
    config,
    publish: deps.publish ?? publishOutboxDispatch,
    now: deps.now ?? (() => new Date()),
    identity: deps.identity ?? createIdentityStore(),
    chatwoot,
    chatwootAdmin,
    chatwootConfig,
    erasure: deps.erasure,
    erasureStripe: deps.erasureStripe,
    chat: deps.chat,
    noShowAlert: deps.noShowAlert,
    customTourAlert: deps.customTourAlert,
    contactInquiry: deps.contactInquiry,
    changeRequest: deps.changeRequest,
    driverDeletion: deps.driverDeletion,
    gnetPrice: deps.gnetPrice,
    gnetPush: deps.gnetPush,
  }
}

export async function dispatchOutboxKey(key: string, deps: Partial<DispatchDeps> = {}): Promise<DispatchResult> {
  const result = await run(key, deps)
  // One payload-free line per call: key (ids only), outcome, code.
  const shownKey = parseOutboxKey(key) ? key : 'invalid'
  console.log(`[lead-sync] key=${shownKey} outcome=${result.outcome} code=${result.code ?? '-'}`)
  return result
}

async function run(key: string, partial: Partial<DispatchDeps>): Promise<DispatchResult> {
  if (!parseOutboxKey(key)) return { outcome: 'unknown_key' }

  const d = resolveDeps(partial)
  const row = await d.store.claim(key, LEASE_SECONDS)
  if (!row) return deferOrFinish(key, d)

  return handleClaimed(row, d)
}

/**
 * WR-01: a blocked row does not change `attempts`, so a dedup id of `d<attempts>` repeats on the
 * second deferral and QStash silently drops it (the row then waits for the daily sweep). The id
 * carries the target delivery second instead: every deferral to a new time is a new message, while
 * two deferrals aimed at the same instant (a duplicate delivery) still collapse into one.
 */
export function deferDedupSuffix(attempts: number, nowMs: number, delaySeconds: number): string {
  return `d${attempts}_${Math.floor(nowMs / 1000) + delaySeconds}`
}

/** The claim returned nothing: decide between unknown, already done and a deferral. */
async function deferOrFinish(key: string, d: DispatchDeps): Promise<DispatchResult> {
  const current = await d.store.getByKey(key)
  if (!current) return { outcome: 'unknown_key' }
  if (current.status === 'sent' || current.status === 'skipped' || current.status === 'failed') {
    return { outcome: 'already_done' }
  }

  const nowMs = d.now().getTime()
  let delay = BUSY_DEFER_SECONDS
  if (current.status === 'pending') {
    const remainingMs = Date.parse(current.available_at) - nowMs
    if (remainingMs > 0) delay = Math.max(1, Math.ceil(remainingMs / 1000))
  }
  // A row held by another (possibly crashed) worker keeps the fixed 30 s step: with a fresh dedup
  // id per deferral the chain re-checks every 30 s and claims as soon as the 120 s lease expires.
  await d.publish(key, { delaySeconds: delay, dedupSuffix: deferDedupSuffix(current.attempts, nowMs, delay) })
  return { outcome: 'deferred' }
}

async function handleClaimed(row: OutboxRow, d: DispatchDeps): Promise<DispatchResult> {
  // Phase 95 (D-15): GNet starting price (Google distance + pricing engine). Supabase and Google only, so it
  // sits BEFORE the CRM gate: a missing CRM configuration must never hold a price back.
  if (row.event_type === 'gnet.price') {
    try {
      return await deliverGnetPrice(row, d, d.gnetPrice)
    } catch (err) {
      return handleFailure(row, err, d)
    }
  }

  // Phase 97 (STAT-10): GNet status push retry and crash watchdog. Supabase and GNet only, so it also sits BEFORE the
  // CRM gate: a missing CRM configuration must never hold a status back.
  if (row.event_type === 'gnet.push') {
    try {
      return await deliverGnetPush(row, d, d.gnetPush)
    } catch (err) {
      return handleFailure(row, err, d)
    }
  }

  // Phase 82 resolver hop: Supabase only, so it runs WITHOUT the EspoCRM gate below.
  if (row.event_type === 'sync.booking' || row.event_type === 'sync.signup') {
    try {
      return await deliverResolve(row, d)
    } catch (err) {
      return handleFailure(row, err, d)
    }
  }
  // Phase 82 per-person EspoCRM sync (plan 82-07): needs the CRM, so it sits behind the same gate.
  if (row.event_type === 'sync.espo') {
    if (!d.crm || !d.config) return breaker(row, 'crm_unconfigured', d)
    try {
      return await deliverEspoSync(row, d, d.crm)
    } catch (err) {
      return handleFailure(row, err, d)
    }
  }
  // Phase 82 per-person Chatwoot sync (plan 82-10): its own gate, so a missing EspoCRM config never
  // blocks Chatwoot (and the other way round).
  if (row.event_type === 'sync.chatwoot') {
    if (!d.chatwootConfig || !d.chatwoot) return breaker(row, 'chatwoot_unconfigured', d)
    try {
      return await deliverChatwootSync(row, d, d.chatwoot, d.chatwootAdmin)
    } catch (err) {
      return handleFailure(row, err, d)
    }
  }
  // GDPR erasure saga (plan 82-12). It re-reads the admin-confirmed erasure_requests row and gates on
  // the Chatwoot administrator client and the CRM per step itself, so a request that is not confirmed
  // is skipped without any configuration and without touching a system.
  if (row.event_type === 'erase.person') {
    try {
      return await deliverErasure(row, d, { erasure: d.erasure, stripe: d.erasureStripe })
    } catch (err) {
      return handleFailure(row, err, d)
    }
  }

  // Phase 83 inbound webhook handlers (hook.*): they hold both config gates themselves (Chatwoot first,
  // then the CRM), so the generic CRM gate below must not pre-empt them.
  if (row.event_type.startsWith('hook.')) {
    try {
      return await deliverHook(row, d)
    } catch (err) {
      return handleFailure(row, err, d)
    }
  }

  // Phase 87 (D-16 b): driver no-show request -> Chatwoot private note for the operator. Chatwoot gate
  // only (no CRM), and always inside this QStash-invoked dispatcher, never on a request path.
  if (row.event_type === 'alert.no_show') {
    if (!d.chatwootConfig || !d.chatwoot) return breaker(row, 'chatwoot_unconfigured', d)
    try {
      return await deliverNoShowAlert(row, d, d.noShowAlert)
    } catch (err) {
      return handleFailure(row, err, d)
    }
  }

  // Phase 93 (D-18, D-19): custom-tour request -> Chatwoot private note in the ops conversation. Same
  // gate as the no-show alert: Chatwoot only, inside this QStash-invoked dispatcher.
  if (row.event_type === 'alert.custom_tour') {
    if (!d.chatwootConfig || !d.chatwoot) return breaker(row, 'chatwoot_unconfigured', d)
    try {
      return await deliverCustomTourAlert(row, d, d.customTourAlert)
    } catch (err) {
      return handleFailure(row, err, d)
    }
  }

  // Contact-form inquiry -> a conversation in the Chatwoot email inbox (private note, nothing sent to the
  // client). Same gate as the other alerts: Chatwoot only, inside this QStash-invoked dispatcher.
  if (row.event_type === 'alert.contact_inquiry') {
    if (!d.chatwootConfig || !d.chatwoot) return breaker(row, 'chatwoot_unconfigured', d)
    try {
      return await deliverContactInquiryToChatwoot(row, d, d.contactInquiry)
    } catch (err) {
      return handleFailure(row, err, d)
    }
  }

  // Manage-link change request -> a conversation in the Chatwoot email inbox. No config gate here: a client is
  // waiting for an answer, so the handler mails the operator instead when Chatwoot is missing or stays down.
  if (row.event_type === 'alert.change_request') {
    try {
      return await deliverChangeRequestToChatwoot(row, d, d.changeRequest)
    } catch (err) {
      return handleFailure(row, err, d)
    }
  }

  // Phase 105: a driver asked for the deletion of his account -> a mail to the office. Supabase and mail only.
  if (row.event_type === 'alert.driver_deletion') {
    try {
      return await deliverDriverDeletionAlert(row, d, d.driverDeletion)
    } catch (err) {
      return handleFailure(row, err, d)
    }
  }

  // Missing config: zero requests, long wait. Every other branch needs the CRM.
  if (!d.crm || !d.config) return breaker(row, 'crm_unconfigured', d)

  try {
    return await deliver(row, d, d.crm, d.config)
  } catch (err) {
    return handleFailure(row, err, d)
  }
}

async function deliver(
  row: OutboxRow,
  d: DispatchDeps,
  crm: SiteEspoClient,
  config: SiteEspoConfig,
): Promise<DispatchResult> {
  const key = row.idempotency_key

  if (row.event_type === 'lead.inquiry') return deliverInquiry(row, d, crm, config)
  if (row.event_type === 'lead.booking') return deliverBooking(row, d, crm, config)
  if (row.event_type === 'lead.purge') return deliverPurge(row, d, crm)

  await d.store.complete(key, 'failed', 'unsupported_event')
  return { outcome: 'failed', code: 'unsupported_event' }
}

async function deliverInquiry(
  row: OutboxRow,
  d: DispatchDeps,
  crm: SiteEspoClient,
  config: SiteEspoConfig,
): Promise<DispatchResult> {
  const inquiry = await d.store.readInquiry(row.aggregate_id)
  if (!inquiry) return skip(row, d, 'source_missing')

  await upsertLead(crm, config, buildLeadFromInquiry(inquiry))
  await d.store.complete(row.idempotency_key, 'sent', null)
  return { outcome: 'sent' }
}

/**
 * Booking Lead (D-05..D-09, D-19, D-21). The event key only says "something changed": the Lead is
 * built from the CURRENT booking row, so late, duplicated or out-of-order events converge on the
 * same Lead. No Contact, CBooking or Account is written and no Lead is converted (D-09).
 */
async function deliverBooking(
  row: OutboxRow,
  d: DispatchDeps,
  crm: SiteEspoClient,
  config: SiteEspoConfig,
): Promise<DispatchResult> {
  const booking = await d.store.readBooking(row.aggregate_id)
  // GNet inserts a booking and deletes it again on a duplicate transaction: no ghost Lead.
  if (!booking) return skip(row, d, 'source_missing')
  // A-05: a test reservation never becomes a CRM Lead (the purge cannot remove records outside Supabase).
  if (booking.is_test === true) return skip(row, d, 'test_booking')
  if (booking.leg === 'return') return skip(row, d, 'return_leg')

  // D-21: capture is forward-only; no start instant means capture is off.
  const start = await d.store.readCaptureStart()
  if (!start || Date.parse(booking.created_at) < start.getTime()) return skip(row, d, 'before_capture_start')

  const returnLeg = booking.trip_type === 'round_trip' ? await d.store.readReturnLeg(booking) : null
  const draft = buildLeadFromBooking(booking, returnLeg, d.now())
  if (!draft) return skip(row, d, 'unmapped_status')

  await upsertLead(crm, config, draft)
  await d.store.complete(row.idempotency_key, 'sent', null)
  return { outcome: 'sent' }
}

/**
 * D-15 / D-20 (T-81-31): delete the Lead of an abandoned ONLINE checkout 90 days after pickup.
 * The key only says "consider purging": eligibility is re-checked on the LIVE booking row, and the
 * Lead is deleted only while it is still Dead (a Lead the owner re-opened is kept). The Supabase
 * booking row is never written (the store has no booking write method): the admin recovery queue
 * stays as it is today. No Task, reminder or notification is created (D-04).
 */
async function deliverPurge(row: OutboxRow, d: DispatchDeps, crm: SiteEspoClient): Promise<DispatchResult> {
  const booking = await d.store.readBooking(row.aggregate_id)
  if (!booking) return skip(row, d, 'source_missing')
  if (!isPurgeEligible(booking, d.now())) return skip(row, d, 'purge_not_eligible')

  const res = (await crm.get(
    `/Lead?select=id,status&maxSize=2&where[0][type]=equals&where[0][attribute]=${LEAD_ATTR.supabaseRef}&where[0][value]=${q(leadRefForBooking(booking.id))}`,
  )) as { list?: Array<{ id?: unknown; status?: unknown }> } | null
  const found = (Array.isArray(res?.list) ? res.list : []).filter(
    (lead): lead is { id: string; status?: unknown } => typeof lead.id === 'string' && lead.id !== '',
  )

  // Nothing to delete (never created, or already purged): the work is done.
  if (found.length === 0) {
    await d.store.complete(row.idempotency_key, 'sent', null)
    return { outcome: 'sent' }
  }
  // The owner re-opened it: keep it. Any non-Dead Lead for this reference blocks the purge.
  if (found.some((lead) => lead.status !== LEAD_STATUS_VALUE.dead)) return skip(row, d, 'purge_lead_not_dead')

  for (const lead of found) {
    try {
      await crm.del(`/Lead/${lead.id}`)
    } catch (err) {
      // 404 = already gone = success; every other error follows the shared classification.
      if (!(err instanceof SiteEspoError && err.status === 404)) throw err
    }
  }
  await d.store.complete(row.idempotency_key, 'sent', null)
  return { outcome: 'sent' }
}

// ── Failure handling ────────────────────────────────────────────────────────

/**
 * Anything thrown while delivering. Only a store that is unreachable even for the
 * reschedule makes this throw (the route then answers 500 and QStash retries).
 */
async function handleFailure(row: OutboxRow, err: unknown, d: DispatchDeps): Promise<DispatchResult> {
  if (err instanceof SiteEspoError) {
    const kind = classifyEspoError(err)
    if (kind === 'transient') return retryLater(row, err.code, d)
    if (kind === 'auth') return breaker(row, 'crm_auth', d)
    // permanent / not_found / conflict: retrying the same request cannot help. `failed` is terminal
    // and the visitor was told it worked, so leave one loud, payload-free line for the Vercel logs.
    await d.store.complete(row.idempotency_key, 'failed', err.code)
    console.error(`[lead-sync] ALERT lead_delivery_failed key=${row.idempotency_key} code=${err.code}`)
    return { outcome: 'failed', code: err.code }
  }
  if (err instanceof SiteChatwootError) {
    const kind = classifyChatwootError(err)
    if (kind === 'transient') return retryLater(row, err.code, d)
    if (kind === 'auth') return breaker(row, 'chatwoot_auth', d)
    // not_found / unprocessable / permanent: the same request cannot succeed later.
    await d.store.complete(row.idempotency_key, 'failed', err.code)
    console.error(`[lead-sync] ALERT chatwoot_delivery_failed key=${row.idempotency_key} code=${err.code}`)
    return { outcome: 'failed', code: err.code }
  }
  if (err instanceof OutboxStoreError) return retryLater(row, 'db_error', d)
  return retryLater(row, 'internal_error', d)
}

// ── EspoCRM upsert ──────────────────────────────────────────────────────────

const q = encodeURIComponent

interface LiveLead {
  id: string
  [attr: string]: unknown
}

async function findLeadByRef(crm: SiteEspoClient, draft: LeadDraft): Promise<LiveLead | null> {
  const select = ['id', 'status', ...Object.keys(draft.syncOwned), LEAD_ATTR.existingCustomer]
  const unique = [...new Set(select)].join(',')
  const res = (await crm.get(
    `/Lead?select=${unique}&maxSize=2&where[0][type]=equals&where[0][attribute]=${LEAD_ATTR.supabaseRef}&where[0][value]=${q(draft.ref)}`,
  )) as { list?: LiveLead[] } | null
  const list = Array.isArray(res?.list) ? res.list : []
  return list.length > 0 ? list[0] : null
}

/**
 * D-11: id of a Contact with this (already normalized) email, or null. A failed lookup never blocks
 * the Lead; an auth error is propagated so the breaker stops all further requests.
 */
async function matchContact(crm: SiteEspoClient, email: string | null): Promise<string | null> {
  if (!email) return null
  try {
    const res = (await crm.get(
      `/Contact?select=id&maxSize=1&where[0][type]=equals&where[0][attribute]=emailAddress&where[0][value]=${q(email)}`,
    )) as { list?: Array<{ id?: unknown }> } | null
    const id = Array.isArray(res?.list) && res.list.length > 0 ? res.list[0].id : null
    return typeof id === 'string' && id !== '' ? id : null
  } catch (err) {
    if (err instanceof SiteEspoError && classifyEspoError(err) === 'auth') throw err
    return null
  }
}

/** Sync-owned attributes only (+ the existing-customer mark); create-only fields are never written. */
async function updateLead(crm: SiteEspoClient, draft: LeadDraft, live: LiveLead): Promise<void> {
  const desired: Record<string, unknown> = { ...draft.syncOwned }
  if (live[LEAD_ATTR.existingCustomer] !== true) {
    const contactId = await matchContact(crm, draft.email)
    if (contactId) {
      desired[LEAD_ATTR.existingCustomer] = true
      desired[LEAD_ATTR.existingContactId] = contactId
    }
  }
  const changes = diffSyncOwned(live, desired)
  if (Object.keys(changes).length > 0) await crm.put(`/Lead/${live.id}`, changes)
}

const SKIP_DUPLICATE_CHECK = { 'X-Skip-Duplicate-Check': 'true' }

/**
 * POST /Lead. WR-02: a 400 means EspoCRM rejected a field, and `failed` is terminal (the sweep never
 * re-publishes it), so the body is relaxed step by step before giving up:
 *   1. without the phone number (Phase 80 precedent)
 *   2. without the email address, which moves into the description so the owner still sees it
 *   3. a minimal body: reference, status, source, name, description (no assignee, no custom marks)
 * Every other status is thrown at once and follows the shared classification.
 */
async function createLead(crm: SiteEspoClient, body: Record<string, unknown>): Promise<void> {
  const attempts: Array<Record<string, unknown>> = [body]
  const { phoneNumber: _phone, ...withoutPhone } = body
  if (body.phoneNumber !== undefined) attempts.push(withoutPhone)
  if (typeof body.emailAddress === 'string' && body.emailAddress !== '') {
    const { emailAddress, ...withoutEmail } = withoutPhone
    const description = [typeof body.description === 'string' ? body.description : '', `Email: ${emailAddress}`]
      .filter((line) => line !== '')
      .join('\n')
    attempts.push({ ...withoutEmail, description })
  }
  const minimal: Record<string, unknown> = {}
  for (const attr of [LEAD_ATTR.supabaseRef, 'status', 'source', 'firstName', 'lastName']) {
    if (body[attr] !== undefined) minimal[attr] = body[attr]
  }
  minimal.description = attempts[attempts.length - 1].description ?? body.description
  attempts.push(minimal)

  for (let i = 0; i < attempts.length; i++) {
    try {
      await crm.post('/Lead', attempts[i], SKIP_DUPLICATE_CHECK)
      return
    } catch (err) {
      const isLast = i === attempts.length - 1
      if (isLast || !(err instanceof SiteEspoError) || err.status !== 400) throw err
    }
  }
}

async function upsertLead(crm: SiteEspoClient, config: SiteEspoConfig, draft: LeadDraft): Promise<void> {
  const live = await findLeadByRef(crm, draft)
  if (live) {
    await updateLead(crm, draft, live)
    return
  }

  const body: Record<string, unknown> = { ...draft.create }
  // D-13: the assignee is set on create only; the owner may reassign afterwards.
  if (config.leadAssigneeId) body.assignedUserId = config.leadAssigneeId
  const contactId = await matchContact(crm, draft.email)
  if (contactId) {
    body[LEAD_ATTR.existingCustomer] = true
    body[LEAD_ATTR.existingContactId] = contactId
  }

  try {
    // D-10: a second submission from the same email is a second Lead, so the duplicate check is skipped.
    await createLead(crm, body)
  } catch (err) {
    if (!(err instanceof SiteEspoError) || err.status !== 409) throw err
    // Another delivery created it between our lookup and the POST: converge on that Lead.
    const raced = await findLeadByRef(crm, draft)
    if (!raced) throw err
    await updateLead(crm, draft, raced)
  }
}
