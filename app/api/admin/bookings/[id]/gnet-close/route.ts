// The office closes a completed partner trip with a base price and waiting lines (Phase 98, D-15..D-19, D-22).
// GET answers the close context: the prefill, the driver's stop marks with positions, the pickup waiting and every CLOSE
// version. POST takes only {base_eur, minutes}: the server rebuilds the lines from the stored rate of the booked class and
// the stored free minutes, and gnet_close_trip_lines recomputes the total again in SQL, so an amount typed in the browser
// is never trusted (D-19). CLOSE with the base line and one line per waiting charge is sent after the response.

import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import { deliverPlannedGnetPushes } from '@/lib/gnet-push'
import { loadGnetPushSummary } from '@/lib/gnet-booking-info'
import { closeBodyErrorCode, closeBodySchema, closeLinesFromBody, loadCloseContext } from '@/lib/gnet-close-data'
import { closeLinesToDbJson } from '@/lib/gnet-close-lines'

const idSchema = z.string().uuid()

async function guard(): Promise<{ userId: string | null; actor: string | null } | NextResponse> {
  const { user, error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const email = typeof user?.email === 'string' && user.email !== '' ? user.email : null
  const actor = (email ?? user?.id ?? null)?.slice(0, 254) ?? null
  return { userId: user?.id ?? null, actor }
}

/** The booking row the routes pre-read: missing is 404, a site booking is 422 not_gnet. */
async function readPartnerBooking(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  bookingId: string,
): Promise<NextResponse | null> {
  const { data: booking, error } = await supabase
    .from('bookings')
    .select('id, status, booking_source')
    .eq('id', bookingId)
    .maybeSingle()
  if (error) return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  if (!booking) return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
  if (booking.booking_source !== 'gnet') return NextResponse.json({ error: 'not_gnet' }, { status: 422 })
  return null
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await guard()
  if (auth instanceof NextResponse) return auth

  const id = idSchema.safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'Invalid booking id' }, { status: 400 })

  const supabase = createSupabaseServiceClient()
  const refused = await readPartnerBooking(supabase, id.data)
  if (refused) return refused

  let context
  try {
    context = await loadCloseContext(supabase, id.data)
  } catch {
    console.error(`[admin/gnet-close.GET] context read failed booking=${id.data}`)
    return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  }
  if (!context) return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
  // The answer carries the driver's positions: never cached.
  return NextResponse.json(context, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const bodyCheck = enforceMaxBody(request, 4_000)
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
  const parsed = closeBodySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: closeBodyErrorCode(parsed.error), details: parsed.error.flatten() },
      { status: 422 },
    )
  }

  const supabase = createSupabaseServiceClient()
  const refused = await readPartnerBooking(supabase, id.data)
  if (refused) return refused

  let context
  try {
    context = await loadCloseContext(supabase, id.data)
  } catch {
    console.error(`[admin/gnet-close.POST] context read failed booking=${id.data}`)
    return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  }
  if (!context) return NextResponse.json({ error: 'Booking not found' }, { status: 404 })

  const built = closeLinesFromBody(context, parsed.data)
  if (!built.ok) return NextResponse.json({ error: built.error }, { status: 422 })

  // The agreed price before the close, for the audit row. A failed read only loses the old value.
  const { data: gnetRow } = await supabase
    .from('gnet_bookings')
    .select('agreed_amount_eur')
    .eq('booking_id', id.data)
    .maybeSingle()
  const agreed = gnetRow?.agreed_amount_eur
  const oldValue = agreed === null || agreed === undefined ? null : String(agreed)

  const { data, error: rpcError } = await supabase.rpc('gnet_close_trip_lines', {
    p_booking_id: id.data,
    p_base_eur: built.baseCents / 100,
    p_lines: closeLinesToDbJson(built.lines),
    p_actor: auth.actor,
  })
  if (rpcError) {
    console.error(`[admin/gnet-close] close failed booking=${id.data}${rpcError.code ? ` (${rpcError.code})` : ''}`)
    return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
  }
  const outcome = (data ?? {}) as {
    status?: unknown
    reason?: unknown
    version?: unknown
    closed_total_eur?: unknown
    watchdog_key?: unknown
  }
  if (outcome.status !== 'planned') {
    const reason = typeof outcome.reason === 'string' ? outcome.reason : 'not_completed'
    return NextResponse.json({ error: reason }, { status: 422 })
  }

  const total = built.totalCents / 100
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
  const version = Number(outcome.version)
  return NextResponse.json({
    ok: true,
    closed_total_eur: Number.isFinite(stored) ? stored : total,
    version: Number.isInteger(version) ? version : 1,
    push,
  })
}
