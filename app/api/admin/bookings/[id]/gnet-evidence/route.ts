// The evidence of one partner booking for the office (Phase 100, D-25, D-27, A-07): the exchange with GNet in time order,
// every partner event, the partner's old and new values and the day the exchange log starts. Read-only, admin only, and
// loaded when the section is opened: nothing of it travels in the bookings list, to a driver or to a client. No list
// entry carries a body - those come one exchange at a time from /api/admin/gnet/exchange-log/[id].

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { loadBookingEvidence } from '@/lib/gnet-exchange-read'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const idSchema = z.string().uuid()

function answer(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await getAdminUser()
  if (error === '401') return answer({ error: 'Unauthorized' }, 401)
  if (error === '403') return answer({ error: 'Forbidden' }, 403)

  const id = idSchema.safeParse((await params).id)
  if (!id.success) return answer({ error: 'Invalid booking id' }, 400)

  const result = await loadBookingEvidence(id.data)
  if (result.status === 'failed') return answer({ error: 'DB read failed' }, 500)
  if (result.status === 'not_found') return answer({ error: 'Booking not found' }, 404)
  if (result.status === 'not_gnet') return answer({ error: 'not_gnet' }, 422)

  return answer(result.evidence)
}
