// The office closes a completed partner trip with the total it confirmed (Phase 97, D-13, D-14, D-22).
// gnet_close_trip stores the total as gnet_bookings.closed_total_eur (the agreed price stays as it was) and plans one
// CLOSE row; CLOSE with one all-inclusive line equal to the total is sent after the response.

import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import { deliverPlannedGnetPushes } from '@/lib/gnet-push'
import { loadGnetPushSummary } from '@/lib/gnet-booking-info'

const idSchema = z.string().uuid()

const closeSchema = z
  .object({
    total_eur: z
      .number()
      .positive()
      .max(100_000)
      .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, { message: 'At most two decimals' }),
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
  const parsed = closeSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload', details: parsed.error.flatten() }, { status: 422 })
  }
  const total = Math.round(parsed.data.total_eur * 100) / 100

  const supabase = createSupabaseServiceClient()
  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('id, status, booking_source')
    .eq('id', id.data)
    .maybeSingle()
  if (bookingError) return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  if (!booking) return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
  if (booking.booking_source !== 'gnet') return NextResponse.json({ error: 'not_gnet' }, { status: 422 })

  // The agreed price before the close, for the audit row. A failed read only loses the old value.
  const { data: gnetRow } = await supabase
    .from('gnet_bookings')
    .select('agreed_amount_eur')
    .eq('booking_id', id.data)
    .maybeSingle()
  const agreed = gnetRow?.agreed_amount_eur
  const oldValue = agreed === null || agreed === undefined ? null : String(agreed)

  const { data, error: rpcError } = await supabase.rpc('gnet_close_trip', {
    p_booking_id: id.data,
    p_total_eur: total,
  })
  if (rpcError) {
    console.error(`[admin/gnet-close] close failed booking=${id.data}${rpcError.code ? ` (${rpcError.code})` : ''}`)
    return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
  }
  const outcome = (data ?? {}) as { status?: unknown; reason?: unknown; closed_total_eur?: unknown; watchdog_key?: unknown }
  if (outcome.status !== 'planned') {
    const reason = typeof outcome.reason === 'string' ? outcome.reason : 'not_completed'
    return NextResponse.json({ error: reason }, { status: 422 })
  }

  const { error: auditError } = await supabase.from('booking_edit_audit_log').insert([
    {
      booking_id: id.data,
      field: 'gnet_close_total_eur',
      old_value: oldValue,
      new_value: total.toFixed(2),
      operator_id: auth.userId,
    },
  ])
  if (auditError) console.error('[admin/gnet-close.POST] audit insert failed:', auditError.message)

  const watchdogKey = typeof outcome.watchdog_key === 'string' ? outcome.watchdog_key : null
  after(async () => {
    try {
      await deliverPlannedGnetPushes(id.data, watchdogKey, 'after')
    } catch {
      console.error(`[admin/gnet-close] CLOSE drain failed booking=${id.data}`)
    }
  })

  const push = await loadGnetPushSummary(id.data)
  const stored = Number(outcome.closed_total_eur)
  return NextResponse.json({ ok: true, closed_total_eur: Number.isFinite(stored) ? stored : total, push })
}
