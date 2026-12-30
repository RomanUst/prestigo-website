import { requireAppDriver } from '@/lib/driver-api/guard'
import { apiError } from '@/lib/driver-api/http'

/** Phase 104 plan 104-09 (API-10): placeholder, filled in by the next commit. */
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const gate = await requireAppDriver(request, '/api/driver/v1/trips/position', { maxBody: 1_000 })
  if (!gate.ok) return gate.response
  return apiError('not_implemented', 501)
}
