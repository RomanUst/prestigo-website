// The admin-managed GNet type -> dispatched class map (D-06). GET lists it, POST adds a mapping.
// No caching anywhere: the intake route reads the table per request, so an edit takes effect at once.

import { NextResponse } from 'next/server'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import { vehicleTypeCreateSchema } from '@/lib/gnet-admin-schemas'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const TYPE_COLUMNS = 'gnet_type, vehicle_class, is_exact, note, created_at, updated_at'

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
    .from('gnet_vehicle_types')
    .select(TYPE_COLUMNS)
    .order('gnet_type', { ascending: true })
  if (error) {
    console.error('[admin/gnet/vehicle-types.GET] read failed:', error.message)
    return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  }

  return NextResponse.json({ vehicleTypes: data ?? [] })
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
  const parsed = vehicleTypeCreateSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload', details: parsed.error.flatten() }, { status: 422 })
  }

  const supabase = createSupabaseServiceClient()
  const { data, error } = await supabase
    .from('gnet_vehicle_types')
    .insert(parsed.data)
    .select(TYPE_COLUMNS)
    .single()
  if (error) {
    if (error.code === '23505') return NextResponse.json({ error: 'duplicate_type' }, { status: 409 })
    console.error('[admin/gnet/vehicle-types.POST] insert failed:', error.message)
    return NextResponse.json({ error: 'DB insert failed' }, { status: 500 })
  }

  return NextResponse.json({ vehicleType: data }, { status: 201 })
}
