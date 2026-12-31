// Phase 104 plan 104-07 (API-05, API-06): one effect, one answer.
//
// The one place that decides whether an action of the app runs, waits or is answered from the record
// (public.driver_app_actions, migration 126). A row is first a claim without an answer, then the stored answer:
//
//   claim      the row is inserted before the action runs; the key is the driver and the action id
//   stored     200 to 499: every repeat gets this status and body, and nothing runs
//   released   5xx or an exception: no answer is stored and claimed_at is set to 1970. The row stays with its first
//              tap and arrival, because the action may have taken effect before the failure; the next run takes it
//              over at once
//   removed    only when a first run says that it ran nothing (keep false)
//
// A claim that stays open (the process died, or hangs) is taken over later: see takeoverAfterMs. The routes may run for
// 300 seconds, because the work after the answer needs them, so a second run can start beside a first one that hangs.
//
// The row holds no passenger data, no note text and no position. The tap time written here is evidence for people: no
// rule of the site reads it, and waiting and no-show count from the server's own clock.

import { createHash } from 'node:crypto'
import { after } from 'next/server'
import { MAX_TAP_AGE_MS } from '@/shared/driver-api'

// Minimal structural type of the service client: the tests pass an in-memory stand-in.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ServiceClient = { from: (table: string) => any }

/** The values of driver_app_actions_kind_check; a test holds them equal. */
export const ACTION_KINDS = [
  'offer_accepted',
  'offer_declined',
  'step',
  'note',
  'request_no_show',
  'ack_trip_change',
  'confirm_cash',
  'stop_mark',
] as const

export type ActionKind = (typeof ACTION_KINDS)[number]

export interface ActionKey {
  /** From the session, never from the request. */
  driverId: string
  actionId: string
  assignmentId: string
  bookingId: string
  kind: ActionKind
  /** The step name, or '<stop>:<event>'; null otherwise. */
  detail: string | null
  /** payloadHash of the request. */
  hash: string
  /** When the request arrived, by the server's clock. */
  receivedAt: Date
  /** Milliseconds between the tap and the arrival, as the phone measured them: any finite number. */
  tapAgeMs: number
}

/** What the action itself answers. */
export type Executed = {
  status: number
  body: Record<string, unknown>
  /** False when nothing was run: the answer is not stored. */
  keep?: boolean
  /** Returned only by the run that made the change. */
  effects?: () => Promise<void>
  /**
   * Only on a take-over: the function answered "already done", so this run did not do the work. An earlier run did, or
   * someone else. The row then keeps received_at of the first run while claimed_at is this run's: that difference is the
   * sign of the doubt, and the office's list of steps reads it.
   */
  doneBefore?: boolean
}

/** What the route sends. */
export interface Answer {
  status: number
  body: Record<string, unknown>
  retryAfterSeconds?: number
}

const TAKEOVER_AFTER_MS = 30_000
/** Longer than a route can live (maxDuration 300 of both write routes), so the first run is certainly over. */
const TAKEOVER_AFTER_ROUTE_END_MS = 310_000

/**
 * How old an open claim must be before another run may take it.
 *
 * For most kinds a second run beside the first has no second effect, so the driver waits only 30 seconds:
 *   step              the status change is a compare-and-set in the database, and only the run that wins it schedules the
 *                     mail, the payment capture and the GNet push; a repeat offers the push again and the push ledger
 *                     sends it once
 *   offer_*           the update asks for status 'pending', and only the run that wins it has the mails
 *   stop_mark         driver_mark_stop keeps the first time under the lock of the booking
 *   ack_trip_change   marks only what is unseen, up to the time the driver was shown
 *
 * Three kinds could have one:
 *   note              the text is written without a condition: a first run that hangs could put its old text over a newer
 *                     note that the driver sent and saw confirmed in the meantime
 *   request_no_show   the office clears the request in between, and the second run would ask and alert again
 *   confirm_cash      the operator reopens the cash in between, and the second run would settle it again (the ledger key
 *                     stops two settlements only while nothing was reopened)
 * They are taken over only when the first run can no longer be alive. A failure releases its claim at once,
 * unless the database is out of reach for that write too: then the same tap hears in_progress until this age. A new tap
 * has a new action id and is not held up.
 */
export function takeoverAfterMs(kind: ActionKind): number {
  return kind === 'note' || kind === 'request_no_show' || kind === 'confirm_cash'
    ? TAKEOVER_AFTER_ROUTE_END_MS
    : TAKEOVER_AFTER_MS
}

