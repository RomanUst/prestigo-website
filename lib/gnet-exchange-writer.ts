/**
 * Phase 100: the server half of the GNet exchange log. It writes what lib/gnet-exchange-log.ts builds into
 * gnet_exchange_log (D-19, D-22). This module owns its after(), its service client and its try/catch, so a caller only
 * hands over the facts.
 *
 * Recording never delays, changes or fails the exchange it records (D-21): the write runs after the answer, nothing
 * here throws into the caller, and a lost row is accepted. The log line carries a code only - never a body, a
 * transaction id or a database message. No Request and no header is ever passed in (D-20).
 */

import { after } from 'next/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import {
  buildInboundRow,
  buildOutboundRow,
  type ExchangeAttempt,
  type ExchangeLogInsert,
  type FarmInTrace,
} from '@/lib/gnet-exchange-log'

/** A push waits this long for its rows and no longer. */
const OUTBOUND_WRITE_BUDGET_MS = 2_000

function writeFailed(code: string): void {
  console.error(`[gnet/exchange-log] write failed code=${code}`)
}

/** The database error code of a refused insert, or null when stored. Throws when the call itself fails. */
async function insertRows(rows: ExchangeLogInsert | ExchangeLogInsert[]): Promise<string | null> {
  const { error } = await createSupabaseServiceClient().from('gnet_exchange_log').insert(rows)
  return error ? (error.code ?? 'unknown') : null
}

/** Our answer as it was sent. A body that is not JSON is no body; a body that cannot be read at all throws. */
async function readAnswerBody(copy: Response): Promise<unknown> {
  const text = await copy.text()
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/**
 * One row for one authenticated Farm In request: what arrived (the trace) and what we answered (`res`, or null when the
 * handler threw). Returns at once. The copy of the answer is taken now, before the original is sent.
 */
export function recordInboundExchange(trace: FarmInTrace, res: Response | null): void {
  try {
    const copy = res ? res.clone() : null
    after(async () => {
      try {
        const answer = copy ? { status: copy.status, body: await readAnswerBody(copy) } : null
        const failed = await insertRows(buildInboundRow(trace, answer))
        if (failed !== null) writeFailed(failed)
      } catch {
        writeFailed('exception')
      }
    })
  } catch {
    // No request scope, or an answer that cannot be copied: the exchange goes on without its row.
    writeFailed('schedule')
  }
}

/**
 * One row per HTTP attempt of one status or price push: what we sent and what GNet answered (D-19). The drain awaits
 * this, so it always settles within OUTBOUND_WRITE_BUDGET_MS and never rejects (D-21). No after() here: the drain
 * already runs outside the partner's request.
 */
export async function recordOutboundExchanges(input: {
  bookingId: string
  transactionId: string | null
  /** The kind and the push code of the ledger row. */
  kind: 'status' | 'update'
  code: string
  attempts: readonly ExchangeAttempt[]
}): Promise<void> {
  const { attempts, ...push } = input
  if (attempts.length === 0) return
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const rows = attempts.map((attempt) => buildOutboundRow({ ...push, attempt }))
    // Both sides resolve to a code or null, so a push logs one line at most, also when the insert fails late.
    const write = insertRows(rows).catch(() => 'exception')
    const budget = new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), OUTBOUND_WRITE_BUDGET_MS)
    })
    const failed = await Promise.race([write, budget])
    if (failed !== null) writeFailed(failed)
  } catch {
    writeFailed('exception')
  } finally {
    clearTimeout(timer)
  }
}
