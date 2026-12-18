// The office's "Show to driver" switch for one partner note of a GNet booking (Phase 96, D-08..D-10, NOTE-02).
// PATCH changes visible_to_driver of one note through ONE database call, rpc('admin_set_note_visibility'): the flag and
// its booking_edit_audit_log row commit together (WR-10), so a switch that reaches the driver always has its record and
// a database error changes nothing. The call carries the note text the office is looking at and the function refuses
// when the stored text differs (the partner changed it meanwhile): HTTP 409 note_changed (CR-01 at the switch).
// The affiliate note and the name sign can never be switched here: the schema refuses them (422) and the function
// refuses them again (not_found -> 404); the database CHECK booking_notes_affiliate_hidden_check is the last line.
// CSRF (Origin) is enforced for /api/admin by middleware.
// Logs carry ids and codes only, never a note body or a partner name.
// Deploy order: the function exists after migration 110 is applied (plan 96-24); do not merge before that.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'

const idSchema = z.string().uuid()

// Scopes the office may switch. 'affiliate' and 'name_sign' are deliberately not in this list.
const patchSchema = z
  .object({
    scope: z.enum(['trip', 'pickup', 'dropoff', 'stop', 'driver', 'other']),
    stop_position: z.number().int().min(1).max(20).optional(),
    visible_to_driver: z.boolean(),
    // The note text the office saw; the function compares it with the stored text under the content lock (CR-01).
    body: z.string().min(1).max(4000),
  })
  .refine((v) => (v.scope === 'stop') === (v.stop_position !== undefined), {
    message: 'stop_position is required for a stop note and not allowed for any other note',
    path: ['stop_position'],
  })

async function guard(): Promise<{ userId: string | null } | NextResponse> {
  const { user, error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  return { userId: user?.id ?? null }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // 1. Body size
  const bodyCheck = enforceMaxBody(request, 16_000)
  if (bodyCheck) return bodyCheck

  // 2. Admin guard
  const auth = await guard()
  if (auth instanceof NextResponse) return auth

  // 3. Booking id
  const id = idSchema.safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'Invalid booking id' }, { status: 400 })

  // 4. Two-step parse: unparseable body is 400, a schema violation is 422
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
  const { scope, visible_to_driver: visible, body: expectedBody } = parsed.data
  const stopPosition = scope === 'stop' ? (parsed.data.stop_position ?? null) : null

  const supabase = createSupabaseServiceClient()

  // 5. The booking exists and came from GNet
  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('id, booking_source')
    .eq('id', id.data)
    .maybeSingle()
  if (bookingError) return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  if (!booking) return NextResponse.json({ error: 'booking_not_found' }, { status: 404 })
  if (booking.booking_source !== 'gnet') return NextResponse.json({ error: 'not_gnet' }, { status: 422 })

  // 6. One call: the function locks the note, compares the text, writes the flag and the audit row in one transaction
  let answer: unknown
  try {
    const { data, error } = await supabase.rpc('admin_set_note_visibility', {
      p_booking_id: id.data,
      p_scope: scope,
      p_stop_position: stopPosition,
      p_expected_body: expectedBody,
      p_visible: visible,
      p_operator_id: auth.userId,
    })
    if (error) {
      console.error('[admin/booking-notes.PATCH] switch failed:', error.code ?? 'unknown')
      return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
    }
    answer = data
  } catch {
    console.error('[admin/booking-notes.PATCH] switch threw')
    return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
  }

  const status = (answer as { status?: unknown } | null)?.status
  if (status === 'not_found') return NextResponse.json({ error: 'note_not_found' }, { status: 404 })
  if (status === 'changed') return NextResponse.json({ error: 'note_changed' }, { status: 409 })
  if (status === 'updated') {
    return NextResponse.json({ success: true, scope, stop_position: stopPosition, visible_to_driver: visible })
  }
  if (status === 'unchanged') {
    const stored = (answer as { visible_to_driver?: unknown }).visible_to_driver
    return NextResponse.json({
      success: true,
      scope,
      stop_position: stopPosition,
      visible_to_driver: typeof stored === 'boolean' ? stored : visible,
    })
  }
  console.error('[admin/booking-notes.PATCH] unexpected answer')
  return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
}
