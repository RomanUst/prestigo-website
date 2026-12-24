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
 * The order: declared length, switch, limiter, token, body, gate, answer. With the switch off the answer is
 * `unavailable` before anything that costs (D-25, A-08). The same answer is given while the database does not have the
 * function yet, and for an accepted position whose answer does not name its assignment, booking and reservation.
 *
 * The body is capped twice (D-16). A declared length above the cap is refused unread. Whatever was declared, or with no
 * declaration at all, the body is then counted while it is read: the read stops at the piece that passes the cap (413)
 * and after 2 seconds (408). A missing content-length is not refused, because the platform may not hand it on.
 *
 * Towards the DRIVER everything fails open (D-17, A-08): a limiter that fails or is slow lets the request through (the
 * 10 second floor in SQL is the control), a slow or locked database answers `wait`. That the relay behind the answer
 * fails closed towards the location service is invisible to him.
 */

// Worst path, 17.5 s: 1.5 s limiter, 2 s body and 2 s gate, then after the answer 8 s send (its slots included), 2 s
// outcome and 2 s log row.
export const maxDuration = 20

const MAX_BODY_BYTES = 1_000
const BODY_BUDGET_MS = 2_000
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

type BodyRead = { text: string } | 'too_big' | 'late' | 'broken'

/** The body as text, counted while it is read: at most MAX_BODY_BYTES and BODY_BUDGET_MS. Never rejects. */
async function readCapped(request: Request): Promise<BodyRead> {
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
      if (size > MAX_BODY_BYTES) {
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

/** A cast of what the database answered: nothing here is known to be there. */
interface GateAnswer {
  status?: unknown
  reason?: unknown
  assignment_id?: unknown
  booking_id?: unknown
  transaction_id?: unknown
  renew_allowed?: unknown
}

const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0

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

  const tooBig = enforceMaxBody(request, MAX_BODY_BYTES)
  if (tooBig) return tooBig

  if (!isGnetPositionEnabled()) return say('unavailable')

  if (!(await isAllowed(getClientIp(request)))) return refuse('Too many requests', 429)

  const { token } = await params
  const parsedToken = z.string().uuid().safeParse(token)
  if (!parsedToken.success) return refuse('invalid_token', 400)

  const read = await readCapped(request)
  if (read === 'too_big') return refuse('Payload too large', 413)
  if (read === 'late') return refuse('Request timeout', 408)
  if (read === 'broken') return refuse('Invalid JSON', 400)

  let raw: unknown
  try {
    raw = JSON.parse(read.text)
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
    const { assignment_id: assignmentId, booking_id: bookingId, transaction_id: transactionId } = answer
    // A database part that does not match this code: nothing is relayed and the phone stops asking (D-18).
    if (!isId(assignmentId) || !isId(bookingId) || !isId(transactionId)) {
      console.error('[driver/position] report failed code=bad_answer')
      return say('unavailable')
    }
    try {
      after(() =>
        relayPosition({
          assignmentId,
          bookingId,
          transactionId,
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
