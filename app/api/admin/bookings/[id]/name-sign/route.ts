// The name sign of a booking for the office card (Backlog 999.15).
// GET reads what the sign says now, the office's own text and the default. PATCH stores the office's text; an empty
// text returns the sign to the default. CSRF (Origin) is enforced for /api/admin by middleware.
// Logs carry ids and codes only, never the text of a sign.
// Deploy order: columns exist after migration 124 is applied; do not merge before that.

import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { alertDriverOfOfficeChange } from '@/lib/driver-alerts/events'
import { enforceMaxBody } from '@/lib/request-guards'
import { NAME_SIGN_MAX, cleanNameSign, loadNameSignForOffice } from '@/lib/name-sign'

export const runtime = 'nodejs'

const idSchema = z.string().uuid()
const patchSchema = z.object({ text: z.string().max(400) }).strict()

async function guard(): Promise<NextResponse | null> {
  const { error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  return null
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guard()
  if (denied) return denied
  const id = idSchema.safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'Invalid booking id' }, { status: 400 })
  try {
    const sign = await loadNameSignForOffice(createSupabaseServiceClient(), id.data)
    if (!sign) return NextResponse.json({ error: 'booking_not_found' }, { status: 404 })
    return NextResponse.json(sign, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    console.error(`[name-sign] booking=${id.data} outcome=read_failed`)
    return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const bodyCheck = enforceMaxBody(request, 4_000)
  if (bodyCheck) return bodyCheck
  const denied = await guard()
  if (denied) return denied
  const id = idSchema.safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'Invalid booking id' }, { status: 400 })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid payload' }, { status: 422 })
  const text = cleanNameSign(parsed.data.text)
  if (text.length > NAME_SIGN_MAX) return NextResponse.json({ error: 'too_long', max: NAME_SIGN_MAX }, { status: 422 })

  const supabase = createSupabaseServiceClient()
  try {
    const current = await loadNameSignForOffice(supabase, id.data)
    if (!current) return NextResponse.json({ error: 'booking_not_found' }, { status: 404 })
    if (!current.editable) return NextResponse.json({ error: 'erased' }, { status: 409 })
    const { error } = await supabase
      .from('bookings')
      .update({ name_sign_text: text === '' ? null : text })
      .eq('id', id.data)
    if (error) throw new Error('write_failed')
    // Phase 106 (D-17): the driver holds this sign up. The text itself never goes into the alert.
    if (text !== current.officeText) {
      const at = new Date().toISOString()
      after(() => alertDriverOfOfficeChange(supabase, { bookingId: id.data, fields: ['name_sign'], at }))
    }
    const saved = await loadNameSignForOffice(supabase, id.data)
    console.log(`[name-sign] booking=${id.data} outcome=${text === '' ? 'default' : 'saved'}`)
    return NextResponse.json(saved, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    console.error(`[name-sign] booking=${id.data} outcome=failed`)
    return NextResponse.json({ error: 'DB write failed' }, { status: 500 })
  }
}
