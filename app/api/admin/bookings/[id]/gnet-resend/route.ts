// "Send again" for one partner booking (Phase 97, D-12, STAT-10).
// Resets every undelivered status code of the booking to pending (gnet_push_manual_resend: a delivered code is never
// touched), then drains the ledger once, in order, and answers what was sent, where the drain stopped and the fresh
// push summary. The drain is awaited, so with GNet hanging the answer waits for at most one 10-second call.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import { deliverPlannedGnetPushes, type GnetDrainResult } from '@/lib/gnet-push'
import { loadGnetPushSummary } from '@/lib/gnet-booking-info'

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
    .select('id, status, booking_source')
    .eq('id', id.data)
    .maybeSingle()
  if (bookingError) return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  if (!booking) return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
  if (booking.booking_source !== 'gnet') return NextResponse.json({ error: 'not_gnet' }, { status: 422 })

  const { data: reset, error: rpcError } = await supabase.rpc('gnet_push_manual_resend', { p_booking_id: id.data })
  if (rpcError) {
    console.error(`[admin/gnet-resend] reset failed booking=${id.data}${rpcError.code ? ` (${rpcError.code})` : ''}`)
    return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
  }
  const outcome = (reset ?? {}) as { status?: unknown; watchdog_key?: unknown }
  if (outcome.status === 'closed') return NextResponse.json({ error: 'exchange_closed' }, { status: 422 })
  if (outcome.status === 'no_row') return NextResponse.json({ error: 'not_gnet' }, { status: 422 })
  if (outcome.status !== 'queued') return NextResponse.json({ error: 'nothing_to_send' }, { status: 422 })

  const watchdogKey = typeof outcome.watchdog_key === 'string' ? outcome.watchdog_key : null
  let drain: GnetDrainResult
  try {
    drain = await deliverPlannedGnetPushes(id.data, watchdogKey, 'manual')
  } catch {
    // The engine never throws; a stub or an unexpected fault must still leave the office with an answer.
    console.error(`[admin/gnet-resend] drain failed booking=${id.data}`)
    drain = { sent: [], stop: { reason: 'error' } }
  }

  const { error: auditError } = await supabase.from('booking_edit_audit_log').insert([
    {
      booking_id: id.data,
      field: 'gnet_resend',
      old_value: null,
      new_value: drain.sent.length > 0 ? drain.sent.join(',') : 'none',
      operator_id: auth.userId,
    },
  ])
  if (auditError) console.error('[admin/gnet-resend.POST] audit insert failed:', auditError.message)

  const push = await loadGnetPushSummary(id.data)
  return NextResponse.json({ ok: true, sent: drain.sent, stop: drain.stop, push })
}
