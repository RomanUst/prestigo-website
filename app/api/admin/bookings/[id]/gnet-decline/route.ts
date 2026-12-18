// The office declines a received partner reservation with a reason (Phase 97, D-01..D-04, STAT-09).
// gnet_decline_reservation moves the booking pending -> cancelled and plans one REJECT in a single transaction; the
// REJECT itself is sent after the response. A decline is final: there is no route that undoes it (D-04). The comment is
// plain text, cut to one line of 300 characters, stored and sent as typed.

import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import { deliverPlannedGnetPushes } from '@/lib/gnet-push'
import { loadGnetPushSummary } from '@/lib/gnet-booking-info'
import { DECLINE_REASON_CODES, sanitizeDeclineComment } from '@/lib/gnet-push-state'

const idSchema = z.string().uuid()

const declineSchema = z
  .object({
    reason: z.enum(DECLINE_REASON_CODES),
    comment: z.string().max(2000).optional(),
  })
  .strict()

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

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const parsed = declineSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload', details: parsed.error.flatten() }, { status: 422 })
  }

  const supabase = createSupabaseServiceClient()
  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('id, status, booking_source')
    .eq('id', id.data)
    .maybeSingle()
  if (bookingError) return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  if (!booking) return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
  if (booking.booking_source !== 'gnet') return NextResponse.json({ error: 'not_gnet' }, { status: 422 })

  const { data, error: rpcError } = await supabase.rpc('gnet_decline_reservation', {
    p_booking_id: id.data,
    p_reason_code: parsed.data.reason,
    p_comment: sanitizeDeclineComment(parsed.data.comment),
    p_actor_id: auth.userId,
  })
  if (rpcError) {
    console.error(`[admin/gnet-decline] decline failed booking=${id.data}${rpcError.code ? ` (${rpcError.code})` : ''}`)
    return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
  }
  const outcome = (data ?? {}) as {
    status?: unknown
    reason?: unknown
    booking_reference?: unknown
    watchdog_key?: unknown
  }
  if (outcome.status !== 'declined') {
    const reason = typeof outcome.reason === 'string' ? outcome.reason : 'not_pending'
    return NextResponse.json({ error: reason }, { status: reason === 'already_declined' ? 409 : 422 })
  }

  const { error: auditError } = await supabase.from('booking_edit_audit_log').insert([
    {
      booking_id: id.data,
      field: 'gnet_decline',
      old_value: null,
      new_value: parsed.data.reason,
      operator_id: auth.userId,
    },
  ])
  if (auditError) console.error('[admin/gnet-decline.POST] audit insert failed:', auditError.message)

  const watchdogKey = typeof outcome.watchdog_key === 'string' ? outcome.watchdog_key : null
  after(async () => {
    try {
      await deliverPlannedGnetPushes(id.data, watchdogKey, 'after')
    } catch {
      console.error(`[admin/gnet-decline] REJECT drain failed booking=${id.data}`)
    }
  })

  const push = await loadGnetPushSummary(id.data)
  return NextResponse.json({
    ok: true,
    status: 'cancelled',
    booking_reference: typeof outcome.booking_reference === 'string' ? outcome.booking_reference : null,
    push,
  })
}
