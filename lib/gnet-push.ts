import { createSupabaseServiceClient } from '@/lib/supabase'
import {
  GnetClientError,
  pushGnetStatus,
  prestigoToGnetStatus,
  type GnetChauffeur,
  type GnetHttpAttempt,
  type GnetPushDetails,
  type GnetVehicle,
} from '@/lib/gnet-client'
import { GnetTokenError } from '@/lib/gnet-token'
import { recordOutboundExchanges } from '@/lib/gnet-exchange-writer'
import { enqueueOutboxEventOutcome, gnetPushReplanKey, publishOutboxDispatch } from '@/lib/outbox'
import { sendGnetPushAlert } from '@/lib/email'
import { loadBookingIsTest } from '@/lib/gnet-test-flag-read'
import { fleetVehicleToGnet } from '@/lib/fleet'
import { loadCurrentAssignment } from '@/lib/fleet-vehicle'
import { closeVersionToFees, centsToWire, type CloseLine } from '@/lib/gnet-close-lines'
import {
  DECLINE_REASON_CODES,
  GNET_AUTH_ALERT_WINDOW_SECONDS,
  GNET_PUSH_LEASE_SECONDS,
  GNET_PUSH_MAX_AUTO_RETRIES,
  GNET_PUSH_RETRY_SECONDS,
  GNET_PUSH_SEND_GAP_MS,
  GNET_PUSH_WATCHDOG_SECONDS,
  declineProviderNote,
  isGnetPriceBearing,
  type GnetDeclineReason,
  type GnetPushCode,
} from '@/lib/gnet-push-state'

type SvcClient = ReturnType<typeof createSupabaseServiceClient>

/** The plan RPC is tried this many times before a re-plan row is queued instead (WR-05). */
export const GNET_PUSH_PLAN_ATTEMPTS = 3
/** Wait between two plan attempts. */
export const GNET_PUSH_PLAN_RETRY_MS = 500

/**
 * Pause after a delivered status ASSIGNED when another row follows in the same drain (STAT-04, FI-13): GNet should see
 * ASSIGNED, with the chauffeur and the vehicle, as its own state before EN_ROUTE. It lives here and not in
 * gnet-push-state.ts, which holds the codes and the ledger's own numbers.
 */
export const GNET_PUSH_ASSIGNED_GAP_MS = 5000

/** A drain claims at most this many rows in one run; the watchdog re-drives anything left. */
const MAX_CLAIMS_PER_DRAIN = 10

/**
 * Driver and vehicle for the push, read fresh so a just-assigned driver is included.
 *
 * The chauffeur comes from the driver card (STAT-04, D-13): the id, the name split on whitespace (first token, the rest
 * as the last name) and the card's own phone, trimmed and left out when empty. No email, no picture.
 * The vehicle comes only from the fleet record of the booking's current assignment (STAT-05, D-02), plus the partner's
 * own requested vehicleType. A driver with no fleet vehicle on the current assignment goes out with no vehicle block at
 * all: nothing is guessed or filled from a constant (RESEARCH Pitfall 7).
 *
 * A read error throws (WR-06): the attempt fails and the watchdog retries it a minute later (D-10). Sending
 * without the chauffeur would be recorded delivered and never repeated, so the code would reach GNet without the
 * driver for good. A booking with no driver, a driver_id with no driver row and a missing booking row (no error)
 * still go out without a chauffeur.
 */
async function loadPushDetails(
  svc: SvcClient,
  bookingId: string,
  gnetRow: { transaction_id?: string | null; raw_payload?: unknown },
): Promise<GnetPushDetails> {
  const details: GnetPushDetails = { transactionId: gnetRow.transaction_id ?? null }
  const { data: booking, error: bookingErr } = await svc
    .from('bookings')
    .select('booking_reference, vehicle_class, driver_id')
    .eq('id', bookingId)
    .maybeSingle()
  if (bookingErr) throw new Error('bookings read failed')
  if (!booking) return details
  details.providerResNo = (booking.booking_reference as string | null) ?? null

  if (!booking.driver_id) return details
  const { data: driver, error: driverErr } = await svc
    .from('drivers')
    .select('id, name, phone')
    .eq('id', booking.driver_id as string)
    .maybeSingle()
  if (driverErr) throw new Error('drivers read failed')
  if (!driver) return details

  const [firstName, ...rest] = String(driver.name ?? '').trim().split(/\s+/)
  const chauffeur: GnetChauffeur = { chauffeurId: String(driver.id) }
  if (firstName) chauffeur.firstName = firstName
  if (rest.length) chauffeur.lastName = rest.join(' ')
  const phone = String(driver.phone ?? '').trim()
  if (phone) chauffeur.phoneNumber = phone
  details.chauffeur = chauffeur

  // The vehicle goes out together with the driver, never before one is assigned, and only from the fleet record.
  const current = await loadCurrentAssignment(svc, bookingId)
  if (current?.vehicle) {
    const gnetType = (gnetRow.raw_payload as { preferredVehicleType?: unknown } | null)?.preferredVehicleType
    const vehicle: GnetVehicle = {
      ...(typeof gnetType === 'string' && gnetType ? { vehicleType: gnetType } : {}),
      ...fleetVehicleToGnet(current.vehicle),
    }
    details.vehicle = vehicle
  }
  return details
}

// == Types ==========================================================================================================

/** Where a drain was started from: the request's after() callback, the outbox watchdog, or an office action. */
export type GnetDrainSource = 'after' | 'retry' | 'manual'

/** One claimed ledger row, as gnet_push_claim hands it out. */
export interface GnetLedgerRow {
  id: string
  booking_id: string
  seq: number
  code: GnetPushCode
  kind: 'status' | 'update'
  extras: Record<string, unknown>
  failed_attempts: number
  /**
   * The claim's fence token (WR-03): the lease end the database wrote, exactly as it returned it (microseconds
   * included). It is passed back to record untouched and never parsed into a Date, which would cut it to
   * milliseconds and make every record stale. Optional only for the type's sake: the drain refuses a claimed row
   * without one.
   */
  lease_until?: string | null
}

