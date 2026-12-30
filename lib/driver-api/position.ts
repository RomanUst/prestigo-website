// Phase 104 plan 104-09 (API-10): what the app's position route needs, under the rules of the web trip screen.
//
// Twins of readCapped, report, failureReply and gateReply of the web route (app/api/driver/trip/[token]/position).
// That route is not touched: the cabinet stays as it is and its tests pin its text. The rules themselves (identity,
// source, window, pacing) are in the database function both of them call, and tests/driver-api-position.test.ts runs
// both routes on the same answers of it, so a drift turns red.
//
// The one addition is the demo ride (O-6), which never reaches the gate.
//
// Nothing here stores or logs a position. A log line is the tag and a short reason.

import type { NextResponse } from 'next/server'
import type { createSupabaseServiceClient } from '@/lib/supabase'
import { isPositionWindowStatus, type PositionAnswer } from '@/lib/gnet-position-rules'
import { hasTripIdentity, loadDriverTripForStep } from '@/lib/driver-trip-step'
import { within } from '@/lib/driver-api/guard'
import { apiError, apiJson } from '@/lib/driver-api/http'

export const MAX_POSITION_BODY_BYTES = 1_000
const BODY_BUDGET_MS = 2_000
const DB_BUDGET_MS = 2_000

/** The two codes of "the function is not there": PostgREST and Postgres. */
const NOT_LIVE_CODES = ['PGRST202', '42883']
/** The gate waits one second for a lock and then gives up: try again with the next position. */
const LOCK_TIMEOUT_CODE = '55P03'

export type BodyRead = { text: string } | 'too_big' | 'late' | 'broken'

/** The body as text, counted while it is read: at most 1000 bytes and 2 seconds. Never rejects. */
export async function readCappedBody(request: Request): Promise<BodyRead> {
  const reader = request.body?.getReader()
  if (!reader) return { text: '' }
  // Not awaited: a cancel that does not settle must not hold the answer.
  const cancel = () => void reader.cancel().catch(() => {})

  const read = async (): Promise<BodyRead> => {
    const decoder = new TextDecoder()
    let text = ''
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return { text: text + decoder.decode() }
      size += value.byteLength
      if (size > MAX_POSITION_BODY_BYTES) {
        cancel()
        return 'too_big'
      }
      text += decoder.decode(value, { stream: true })
    }
  }

  const outcome = await within<BodyRead>(BODY_BUDGET_MS, read().catch((): BodyRead => 'broken'), 'late')
  if (outcome === 'late') cancel()
  return outcome
}

export type PositionReport = { data: unknown } | { failure: string }

/** The one call of the gate. Never rejects, never tries again. */
export async function reportPosition(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  tripToken: string,
  kind: string,
): Promise<PositionReport> {
  const call = async (): Promise<PositionReport> => {
    // The signal cancels the database request: a slow database is not left with running position calls.
    const signal = AbortSignal.timeout(DB_BUDGET_MS)
    const { data, error } = await supabase
      .rpc('driver_position_report', { p_trip_token: tripToken, p_kind: kind })
      .abortSignal(signal)
    if (error) return { failure: signal.aborted ? 'timeout' : error.code || 'unknown' }
    return { data }
  }
  return within<PositionReport>(DB_BUDGET_MS, call().catch((): PositionReport => ({ failure: 'exception' })), {
    failure: 'timeout',
  })
}

/** A cast of what the database answered: nothing here is known to be there. */
export interface GateAnswer {
  status?: unknown
  reason?: unknown
  assignment_id?: unknown
  booking_id?: unknown
  transaction_id?: unknown
  renew_allowed?: unknown
}

/** The four states of the protocol are HTTP 200: the phone acts on the word, they are not errors. */
export const sayPosition = (status: PositionAnswer): NextResponse => apiJson({ status })

const unavailableError = () => apiError('unavailable', 503)

function failureReply(failure: string) {
  if (NOT_LIVE_CODES.includes(failure)) return sayPosition('unavailable')
  if (failure === LOCK_TIMEOUT_CODE) return sayPosition('wait')
  console.error(`[driver-api/position] report failed code=${failure}`)
  return failure === 'timeout' ? sayPosition('wait') : unavailableError()
}

/** The gate's answer in the app's words. An unknown token and a wrong driver are "not yours", as for every write. */
function gateReply(answer: GateAnswer | null) {
  switch (answer?.status) {
    case 'accepted':
    case 'noted':
      return sayPosition('accepted')
    case 'wait':
      return sayPosition('wait')
    case 'closed':
      return sayPosition('closed')
    case 'refused':
      if (answer.reason === 'not_driver') return apiError('not_available', 409)
      if (answer.reason === 'bad_kind') return apiError('invalid_payload', 400)
  }
  console.error('[driver-api/position] report failed code=bad_answer')
  return unavailableError()
}

export function positionReply(reported: PositionReport): NextResponse {
  return 'failure' in reported ? failureReply(reported.failure) : gateReply(reported.data as GateAnswer | null)
}

/**
 * A demo ride (O-6): the answer a partner trip would get for its stage, and the position is thrown away. Nothing is
 * stored, nothing is sent to anyone and the gate is not asked. It exists so that a store reviewer can reach the
 * location prompt, which the app shows while a trip is on the way or at the pickup.
 *
 * THE REVIEW NOTES OF PHASE 107 MUST SAY THIS: a demo ride asks for location and the server throws the positions away.
 *
 * The caller decides "demo" by the session (the demo driver of the sign-in), never by a flag read here, so no failed
 * read can send a demo position on; the database rule of migration 126 keeps the demo driver on demo rides only.
 * The identity rule is the one of the other trip routes, because no gate checks it here.
 */
export async function demoPositionReply(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  tripToken: string,
): Promise<NextResponse> {
  try {
    // One read: the stage of the ride and whose it is. Ownership has just passed, so no trip means a failed read.
    const trip = await loadDriverTripForStep(supabase, tripToken)
    if (!trip) return unavailableError()
    if (!hasTripIdentity(trip)) return apiError('not_available', 409)
    return sayPosition(isPositionWindowStatus(trip.booking.status) ? 'accepted' : 'closed')
  } catch {
    console.error('[driver-api/position] demo ride read failed reason=thrown')
    return unavailableError()
  }
}
