import type { OutboxRow } from '@/lib/outbox-store'
import { skip, type DispatchResult } from '@/lib/dispatch-outcomes'
import type { DispatchDeps } from '@/lib/lead-sync'
import { drainGnetPushes, type GnetDrainResult, type GnetPushEngineDeps } from '@/lib/gnet-push'

/**
 * gnet.push handler (Phase 97, plan 97-06, STAT-10). Runs ONLY inside the QStash-invoked outbox dispatcher
 * (reachable from lib/lead-sync.ts, never from a request path). The request paths plan and drain through
 * lib/gnet-push.ts; this handler is the retry and crash watchdog: the plan armed one gnet.push row per planned
 * batch, and every run of it drains the booking again with source 'retry'.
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

async function run(row: OutboxRow, d: DispatchDeps, deps: GnetPushDeliverDeps): Promise<DispatchResult> {
  const drain = await drainGnetPushes(row.aggregate_id, { source: 'retry', deps: deps.engine })

  switch (drain.stop.reason) {
    case 'nothing_open':
      return finish(row, d, drain, 'nothing_pending')
    case 'exchange_closed':
      return finish(row, d, drain, 'exchange_closed')
    case 'no_row':
      return finish(row, d, drain, 'no_row')
    default:
      throw new Error(`gnet push: unhandled stop ${drain.stop.reason}`)
  }
}