export interface GnetDrainResult {
  sent: GnetPushCode[]
  stop: {
    reason:
      | 'nothing_open'
      | 'exchange_closed'
      | 'no_row'
      | 'busy'
      | 'not_due'
      | 'exhausted'
      | 'refused'
      | 'failed'
      | 'error'
    code?: GnetPushCode
    nextAttemptAt?: string | null
    /** true only on the drain whose record made the row exhausted (the sixth failed attempt). */
    exhausted?: boolean
    error?: string
  }
}

/** The three operations of the ledger. The rules live in migration 111; this is only the wire. */
export interface GnetPushLedger {
  plan(input: {
    bookingId: string
    target: GnetPushCode | null
    kind: 'status' | 'update'
    extras?: Record<string, unknown>
  }): Promise<{ planned: number; reason: string | null; watchdogKey: string | null }>
  claim(
    bookingId: string,
    leaseSeconds: number,
  ): Promise<{ row: GnetLedgerRow | null; reason: string | null; code?: GnetPushCode; nextAttemptAt?: string | null }>
  record(input: {
    id: string
    result: 'delivered' | 'failed' | 'refused'
    error: string | null
    retrySeconds: number
    maxAutoRetries: number
    /**
     * The claim's lease_until, untouched (WR-03). Omit it (undefined) only for a direct call that has no claim; the
     * database then applies the result only while the row's own lease is running. The drain always passes it.
     */
    leaseUntil?: string | null
  }): Promise<{
    state: string
    failedAttempts: number
    exhausted: boolean
    closed: boolean
    nextAttemptAt: string | null
    /** true when nothing was applied: the row is no longer sending, or the claim it belongs to has been replaced. */
    stale?: boolean
  }>
  /** Wins the sign-in alert window (gnet_claim_auth_alert): true for at most one caller per window. */
  claimAuthAlert(windowSeconds: number): Promise<boolean>
  /**
   * Frees the sign-in alert window after the caller that won it could not send the mail (plan 97-17, WR-09): deletes
   * the integration_config row 'gnet_auth_alert_at', so the next sign-in failure claims and tries again. Never throws.
   */
  releaseAuthAlert(): Promise<void>
}

/**
 * One stored gnet_close_versions row in whole cents, with its charge lines (plan 98-05). The lines are the ones
 * lib/gnet-close-lines.ts builds, so closeVersionToFees can turn them into wire fees.
 */
export interface GnetCloseVersionWire {
  version: number
  baseCents: number
  lines: CloseLine[]
  totalCents: number
}

/** Everything the engine reads at send time to build one message. */
export interface GnetSendContext {
  gnetResNo: string
  /** gnet_bookings.agreed_amount_eur */
  agreedAmountEur: number | null
  /** gnet_bookings.closed_total_eur, set by the office's Close trip action */
  closedTotalEur: number | null
  /** bookings.amount_eur */
  bookingAmountEur: number | null
  declineReasonCode: string | null
  declineComment: string | null
  /** transactionId, providerResNo, chauffeur and vehicle, read fresh (loadPushDetails) */
  details: GnetPushDetails
  /**
   * Every gnet_close_versions row of the booking, ascending by version. Optional so a stub without closes keeps
   * compiling; absent or empty means a legacy CLOSE (the single closedTotalEur line).
   */
  closeVersions?: GnetCloseVersionWire[]
}

export interface GnetPushEngineDeps {
  ledger?: GnetPushLedger
  send?: typeof pushGnetStatus
  loadContext?: (bookingId: string) => Promise<GnetSendContext | null>
  sleep?: (ms: number) => Promise<void>
  publish?: typeof publishOutboxDispatch
  /**
   * Operator alerts (D-11). Default: sendGnetPushAlert. A stub replaces one without touching the other. Each resolves
   * true only when the mail was sent (plan 97-17, WR-09): anything else is logged, and a sign-in mail that was not
   * sent frees the one-hour window again.
   */
  alerts?: {
    exhausted?: (data: {
      bookingReference: string
      code: GnetPushCode
      lastError: string | null
      attempts: number
      isTest?: boolean
    }) => Promise<boolean>
    signin?: (detail: string, cause: GnetSigninCause) => Promise<boolean>
    /** The re-plan row could not be written either (plan 97-16, WR-05). `code` is a GNet code or 'UPDATE'. */
    notQueued?: (data: { bookingReference: string; code: string; isTest?: boolean }) => Promise<boolean>
  }
  /**
   * Writes the HTTP attempts of one push to the exchange log (Phase 100, D-19). Default: recordOutboundExchanges. It
   * runs after the ledger record, and nothing it does changes the drain.
   */
  recordExchanges?: typeof recordOutboundExchanges
  /** Writes the re-plan outbox row when the plan RPC failed (WR-05). Default: enqueueOutboxEventOutcome. */
  enqueue?: typeof enqueueOutboxEventOutcome
  /** Reads bookings.booking_reference for the exhausted alert. Default: the service client. */
  loadBookingReference?: (bookingId: string) => Promise<string | null>
  /**
   * The test flag of the booking, for the subject of the two alerts that name one (Phase 100, D-11). Never part of a
   * push (D-04). Default: the tolerant reader of lib/gnet-test-flag-read.ts.
   */
  loadBookingIsTest?: (bookingId: string) => Promise<boolean>
  /**
   * What replanGnetPush needs to re-plan a booking from its own state (plan 97-16, WR-05). null = no such booking.
   * Default: the service client (bookings + gnet_bookings). Throws on a read error.
   */
  loadReplanState?: (bookingId: string) => Promise<GnetReplanState | null>
}

