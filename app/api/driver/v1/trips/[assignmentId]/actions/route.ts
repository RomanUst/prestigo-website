import {
  driverConfirmCash,
  driverTripNote,
  driverTripStep,
  hasTripIdentity,
  loadDriverTripForStep,
  type DriverTripRecord,
} from '@/lib/driver-trip-step'
import { IN_PROGRESS_BOOKING_STATUSES, TERMINAL_BOOKING_STATUSES } from '@/lib/booking-status'
import { requestNoShowForDriver } from '@/lib/no-show'
import { markStop, parseStopGeo } from '@/lib/stop-marks'
import { ackPartnerChange } from '@/lib/gnet-partner-driver'
import { readJsonBody } from '@/lib/driver-api/body'
import { requireAppDriver } from '@/lib/driver-api/guard'
import { apiError, apiJson } from '@/lib/driver-api/http'
import { findOwnedAssignment } from '@/lib/driver-api/ownership'
import { findStoredAnswer, payloadHash, runOnce, type Answer, type Executed } from '@/lib/driver-api/replay'
import { tripActionSchema, type TripAction } from '@/shared/driver-api'

/**
 * Phase 104 plan 104-07 (API-04, API-05, API-06): every action of a trip, for its own driver, once.
 *
 * Order: guard, id, body, the stored answer of this action id (so that a repeat is answered also when the trip was
 * given to someone else in the meantime), ownership, then the run. Each action ends in the function the web cabinet's
 * trip link uses, with that function's own status rules. This route filters no closed trip and adds one rule: an offer
 * the driver has not accepted cannot be started from the app (security F-1).
 *
 * The moment of arrival is taken before anything else. The tap age the phone sends goes into the record of the action
 * and nowhere else. The trip token of the assignment is used here and never sent.
 */
export const dynamic = 'force-dynamic'
// The work after the answer (mails, GNet push, payment capture) counts too, so it gets what the web routes have. What a
// second run beside a hanging first one may do is decided in takeoverAfterMs (lib/driver-api/replay.ts).
export const maxDuration = 300

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const notAvailable = () => apiError('not_available', 409)
const unavailable = () => apiError('unavailable', 503)

function send({ status, body, retryAfterSeconds }: Answer) {
  const response = apiJson(body, status)
  if (retryAfterSeconds !== undefined) response.headers.set('Retry-After', String(retryAfterSeconds))
  return response
}

type ServiceClient = Parameters<typeof loadDriverTripForStep>[0]

/** The same six calls as the web route of the trip link. */
function perform(supabase: ServiceClient, trip: DriverTripRecord, action: TripAction) {
  switch (action.type) {
    case 'step':
      return driverTripStep({ supabase, trip, step: action.step, nowMs: Date.now() })
    case 'note':
      return driverTripNote({ supabase, trip, note: action.note })
    case 'request_no_show':
      return requestNoShowForDriver({ supabase, trip, nowMs: Date.now() })
    case 'ack_trip_change':
      return ackPartnerChange({ supabase, trip, at: action.at })
    case 'confirm_cash':
      return driverConfirmCash({ trip })
    case 'stop_mark':
      return markStop({ supabase, trip, stop: action.stop, event: action.event, geo: parseStopGeo(action.geo) })
  }
}

/** The function's answer in the words of this API. */
function toExecuted(status: number, body: Record<string, unknown>): Executed {
  if (body.error === 'invalid_token') return { status: 409, body: { error: 'not_available' } }
  if (body.error === 'Invalid payload') return { status: 400, body: { error: 'invalid_payload' } }
  return { status, body }
}

/** Nothing was run, so nothing is recorded and a repeat is judged again. */
const nothingRun = (status: number, code: string): Executed => ({ status, body: { error: code }, keep: false })

interface Run {
  supabase: ServiceClient
  driverId: string
  assignmentId: string
  tripToken: string
  action: TripAction
}

/**
 * Whether the trip is closed for this driver now: given away, or ended. False also when it cannot be read. Asked when a
 * function says "not yours" right after ownership was proven: only a refusal that a fresh look explains is final.
 */
async function isClosedForDriver({ supabase, driverId, assignmentId, tripToken }: Run): Promise<boolean> {
  const found = await findOwnedAssignment(supabase, driverId, assignmentId)
  if (found.kind !== 'ok') return found.kind === 'none'
  const trip = await loadDriverTripForStep(supabase, tripToken)
  if (!trip) return false
  return !hasTripIdentity(trip) || (TERMINAL_BOOKING_STATUSES as ReadonlySet<string>).has(trip.booking.status)
}

