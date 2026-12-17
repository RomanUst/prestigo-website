// The office's "Show to driver" switch for one partner note of a GNet booking (Phase 96, D-08..D-10, NOTE-02).
// PATCH changes visible_to_driver of one note and writes one audit row. The affiliate note and the name sign can never
// be switched here: the schema refuses them (422) and the update query excludes them a second time; the database CHECK
// booking_notes_affiliate_hidden_check is the last line. CSRF (Origin) is enforced for /api/admin by middleware.
// Logs carry ids and codes only, never a note body or a partner name.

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
  const bodyCheck = enforceMaxBody(request, 2_000)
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
  const { scope, visible_to_driver: visible } = parsed.data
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

  // 6. The note exists on THIS booking (read scoped by booking_id, so another booking's note is unreachable)
  const noteQuery = supabase
    .from('booking_notes')
    .select('id, visible_to_driver')
    .eq('booking_id', id.data)
    .eq('scope', scope)
  const { data: note, error: noteError } = await (stopPosition === null
    ? noteQuery.is('stop_position', null)
    : noteQuery.eq('stop_position', stopPosition)
  ).maybeSingle()
  if (noteError) return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  if (!note) return NextResponse.json({ error: 'note_not_found' }, { status: 404 })

  // 7. Update by note id; the two excluded scopes are filtered again here whatever the schema let through
  const { data: updated, error: updateError } = await supabase
    .from('booking_notes')
    .update({ visible_to_driver: visible })
    .eq('id', note.id)
    .neq('scope', 'affiliate')
    .neq('scope', 'name_sign')
    .select('id')
  if (updateError) {
    console.error('[admin/booking-notes.PATCH] update failed:', updateError.message)
    return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
  }
  if (!updated || updated.length === 0) return NextResponse.json({ error: 'note_not_found' }, { status: 404 })

  // 8. Audit: who changed what, from and to. Nothing to record when the value did not change.
  if (note.visible_to_driver !== visible) {
    const field = scope === 'stop' ? `note_visibility:stop:${stopPosition}` : `note_visibility:${scope}`
    const { error: auditError } = await supabase.from('booking_edit_audit_log').insert([
      {
        booking_id: id.data,
        field,
        old_value: note.visible_to_driver ? 'on' : 'off',
        new_value: visible ? 'on' : 'off',
        operator_id: auth.userId,
      },
    ])
    if (auditError) console.error('[admin/booking-notes.PATCH] audit insert failed:', auditError.message)
  }

  return NextResponse.json({ success: true, scope, stop_position: stopPosition, visible_to_driver: visible })
}
