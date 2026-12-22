import { after, NextResponse } from 'next/server'
import { z } from 'zod'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { enforceMaxBody } from '@/lib/request-guards'
import { relayPosition } from '@/lib/gnet-position'
import { isGnetPositionEnabled, positionBodySchema, type PositionAnswer } from '@/lib/gnet-position-rules'

/**
 * Phase 101 (D-14..D-19, D-22): unauthenticated, token-gated route that receives a position from the driver's phone.
 *
 * It is separate from the step route (../progress) on purpose (D-14): position traffic has its own limiter key, so it
 * never spends the step taps' minute, and the step route and its module import nothing of the position modules.
 *
 * The route guards and delegates. The trip token is the only credential, and ONE database call,
 * public.driver_position_report, decides identity, source, window and pacing. The route reads no row itself.
 *
 * The phone is answered BEFORE the location service is called: the relay runs in after(), only for an accepted
 * position, with the server's clock at the moment the request arrived.
 *
 * No position, id or token appears in an answer or a log line: an answer is one word, a log line a tag and a code. The
 * gate's reason and a database message are never passed on.
 *
 * The order: body cap, switch, limiter, token, body, gate, answer. With the switch off the answer is `unavailable`
 * before anything that costs (D-25, A-08). The same answer is given while the database does not have the function yet.
 *
 * Towards the DRIVER everything fails open (D-17, A-08): a limiter that fails or is slow lets the request through (the
 * 10 second floor in SQL is the control), a slow or locked database answers `wait`. That the relay behind the answer
 * fails closed towards the location service is invisible to him.
 */

// Worst path: 1.5 s limiter and 2 s gate, then after the answer 1 s slot, 8 s send, 2 s outcome and 2 s log row.
export const maxDuration = 20

const LIMITER_BUDGET_MS = 1_500
const DB_BUDGET_MS = 2_000

/** The two codes of "the function is not there": PostgREST and Postgres. */
const NOT_LIVE_CODES = ['PGRST202', '42883']
/** The gate waits one second for a lock and then gives up: try again with the next position. */
const LOCK_TIMEOUT_CODE = '55P03'

/** The value of `work`, or `late` when it has not settled within `ms`. */
async function within<T>(ms: number, work: Promise<T>, late: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const budget = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(late), ms)
  })
  try {
    return await Promise.race([work, budget])
  } finally {
    clearTimeout(timer)
  }
}

/** Only a clear "not allowed" within the budget refuses. */
async function isAllowed(ip: string): Promise<boolean> {
  try {
    const verdict = checkRateLimit('/api/driver/trip/position', ip).then((result) => result.allowed)
    return await within(LIMITER_BUDGET_MS, verdict, true)
  } catch {
    return true
  }
}

type Report = { data: unknown } | { failure: string }

/** The one database call of the route. Never rejects, never tries again. */
async function report(tripToken: string, kind: string): Promise<Report> {
  const call = async (): Promise<Report> => {
    // The signal cancels the database request: a slow database is not left with running position calls.
    const signal = AbortSignal.timeout(DB_BUDGET_MS)
    const { data, error } = await createSupabaseServiceClient()
      .rpc('driver_position_report', { p_trip_token: tripToken, p_kind: kind })
      .abortSignal(signal)
    if (error) return { failure: signal.aborted ? 'timeout' : error.code || 'unknown' }
    return { data }
  }
  return within<Report>(DB_BUDGET_MS, call().catch((): Report => ({ failure: 'exception' })), { failure: 'timeout' })
}

/** The four states of the protocol are HTTP 200: the phone acts on the word, they are not errors (D-18). */
const say = (status: PositionAnswer) => NextResponse.json({ status })
const refuse = (error: string, status: number) => NextResponse.json({ error }, { status })

function failureReply(code: string) {
  if (NOT_LIVE_CODES.includes(code)) return say('unavailable')
  if (code === LOCK_TIMEOUT_CODE) return say('wait')
  console.error(`[driver/position] report failed code=${code}`)
  return code === 'timeout' ? say('wait') : refuse('update_failed', 500)
}

interface GateAnswer {
  status?: unknown
  reason?: unknown
  assignment_id: string
  booking_id: string
  transaction_id: string
  renew_allowed?: unknown
}

/** The gate's answer in the phone's words. An unknown token and a wrong driver are the step route's answer. */
function gateReply(answer: GateAnswer | null) {
  switch (answer?.status) {
    case 'accepted':
    case 'noted':
      return say('accepted')
    case 'wait':
      return say('wait')
    case 'closed':
      return say('closed')
    case 'refused':
      if (answer.reason === 'not_driver') return refuse('invalid_token', 400)
      if (answer.reason === 'bad_kind') return refuse('Invalid payload', 400)
  }
  console.error('[driver/position] report failed code=bad_answer')
  return refuse('update_failed', 500)
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const receivedAt = new Date()

  const tooBig = enforceMaxBody(request, 1000)
  if (tooBig) return tooBig

  if (!isGnetPositionEnabled()) return say('unavailable')

  if (!(await isAllowed(getClientIp(request)))) return refuse('Too many requests', 429)

  const { token } = await params
  const parsedToken = z.string().uuid().safeParse(token)
  if (!parsedToken.success) return refuse('invalid_token', 400)

  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return refuse('Invalid JSON', 400)
  }

  const parsed = positionBodySchema.safeParse(raw)
  if (!parsed.success) return refuse('Invalid payload', 400)

  const body = parsed.data
  const reported = await report(parsedToken.data, 'state' in body ? body.state : 'position')
  if ('failure' in reported) return failureReply(reported.failure)

  const answer = reported.data as GateAnswer | null
  // Only an accepted POSITION goes on: a state report carries no coordinate and relays nothing (D-28).
  if (answer?.status === 'accepted' && 'lat' in body) {
    try {
      after(() =>
        relayPosition({
          assignmentId: answer.assignment_id,
          bookingId: answer.booking_id,
          transactionId: answer.transaction_id,
          lat: body.lat,
          lng: body.lng,
          receivedAt,
          renewAllowed: answer.renew_allowed === true,
        }),
      )
    } catch {
      console.error('[driver/position] schedule failed')
    }
  }

  return gateReply(answer)
}