/**
 * An offer the driver has not accepted gives him nothing to drive. Once the trip has started it does: trips started
 * through the mailed link keep the assignment pending.
 */
function isUnansweredOffer({ assignmentStatus, booking }: DriverTripRecord): boolean {
  if (assignmentStatus !== 'pending') return false
  const started = (IN_PROGRESS_BOOKING_STATUSES as ReadonlySet<string>).has(booking.status)
  return !started && booking.status !== 'completed' && booking.status !== 'no_show'
}

async function execute(run: Run, takeover: boolean, again = false): Promise<Executed> {
  const { supabase, tripToken, action } = run
  if (!tripToken) return nothingRun(409, 'not_available')
  // Ownership has just passed, so no trip here means that the read failed.
  const trip = await loadDriverTripForStep(supabase, tripToken)
  if (!trip) return nothingRun(503, 'unavailable')
  if (!hasTripIdentity(trip) || isUnansweredOffer(trip)) return nothingRun(409, 'not_available')

  const result = await perform(supabase, trip, action)
  if ('error' in result.body && result.body.error === 'invalid_token' && !(await isClosedForDriver(run))) {
    return nothingRun(503, 'unavailable')
  }
  // The hanging first run of this very step can win the change while this one is about to make it. One fresh look then
  // finds the step done, or a trip that really is elsewhere: only that may be kept as a refusal.
  if (takeover && !again && action.type === 'step' && 'error' in result.body && result.body.error === 'step_conflict') {
    return execute(run, takeover, true)
  }
  const done = toExecuted(result.httpStatus, { ...result.body })

  // On a take-over "already done" most likely means that the first run of this very action did the work and only its
  // answer was lost: the driver gets the answer of the first time, and the record keeps the first times. The office or
  // the web cabinet may have made the step instead. The record shows that doubt (claimed_at later than received_at), and
  // the office's list of steps asks the status log before it names the app (driver-app-steps).
  if (takeover && done.body.replay === true) {
    const { replay: _replay, ...body } = done.body
    return { ...done, body, doneBefore: true }
  }
  return done
}

/** What the record shows next to the kind: the step, or the stop and the event. */
function detailOf(action: TripAction): string | null {
  if (action.type === 'step') return action.step
  if (action.type === 'stop_mark') return `${action.stop}:${action.event}`
  return null
}

const MAX_BODY_BYTES = 10_000

export async function POST(request: Request, ctx: { params: Promise<{ assignmentId: string }> }) {
  const receivedAt = new Date()

  const gate = await requireAppDriver(request, '/api/driver/v1/trips/actions', { maxBody: MAX_BODY_BYTES })
  if (!gate.ok) return gate.response
  const { driverId } = gate.session

  // Lower case, as the database returns it: the record and the hash compare the text.
  const assignmentId = (await ctx.params).assignmentId.toLowerCase()
  if (!UUID_RE.test(assignmentId)) return notAvailable()

  const read = await readJsonBody(request, MAX_BODY_BYTES)
  if (!read.ok) return read.response
  const parsed = tripActionSchema.safeParse(read.json)
  if (!parsed.success) return apiError('invalid_payload', 400)
  const action = parsed.data

  const identity = {
    driverId,
    actionId: action.actionId,
    assignmentId,
    kind: action.type,
    hash: payloadHash(action.type, assignmentId, action),
  }

  try {
    const stored = await findStoredAnswer(gate.supabase, identity)
    if (stored === 'error') return unavailable()
    if (stored === 'reused') return apiError('action_id_reused', 422)
    if (typeof stored === 'object') return send(stored)

    const found = await findOwnedAssignment(gate.supabase, driverId, assignmentId)
    if (found.kind === 'error') return unavailable()
    if (found.kind === 'none') return notAvailable()
    const { bookingId, tripToken } = found.owned

    return send(
      await runOnce(
        gate.supabase,
        { ...identity, bookingId, detail: detailOf(action), receivedAt, tapAgeMs: action.tapAgeMs },
        ({ takeover }) => execute({ supabase: gate.supabase, driverId, assignmentId, tripToken, action }, takeover),
      ),
    )
  } catch {
    console.error('[driver-api/actions] failed reason=thrown')
    return unavailable()
  }
}