const RETRY_AFTER_SECONDS = 2
/** claimed_at of a released claim: any next run finds it older than the take-over age. */
const RELEASED = new Date(0).toISOString()
/** Differs between a tap and its repeat, or must not be kept in any form. */
const NOT_CONTENT: ReadonlySet<string> = new Set(['actionId', 'tapAgeMs', 'geo'])

const inProgress = (): Answer => ({ status: 409, body: { error: 'in_progress' }, retryAfterSeconds: RETRY_AFTER_SECONDS })
const reused = (): Answer => ({ status: 422, body: { error: 'action_id_reused' } })
const unavailable = (): Answer => ({ status: 503, body: { error: 'unavailable' } })

/**
 * The same value with the keys of every object in one order. The record keeps an answer as jsonb, which gives keys back
 * in an order of its own; both the first answer and every repeat are sent in this one, so they are the same bytes.
 */
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered)
  if (value === null || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  return Object.fromEntries(
    Object.keys(record)
      .sort()
      .map((name) => [name, ordered(record[name])]),
  )
}

const answerOf = (status: number, body: Record<string, unknown>): Answer => ({
  status,
  body: ordered(body) as Record<string, unknown>,
})

/** JSON text with sorted keys, so that the order of the request's keys does not matter. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  const record = value as Record<string, unknown>
  const members = Object.keys(record)
    .filter((name) => record[name] !== undefined)
    .sort()
    .map((name) => `${JSON.stringify(name)}:${stableJson(record[name])}`)
  return `{${members.join(',')}}`
}

/**
 * sha256 of what was asked: kind, trip and content. The action id, the tap age (it grows with every repeat) and the
 * position (it never decides whether a mark is saved) are left out, so the whole parsed request can be passed in.
 */
export function payloadHash(kind: string, assignmentId: string, content: Record<string, unknown>): string {
  const kept = Object.fromEntries(Object.entries(content).filter(([name]) => !NOT_CONTENT.has(name)))
  return createHash('sha256').update(stableJson({ kind, assignmentId, content: kept })).digest('hex')
}

interface ActionRow {
  assignment_id: string
  kind: string
  payload_hash: string
  claimed_at: string
  http_status: number | null
  response: Record<string, unknown> | null
}

type Identity = Pick<ActionKey, 'driverId' | 'actionId' | 'assignmentId' | 'kind' | 'hash'>

/** What is recorded of the phone's tap age: whole milliseconds, never after the arrival, at most 30 days. */
const recordedAge = (tapAgeMs: number) => Math.min(Math.max(Math.round(tapAgeMs), 0), MAX_TAP_AGE_MS)

const table = (supabase: ServiceClient) => supabase.from('driver_app_actions')

async function readRow(supabase: ServiceClient, key: Identity): Promise<ActionRow | null | 'error'> {
  try {
    const { data, error } = await table(supabase)
      .select('assignment_id, kind, payload_hash, claimed_at, http_status, response')
      .eq('driver_id', key.driverId)
      .eq('action_id', key.actionId)
      .maybeSingle()
    if (error) return 'error'
    return (data as ActionRow | null) ?? null
  } catch {
    return 'error'
  }
}

const sameAction = (row: ActionRow, key: Identity) =>
  row.payload_hash === key.hash && row.kind === key.kind && row.assignment_id === key.assignmentId

function storedAnswer(row: ActionRow): Answer | null {
  return row.http_status === null || row.response === null ? null : answerOf(row.http_status, row.response)
}

/**
 * What the record already says about this action id of this driver. Asked before ownership is checked, so that a repeat
 * is answered also when the trip was given to someone else in the meantime.
 */
export async function findStoredAnswer(
  supabase: ServiceClient,
  key: Identity,
): Promise<Answer | 'reused' | 'open' | 'none' | 'error'> {
  const row = await readRow(supabase, key)
  if (row === 'error') return 'error'
  if (row === null) return 'none'
  if (!sameAction(row, key)) return 'reused'
  return storedAnswer(row) ?? 'open'
}

type Claim = { kind: 'ours'; takeover: boolean } | { kind: 'answer'; answer: Answer }

const answered = (answer: Answer): Claim => ({ kind: 'answer', answer })

