// The office sends a corrected CLOSE for a partner trip that was already closed (Phase 98, D-19, D-21, D-22).
// Same body as the first close: {base_eur, minutes}. The server rebuilds the lines from the stored rate of the booked class
// and the stored free minutes, gnet_close_correct recomputes the total in SQL, refuses it unless the exchange was closed by
// CLOSE and no more than 30 days have passed, and stores the next version. Every version stays listed; a correction can be
// sent any number of times inside the window. The corrected CLOSE goes out after the response.

import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import { deliverPlannedGnetPushes } from '@/lib/gnet-push'
import { loadGnetPushSummary } from '@/lib/gnet-booking-info'
import { closeBodyErrorCode, closeBodySchema, closeLinesFromBody, loadCloseContext } from '@/lib/gnet-close-data'
import { closeLinesToDbJson, correctionDropsWaiting, versionBeingCorrected } from '@/lib/gnet-close-lines'

const idSchema = z.string().uuid()

async function guard(): Promise<{ userId: string | null; actor: string | null } | NextResponse> {
  const { user, error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const email = typeof user?.email === 'string' && user.email !== '' ? user.email : null
  const actor = (email ?? user?.id ?? null)?.slice(0, 254) ?? null
  return { userId: user?.id ?? null, actor }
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
  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('id, status, booking_source')
    .eq('id', id.data)
    .maybeSingle()
  if (bookingError) return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  if (!booking) return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
  if (booking.booking_source !== 'gnet') return NextResponse.json({ error: 'not_gnet' }, { status: 422 })

  let context
  try {
    context = await loadCloseContext(supabase, id.data)
  } catch {
    console.error(`[admin/gnet-close-correct] context read failed booking=${id.data}`)
    return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  }
  if (!context) return NextResponse.json({ error: 'Booking not found' }, { status: 404 })

  // D-21: only an exchange closed by CLOSE can be corrected, and only inside the 30 days. The RPC checks both again under
  // the booking lock; this answers early without building lines.
  if (context.exchangeClosedCode !== 'CLOSE') return NextResponse.json({ error: 'not_closed' }, { status: 422 })
  if (context.correctableUntil === null || Date.now() > Date.parse(context.correctableUntil)) {
    return NextResponse.json({ error: 'window_over' }, { status: 422 })
  }

  // IN-04: with the waiting rate of the booked class unset, a correction would be sent base-only and silently drop the
  // charged waiting lines of the version it replaces. Refuse it (D-17, D-25: no stale rate); the office sets the rate and
  // corrects again inside the window. Nothing is written.
  if (correctionDropsWaiting(context.rateEur, versionBeingCorrected(context.versions, context.inForceVersion))) {
    return NextResponse.json({ error: 'waiting_rate_missing' }, { status: 422 })
  }

  const built = closeLinesFromBody(context, parsed.data)
  if (!built.ok) return NextResponse.json({ error: built.error }, { status: 422 })

  // The total before the correction, for the audit row: the newest version stored.
  const previous = context.versions.length > 0 ? context.versions[context.versions.length - 1] : null

  const { data, error: rpcError } = await supabase.rpc('gnet_close_correct', {
    p_booking_id: id.data,
    p_base_eur: built.baseCents / 100,
    p_lines: closeLinesToDbJson(built.lines),
    p_actor: auth.actor,
  })
  if (rpcError) {
    console.error(`[admin/gnet-close-correct] failed booking=${id.data}${rpcError.code ? ` (${rpcError.code})` : ''}`)
    return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
  }
  const outcome = (data ?? {}) as {
    status?: unknown
    reason?: unknown
    version?: unknown
    closed_total_eur?: unknown
    correctable_until?: unknown
    watchdog_key?: unknown
  }
  if (outcome.status !== 'planned') {
    const reason = typeof outcome.reason === 'string' ? outcome.reason : 'not_closed'
    return NextResponse.json({ error: reason }, { status: 422 })
  }

  const total = built.totalCents / 100
  const stored = Number(outcome.closed_total_eur)
  const storedTotal = Number.isFinite(stored) ? stored : total
  const version = Number(outcome.version)
  const { error: auditError } = await supabase.from('booking_edit_audit_log').insert([
    {
      booking_id: id.data,
      field: 'gnet_close_correct',
      old_value: previous ? previous.totalEur.toFixed(2) : null,
      new_value: `v${Number.isInteger(version) ? version : '?'} ${storedTotal.toFixed(2)}`,
      operator_id: auth.userId,
    },
  ])
  if (auditError) console.error('[admin/gnet-close-correct] audit insert failed:', auditError.message)

  const watchdogKey = typeof outcome.watchdog_key === 'string' ? outcome.watchdog_key : null
  after(async () => {
    try {
      await deliverPlannedGnetPushes(id.data, watchdogKey, 'after')
    } catch {
      console.error(`[admin/gnet-close-correct] CLOSE drain failed booking=${id.data}`)
    }
  })

  const push = await loadGnetPushSummary(id.data)
  return NextResponse.json({
    ok: true,
    version: Number.isInteger(version) ? version : null,
    closed_total_eur: storedTotal,
    correctable_until: typeof outcome.correctable_until === 'string' ? outcome.correctable_until : context.correctableUntil,
    push,
  })
}
