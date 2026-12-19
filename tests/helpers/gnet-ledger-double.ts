/**
 * Phase 97: an in-memory GNet push ledger with the rules of migration 111 as replaced by migration 112,
 * for the engine, deliver, alert and route tests (no database, no network).
 *
 * It MUST follow supabase/migrations/111_gnet_status_pushes.sql as replaced by
 * supabase/migrations/112_gnet_push_review_fixes.sql and 114_gnet_close_lines_correction.sql (claim carve-out for a
 * CLOSE correction, gnet_close_correct, gnet_close_trip_lines, the manual re-send carve-out; plan 98-05)
 * (plan step f counts a sending row as the furthest
 * code, claim supersedes the heads of a cancelled booking, record supersedes a failure behind a later
 * CANCEL/REJECT, claim returns lease_until and refuses a non-positive lease, record is fenced by that token and
 * answers stale for a result that does not belong to the live claim): gnet_push_plan (steps a-f, back-fill,
 * NO_SHOW after ON_LOCATION, CANCEL/REJECT superseding, update rows), gnet_push_claim (head of the
 * booking's open rows only; busy / not_due / exhausted / refused), gnet_push_record (failure cap,
 * `exhausted` true only on the transition, next_attempt_at NULL once exhausted, end of the exchange,
 * the legacy last_push_* summary), gnet_claim_auth_alert (one win per window). The live proof of the SQL is the plan 97-01 and 97-13 smokes; this double only
 * lets the TypeScript engine be tested against the same rules. Each function runs synchronously inside
 * its async wrapper, so it is atomic the way the FOR UPDATE lock makes the SQL one.
 *
 * Migration 114 (Phase 98, plan 98-05), and nothing wider: on an exchange closed by CLOSE the claim hands out only open
 * rows of kind update and code CLOSE (any other closed exchange, and a CLOSE-closed one with no such row, answer
 * exchange_closed); correctClose mirrors gnet_close_correct (not_closed, the 30-day window measured from
 * exchangeClosedAt, legacy version-1 snapshot, supersede of unsent corrections, version n+1, one update/CLOSE row);
 * manualResend mirrors gnet_push_manual_resend with the same carve-out. gnet_close_correct never calls plan, and a
 * delivered correction never moves exchangeClosedAt or exchangeClosedCode and answers closed false.
 *
 * The clock is injectable: setNow / advance move the double's now() for lease, retry and the 30-day window checks.
 */
import type {
  GnetLedgerRow,
  GnetPushLedger,
  GnetSendContext,
} from '@/lib/gnet-push'
import type { GnetPushCode } from '@/lib/gnet-push-state'
import type { GnetPushDetails } from '@/lib/gnet-client'
import type { GnetCloseVersionWire } from '@/lib/gnet-push'
import type { CloseLine } from '@/lib/gnet-close-lines'

/** The seven row states of public.gnet_status_pushes (CHECK gnet_status_pushes_state_check). */
export const LEDGER_STATES = ['pending', 'sending', 'delivered', 'failed', 'exhausted', 'refused', 'superseded'] as const
export type LedgerState = (typeof LEDGER_STATES)[number]

export interface LedgerRowState {
  id: string
  booking_id: string
  seq: number
  code: GnetPushCode
  kind: 'status' | 'update'
  state: LedgerState
  failed_attempts: number
  last_error: string | null
  last_attempt_at: string | null
  next_attempt_at: string | null
  delivered_at: string | null
  lease_until: string | null
  extras: Record<string, unknown>
}

export interface GnetBookingState {
  /** false = no gnet_bookings row at all (a booking that is not a partner booking). */
  exists: boolean
  gnetResNo: string
  transactionId: string | null
  agreedAmountEur: number | null
  closedTotalEur: number | null
  exchangeClosedAt: string | null
  exchangeClosedCode: string | null
  declineReasonCode: string | null
  declineComment: string | null
  lastPushStatus: string | null
  lastPushError: string | null
  lastPushedAt: string | null
  /** gnet_close_versions of the booking, ascending (migration 114). */
  closeVersions: Array<GnetCloseVersionWire & { createdBy?: string }>
}

