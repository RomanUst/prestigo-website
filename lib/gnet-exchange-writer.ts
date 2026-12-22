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
import { buildInboundRow, type ExchangeLogInsert, type FarmInTrace } from '@/lib/gnet-exchange-log'

function writeFailed(code: string): void {
  console.error(`[gnet/exchange-log] write failed code=${code}`)
}

async function insertRow(row: ExchangeLogInsert): Promise<void> {
  const { error } = await createSupabaseServiceClient().from('gnet_exchange_log').insert(row)
  if (error) writeFailed(error.code ?? 'unknown')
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
        await insertRow(buildInboundRow(trace, answer))
      } catch {
        writeFailed('exception')
      }
    })
  } catch {
    // No request scope, or an answer that cannot be copied: the exchange goes on without its row.
    writeFailed('schedule')
  }
}
