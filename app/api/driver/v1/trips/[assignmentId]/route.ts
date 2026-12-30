import { requireAppDriver } from '@/lib/driver-api/guard'
import { apiError } from '@/lib/driver-api/http'

/** Phase 104 plan 104-06 (API-03): placeholder, the behaviour follows. */
export const dynamic = 'force-dynamic'

export async function GET(request: Request, _ctx: { params: Promise<{ assignmentId: string }> }) {
  const gate = await requireAppDriver(request, '/api/driver/v1/read')
  if (!gate.ok) return gate.response
  return apiError('not_implemented', 501)
}
