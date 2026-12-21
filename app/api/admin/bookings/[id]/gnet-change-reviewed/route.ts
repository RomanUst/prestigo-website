// "Reviewed" for one partner booking (Phase 99, D-16): one staff press clears every unreviewed partner event of the
// booking (changed, refused cancel, refused update, price check). The driver's "Seen" state and "Cancelled by partner"
// are not touched (D-13, D-17).
//
// The write is public.gnet_partner_mark_reviewed (migration 116), which puts the partner_reviewed history row in the
// same transaction, so a mark is never cleared without a trace (D-15, D-16). The operator id comes only from the admin
// session: no request body field is read. CSRF (Origin) is enforced for /api/admin by middleware.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import { loadPartnerChangeSummary } from '@/lib/gnet-booking-info'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const idSchema = z.string().uuid()

async function guard(): Promise<{ userId: string | null } | NextResponse> {
  const { user, error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  return { userId: user?.id ?? null }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const bodyCheck = enforceMaxBody(request, 2_000)
  if (bodyCheck) return bodyCheck

  const auth = await guard()
  if (auth instanceof NextResponse) return auth

  const id = idSchema.safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'Invalid booking id' }, { status: 400 })

  const supabase = createSupabaseServiceClient()
  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('id, booking_source')
    .eq('id', id.data)
    .maybeSingle()
  if (bookingError) return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  if (!booking) return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
  if (booking.booking_source !== 'gnet') return NextResponse.json({ error: 'not_gnet' }, { status: 422 })

  const { data, error: rpcError } = await supabase.rpc('gnet_partner_mark_reviewed', {
    p_booking_id: id.data,
    p_operator_id: auth.userId,
  })
  if (rpcError) {
    console.error(
      `[admin/gnet-change-reviewed] mark failed booking=${id.data}${rpcError.code ? ` (${rpcError.code})` : ''}`,
    )
    return NextResponse.json({ error: 'review_failed' }, { status: 500 })
  }
  const count = (data as { count?: unknown } | null)?.count

  // Display data: a failed read answers null, the press itself is already stored.
  const partnerChanges = await loadPartnerChangeSummary(id.data)
  return NextResponse.json({ ok: true, reviewed: typeof count === 'number' ? count : 0, partnerChanges })
}
