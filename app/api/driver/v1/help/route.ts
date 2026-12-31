import { buildDriverWidgetConfig } from '@/lib/chatwoot-identity'
import { driverHelpWidgetEnv } from '@/lib/driver-help-inbox'
import { requireAppDriver } from '@/lib/driver-api/guard'
import { apiError, apiJson } from '@/lib/driver-api/http'
import { findOwnedAssignment } from '@/lib/driver-api/ownership'

/**
 * Phase 105 plan 105-13 (APP-08, T-105-23): the signed chat identity of the signed-in driver, as the cabinet's help
 * route gives it. The driver comes from the session only. ?assignmentId= names the trip the driver asks about and is
 * accepted for his own newest assignment only; without it the conversation carries DRIVER-APP.
 *
 * Reads settings and computes the hash here: no call to the chat server. Never log the name, the identifier or the hash.
 */
export const dynamic = 'force-dynamic'

const NO_TRIP = 'DRIVER-APP'

export async function GET(request: Request) {
  const gate = await requireAppDriver(request, '/api/driver/v1/help')
  if (!gate.ok) return gate.response

  const { supabase, session } = gate
  const assignmentId = new URL(request.url).searchParams.get('assignmentId')

  try {
    let bookingReference = NO_TRIP
    if (assignmentId !== null) {
      const found = await findOwnedAssignment(supabase, session.driverId, assignmentId)
      if (found.kind === 'error') return apiError('unavailable', 503)
      if (found.kind === 'none') return apiError('not_available', 409)
      const { data, error } = await supabase
        .from('bookings')
        .select('booking_reference')
        .eq('id', found.owned.bookingId)
        .maybeSingle()
      const reference = (data as { booking_reference: string | null } | null)?.booking_reference
      if (error || !reference) return apiError('unavailable', 503)
      bookingReference = reference
    }

    const { data, error } = await supabase.from('drivers').select('name').eq('id', session.driverId).maybeSingle()
    if (error || !data) return apiError('unavailable', 503)

    return apiJson(
      buildDriverWidgetConfig({
        ...driverHelpWidgetEnv(),
        driverId: session.driverId,
        driverName: (data as { name: string | null }).name,
        bookingReference,
      }),
    )
  } catch {
    console.error('[driver-api/help] failed reason=thrown')
    return apiError('unavailable', 503)
  }
}
