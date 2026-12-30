import { alertSeenSchema } from '@/shared/driver-api'
import { loadedAt, markAlertOpened, markTripsSeen } from '@/lib/driver-alerts/seen'
import { readJsonBody } from '@/lib/driver-api/body'
import { requireAppDriver } from '@/lib/driver-api/guard'
import { apiError, apiJson } from '@/lib/driver-api/http'

/**
 * Phase 106 plan 106-03 (PUSH-04, PUSH-05): the app says that an alert was opened, or that offers or a trip were on the
 * screen. Only alerts of the signed-in driver are marked. An unknown id and somebody else's get the same answer as a
 * known one.
 */
export const dynamic = 'force-dynamic'

// 50 ids of 39 characters, and the rest.
const MAX_BODY_BYTES = 3_000

export async function POST(request: Request) {
  const receivedAt = Date.now()
  const gate = await requireAppDriver(request, '/api/driver/v1/alerts/seen', { maxBody: MAX_BODY_BYTES })
  if (!gate.ok) return gate.response
  const { driverId } = gate.session

  const read = await readJsonBody(request, MAX_BODY_BYTES)
  if (!read.ok) return read.response
  const parsed = alertSeenSchema.safeParse(read.json)
  if (!parsed.success) return apiError('invalid_payload', 400)
  const seen = parsed.data

  const saved =
    seen.via === 'opened'
      ? await markAlertOpened(gate.supabase, driverId, seen.alertId)
      : await markTripsSeen(gate.supabase, driverId, seen.assignmentIds, loadedAt(receivedAt, seen.loadedAgeMs))
  return saved ? apiJson({ ok: true }) : apiError('unavailable', 503)
}
