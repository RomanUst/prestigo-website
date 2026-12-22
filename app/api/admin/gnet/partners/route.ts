// GNet partner accounts for the admin "GNet" section.
// GET lists them (to_review first, then newest); POST adds one ahead of time (reviewed, source admin)
// so the next NEW carrying that account number lands on it.

import { NextResponse } from 'next/server'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import { partnerCreateSchema } from '@/lib/gnet-admin-schemas'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const PARTNER_COLUMNS =
  'id, account_number, name, contact_name, contact_email, contact_phone, note, review_state, source, is_test, created_at, updated_at'

async function guard(): Promise<{ userId: string | null } | NextResponse> {
  const { user, error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  return { userId: user?.id ?? null }
}

export async function GET() {
  const auth = await guard()
  if (auth instanceof NextResponse) return auth

  const supabase = createSupabaseServiceClient()
  const { data, error } = await supabase
    .from('gnet_partners')
    .select(PARTNER_COLUMNS)
    .order('created_at', { ascending: false })
  if (error) {
    console.error('[admin/gnet/partners.GET] read failed:', error.message)
    return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  }

  // to_review first, then newest first (sorted here so the order does not depend on the query alone).
  const rank = (state: string) => (state === 'to_review' ? 0 : 1)
  const partners = [...(data ?? [])].sort(
    (a, b) =>
      rank(a.review_state) - rank(b.review_state) ||
      new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  )
  return NextResponse.json({ partners })
}

export async function POST(request: Request) {
  const tooBig = enforceMaxBody(request, 5_000)
  if (tooBig) return tooBig

  const auth = await guard()
  if (auth instanceof NextResponse) return auth

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const parsed = partnerCreateSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload', details: parsed.error.flatten() }, { status: 422 })
  }

  const supabase = createSupabaseServiceClient()
  const { data, error } = await supabase
    .from('gnet_partners')
    .insert({ ...parsed.data, review_state: 'reviewed', source: 'admin' })
    .select(PARTNER_COLUMNS)
    .single()
  if (error) {
    if (error.code === '23505') return NextResponse.json({ error: 'duplicate_account' }, { status: 409 })
    console.error('[admin/gnet/partners.POST] insert failed:', error.message)
    return NextResponse.json({ error: 'DB insert failed' }, { status: 500 })
  }

  return NextResponse.json({ partner: data }, { status: 201 })
}
