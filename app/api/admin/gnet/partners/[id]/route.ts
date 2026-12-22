// Edit one GNet partner: name, contact fields, note, and mark it reviewed.
// The account number is immutable and there is no delete: a partner blocks nothing (D-02) and
// gnet_bookings.partner_id is ON DELETE RESTRICT.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import { partnerPatchSchema } from '@/lib/gnet-admin-schemas'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const idSchema = z.string().uuid()

const PARTNER_COLUMNS =
  'id, account_number, name, contact_name, contact_email, contact_phone, note, review_state, source, is_test, created_at, updated_at'

async function guard(): Promise<{ userId: string | null } | NextResponse> {
  const { user, error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  return { userId: user?.id ?? null }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const tooBig = enforceMaxBody(request, 5_000)
  if (tooBig) return tooBig

  const auth = await guard()
  if (auth instanceof NextResponse) return auth

  const id = idSchema.safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'Invalid partner id' }, { status: 400 })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const parsed = partnerPatchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload', details: parsed.error.flatten() }, { status: 422 })
  }

  const supabase = createSupabaseServiceClient()
  const { data, error } = await supabase
    .from('gnet_partners')
    .update({ ...parsed.data, updated_at: new Date().toISOString() })
    .eq('id', id.data)
    .select(PARTNER_COLUMNS)
    .maybeSingle()
  if (error) {
    console.error('[admin/gnet/partners/[id].PATCH] update failed:', error.message)
    return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
  }
  if (!data) return NextResponse.json({ error: 'Partner not found' }, { status: 404 })

  return NextResponse.json({ partner: data })
}
