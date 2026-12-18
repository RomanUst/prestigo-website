import type { OutboxRow } from '@/lib/outbox-store'
import { OutboxStoreError } from '@/lib/outbox-store'
import { skip, type DispatchResult } from '@/lib/dispatch-outcomes'
import type { DispatchDeps } from '@/lib/lead-sync'
import { parseOutboxKey } from '@/lib/outbox'
import {
  deliverPlannedGnetPushes,
  drainGnetPushes,
  replanGnetPush,
  type GnetDrainResult,
  type GnetPushEngineDeps,
} from '@/lib/gnet-push'
import { GNET_PUSH_RETRY_SECONDS } from '@/lib/gnet-push-state'

/**
 * gnet.push handler (Phase 97, plan 97-06, STAT-10). Runs ONLY inside the QStash-invoked outbox dispatcher
 * (reachable from lib/lead-sync.ts, never from a request path). The request paths plan and drain through
 * lib/gnet-push.ts; this handler is the retry and crash watchdog: the plan armed one gnet.push row per planned
 * batch, and every run of it drains the booking again with source 'retry'.
 *
 * Cadence (D-10, D-20): the retry is FLAT, one GNET_PUSH_RETRY_SECONDS apart, taken from the ledger's
 * next_attempt_at. The outbox's own 60/300/900 backoff (retryLater) is deliberately not used here, and the cap of
 * the first attempt plus five retries lives in the ledger: the stop reason 'exhausted' ends the outbox row.
 *
 * lib/gnet-push.ts must not import this module or lib/lead-sync.ts (the dispatcher stays off every request path).
 *
 * Logs carry the key (ids only), the outcome and the code; never an address, name or message text.
 */

export interface GnetPushDeliverDeps {
  /** The engine's own injection points (ledger, send, context, sleep, publish); undefined = the live ones. */
  engine?: GnetPushEngineDeps
}

export async function deliverGnetPush(
  row: OutboxRow,
  d: DispatchDeps,
  deps: GnetPushDeliverDeps = {},
): Promise<DispatchResult> {
  const result = await run(row, d, deps)
  console.log(`[gnet-push] key=${row.idempotency_key} outcome=${result.outcome} code=${result.code ?? '-'}`)
  return result
}

/** Nothing left to send: sent when this run delivered something, else skipped with the reason as the code. */
async function finish(row: OutboxRow, d: DispatchDeps, drain: GnetDrainResult, skipCode: string): Promise<DispatchResult> {
  if (drain.sent.length > 0) {
    await d.store.complete(row.idempotency_key, 'sent', null)
    return { outcome: 'sent' }
  }
  return skip(row, d, skipCode)
}

/**
 * Re-arm the watchdog for the ledger's next attempt. The time is the ledger's next_attempt_at when it parses to a
 * valid date, otherwise now + GNET_PUSH_RETRY_SECONDS: a reschedule never receives a null or invalid time.
 */
async function rescheduleFlat(
  row: OutboxRow,
  d: DispatchDeps,
  code: 'push_failed' | 'push_busy',
  nextAttemptAt: string | null | undefined,
): Promise<DispatchResult> {
  const nowMs = d.now().getTime()
  const parsed = typeof nextAttemptAt === 'string' ? Date.parse(nextAttemptAt) : Number.NaN
  const atMs = Number.isFinite(parsed) ? parsed : nowMs + GNET_PUSH_RETRY_SECONDS * 1000
  const delaySeconds = Math.max(1, Math.ceil((atMs - nowMs) / 1000))
  await d.store.reschedule(row.idempotency_key, new Date(atMs), code)
  await d.publish(row.idempotency_key, { delaySeconds, dedupSuffix: `a${row.attempts}` })
  return { outcome: 'rescheduled', code }
}

/** Retrying cannot help: end the outbox row visibly. The office's manual re-send plans a new row. */
async function giveUp(row: OutboxRow, d: DispatchDeps, code: 'push_exhausted' | 'push_refused'): Promise<DispatchResult> {
  await d.store.complete(row.idempotency_key, 'failed', code)
  return { outcome: 'failed', code }
}

/**
 * Re-plan before draining, for the rows keyed p (a status) and d (a driver or price update): lib/gnet-push.ts wrote
 * them because the plan RPC failed, so nothing is planned yet (plan 97-16, WR-05). The plan is idempotent. A ledger
 * or read error is retried by the outbox backoff. Rows keyed s, from the SQL plan, only drain.
 */
async function drainRow(row: OutboxRow, deps: GnetPushDeliverDeps): Promise<GnetDrainResult> {
  const tag = parseOutboxKey(row.idempotency_key)?.tag ?? ''
  if (tag.startsWith('p') || tag.startsWith('d')) {
    const kind = tag.startsWith('d') ? 'update' : 'status'
    let plan: { planned: number; reason: string | null; watchdogKey: string | null }
    try {
      plan = await replanGnetPush(row.aggregate_id, kind, deps.engine)
    } catch (err) {
      console.error(`[gnet-push] key=${row.idempotency_key} replan failed error=${err instanceof Error ? err.name : typeof err}`)
      throw new OutboxStoreError('db_error')
    }
    console.log(`[gnet-push] key=${row.idempotency_key} replan=${kind} planned=${plan.planned} reason=${plan.reason ?? '-'}`)
    return deliverPlannedGnetPushes(row.aggregate_id, plan.watchdogKey, 'retry', deps.engine)
  }
  return drainGnetPushes(row.aggregate_id, { source: 'retry', deps: deps.engine })
}

async function run(row: OutboxRow, d: DispatchDeps, deps: GnetPushDeliverDeps): Promise<DispatchResult> {
  const drain = await drainRow(row, deps)
  const { stop } = drain

  switch (stop.reason) {
    case 'nothing_open':
      return finish(row, d, drain, 'nothing_pending')
    case 'exchange_closed':
      return finish(row, d, drain, 'exchange_closed')
    case 'no_row':
      return finish(row, d, drain, 'no_row')
    // The sixth failed attempt (stop.exhausted true, recorded by this very run) and an already exhausted head
    // both end the row: no reschedule, only the manual re-send remains (D-10, D-12, D-20).
    case 'exhausted':
      return giveUp(row, d, 'push_exhausted')
    case 'refused':
      return giveUp(row, d, 'push_refused')
    case 'failed':
    case 'not_due':
      return rescheduleFlat(row, d, 'push_failed', stop.nextAttemptAt)
    case 'busy':
      return rescheduleFlat(row, d, 'push_busy', null)
    default:
      // 'error': the drain could not reach the ledger or hit its claim limit. The generic backoff takes it.
      if (stop.error === 'GnetLedgerError') throw new OutboxStoreError('db_error')
      throw new Error(`gnet push: drain stopped with ${stop.reason}`)
  }
}
