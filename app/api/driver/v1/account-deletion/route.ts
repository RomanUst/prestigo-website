import { requireAppDriver } from '@/lib/driver-api/guard'
import { apiError, apiJson } from '@/lib/driver-api/http'
import { requestDriverDeletion } from '@/lib/driver-deletion'

/**
 * Phase 105 plan 105-13 (APP-11, T-105-24): the driver asks to have his account deleted. The office is told once,
 * however often he asks, and the account stays open until the office acts. The driver comes from the session and the
 * body is never read. The store reviewers' demo driver gets the same answer and nothing is stored or sent.
 */
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const gate = await requireAppDriver(request, '/api/driver/v1/account-deletion', { maxBody: 1_000 })
  if (!gate.ok) return gate.response

  const { supabase, session } = gate
  const nowMs = Date.now()

  try {
    const { data, error } = await supabase.from('drivers').select('is_demo').eq('id', session.driverId).maybeSingle()
    if (error || !data) return apiError('unavailable', 503)
    if ((data as { is_demo: boolean }).is_demo) return apiJson({ ok: true, requestedAt: new Date(nowMs).toISOString() })

    const stored = await requestDriverDeletion(supabase, session.driverId, nowMs)
    return stored ? apiJson({ ok: true, requestedAt: stored.requestedAt }) : apiError('unavailable', 503)
  } catch {
    console.error('[driver-api/account-deletion] failed reason=thrown')
    return apiError('unavailable', 503)
  }
}