/** The booking state a re-plan row plans from. */
export interface GnetReplanState {
  bookingSource: string | null
  status: string | null
  /** gnet_bookings.declined_at is set: the office declined the reservation, so the status to plan is REJECT. */
  declined: boolean
}

// == Ledger over the migration 111 RPCs ==============================================================================

function ledgerError(fn: string, err: { code?: string | null }): Error {
  const e = new Error(`${fn} failed${err.code ? ` (${err.code})` : ''}`)
  e.name = 'GnetLedgerError'
  return e
}

/**
 * RPC-backed ledger. The service client is created inside each call (never at module level), and
 * every method throws on an RPC error: the engine decides what a ledger failure means.
 */
export function createGnetPushLedger(): GnetPushLedger {
  return {
    async plan(input) {
      const svc = createSupabaseServiceClient()
      const { data, error } = await svc.rpc('gnet_push_plan', {
        p_booking_id: input.bookingId,
        p_target: input.target,
        p_kind: input.kind,
        p_extras: input.extras ?? {},
      })
      if (error) throw ledgerError('gnet_push_plan', error)
      const r = (data ?? {}) as { planned?: unknown; reason?: unknown; watchdog_key?: unknown }
      return {
        planned: Number(r.planned ?? 0),
        reason: typeof r.reason === 'string' ? r.reason : null,
        watchdogKey: typeof r.watchdog_key === 'string' ? r.watchdog_key : null,
      }
    },

    async claim(bookingId, leaseSeconds) {
      const svc = createSupabaseServiceClient()
      const { data, error } = await svc.rpc('gnet_push_claim', {
        p_booking_id: bookingId,
        p_lease_seconds: leaseSeconds,
      })
      if (error) throw ledgerError('gnet_push_claim', error)
      const r = (data ?? {}) as {
        row?: GnetLedgerRow | null
        reason?: unknown
        code?: unknown
        next_attempt_at?: unknown
      }
      return {
        row: r.row ?? null,
        reason: typeof r.reason === 'string' ? r.reason : null,
        code: typeof r.code === 'string' ? (r.code as GnetPushCode) : undefined,
        nextAttemptAt: typeof r.next_attempt_at === 'string' ? r.next_attempt_at : null,
      }
    },

    async record(input) {
      const svc = createSupabaseServiceClient()
      const { data, error } = await svc.rpc('gnet_push_record', {
        p_id: input.id,
        p_result: input.result,
        p_error: input.error,
        p_retry_seconds: input.retrySeconds,
        p_max_auto_retries: input.maxAutoRetries,
        // Omitted without a token, so the database default (NULL) applies; the string is passed through as is.
        ...(input.leaseUntil !== undefined ? { p_lease_until: input.leaseUntil } : {}),
      })
      if (error) throw ledgerError('gnet_push_record', error)
      const r = (data ?? {}) as {
        state?: unknown
        failed_attempts?: unknown
        exhausted?: unknown
        closed?: unknown
        next_attempt_at?: unknown
        stale?: unknown
      }
      return {
        state: typeof r.state === 'string' ? r.state : 'unknown',
        failedAttempts: Number(r.failed_attempts ?? 0),
        exhausted: r.exhausted === true,
        closed: r.closed === true,
        nextAttemptAt: typeof r.next_attempt_at === 'string' ? r.next_attempt_at : null,
        stale: r.stale === true,
      }
    },

    async claimAuthAlert(windowSeconds) {
      const svc = createSupabaseServiceClient()
      const { data, error } = await svc.rpc('gnet_claim_auth_alert', { p_window_seconds: windowSeconds })
      if (error) {
        console.error(`[gnet-push] gnet_claim_auth_alert failed${error.code ? ` (${error.code})` : ''}`)
        return false
      }
      return data === true
    },

    async releaseAuthAlert() {
      try {
        const svc = createSupabaseServiceClient()
        const { error } = await svc.from('integration_config').delete().eq('key', 'gnet_auth_alert_at')
        if (error) {
          console.error(`[gnet-push] sign-in alert window release failed${error.code ? ` (${error.code})` : ''}`)
        }
      } catch (err) {
        console.error(`[gnet-push] sign-in alert window release failed error=${errorClass(err)}`)
      }
    },
  }
}

// == Send context and message ========================================================================================

