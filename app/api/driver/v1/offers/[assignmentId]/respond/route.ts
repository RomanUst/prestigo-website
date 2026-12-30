import { requireAppDriver } from '@/lib/driver-api/guard'
import { apiError } from '@/lib/driver-api/http'

// Phase 104 plan 104-07: placeholder of the RED commit, every answer is refused as not built.
export const dynamic = 'force-dynamic'

export async function POST(request: Request, _ctx: { params: Promise<{ assignmentId: string }> }) {
  const gate = await requireAppDriver(request, '/api/driver/v1/offers/respond', { maxBody: 1_000 })
  if (!gate.ok) return gate.response
  return apiError('not_built', 501)
}
