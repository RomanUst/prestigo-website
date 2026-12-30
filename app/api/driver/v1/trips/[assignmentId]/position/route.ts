import { after } from 'next/server'
import { relayPosition } from '@/lib/gnet-position'
import { isGnetPositionEnabled, positionBodySchema } from '@/lib/gnet-position-rules'
import { requireAppDriver } from '@/lib/driver-api/guard'
import { apiError } from '@/lib/driver-api/http'
import { findOwnedAssignment } from '@/lib/driver-api/ownership'
import {
  demoPositionReply,
  MAX_POSITION_BODY_BYTES,
  positionReply,
  readPositionBody,
  reportPosition,
  sayPosition,
  type GateAnswer,
} from '@/lib/driver-api/position'

/**
 * Phase 104 plan 104-09 (API-10): the position of the car, sent by the driver app on a partner trip.
 *
 * The rules are the web trip screen's: the same switch, the same body rule, the same database gate
 * (public.driver_position_report decides identity, source, window and pacing) and the same relay after the answer, with
 * the server's clock at the moment the request arrived. The trip token of the assignment is used here and never sent.
 *
 * A position is not an action with an id: it is never stored for a repeat, and a lost one is replaced by the next. No
 * position, id of the partner or token appears in an answer or a log line.
 *
 * Order: arrival time, declared size, guard (its limiter fails open after 1.5 s, as on the web), switch, ownership,
 * capped read, JSON, schema, gate, relay, answer.
 *
 * The demo driver of the store reviewers (O-6) skips the switch and stops after the schema: see demoPositionReply in
 * lib/driver-api/position.ts. The review notes of Phase 107 must say that demo positions are thrown away.
 */
export const dynamic = 'force-dynamic'
// Worst path: 3 s of limiter (two checks), 2 s body and 2 s gate, then after the answer 8 s send, 2 s outcome and 2 s
// log row.
export const maxDuration = 20

const LIMITER_BUDGET_MS = 1_500

const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0

const notAvailable = () => apiError('not_available', 409)

export async function POST(request: Request, ctx: { params: Promise<{ assignmentId: string }> }) {
  const receivedAt = new Date()

  const gate = await requireAppDriver(request, '/api/driver/v1/trips/position', {
    maxBody: MAX_POSITION_BODY_BYTES,
    limiterBudgetMs: LIMITER_BUDGET_MS,
  })
  if (!gate.ok) return gate.response
  const { driverId, isDemo } = gate.session

  // Off means off before anything that costs: no read of the trip, no body, no gate. A demo ride does not depend on the
  // switch: it sends nothing anywhere, and a store reviewer must be able to see the location prompt while it is off.
  if (!isDemo && !isGnetPositionEnabled()) return sayPosition('unavailable')

  const { assignmentId } = await ctx.params
  const found = await findOwnedAssignment(gate.supabase, driverId, assignmentId)
  if (found.kind === 'error') return apiError('unavailable', 503)
  if (found.kind === 'none') return notAvailable()
  const { tripToken } = found.owned
  if (!tripToken) return notAvailable()

  const read = await readPositionBody(request)
  if (read === 'too_big') return apiError('Payload too large', 413)
  if (read === 'late') return apiError('request_timeout', 408)
  if (read === 'broken') return apiError('invalid_json', 400)

  let raw: unknown
  try {
    raw = JSON.parse(read.text)
  } catch {
    return apiError('invalid_json', 400)
  }

  const parsed = positionBodySchema.safeParse(raw)
  if (!parsed.success) return apiError('invalid_payload', 400)
  const body = parsed.data

  // The demo driver's position ends here (O-6): checked like any other, then forgotten. No gate, no relay, no write.
  if (isDemo) return demoPositionReply(gate.supabase, tripToken)

  const reported = await reportPosition(gate.supabase, tripToken, 'state' in body ? body.state : 'position')

  const answer = 'data' in reported ? (reported.data as GateAnswer | null) : null
  // Only an accepted POSITION goes on: a state report carries no coordinate and relays nothing.
  if (answer?.status === 'accepted' && 'lat' in body) {
    const { assignment_id: assignment, booking_id: bookingId, transaction_id: transactionId } = answer
    // A database part that does not match this code: nothing is relayed and the phone stops asking.
    if (!isId(assignment) || !isId(bookingId) || !isId(transactionId)) {
      console.error('[driver-api/position] report failed code=bad_answer')
      return sayPosition('unavailable')
    }
    try {
      after(() =>
        relayPosition({
          assignmentId: assignment,
          bookingId,
          transactionId,
          lat: body.lat,
          lng: body.lng,
          receivedAt,
          renewAllowed: answer.renew_allowed === true,
        }),
      )
    } catch {
      console.error('[driver-api/position] schedule failed')
    }
  }

  return positionReply(reported)
}
