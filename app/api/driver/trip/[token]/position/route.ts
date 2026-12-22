import { after, NextResponse } from 'next/server'
import { z } from 'zod'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { enforceMaxBody } from '@/lib/request-guards'
import { relayPosition } from '@/lib/gnet-position'
import { positionBodySchema } from '@/lib/gnet-position-rules'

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
 * No position, id or token appears in an answer or a log line: an answer is one word, a log line a tag and a code.
 */

// Worst path: 1.5 s limiter and 2 s gate, then after the answer 1 s slot, 8 s send, 2 s outcome and 2 s log row.
export const maxDuration = 20

const DB_BUDGET_MS = 2_000

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const receivedAt = new Date()

  const tooBig = enforceMaxBody(request, 1000)
  if (tooBig) return tooBig

  const { allowed } = await checkRateLimit('/api/driver/trip/position', getClientIp(request))
  if (!allowed) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const { token } = await params
  const parsedToken = z.string().uuid().safeParse(token)
  if (!parsedToken.success) {
    return NextResponse.json({ error: 'invalid_token' }, { status: 400 })
  }

  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = positionBodySchema.safeParse(raw)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })
  }

  const body = parsed.data
  const { data } = await createSupabaseServiceClient()
    .rpc('driver_position_report', {
      p_trip_token: parsedToken.data,
      p_kind: 'state' in body ? body.state : 'position',
    })
    .abortSignal(AbortSignal.timeout(DB_BUDGET_MS))

  const answer = data as {
    status: string
    assignment_id: string
    booking_id: string
    transaction_id: string
    renew_allowed: boolean
  }

  if (answer.status === 'accepted' && 'lat' in body) {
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

  return NextResponse.json({ status: answer.status })
}
