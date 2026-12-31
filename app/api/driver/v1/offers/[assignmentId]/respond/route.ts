import { respondToOffer, type OfferAction } from '@/lib/driver-offer'
import { IN_PROGRESS_BOOKING_STATUSES, TERMINAL_BOOKING_STATUSES, type BookingStatus } from '@/lib/booking-status'
import { readJsonBody } from '@/lib/driver-api/body'
import { requireAppDriver } from '@/lib/driver-api/guard'
import { apiError, apiJson } from '@/lib/driver-api/http'
import { findOwnedAssignment } from '@/lib/driver-api/ownership'
import { findStoredAnswer, payloadHash, runOnce, type Answer, type Executed } from '@/lib/driver-api/replay'
import { offerRespondSchema } from '@/shared/driver-api'

/**
 * Phase 104 plan 104-07 (API-04, API-05): a driver accepts or declines an offer from the app, once.
 *
 * Order: guard, id, body, the stored answer of this action id, ownership, then the run through the one accept / decline
 * path of the cabinet and the emailed link. The mails come from the run that made the change and from no other.
 *
 * A phone that lost the answer and asks again, with the same action id or a new one, is told that the offer already is
 * what the driver wanted, not that it is gone.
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

type ServiceClient = Parameters<typeof findOwnedAssignment>[0]

/**
 * Whether the office took this assignment away (a switched-off vehicle declines it and sets released_at). Such a
 * "declined" is not the driver's own answer. Null when it cannot be read.
 */
async function takenBack(supabase: ServiceClient, assignmentId: string): Promise<boolean | null> {
  const { data, error } = await supabase
    .from('driver_assignments')
    .select('released_at')
    .eq('id', assignmentId)
    .maybeSingle()
  if (error) return null
  return Boolean((data as { released_at?: string | null } | null)?.released_at)
}

/**
 * Whether the offer can no longer be answered because the trip has started or is over. Null when it cannot be read. The
 * rule is the offer code's own.
 */
async function startedOrOver(supabase: ServiceClient, bookingId: string): Promise<boolean | null> {
  const { data, error } = await supabase.from('bookings').select('status').eq('id', bookingId).maybeSingle()
  const status = (data as { status?: BookingStatus } | null)?.status
  if (error || !status) return null
  return IN_PROGRESS_BOOKING_STATUSES.has(status) || TERMINAL_BOOKING_STATUSES.has(status)
}

async function execute(
  supabase: ServiceClient,
  driverId: string,
  assignmentId: string,
  answer: OfferAction,
  takeover: boolean,
): Promise<Executed> {
  const result = await respondToOffer(supabase, {
    action: answer,
    caller: { kind: 'session', driverId, assignmentId },
  })
  if (result.ok) {
    return { status: 200, body: { ok: true, assignmentId: result.assignmentId }, effects: result.runEffects }
  }

  // Refused. When the assignment already is what was asked for, the driver's answer is in: an earlier tap, the
  // cabinet or the emailed link made it, and this call has no effect.
  const again = await findOwnedAssignment(supabase, driverId, assignmentId)
  if (again.kind === 'error') return { status: 503, body: { error: 'unavailable' }, keep: false }
  if (again.kind === 'ok' && again.owned.status === answer) {
    const released = answer === 'declined' ? await takenBack(supabase, assignmentId) : false
    if (released === null) return { status: 503, body: { error: 'unavailable' }, keep: false }
    if (!released) {
      return { status: 200, body: { ok: true, assignmentId, replay: true }, ...(takeover ? { doneBefore: true } : {}) }
    }
  }
  // The offer code cannot tell a refusal from a failed read. An offer that is still his and still open was not refused:
  // the app must send the answer again.
  if (again.kind === 'ok' && again.owned.status === 'pending' && !(await startedOrOver(supabase, again.owned.bookingId))) {
    return { status: 503, body: { error: 'unavailable' }, keep: false }
  }
  // A real refusal. Nothing was run, so nothing is recorded.
  return { status: 409, body: { error: 'not_available' }, keep: false }
}

const MAX_BODY_BYTES = 1_000

export async function POST(request: Request, ctx: { params: Promise<{ assignmentId: string }> }) {
  const receivedAt = new Date()

  const gate = await requireAppDriver(request, '/api/driver/v1/offers/respond', { maxBody: MAX_BODY_BYTES })
  if (!gate.ok) return gate.response
  const { driverId } = gate.session

  // Lower case, as the database returns it: the record and the hash compare the text.
  const assignmentId = (await ctx.params).assignmentId.toLowerCase()
  if (!UUID_RE.test(assignmentId)) return notAvailable()

  const read = await readJsonBody(request, MAX_BODY_BYTES)
  if (!read.ok) return read.response
  const parsed = offerRespondSchema.safeParse(read.json)
  if (!parsed.success) return apiError('invalid_payload', 400)
  const { action: answer, actionId, tapAgeMs } = parsed.data

  const kind = answer === 'accepted' ? 'offer_accepted' : 'offer_declined'
  const identity = { driverId, actionId, assignmentId, kind, hash: payloadHash(kind, assignmentId, parsed.data) } as const

  try {
    const stored = await findStoredAnswer(gate.supabase, identity)
    if (stored === 'error') return unavailable()
    if (stored === 'reused') return apiError('action_id_reused', 422)
    if (typeof stored === 'object') return send(stored)

    const found = await findOwnedAssignment(gate.supabase, driverId, assignmentId)
    if (found.kind === 'error') return unavailable()
    if (found.kind === 'none') return notAvailable()

    return send(
      await runOnce(
        gate.supabase,
        { ...identity, bookingId: found.owned.bookingId, detail: null, receivedAt, tapAgeMs },
        ({ takeover }) => execute(gate.supabase, driverId, assignmentId, answer, takeover),
      ),
    )
  } catch {
    console.error('[driver-api/offers] respond failed reason=thrown')
    return unavailable()
  }
}