function positive(value: unknown): number | null {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

const toCents = (value: unknown): number => Math.round(Number(value) * 100)

/**
 * Every stored CLOSE version of the booking, ascending (migration 114). The lines are stored in the snake_case json
 * of closeLinesToDbJson; they are read back into CloseLine in whole cents. A read error throws so the attempt fails
 * and the watchdog retries; a malformed stored line makes buildGnetPushRequest refuse it later (it does not add up).
 */
async function loadCloseVersions(svc: SvcClient, bookingId: string): Promise<GnetCloseVersionWire[]> {
  const { data, error } = await svc
    .from('gnet_close_versions')
    .select('version, base_eur, lines, total_eur')
    .eq('booking_id', bookingId)
    .order('version', { ascending: true })
  if (error) throw new Error('gnet_close_versions read failed')
  const rows = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : []
  return rows.map((row) => ({
    version: Number(row.version),
    baseCents: toCents(row.base_eur),
    lines: (Array.isArray(row.lines) ? (row.lines as Array<Record<string, unknown>>) : []).map(
      (line): CloseLine => ({
        kind: line.kind === 'stop' ? 'stop' : 'pickup',
        position: line.position == null ? null : Number(line.position),
        minutes: Number(line.minutes),
        freeMinutes: Number(line.free_minutes),
        chargedMinutes: Number(line.charged_minutes),
        blocks: Number(line.blocks),
        rateCents: toCents(line.rate_eur),
        amountCents: toCents(line.amount_eur),
      }),
    ),
    totalCents: toCents(row.total_eur),
  }))
}

/** Default context loader: gnet_bookings (explicit columns), bookings.amount_eur, then chauffeur and vehicle. */
async function loadSendContext(bookingId: string): Promise<GnetSendContext | null> {
  const svc = createSupabaseServiceClient()
  const { data: gnet, error } = await svc
    .from('gnet_bookings')
    .select('gnet_res_no, transaction_id, raw_payload, agreed_amount_eur, closed_total_eur, decline_reason_code, decline_comment')
    .eq('booking_id', bookingId)
    .maybeSingle()
  if (error) throw new Error('gnet_bookings read failed')
  if (!gnet) return null

  const { data: booking, error: bookingErr } = await svc
    .from('bookings')
    .select('amount_eur')
    .eq('id', bookingId)
    .maybeSingle()
  if (bookingErr) throw new Error('bookings read failed')

  const details = await loadPushDetails(svc, bookingId, gnet)
  const closeVersions = await loadCloseVersions(svc, bookingId)
  return {
    gnetResNo: String(gnet.gnet_res_no),
    agreedAmountEur: positive(gnet.agreed_amount_eur),
    closedTotalEur: positive(gnet.closed_total_eur),
    bookingAmountEur: positive(booking?.amount_eur),
    declineReasonCode: typeof gnet.decline_reason_code === 'string' ? gnet.decline_reason_code : null,
    declineComment: typeof gnet.decline_comment === 'string' ? gnet.decline_comment : null,
    details,
    closeVersions,
  }
}

/** Default re-plan state loader: bookings (status, source) and gnet_bookings (declined_at), explicit columns. */
async function loadReplanState(bookingId: string): Promise<GnetReplanState | null> {
  const svc = createSupabaseServiceClient()
  const { data: booking, error } = await svc
    .from('bookings')
    .select('status, booking_source')
    .eq('id', bookingId)
    .maybeSingle()
  if (error) throw new Error('bookings read failed')
  if (!booking) return null

  const { data: gnet, error: gnetErr } = await svc
    .from('gnet_bookings')
    .select('declined_at')
    .eq('booking_id', bookingId)
    .maybeSingle()
  if (gnetErr) throw new Error('gnet_bookings read failed')

  return {
    bookingSource: typeof booking.booking_source === 'string' ? booking.booking_source : null,
    status: typeof booking.status === 'string' ? booking.status : null,
    declined: Boolean((gnet as { declined_at?: unknown } | null)?.declined_at),
  }
}

/**
 * One message from one claimed row (pure). The price is read at send time: the agreed partner price
 * when positive, else the booking amount; it travels on the seven chain codes only. CLOSE, the final charge, is built
 * from the stored version its row names (extras.version; else the latest): totalAmount is that version's total and
 * details.fees are its base line plus one waiting line per charged stop, in integer cents so the fees add up to the
 * total to the cent. A corrected CLOSE (kind update, code CLOSE) takes this same path. Without any stored version
 * (a close from before migration 114) it keeps the single total the office confirmed. CANCEL, REJECT and NO_SHOW
 * carry no price. REJECT sends only the decline note: no chauffeur, vehicle or price (D-02).
 * A named version that is not stored, or one whose lines do not add up, throws: the attempt fails and is retried
 * instead of sending a charge that disagrees with itself.
 */
export function buildGnetPushRequest(
  row: GnetLedgerRow,
  ctx: GnetSendContext,
): { status: GnetPushCode; totalAmount: string | null; details: GnetPushDetails } {
  const code = row.code

  if (code === 'REJECT') {
    const reason: GnetDeclineReason = (DECLINE_REASON_CODES as readonly string[]).includes(ctx.declineReasonCode ?? '')
      ? (ctx.declineReasonCode as GnetDeclineReason)
      : 'other'
    return {
      status: code,
      totalAmount: null,
      details: {
        transactionId: ctx.details.transactionId ?? null,
        providerResNo: ctx.details.providerResNo ?? null,
        providerNote: declineProviderNote(reason, ctx.declineComment),
      },
    }
  }

  if (code === 'CLOSE') {
    const version = pickCloseVersion(row, ctx.closeVersions)
    if (version) {
      const sum = version.lines.reduce((acc, line) => acc + line.amountCents, version.baseCents)
      if (!Number.isInteger(sum) || sum !== version.totalCents) throw new Error('close version does not add up')
      return {
        status: code,
        totalAmount: centsToWire(version.totalCents),
        details: { ...ctx.details, fees: closeVersionToFees({ baseCents: version.baseCents, lines: version.lines }) },
      }
    }
  }

  let totalAmount: string | null = null
  if (isGnetPriceBearing(code)) {
    const amount =
      (code === 'CLOSE' ? positive(ctx.closedTotalEur) : null) ??
      positive(ctx.agreedAmountEur) ??
      positive(ctx.bookingAmountEur)
    if (amount !== null) totalAmount = amount.toFixed(2)
  }
  return { status: code, totalAmount, details: { ...ctx.details } }
}

/** The version a CLOSE row sends: the one in extras.version, else the latest; null when none is stored. */
function pickCloseVersion(row: GnetLedgerRow, versions: GnetCloseVersionWire[] | undefined): GnetCloseVersionWire | null {
  if (!versions || versions.length === 0) return null
  const named = row.extras?.version
  if (named !== undefined && named !== null && named !== '') {
    const wanted = Number(named)
    const found = Number.isInteger(wanted) ? versions.find((v) => v.version === wanted) : undefined
    if (!found) throw new Error('close version not found')
    return found
  }
  return versions.reduce((latest, v) => (v.version > latest.version ? v : latest))
}

// == Errors ==========================================================================================================

function errorClass(err: unknown): string {
  return err instanceof Error ? err.name || 'Error' : typeof err
}

/** A rejected CANCEL with one of these statuses may still succeed later, so it is retried, not refused. */
const RETRYABLE_CLIENT_STATUSES = [401, 408, 429]

/**
 * How a send error is treated (D-19, D-20).
 *  - signin: GnetTokenError AUTH_FAILED or MISSING_CREDENTIALS, GnetClientError AUTH_FAILED or MISSING_CONFIG
 *    (a missing GNET_GRIDDID). Recorded as a failed attempt like any other; the kind lets the alert (plan 97-11)
 *    tell a login problem from a partner problem. A missing setting alerts at once like a refusal, with its own
 *    wording (signinCause, plan 97-17). A login outage (GnetTokenError NETWORK_ERROR / PARSE_ERROR) is transient.
 *  - refused: a CANCEL GNet answered with a 4xx other than 401, 408 or 429 (the partner will not take it).
 *    Recorded as refused and never retried automatically.
 *  - transient: everything else; retried up to the cap.
 * The message is err.message with CR/LF collapsed, cut to 400 characters. It never holds the token:
 * the client describes a token by its shape only.
 */
export function classifyGnetPushError(
  err: unknown,
  code: GnetPushCode,
): { kind: 'signin' | 'refused' | 'transient'; message: string } {
  const raw = err instanceof Error ? err.message : String(err)
  const message = raw.replace(/[\r\n]+/g, ' ').slice(0, 400)

  if (err instanceof GnetTokenError && (err.code === 'AUTH_FAILED' || err.code === 'MISSING_CREDENTIALS')) {
    return { kind: 'signin', message }
  }
  if (err instanceof GnetClientError) {
    if (err.code === 'AUTH_FAILED' || err.code === 'MISSING_CONFIG') return { kind: 'signin', message }
    if (
      code === 'CANCEL' &&
      err.code === 'API_ERROR' &&
      typeof err.status === 'number' &&
      err.status >= 400 &&
      err.status < 500 &&
      !RETRYABLE_CLIENT_STATUSES.includes(err.status)
    ) {
      return { kind: 'refused', message }
    }
  }
  return { kind: 'transient', message }
}

/** Why the sign-in alert is raised: GNet refused the login, or a setting that the login needs is missing. */
export type GnetSigninCause = 'refused' | 'credentials_missing' | 'griddid_missing'

/** Which wording the sign-in mail takes (plan 97-17, WR-08). */
export function signinCause(err: unknown): GnetSigninCause {
  if (err instanceof GnetTokenError && err.code === 'MISSING_CREDENTIALS') return 'credentials_missing'
  if (err instanceof GnetClientError && err.code === 'MISSING_CONFIG') return 'griddid_missing'
  return 'refused'
}

// == Operator alerts =================================================================================================

async function loadBookingReference(bookingId: string): Promise<string | null> {
  const svc = createSupabaseServiceClient()
  const { data } = await svc.from('bookings').select('booking_reference').eq('id', bookingId).maybeSingle()
  const reference = (data as { booking_reference?: unknown } | null)?.booking_reference
  return typeof reference === 'string' && reference ? reference : null
}

async function readBookingIsTest(bookingId: string): Promise<boolean> {
  return (await loadBookingIsTest(createSupabaseServiceClient(), bookingId)).isTest
}

/** What an alert about a test reservation adds to its data. A flag that cannot be read adds nothing. */
async function alertTestMark(deps: GnetPushEngineDeps | undefined, bookingId: string): Promise<{ isTest?: true }> {
  try {
    return (await (deps?.loadBookingIsTest ?? readBookingIsTest)(bookingId)) ? { isTest: true } : {}
  } catch {
    return {}
  }
}

/**
 * The retries of one code just stopped (the record that made the row exhausted, the sixth failure): tell
 * the operator once. Called only from that record, so it fires whichever drain recorded it. Never throws
 * and never changes the drain result; a failed booking lookup still sends the alert, with 'unknown'.
 */
async function alertExhausted(
  deps: GnetPushEngineDeps | undefined,
  input: { bookingId: string; code: GnetPushCode; lastError: string | null; attempts: number },
): Promise<void> {
  try {
    let bookingReference = 'unknown'
    try {
      bookingReference = (await (deps?.loadBookingReference ?? loadBookingReference)(input.bookingId)) ?? 'unknown'
    } catch {
      // the alert is more useful with an unknown reference than not at all
    }
    const send =
      deps?.alerts?.exhausted ??
      ((data: Parameters<NonNullable<NonNullable<GnetPushEngineDeps['alerts']>['exhausted']>>[0]) =>
        sendGnetPushAlert({ kind: 'exhausted', ...data }))
    const sent = await send({
      bookingReference,
      code: input.code,
      lastError: input.lastError,
      attempts: input.attempts,
      ...(await alertTestMark(deps, input.bookingId)),
    })
    if (sent !== true) console.error(`[gnet-push] exhausted alert not sent booking=${input.bookingId} code=${input.code}`)
  } catch (err) {
    console.error(`[gnet-push] exhausted alert not sent booking=${input.bookingId} code=${input.code}`)
    console.error(`[gnet-push] exhausted alert failed booking=${input.bookingId} error=${errorClass(err)}`)
  }
}

/**
 * Not even the re-plan row could be written (the database does not answer): tell the operator once, naming the
 * booking (its reference, or its id when the reference cannot be read) and the code GNet was not told about
 * ('UPDATE' for a driver or price change). Never throws and never changes the caller's outcome.
 */
async function alertNotQueued(
  deps: GnetPushEngineDeps | undefined,
  input: { bookingId: string; code: string },
): Promise<void> {
  try {
    let bookingReference = input.bookingId
    try {
      bookingReference = (await (deps?.loadBookingReference ?? loadBookingReference)(input.bookingId)) ?? input.bookingId
    } catch {
      // the booking id still names the booking
    }
    const send =
      deps?.alerts?.notQueued ??
      ((data: { bookingReference: string; code: string; isTest?: boolean }) =>
        sendGnetPushAlert({ kind: 'not_queued', ...data }))
    const sent = await send({ bookingReference, code: input.code, ...(await alertTestMark(deps, input.bookingId)) })
    if (sent !== true) console.error(`[gnet-push] not_queued alert not sent booking=${input.bookingId} code=${input.code}`)
  } catch (err) {
    console.error(`[gnet-push] not_queued alert not sent booking=${input.bookingId} code=${input.code}`)
    console.error(`[gnet-push] not-queued alert failed booking=${input.bookingId} error=${errorClass(err)}`)
  }
}

/** The error class and code only: never the message, which could carry upstream text. */
function signinDetail(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code
  return typeof code === 'string' ? `${errorClass(err)} ${code}` : errorClass(err)
}

/**
 * GNet refused our sign-in, or a setting it needs is missing (D-11a): tell the operator at once, at most once per
 * window across every instance (gnet_claim_auth_alert is a database compare-and-set). Runs after the failure was
 * recorded, so the row is retried like any transient failure (D-10). The window is held only by a mail that was
 * sent: when the send did not resolve true (false, or a throw), the winner frees the window again
 * (ledger.releaseAuthAlert) so the next failure, a retry a minute later, tries the mail again (plan 97-17, WR-09).
 * Never throws and never changes the drain result.
 */
async function alertSignin(deps: GnetPushEngineDeps | undefined, ledger: GnetPushLedger, err: unknown): Promise<void> {
  let won = false
  try {
    if (!(await ledger.claimAuthAlert(GNET_AUTH_ALERT_WINDOW_SECONDS))) return
    won = true
    const send =
      deps?.alerts?.signin ??
      ((detail: string, cause: GnetSigninCause) => sendGnetPushAlert({ kind: 'signin', detail, cause }))
    if ((await send(signinDetail(err), signinCause(err))) === true) return
  } catch (e) {
    console.error(`[gnet-push] sign-in alert failed error=${errorClass(e)}`)
  }
  if (!won) return
  try {
    await ledger.releaseAuthAlert()
  } catch {
    // releaseAuthAlert never throws; a stub might. The window then simply runs out in an hour.
  }
  console.error('[gnet-push] sign-in alert not sent, window released')
}

// == Drain ===========================================================================================================

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Hand the attempts of one push to the exchange log. Never throws: a lost row is accepted (D-21). */
async function logExchanges(
  deps: GnetPushEngineDeps | undefined,
  input: Parameters<typeof recordOutboundExchanges>[0],
): Promise<void> {
  if (input.attempts.length === 0) return
  try {
    await (deps?.recordExchanges ?? recordOutboundExchanges)(input)
  } catch (err) {
    console.error(
      `[gnet-push] exchange record failed booking=${input.bookingId} code=${input.code} error=${errorClass(err)}`,
    )
  }
}

/**
 * Send what the ledger hands out for one booking: claim the head row, send it, record the result,
 * and claim again, until nothing is due. The SQL decides what is next; this only sends it. Rows planned
 * by a concurrent call while this runs are picked up by the re-claim, in seq order. Never throws.
 *
 * A record is fenced by the claim's lease (WR-03, migration 112): the token the claim returned goes back,
 * untouched, with every record, and the database applies a result only while the row is still 'sending' under
 * that very lease. A sender whose lease ran out and whose row was claimed again therefore cannot overwrite the new
 * claimer's result: its late record is answered stale and only logged. A claim without a token is never sent.
 *
 * Crash window: a process that dies between the send and the record leaves the row 'sending'; its
 * lease expires and the watchdog drains it again, so one code can reach GNet twice (at-least-once).
 * That window is by design; the fence only closes the second one (a slow, not dead, sender).
 */
export async function drainGnetPushes(
  bookingId: string,
  opts: { source: GnetDrainSource; deps?: GnetPushEngineDeps },
): Promise<GnetDrainResult> {
  const { source, deps } = opts
  const sent: GnetPushCode[] = []
  try {
    const ledger = deps?.ledger ?? createGnetPushLedger()
    const send = deps?.send ?? pushGnetStatus
    const loadContext = deps?.loadContext ?? loadSendContext
    const sleep = deps?.sleep ?? defaultSleep

    let sends = 0
    // The pause before the next send: longer after a delivered status ASSIGNED (GNET_PUSH_ASSIGNED_GAP_MS).
    let nextGapMs = GNET_PUSH_SEND_GAP_MS
    for (let claims = 0; claims < MAX_CLAIMS_PER_DRAIN; claims += 1) {
      const claim = await ledger.claim(bookingId, GNET_PUSH_LEASE_SECONDS)
      if (!claim.row) {
        return {
          sent,
          stop: {
            reason: (claim.reason ?? 'nothing_open') as GnetDrainResult['stop']['reason'],
            ...(claim.code ? { code: claim.code } : {}),
            ...(claim.nextAttemptAt ? { nextAttemptAt: claim.nextAttemptAt } : {}),
          },
        }
      }
      const row = claim.row

      // Fail closed (WR-03): without the claim's token a result could not be tied to this claim, so the row is
      // neither sent nor recorded. Its lease runs out and the watchdog's generic backoff tries again.
      if (typeof row.lease_until !== 'string' || row.lease_until === '') {
        console.error(`[gnet-push] claim without lease_until booking=${bookingId} code=${row.code} source=${source}`)
        return { sent, stop: { reason: 'error', error: 'claim_without_lease' } }
      }

      // GNet must see two messages of one reservation in order and not in the same instant.
      if (sends > 0) await sleep(nextGapMs)
      nextGapMs = GNET_PUSH_SEND_GAP_MS
      sends += 1

      let failure: { kind: 'signin' | 'refused' | 'transient'; message: string } | null = null
      let failureError: unknown = null
      // What this push put on the wire, one entry per HTTP attempt; none when it failed before any HTTP call (D-29).
      const attempts: GnetHttpAttempt[] = []
      let transactionId: string | null = null
      try {
        const ctx = await loadContext(bookingId)
        if (!ctx) throw new Error('gnet_bookings row not found')
        const req = buildGnetPushRequest(row, ctx)
        transactionId = req.details.transactionId ?? null
        await send(ctx.gnetResNo, req.status, req.totalAmount, {
          ...req.details,
          onAttempt: (attempt) => attempts.push(attempt),
        })
      } catch (err) {
        failure = classifyGnetPushError(err, row.code)
        failureError = err
        console.error(
          `[gnet-push] send failed booking=${bookingId} code=${row.code} kind=${row.kind} source=${source} error=${errorClass(err)}`,
        )
      }

      // The exchange log is written after the record, never before: the lease must not wait for it. It is written also
      // when the record is stale or throws, because the HTTP attempts happened.
      let rec: Awaited<ReturnType<GnetPushLedger['record']>>
      try {
        rec = await ledger.record({
          id: row.id,
          result: failure === null ? 'delivered' : failure.kind === 'refused' ? 'refused' : 'failed',
          error: failure === null ? null : failure.message,
          retrySeconds: GNET_PUSH_RETRY_SECONDS,
          maxAutoRetries: GNET_PUSH_MAX_AUTO_RETRIES,
          leaseUntil: row.lease_until,
        })
      } finally {
        await logExchanges(deps, { bookingId, transactionId, kind: row.kind, code: row.code, attempts })
      }

      // The claim this send belonged to was replaced (its lease ran out and the row was claimed again) or the row
      // moved on: nothing was applied. The row now belongs to someone else, so no alert, no result, claim again.
      if (rec.stale === true) {
        console.error(`[gnet-push] stale record ignored booking=${bookingId} code=${row.code} source=${source}`)
        continue
      }

      if (failure !== null && rec.exhausted) {
        await alertExhausted(deps, {
          bookingId,
          code: row.code,
          lastError: failure.message,
          attempts: rec.failedAttempts,
        })
      }

      if (failure !== null && failure.kind === 'signin') await alertSignin(deps, ledger, failureError)

      if (failure === null) {
        if (rec.state === 'delivered') {
          sent.push(row.code)
          if (row.kind === 'status' && row.code === 'ASSIGNED') nextGapMs = GNET_PUSH_ASSIGNED_GAP_MS
        }
        if (rec.closed) return { sent, stop: { reason: 'exchange_closed', code: row.code } }
        continue
      }

      // The stop result follows the record result, never only the error kind.
      if (rec.state === 'exhausted') {
        return {
          sent,
          stop: { reason: 'exhausted', code: row.code, nextAttemptAt: null, exhausted: rec.exhausted, error: failure.message },
        }
      }
      if (rec.state === 'refused') {
        return { sent, stop: { reason: 'refused', code: row.code, nextAttemptAt: null, error: failure.message } }
      }
      if (rec.state === 'failed') {
        const nextAttemptAt = rec.nextAttemptAt ?? new Date(Date.now() + GNET_PUSH_RETRY_SECONDS * 1000).toISOString()
        return { sent, stop: { reason: 'failed', code: row.code, nextAttemptAt, error: failure.message } }
      }
      // The row changed under us (superseded by a cancel, or taken over): claim again.
    }
    return { sent, stop: { reason: 'error', error: 'claim limit reached' } }
  } catch (err) {
    console.error(`[gnet-push] drain failed booking=${bookingId} source=${source} error=${errorClass(err)}`)
    return { sent, stop: { reason: 'error', error: errorClass(err) } }
  }
}

/**
 * Arm the watchdog for what was just planned (a delayed outbox dispatch that retries and recovers a
 * crash), then drain. Used by the after() path and by the office routes that plan their own rows.
 */
export async function deliverPlannedGnetPushes(
  bookingId: string,
  watchdogKey: string | null,
  source: GnetDrainSource,
  deps?: GnetPushEngineDeps,
): Promise<GnetDrainResult> {
  if (watchdogKey) {
    try {
      await (deps?.publish ?? publishOutboxDispatch)(watchdogKey, {
        delaySeconds: GNET_PUSH_WATCHDOG_SECONDS,
        dedupSuffix: 'p',
      })
    } catch {
      // publishOutboxDispatch never throws; a stub might. The drain below still runs.
    }
  }
  return drainGnetPushes(bookingId, { source, deps })
}

/**
 * Plan again from the booking's own state (plan 97-16, WR-05): the handler of a gnet.push row keyed with the p or d
 * tag calls this before it drains, because the request's plan call failed and nothing was planned. 'status' plans the
 * booking's current status (REJECT when the office declined it, else the code its Prestigo status maps to; a status
 * without a GNet code plans nothing); 'update' plans a driver or price update. The plan is idempotent in the
 * database, so a re-plan after a later transition has already planned the same code changes nothing. Throws on a
 * ledger or read error: the outbox backoff retries the row.
 */
export async function replanGnetPush(
  bookingId: string,
  kind: 'status' | 'update',
  deps?: GnetPushEngineDeps,
): Promise<{ planned: number; reason: string | null; watchdogKey: string | null }> {
  const state = await (deps?.loadReplanState ?? loadReplanState)(bookingId)
  if (!state || state.bookingSource !== 'gnet') return { planned: 0, reason: 'not_gnet', watchdogKey: null }
  const ledger = deps?.ledger ?? createGnetPushLedger()
  if (kind === 'update') return ledger.plan({ bookingId, target: null, kind: 'update' })
  const target: GnetPushCode | null = state.declined ? 'REJECT' : state.status ? prestigoToGnetStatus(state.status) : null
  if (!target) return { planned: 0, reason: 'no_code', watchdogKey: null }
  return ledger.plan({ bookingId, target, kind: 'status' })
}

/**
 * Every plan attempt failed: hand the re-plan to the watchdog (plan 97-16, WR-05). One gnet.push row keyed p (a
 * status) or d (an update), available one retry interval from now, published with that delay; its handler plans
 * again from the booking's own state. 'duplicate' (the key exists: two failed plans of one kind in the same second)
 * counts as queued, since the call that inserted the row published it. Only an error or an exception reaches the
 * operator. Never throws.
 */
async function queueReplan(
  bookingId: string,
  kind: 'status' | 'update',
  target: GnetPushCode | null,
  logTag: string,
  deps: GnetPushEngineDeps | undefined,
): Promise<void> {
  const now = Date.now()
  const key = gnetPushReplanKey(bookingId, kind, now)
  let outcome: 'inserted' | 'duplicate' | 'error'
  try {
    outcome = await (deps?.enqueue ?? enqueueOutboxEventOutcome)({
      eventType: 'gnet.push',
      aggregateType: 'booking',
      aggregateId: bookingId,
      idempotencyKey: key,
      availableAt: new Date(now + GNET_PUSH_RETRY_SECONDS * 1000),
    })
  } catch {
    outcome = 'error'
  }

  if (outcome === 'inserted') {
    try {
      await (deps?.publish ?? publishOutboxDispatch)(key, { delaySeconds: GNET_PUSH_RETRY_SECONDS, dedupSuffix: 'p' })
    } catch {
      // publishOutboxDispatch never throws; a stub might. The row is due anyway and the sweep re-arms it.
    }
    console.log(`${logTag} plan queued for retry booking=${bookingId} key=${key}`)
    return
  }
  if (outcome === 'duplicate') {
    console.log(`${logTag} plan already queued booking=${bookingId} key=${key}`)
    return
  }
  console.error(`${logTag} plan not queued booking=${bookingId} target=${target ?? 'update'}`)
  await alertNotQueued(deps, { bookingId, code: target ?? 'UPDATE' })
}

// == Entry point =====================================================================================================

/**
 * The single GNet status push of a dispatch step (Phase 87 D-04, rebuilt in Phase 97).
 * The callers schedule it inside after(); it never throws into the request.
 *
 * Plan, claim, send, record. The step is first planned in the status ledger (migration 111, plan
 * public.gnet_push_plan): the database decides which codes are missing and in which order, back-fills
 * skipped steps, refuses a step back, a replay and anything after a terminal code. Then the watchdog
 * is armed and the booking's open rows are drained one at a time (claim the head, send, record) with
 * a pause between two sends. Every ordering and once-only rule lives in migration 111; this module
 * only sends what the claim hands out and records what happened.
 *
 * Delivery is at-least-once in the crash window: a crash between the send and the record leaves the
 * row claimed, and the watchdog sends it again once the lease expires. A failed send is recorded on
 * its row and retried by the watchdog; the sixth failure stops the automatic retries and waits for
 * the office. COMPLETE is sent alone: CLOSE, the final charge, goes out only from the Close trip
 * action of the office.
 *
 * A failed plan (the database unreachable right after the status was written, WR-05) is not the end of
 * the code: the plan is tried GNET_PUSH_PLAN_ATTEMPTS times, GNET_PUSH_PLAN_RETRY_MS apart, each failure
 * logged as '<logTag> plan failed'. When all fail, one gnet.push row keyed p (status) or d (update) is
 * queued and published delayed; its handler re-plans from the booking's own state (replanGnetPush), so a
 * lost CANCEL or NO_SHOW still reaches GNet. When even that write fails, the operator is emailed (kind
 * 'not_queued') with the booking and the code. The caller is never blocked or thrown into.
 *
 * Returns without any query when the booking is not a GNet booking or the Prestigo status has no GNet
 * equivalent. The price is not taken from the caller: it is read from the booking at send time.
 *
 * logTag: '[gnet-status-push]' for the status service, '[assign:gnet-push]' for the assign route.
 * Logs carry ids, the code and the error class only.
 */
export async function pushGnetForTransition(
  input: {
    bookingId: string
    bookingSource: string | null
    status: string
    amountEur: unknown
    logTag: string
    /**
     * 'status' (default): a status transition. 'update': a driver or agreed-price change; the furthest
     * delivered code goes out again with fresh chauffeur, vehicle and price data (D-08, D-21).
     */
    kind?: 'status' | 'update'
  },
  deps?: GnetPushEngineDeps,
): Promise<void> {
  const { bookingId, bookingSource, status, logTag, kind = 'status' } = input

  if (bookingSource !== 'gnet') return
  let target: GnetPushCode | null = null
  if (kind === 'status') {
    target = prestigoToGnetStatus(status)
    if (!target) return
  }

  try {
    const ledger = deps?.ledger ?? createGnetPushLedger()
    const sleep = deps?.sleep ?? defaultSleep
    let plan: { planned: number; reason: string | null; watchdogKey: string | null } | null = null
    for (let attempt = 1; attempt <= GNET_PUSH_PLAN_ATTEMPTS && plan === null; attempt += 1) {
      try {
        plan = await ledger.plan({ bookingId, target, kind })
      } catch (err) {
        console.error(
          `${logTag} plan failed booking=${bookingId} target=${target ?? 'update'} attempt=${attempt} error=${errorClass(err)}`,
        )
        if (attempt < GNET_PUSH_PLAN_ATTEMPTS) await sleep(GNET_PUSH_PLAN_RETRY_MS)
      }
    }
    if (plan === null) {
      await queueReplan(bookingId, kind, target, logTag, deps)
      return
    }
    await deliverPlannedGnetPushes(bookingId, plan.watchdogKey, 'after', { ...deps, ledger })
  } catch (err) {
    // Never block the caller
    console.error(`${logTag} unexpected error booking=${bookingId} error=${errorClass(err)}`)
  }
}