/** Inserts the claim, or takes over a released or abandoned one. */
async function claimAction(supabase: ServiceClient, key: ActionKey, claimedAt: string, tappedAt: string): Promise<Claim> {
  try {
    const { error } = await table(supabase).insert({
      driver_id: key.driverId,
      action_id: key.actionId,
      assignment_id: key.assignmentId,
      booking_id: key.bookingId,
      kind: key.kind,
      detail: key.detail,
      payload_hash: key.hash,
      received_at: claimedAt,
      tapped_at: tappedAt,
      claimed_at: claimedAt,
      http_status: null,
      response: null,
    })
    if (!error) return { kind: 'ours', takeover: false }
    if ((error as { code?: string }).code !== '23505') return answered(unavailable())

    const row = await readRow(supabase, key)
    // A row that is gone again (its run removed it) is answered like an outage: the app sends the action once more.
    if (row === 'error' || row === null) return answered(unavailable())
    if (!sameAction(row, key)) return answered(reused())
    const stored = storedAnswer(row)
    if (stored) return answered(stored)
    if (key.receivedAt.getTime() - Date.parse(row.claimed_at) < takeoverAfterMs(key.kind)) return answered(inProgress())

    // The old claim time is the guard: of two callers who both see it, one changes the row.
    const taken = await table(supabase)
      .update({ claimed_at: claimedAt })
      .eq('driver_id', key.driverId)
      .eq('action_id', key.actionId)
      .eq('claimed_at', row.claimed_at)
      .is('http_status', null)
      .select('action_id')
    if (taken.error) return answered(unavailable())
    if (!Array.isArray(taken.data) || taken.data.length === 0) return answered(inProgress())
    return { kind: 'ours', takeover: true }
  } catch {
    return answered(unavailable())
  }
}

/** A write on the claim of this run only: a run that was taken over changes nothing. */
async function writeOwnClaim(
  supabase: ServiceClient,
  key: ActionKey,
  claimedAt: string,
  patch: Record<string, unknown> | 'delete',
): Promise<void> {
  try {
    const query = patch === 'delete' ? table(supabase).delete() : table(supabase).update(patch)
    const { error } = await query
      .eq('driver_id', key.driverId)
      .eq('action_id', key.actionId)
      .eq('claimed_at', claimedAt)
      .is('http_status', null)
    if (!error) return
  } catch {
    // logged below
  }
  // The claim stays open and is taken over later, like that of a run that died.
  console.error(`[driver-api/replay] write failed assignment=${key.assignmentId} kind=${key.kind}`)
}

function schedule(effects: () => Promise<void>, key: ActionKey): void {
  after(async () => {
    try {
      await effects()
    } catch {
      console.error(`[driver-api/replay] effects failed assignment=${key.assignmentId} kind=${key.kind}`)
    }
  })
}

/** Runs `execute` once for this action id and keeps its answer. */
export async function runOnce(
  supabase: ServiceClient,
  key: ActionKey,
  execute: (ctx: { takeover: boolean }) => Promise<Executed>,
): Promise<Answer> {
  // claimed_at of a first run equals received_at. Only a take-over makes it later.
  const claimedAt = key.receivedAt.toISOString()
  const tappedAt = new Date(key.receivedAt.getTime() - recordedAge(key.tapAgeMs)).toISOString()

  const claim = await claimAction(supabase, key, claimedAt, tappedAt)
  if (claim.kind === 'answer') return claim.answer
  const { takeover } = claim
  // Effects of the run before this one may be missing: the line makes such a case visible.
  if (takeover) console.warn(`[driver-api/replay] takeover kind=${key.kind} assignment=${key.assignmentId}`)

  const release = () => writeOwnClaim(supabase, key, claimedAt, { claimed_at: RELEASED })

  let done: Executed
  try {
    done = await execute({ takeover })
  } catch {
    console.error(`[driver-api/replay] run failed assignment=${key.assignmentId} kind=${key.kind}`)
    await release()
    return unavailable()
  }

  if (done.effects) schedule(done.effects, key)

  if (done.keep === false) {
    // On a take-over an earlier run may have done the work, so its record is never removed.
    if (takeover) await release()
    else await writeOwnClaim(supabase, key, claimedAt, 'delete')
  } else if (done.status >= 500) {
    await release()
  } else {
    // The row says when the tap that did the work was made and when it arrived. After a take-over that is this run only
    // when this run made the change itself.
    const didTheWork = takeover && !done.doneBefore && done.status < 300
    await writeOwnClaim(supabase, key, claimedAt, {
      http_status: done.status,
      response: done.body,
      ...(didTheWork ? { received_at: claimedAt, tapped_at: tappedAt } : {}),
    })
  }

  return answerOf(done.status, done.body)
}