/** The corrected-CLOSE window of migration 114: closed_at + 30 days, inclusive. */
export const CLOSE_CORRECTION_WINDOW_MS = 30 * 24 * 60 * 60 * 1000

export interface LedgerSeed {
  bookingId?: string
  /** null = no gnet_bookings row. */
  gnet?: Partial<GnetBookingState> | null
  booking?: { status?: string; amountEur?: number | null }
  /** Chain codes already delivered, in order (rows are created in state delivered). */
  delivered?: GnetPushCode[]
}

const CHAIN: readonly string[] = ['CONFIRMED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION', 'PASSENGER_ON_BOARD', 'COMPLETE', 'CLOSE']
const CODES: readonly string[] = [...CHAIN, 'CANCEL', 'REJECT', 'NO_SHOW']
const ENDS_EXCHANGE = ['CANCEL', 'REJECT', 'NO_SHOW', 'CLOSE']

function rank(code: string): number | null {
  const i = CHAIN.indexOf(code)
  return i === -1 ? null : i + 1
}

export function createLedgerDouble(seed: LedgerSeed = {}) {
  const bookingId = seed.bookingId ?? 'a1b2c3d4-e5f6-4789-a1b2-c3d4e5f6a7b8'
  let nowMs = Date.parse('2026-12-18T12:00:00.000Z')
  let seqCounter = 0
  let idCounter = 0

  const gnet: GnetBookingState = {
    exists: seed.gnet !== null,
    gnetResNo: 'RES-1',
    transactionId: 'TX-1',
    agreedAmountEur: null,
    closedTotalEur: null,
    exchangeClosedAt: null,
    exchangeClosedCode: null,
    declineReasonCode: null,
    declineComment: null,
    lastPushStatus: null,
    lastPushError: null,
    lastPushedAt: null,
    closeVersions: [],
    ...(seed.gnet ?? {}),
  }
  const booking = { status: seed.booking?.status ?? 'confirmed', amountEur: seed.booking?.amountEur ?? null }
  /** Chauffeur and vehicle the double reports at send time; tests change it between sends. */
  const details: GnetPushDetails = { transactionId: gnet.transactionId, providerResNo: 'PR-0001' }
  const rows: LedgerRowState[] = []
  const calls = {
    plan: [] as Array<{ bookingId: string; target: GnetPushCode | null; kind: 'status' | 'update'; extras?: Record<string, unknown> }>,
    claim: [] as string[],
    record: [] as Array<{ id: string; result: string; error: string | null }>,
    claimAuthAlert: [] as number[],
    /** One entry per releaseAuthAlert call (plan 97-17). */
    releaseAuthAlert: [] as true[],
  }

  /** When the sign-in alert window was last won (the integration_config row 'gnet_auth_alert_at'), ms. */
  let authAlertAtMs: number | null = null

  const nowIso = () => new Date(nowMs).toISOString()
  const isoPlus = (secs: number) => new Date(nowMs + secs * 1000).toISOString()
  const mine = () => rows.filter((r) => r.booking_id === bookingId)

  function insert(code: GnetPushCode, kind: 'status' | 'update', extras: Record<string, unknown>): boolean {
    // gnet_status_pushes_once: one live status row per code.
    if (kind === 'status' && mine().some((r) => r.kind === 'status' && r.code === code && r.state !== 'superseded')) return false
    rows.push({
      id: `row-${++idCounter}`,
      booking_id: bookingId,
      seq: ++seqCounter,
      code,
      kind,
      state: 'pending',
      failed_attempts: 0,
      last_error: null,
      last_attempt_at: null,
      next_attempt_at: null,
      delivered_at: null,
      lease_until: null,
      extras,
    })
    return true
  }

  for (const code of seed.delivered ?? []) {
    insert(code, 'status', {})
    const r = rows[rows.length - 1]
    r.state = 'delivered'
    r.delivered_at = nowIso()
  }

  const ledger: GnetPushLedger = {
    async plan(input) {
      calls.plan.push({ ...input })
      const { target, kind } = input
      const extras = input.extras ?? {}
      if (kind !== 'status' && kind !== 'update') throw new Error('gnet_push_plan: unknown code')
      if (kind === 'status' && (target === null || !CODES.includes(target))) throw new Error('gnet_push_plan: unknown code')
      if (!gnet.exists) return { planned: 0, reason: 'no_row', watchdogKey: null }
      if (gnet.exchangeClosedAt) return { planned: 0, reason: 'exchange_closed', watchdogKey: null }

      if (booking.status === 'cancelled') {
        if (!(kind === 'status' && (target === 'CANCEL' || target === 'REJECT'))) {
          return { planned: 0, reason: 'booking_closed', watchdogKey: null }
        }
      } else if (booking.status === 'no_show') {
        if (!(kind === 'status' && target === 'NO_SHOW')) return { planned: 0, reason: 'booking_closed', watchdogKey: null }
      } else if (booking.status === 'completed' && kind === 'update') {
        return { planned: 0, reason: 'booking_completed', watchdogKey: null }
      }

      let planned = 0
      const live = mine().filter((r) => r.kind === 'status' && r.state !== 'superseded')

      if (kind === 'update') {
        // 112 (CR-01): a row being sent is the furthest code the partner has or is receiving, so it counts here
        // as a delivered one; only pending / failed / exhausted rows cover an update (below).
        const delivered = mine()
          .filter(
            (r) =>
              r.kind === 'status' &&
              (r.state === 'delivered' || r.state === 'sending') &&
              (rank(r.code) ?? 99) <= 6 &&
              rank(r.code) !== null,
          )
          .sort((a, b) => (rank(b.code) as number) - (rank(a.code) as number))
        if (delivered.length === 0) return { planned: 0, reason: 'nothing_delivered', watchdogKey: null }
        if (mine().some((r) => ['pending', 'failed', 'exhausted'].includes(r.state))) {
          return { planned: 0, reason: 'covered_by_open', watchdogKey: null }
        }
        insert(delivered[0].code, 'update', extras)
        planned = 1
      } else if (target === 'CANCEL' || target === 'REJECT') {
        if (live.some((r) => r.code === target)) return { planned: 0, reason: 'already_planned', watchdogKey: null }
        for (const r of mine()) {
          if (['pending', 'failed', 'exhausted'].includes(r.state)) {
            r.state = 'superseded'
            r.lease_until = null
            r.next_attempt_at = null
          }
        }
        if (insert(target, 'status', extras)) planned += 1
      } else {
        const max = Math.max(0, ...live.map((r) => rank(r.code) ?? 0))
        let upto: number
        if (target === 'NO_SHOW') {
          if (live.some((r) => r.code === 'NO_SHOW')) return { planned: 0, reason: 'already_planned', watchdogKey: null }
          upto = 4
        } else {
          const r = rank(target as string) as number
          if (r <= max) return { planned: 0, reason: 'already_planned', watchdogKey: null }
          upto = r
        }
        for (const code of CHAIN) {
          const rk = rank(code) as number
          if (rk > max && rk <= upto) {
            if (insert(code as GnetPushCode, 'status', code === target ? extras : {})) planned += 1
          }
        }
        if (target === 'NO_SHOW' && insert('NO_SHOW', 'status', extras)) planned += 1
      }

      if (planned > 0) {
        return { planned, reason: null, watchdogKey: `gnet.push:${bookingId}:s${Math.floor(nowMs / 1000)}` }
      }
      return { planned: 0, reason: 'already_planned', watchdogKey: null }
    },

    async claim(id, leaseSeconds) {
      calls.claim.push(id)
      // 112 (IN-05): a NULL or non-positive lease is refused before anything else
      if (typeof leaseSeconds !== 'number' || !Number.isFinite(leaseSeconds) || leaseSeconds <= 0) {
        throw new Error('gnet_push_claim: lease must be positive')
      }
      if (!gnet.exists) return { row: null, reason: 'no_row', code: undefined, nextAttemptAt: null }
      // 114: an exchange closed with anything but CLOSE stays closed; one closed with CLOSE hands out only open CLOSE
      // corrections (kind update, code CLOSE).
      let correctionOnly = false
      if (gnet.exchangeClosedAt) {
        if (gnet.exchangeClosedCode !== 'CLOSE') return { row: null, reason: 'exchange_closed', code: undefined, nextAttemptAt: null }
        correctionOnly = true
      }
      // 112 (WR-02): for a cancelled booking only a CANCEL or REJECT status row, or a send in flight under a live
      // lease, may stay at the head; any other head is superseded and the claim moves on to the next one.
      let head: LedgerRowState | undefined
      for (;;) {
        head = mine()
          .filter((r) => ['pending', 'sending', 'failed', 'exhausted', 'refused'].includes(r.state))
          .filter((r) => !correctionOnly || (r.kind === 'update' && r.code === 'CLOSE'))
          .sort((a, b) => a.seq - b.seq)[0]
        if (!head) {
          return { row: null, reason: correctionOnly ? 'exchange_closed' : 'nothing_open', code: undefined, nextAttemptAt: null }
        }
        const terminalHead = head.kind === 'status' && (head.code === 'CANCEL' || head.code === 'REJECT')
        const inFlight = head.state === 'sending' && head.lease_until !== null && Date.parse(head.lease_until) > nowMs
        if (booking.status !== 'cancelled' || terminalHead || inFlight) break
        head.state = 'superseded'
        head.lease_until = null
        head.next_attempt_at = null
      }
      if (head.state === 'sending' && head.lease_until !== null && Date.parse(head.lease_until) > nowMs) {
        return { row: null, reason: 'busy', code: head.code, nextAttemptAt: null }
      }
      if (head.state === 'exhausted') return { row: null, reason: 'exhausted', code: head.code, nextAttemptAt: null }
      if (head.state === 'refused') return { row: null, reason: 'refused', code: head.code, nextAttemptAt: null }
      if (head.state === 'failed' && head.next_attempt_at !== null && Date.parse(head.next_attempt_at) > nowMs) {
        return { row: null, reason: 'not_due', code: head.code, nextAttemptAt: head.next_attempt_at }
      }
      head.state = 'sending'
      head.lease_until = isoPlus(leaseSeconds)
      head.last_attempt_at = nowIso()
      return {
        row: {
          id: head.id,
          booking_id: head.booking_id,
          seq: head.seq,
          code: head.code,
          kind: head.kind,
          extras: head.extras,
          failed_attempts: head.failed_attempts,
          lease_until: head.lease_until,
        } satisfies GnetLedgerRow,
        reason: null,
        code: head.code,
        nextAttemptAt: null,
      }
    },

    async record(input) {
      calls.record.push({ id: input.id, result: input.result, error: input.error })
      // IN-04: only delivered, failed and refused are results (checked first, like the SQL)
      if (!['delivered', 'failed', 'refused'].includes(input.result)) throw new Error('gnet_push_record: unknown result')
      const row = rows.find((r) => r.id === input.id)
      if (!row) throw new Error('gnet_push_record: unknown row')
      // 112 (WR-03): a result is applied only to the claim it belongs to. A token must equal the row's lease_until;
      // without a token the row's own lease must still be running. Anything else changes nothing and answers stale.
      const leaseRunning = row.lease_until !== null && Date.parse(row.lease_until) > nowMs
      const token = input.leaseUntil
      const stale =
        row.state !== 'sending' ||
        (typeof token === 'string' && token !== row.lease_until) ||
        ((token === null || token === undefined) && !leaseRunning)
      if (stale) {
        return {
          state: row.state,
          failedAttempts: row.failed_attempts,
          exhausted: false,
          closed: false,
          nextAttemptAt: row.next_attempt_at,
          stale: true,
        }
      }
      // 112 (WR-01): a send that failed after a CANCEL or REJECT was planned behind it never retries ahead of it:
      // the row is superseded (attempts untouched, no legacy summary) and the drain claims again.
      if (
        input.result === 'failed' &&
        mine().some((t) => t.kind === 'status' && (t.code === 'CANCEL' || t.code === 'REJECT') && t.state !== 'superseded' && t.seq > row.seq)
      ) {
        row.state = 'superseded'
        row.lease_until = null
        row.next_attempt_at = null
        row.last_error = input.error === null ? null : input.error.slice(0, 400)
        return { state: 'superseded', failedAttempts: row.failed_attempts, exhausted: false, closed: false, nextAttemptAt: null, stale: false }
      }
      let exhausted = false
      let closed = false
      if (input.result === 'delivered') {
        row.state = 'delivered'
        row.delivered_at = nowIso()
        row.lease_until = null
        row.last_error = null
        row.next_attempt_at = null
        if (row.kind === 'status' && ENDS_EXCHANGE.includes(row.code)) {
          gnet.exchangeClosedAt = nowIso()
          gnet.exchangeClosedCode = row.code
          for (const r of mine()) {
            if (r.id !== row.id && ['pending', 'sending', 'failed', 'exhausted', 'refused'].includes(r.state)) {
              r.state = 'superseded'
              r.lease_until = null
              r.next_attempt_at = null
            }
          }
          closed = true
        }
      } else if (input.result === 'failed') {
        const attempts = row.failed_attempts + 1
        row.failed_attempts = attempts
        row.last_error = input.error === null ? null : input.error.slice(0, 400)
        row.lease_until = null
        if (attempts > input.maxAutoRetries) {
          row.state = 'exhausted'
          row.next_attempt_at = null
          exhausted = true
        } else {
          row.state = 'failed'
          row.next_attempt_at = isoPlus(input.retrySeconds)
        }
      } else {
        row.state = 'refused'
        row.last_error = input.error === null ? null : input.error.slice(0, 400)
        row.lease_until = null
        row.next_attempt_at = null
      }
      gnet.lastPushStatus = row.code
      gnet.lastPushError = input.result === 'delivered' ? null : (input.error === null ? null : input.error.slice(0, 400))
      gnet.lastPushedAt = nowIso()
      return { state: row.state, failedAttempts: row.failed_attempts, exhausted, closed, nextAttemptAt: row.next_attempt_at, stale: false }
    },

    /** gnet_claim_auth_alert: true when no alert was won within the window; the win stamps the clock. */
    async claimAuthAlert(windowSeconds) {
      calls.claimAuthAlert.push(windowSeconds)
      if (windowSeconds <= 0) throw new Error('gnet_claim_auth_alert: window must be positive')
      if (authAlertAtMs !== null && authAlertAtMs >= nowMs - windowSeconds * 1000) return false
      authAlertAtMs = nowMs
      return true
    },

    /** The service client deleting the integration_config row 'gnet_auth_alert_at': the next claim wins again. */
    async releaseAuthAlert() {
      calls.releaseAuthAlert.push(true)
      authAlertAtMs = null
    },
  }

  /** What loadContext hands the engine: the current gnet, booking and chauffeur state, read fresh each call. */
  async function loadContext(id: string): Promise<GnetSendContext | null> {
    if (id !== bookingId || !gnet.exists) return null
    return {
      gnetResNo: gnet.gnetResNo,
      agreedAmountEur: gnet.agreedAmountEur,
      closedTotalEur: gnet.closedTotalEur,
      bookingAmountEur: booking.amountEur,
      declineReasonCode: gnet.declineReasonCode,
      declineComment: gnet.declineComment,
      details: { ...details },
      closeVersions: gnet.closeVersions.map((v) => ({ ...v, lines: v.lines.map((l) => ({ ...l })) })),
    }
  }

  const refusal = (reason: string, correctableUntil: string | null = null) => ({
    status: 'refused' as const,
    reason,
    version: null,
    closedTotalEur: null,
    correctableUntil,
    watchdogKey: null,
  })

  function totalOf(baseEur: number, lines: ReadonlyArray<CloseLine>): { baseCents: number; totalCents: number } | null {
    const baseCents = Math.round(baseEur * 100)
    const totalCents = lines.reduce((sum, line) => sum + line.amountCents, baseCents)
    if (!(baseCents > 0 && baseCents <= 10_000_000 && totalCents > 0 && totalCents <= 10_000_000)) return null
    return { baseCents, totalCents }
  }

  /** gnet_close_trip_lines: the first close with lines. CLOSE is planned through plan with extras {version 1}. */
  async function planCloseLines(input: { baseEur: number; lines: ReadonlyArray<CloseLine>; actor?: string }) {
    if (!gnet.exists) return refusal('not_gnet')
    if (gnet.exchangeClosedAt) return refusal('exchange_closed')
    const sums = totalOf(input.baseEur, input.lines)
    if (!sums) return refusal('bad_lines')
    if (booking.status !== 'completed') return refusal('not_completed')
    if (mine().some((r) => r.kind === 'status' && r.code === 'CLOSE' && r.state !== 'superseded')) return refusal('already_closing')
    const plan = await ledger.plan({
      bookingId,
      target: 'CLOSE',
      kind: 'status',
      extras: { version: 1, total_eur: (sums.totalCents / 100).toFixed(2) },
    })
    if (plan.planned === 0) return refusal(plan.reason ?? 'not_planned')
    gnet.closeVersions.push({
      version: 1,
      baseCents: sums.baseCents,
      lines: input.lines.map((l) => ({ ...l })),
      totalCents: sums.totalCents,
      createdBy: input.actor,
    })
    gnet.closedTotalEur = sums.totalCents / 100
    return { status: 'planned' as const, reason: null, version: 1, closedTotalEur: gnet.closedTotalEur, correctableUntil: null, watchdogKey: plan.watchdogKey }
  }

  /**
   * gnet_close_correct: a corrected CLOSE inside 30 days of the delivered one. Never calls plan (a closed exchange
   * refuses it); inserts its own update/CLOSE row, which the claim carve-out hands out.
   */
  async function correctClose(input: { bookingId?: string; baseEur: number; lines: ReadonlyArray<CloseLine>; actor?: string }) {
    if (input.bookingId !== undefined && input.bookingId !== bookingId) return refusal('not_gnet')
    if (!gnet.exists) return refusal('not_gnet')
    if (!gnet.exchangeClosedAt || gnet.exchangeClosedCode !== 'CLOSE') return refusal('not_closed')
    const until = new Date(Date.parse(gnet.exchangeClosedAt) + CLOSE_CORRECTION_WINDOW_MS).toISOString()
    if (nowMs > Date.parse(gnet.exchangeClosedAt) + CLOSE_CORRECTION_WINDOW_MS) return refusal('window_over', until)

    const sums = totalOf(input.baseEur, input.lines)
    if (!sums) return refusal('bad_lines', until)

    let next = gnet.closeVersions.reduce((max, v) => Math.max(max, v.version), 0)
    if (next === 0) {
      // A trip closed with the Phase 97 two-argument close has no version row: snapshot it as version 1.
      const legacy = gnet.closedTotalEur ?? gnet.agreedAmountEur
      const legacyCents = legacy === null ? null : Math.round(legacy * 100)
      if (legacyCents === null || legacyCents <= 0 || legacyCents > 10_000_000) return refusal('bad_lines', until)
      gnet.closeVersions.push({ version: 1, baseCents: legacyCents, lines: [], totalCents: legacyCents, createdBy: 'legacy' })
      next = 1
    }
    next += 1

    for (const r of mine()) {
      if (r.kind === 'update' && r.code === 'CLOSE' && ['pending', 'failed', 'exhausted', 'refused'].includes(r.state)) {
        r.state = 'superseded'
        r.lease_until = null
        r.next_attempt_at = null
      }
    }
    insert('CLOSE', 'update', { version: next, total_eur: (sums.totalCents / 100).toFixed(2) })
    gnet.closeVersions.push({
      version: next,
      baseCents: sums.baseCents,
      lines: input.lines.map((l) => ({ ...l })),
      totalCents: sums.totalCents,
      createdBy: input.actor,
    })
    gnet.closedTotalEur = sums.totalCents / 100
    return {
      status: 'planned' as const,
      reason: null,
      version: next,
      closedTotalEur: gnet.closedTotalEur,
      correctableUntil: until,
      watchdogKey: `gnet.push:${bookingId}:s${Math.floor(nowMs / 1000)}`,
    }
  }

  /** gnet_push_manual_resend (111 body plus the 114 carve-out): "send again" for failed rows of this booking. */
  async function manualResend() {
    if (!gnet.exists) return { status: 'no_row' as const, reset: 0, open: 0, watchdogKey: null }
    let correctionOnly = false
    if (gnet.exchangeClosedAt) {
      if (gnet.exchangeClosedCode !== 'CLOSE' || nowMs > Date.parse(gnet.exchangeClosedAt) + CLOSE_CORRECTION_WINDOW_MS) {
        return { status: 'closed' as const, reset: 0, open: 0, watchdogKey: null }
      }
      correctionOnly = true
    }
    const scope = mine().filter((r) => !correctionOnly || (r.kind === 'update' && r.code === 'CLOSE'))
    let reset = 0
    for (const r of scope) {
      const stuck = r.state === 'sending' && (r.lease_until === null || Date.parse(r.lease_until) <= nowMs)
      if (['failed', 'exhausted', 'refused'].includes(r.state) || stuck) {
        r.state = 'pending'
        r.failed_attempts = 0
        r.next_attempt_at = null
        r.lease_until = null
        r.last_error = null
        reset += 1
      }
    }
    const pending = scope.filter((r) => r.state === 'pending').length
    const open = scope.filter((r) => ['pending', 'sending', 'failed', 'exhausted', 'refused'].includes(r.state)).length
    if (reset === 0 && pending === 0) return { status: 'nothing' as const, reset: 0, open, watchdogKey: null }
    return { status: 'queued' as const, reset, open, watchdogKey: `gnet.push:${bookingId}:s${Math.floor(nowMs / 1000)}` }
  }

  return {
    bookingId,
    ledger,
    rows,
    gnet,
    booking,
    details,
    calls,
    loadContext,
    setBookingStatus(status: string) {
      booking.status = status
    },
    /** Set the double's clock (ms since epoch, or a Date). */
    setNow(value: number | Date) {
      nowMs = typeof value === 'number' ? value : value.getTime()
    },
    advance(ms: number) {
      nowMs += ms
    },
    now: () => nowMs,
    /** Codes in delivered state, in seq order. */
    deliveredCodes: () => mine().filter((r) => r.state === 'delivered').sort((a, b) => a.seq - b.seq).map((r) => r.code),
    /** What gnet_close_trip would do to the ledger: store the total and plan one CLOSE row carrying it. */
    async planClose(totalEur: number) {
      gnet.closedTotalEur = Math.round(totalEur * 100) / 100
      return ledger.plan({ bookingId, target: 'CLOSE', kind: 'status', extras: { total_eur: totalEur.toFixed(2) } })
    },
    planCloseLines,
    correctClose,
    manualResend,
    /** What gnet_decline_reservation would do: store the reason, cancel the booking, plan one REJECT row. */
    async planReject(reasonCode: string, comment: string | null) {
      gnet.declineReasonCode = reasonCode
      gnet.declineComment = comment
      booking.status = 'cancelled'
      return ledger.plan({ bookingId, target: 'REJECT', kind: 'status', extras: { reason_code: reasonCode } })
    },
  }
}

export type LedgerDouble = ReturnType<typeof createLedgerDouble>
