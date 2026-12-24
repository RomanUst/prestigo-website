// The price agreed with a GNet partner for one farmed-in booking.
// GET reads it; PATCH stores it (with cents). The price travels with CONFIRMED (a pending booking sends it
// when it is confirmed). After that a change repeats the furthest code GNet already has with the new price
// (an 'update' push, Phase 97 D-21): the literal CONFIRMED is never re-sent after ASSIGNED. On a completed
// trip the price is only stored, kept for the Close trip dialog (D-14); once the exchange is closed nothing
// is sent either (D-17). The answer's gnet_update says which of these happened.

import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import { eurToCzk } from '@/lib/currency'
import { pushGnetForTransition } from '@/lib/gnet-push'

const idSchema = z.string().uuid()

const patchSchema = z.object({
  amount_eur: z
    .number()
    .positive()
    .max(100_000)
    .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, { message: 'At most two decimals' }),
})

async function guard(): Promise<{ userId: string | null } | NextResponse> {
  const { user, error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  return { userId: user?.id ?? null }
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await guard()
  if (auth instanceof NextResponse) return auth

  const id = idSchema.safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'Invalid booking id' }, { status: 400 })

  const supabase = createSupabaseServiceClient()
  const { data, error } = await supabase
    .from('gnet_bookings')
    .select('agreed_amount_eur, last_push_status, last_push_error, last_pushed_at')
    .eq('booking_id', id.data)
    .maybeSingle()
  if (error) return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'Not a GNet booking' }, { status: 404 })

  return NextResponse.json({
    agreed_amount_eur: data.agreed_amount_eur === null ? null : Number(data.agreed_amount_eur),
    last_push_status: data.last_push_status,
    last_push_error: data.last_push_error,
    last_pushed_at: data.last_pushed_at,
  })
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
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
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload', details: parsed.error.flatten() }, { status: 422 })
  }
  const agreed = Math.round(parsed.data.amount_eur * 100) / 100

  const supabase = createSupabaseServiceClient()
  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('id, status, booking_source, amount_eur, amount_czk')
    .eq('id', id.data)
    .maybeSingle()
  if (bookingError) return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  if (!booking) return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
  if (booking.booking_source !== 'gnet') {
    return NextResponse.json({ error: 'Not a GNet booking' }, { status: 422 })
  }
  // A partner booking has no Prestigo money flow, so the agreed price may still be set after the trip
  // (completed). A cancelled or no-show booking carries no price to agree.
  if (booking.status === 'cancelled' || booking.status === 'no_show') {
    return NextResponse.json({ error: `${booking.status} bookings are final and cannot be edited` }, { status: 422 })
  }

  const { data: gnetRow, error: gnetError } = await supabase
    .from('gnet_bookings')
    .update({ agreed_amount_eur: agreed })
    .eq('booking_id', id.data)
    .select('id, exchange_closed_at')
  if (gnetError) return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
  if (!gnetRow || gnetRow.length === 0) return NextResponse.json({ error: 'Not a GNet booking' }, { status: 404 })

  // bookings.amount_* are whole numbers: keep them in step for the lists and the statistics.
  const amountEur = Math.round(agreed)
  const amountCzk = eurToCzk(agreed)
  const { error: updateError } = await supabase
    .from('bookings')
    .update({ amount_eur: amountEur, amount_czk: amountCzk })
    .eq('id', id.data)
  if (updateError) return NextResponse.json({ error: 'DB update failed' }, { status: 500 })

  const { error: auditError } = await supabase.from('booking_edit_audit_log').insert([
    {
      booking_id: id.data,
      field: 'partner_price_eur',
      old_value: booking.amount_eur === null || booking.amount_eur === undefined ? null : String(booking.amount_eur),
      new_value: agreed.toFixed(2),
      operator_id: auth.userId,
    },
  ])
  if (auditError) console.error('[admin/partner-price.PATCH] audit insert failed:', auditError.message)

  // What reaches GNet (D-21, D-17): closed exchange and completed trip are stored only, a booking that is not
  // confirmed yet sends the price with CONFIRMED later, anything in between repeats the furthest delivered code.
  const status = booking.status as string
  let gnetUpdate: 'queued' | 'with_confirm' | 'not_sent_completed' | 'not_sent_closed'
  if (gnetRow[0].exchange_closed_at) {
    gnetUpdate = 'not_sent_closed'
  } else if (status === 'completed') {
    gnetUpdate = 'not_sent_completed'
  } else if (status === 'pending' || status === 'unpaid') {
    gnetUpdate = 'with_confirm'
  } else {
    gnetUpdate = 'queued'
    after(() =>
      pushGnetForTransition({
        bookingId: id.data,
        bookingSource: 'gnet',
        status,
        amountEur,
        logTag: '[partner-price:gnet-push]',
        kind: 'update',
      }),
    )
  }

  return NextResponse.json({ ok: true, agreed_amount_eur: agreed, amount_eur: amountEur, amount_czk: amountCzk, gnet_update: gnetUpdate })
}
