import { registerDeviceSchema } from '@/shared/driver-api'
import { readJsonBody } from '@/lib/driver-api/body'
import { requireAppDriver } from '@/lib/driver-api/guard'
import { apiError, apiJson } from '@/lib/driver-api/http'

/**
 * Phase 106 plan 106-03 (PUSH-01, PUSH-07): the phone behind this app session, and the token that reaches it.
 *
 * One row per session, so signing out and disabling remove the phone with the session. A push token belongs to a phone,
 * not to a driver: it is first taken from every other row, so that a phone that changed hands never rings for the
 * driver who had it before (D-11). pushToken null means that alerts are not allowed on this phone.
 *
 * The driver and the session come from the bearer token. The push token is never logged and never sent back.
 */
export const dynamic = 'force-dynamic'

const MAX_BODY_BYTES = 1_000

export async function PUT(request: Request) {
  const gate = await requireAppDriver(request, '/api/driver/v1/device', { maxBody: MAX_BODY_BYTES })
  if (!gate.ok) return gate.response
  const { supabase } = gate
  const { driverId, sessionId } = gate.session

  const read = await readJsonBody(request, MAX_BODY_BYTES)
  if (!read.ok) return read.response
  const parsed = registerDeviceSchema.safeParse(read.json)
  if (!parsed.success) return apiError('invalid_payload', 400)
  const device = parsed.data

  try {
    // Two phones can not hold one token, but two requests of one phone can meet: the loser of the unique index tries
    // once more.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const now = new Date().toISOString()
      if (device.pushToken !== null) {
        const taken = await supabase
          .from('driver_devices')
          .update({ push_token: null, updated_at: now })
          .eq('push_token', device.pushToken)
          .neq('session_id', sessionId)
        if (taken.error) break
      }
      const saved = await supabase.from('driver_devices').upsert(
        {
          driver_id: driverId,
          session_id: sessionId,
          platform: device.platform,
          app_version: device.appVersion,
          build_number: device.buildNumber,
          push_token: device.pushToken,
          updated_at: now,
        },
        { onConflict: 'session_id' },
      )
      if (!saved.error) return apiJson({ ok: true })
      // The session ended while this request was on its way.
      if (saved.error.code === '23503') return apiError('unauthorized', 401)
      if (saved.error.code !== '23505') break
    }
  } catch {
    // Answered below.
  }
  console.error('[driver-api/device] save failed')
  return apiError('unavailable', 503)
}
