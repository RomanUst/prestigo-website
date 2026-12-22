/**
 * Phase 100: the server half of the GNet exchange log. It writes what lib/gnet-exchange-log.ts builds into
 * gnet_exchange_log (D-19, D-22). This module owns its after(), its service client and its try/catch, so a caller only
 * hands over the facts.
 *
 * Recording never delays, changes or fails the exchange it records (D-21): the write runs after the answer, is given up
 * after WRITE_BUDGET_MS, nothing here throws into the caller, and a lost row is accepted. A log line carries a code
 * only - never a body, a booking or transaction id or a database message. No Request and no header is ever passed in
 * (D-20).
 *
 * A row of an erased booking is stored like a row without a booking (D-24): erasure blanks only the rows that exist
 * when it runs, so the writer asks at write time, after the answer. When it cannot tell, the bodies are scrubbed.
 *
 * The values of our own GNet credentials are read here and handed to the builders, which replace them wherever they
 * stand (D-20); the module that builds the rows has no access to the environment.
 */

import { after } from 'next/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import {
  buildInboundRow,
  buildOutboundRow,
  buildPositionRow,
  type ExchangeAttempt,
  type ExchangeLogInsert,
  type FarmInTrace,
  type PositionExchangeInput,
} from '@/lib/gnet-exchange-log'

/** One write of one exchange takes this long at most, its reads included. */
const WRITE_BUDGET_MS = 2_000

/** The webhook key and secret GNet signs in with, and the user and password we sign in to GNet with. */
const OWN_SECRET_VARS = ['GNET_WEBHOOK_KEY', 'GNET_WEBHOOK_SECRET', 'GNET_UID', 'GNET_PW'] as const
/** A shorter value is too likely to be an ordinary word: it is not searched for. */
const OWN_SECRET_MIN_CHARS = 8

type Db = ReturnType<typeof createSupabaseServiceClient>

/** Read at call time, cleaned the way the route and the GNet client read them (a pasted literal "\\n" included). */
function ownSecretValues(): string[] {
  return OWN_SECRET_VARS.map((name) => (process.env[name] ?? '').trim().replace(/\\n$/, '').trim()).filter(
    (value) => value.length >= OWN_SECRET_MIN_CHARS,
  )
}

function writeFailed(code: string): void {
  console.error(`[gnet/exchange-log] write failed code=${code}`)
}

/** Failing closed is never silent: a read that fails every time would empty every stored body. */
function erasedCheckFailed(code: string): void {
  console.error(`[gnet/exchange-log] erased_check failed code=${code}`)
}

/** False only for a booking whose anonymised_at is NULL. A read that fails or finds no row answers true. */
async function isErasedBooking(db: Db, bookingId: string): Promise<boolean> {
  try {
    const { data, error } = await db.from('bookings').select('anonymised_at').eq('id', bookingId).maybeSingle()
    if (error) {
      erasedCheckFailed(error.code ?? 'unknown')
      return true
    }
    return data?.anonymised_at !== null
  } catch {
    erasedCheckFailed('exception')
    return true
  }
}

/** The database error code of a refused insert, or null when stored. Throws when the call itself fails. */
async function insertRows(db: Db, rows: ExchangeLogInsert | ExchangeLogInsert[]): Promise<string | null> {
  const { error } = await db.from('gnet_exchange_log').insert(rows)
  return error ? (error.code ?? 'unknown') : null
}

/**
 * Runs one write under the budget. Both sides of the race resolve to a code or null, so it logs one line at most, also
 * when the write fails late. Never rejects.
 */
async function withinBudget(write: () => Promise<string | null>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const run = write().catch(() => 'exception')
    const budget = new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), WRITE_BUDGET_MS)
    })
    const failed = await Promise.race([run, budget])
    if (failed !== null) writeFailed(failed)
  } catch {
    writeFailed('exception')
  } finally {
    clearTimeout(timer)
  }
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
    after(() =>
      withinBudget(async () => {
        const answer = copy ? { status: copy.status, body: await readAnswerBody(copy) } : null
        const db = createSupabaseServiceClient()
        const scrub = trace.bookingId ? await isErasedBooking(db, trace.bookingId) : false
        return insertRows(db, buildInboundRow(trace, answer, { scrub, secrets: ownSecretValues() }))
      }),
    )
  } catch {
    // No request scope, or an answer that cannot be copied: the exchange goes on without its row.
    writeFailed('schedule')
  }
}

/**
 * One row per HTTP attempt of one status or price push: what we sent and what GNet answered (D-19). The drain awaits
 * this, so it always settles within WRITE_BUDGET_MS and never rejects (D-21). No after() here: the drain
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
  await withinBudget(async () => {
    const db = createSupabaseServiceClient()
    // One read for the call, under the same budget as the insert.
    const options = { scrub: await isErasedBooking(db, push.bookingId), secrets: ownSecretValues() }
    return insertRows(db, attempts.map((attempt) => buildOutboundRow({ ...push, attempt }, options)))
  })
}

/**
 * One masked row for one driver position sent on (Phase 101, D-29). Settles within WRITE_BUDGET_MS and never rejects
 * (D-21). No after() here: the relay already runs after the answer. No erased-booking read either: the row holds no
 * personal data whatever the state of the booking, which saves one read per row.
 */
export async function recordPositionExchange(input: PositionExchangeInput): Promise<void> {
  await withinBudget(async () => {
    const db = createSupabaseServiceClient()
    return insertRows(db, buildPositionRow(input, { secrets: ownSecretValues() }))
  })
}
