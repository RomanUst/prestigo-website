// Edit or remove one GNet type mapping. The type itself (primary key) is immutable.
// Removing a row makes the webhook refuse that type (D-07); existing bookings keep their snapshot.

import { NextResponse } from 'next/server'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import { GNET_TYPE_RE, vehicleTypePatchSchema } from '@/lib/gnet-admin-schemas'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const TYPE_COLUMNS = 'gnet_type, vehicle_class, is_exact, note, created_at, updated_at'

type Ctx = { params: Promise<{ type: string }> }

async function guard(): Promise<{ userId: string | null } | NextResponse> {
  const { user, error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  return { userId: user?.id ?? null }
}

function parseType(raw: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(raw)
  } catch {
    return null
  }
  return GNET_TYPE_RE.test(decoded) ? decoded : null
}

export async function PATCH(request: Request, { params }: Ctx) {
  const tooBig = enforceMaxBody(request, 5_000)
  if (tooBig) return tooBig

  const auth = await guard()
  if (auth instanceof NextResponse) return auth

  const type = parseType((await params).type)
  if (!type) return NextResponse.json({ error: 'Invalid vehicle type' }, { status: 400 })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const parsed = vehicleTypePatchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload', details: parsed.error.flatten() }, { status: 422 })
  }

  const supabase = createSupabaseServiceClient()
  const { data, error } = await supabase
    .from('gnet_vehicle_types')
    .update({ ...parsed.data, updated_at: new Date().toISOString() })
    .eq('gnet_type', type)
    .select(TYPE_COLUMNS)
    .maybeSingle()
  if (error) {
    console.error('[admin/gnet/vehicle-types/[type].PATCH] update failed:', error.message)
    return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
  }
  if (!data) return NextResponse.json({ error: 'Vehicle type not found' }, { status: 404 })

  return NextResponse.json({ vehicleType: data })
}

export async function DELETE(_request: Request, { params }: Ctx) {
  const auth = await guard()
  if (auth instanceof NextResponse) return auth

  const type = parseType((await params).type)
  if (!type) return NextResponse.json({ error: 'Invalid vehicle type' }, { status: 400 })

  const supabase = createSupabaseServiceClient()
  const { data, error } = await supabase
    .from('gnet_vehicle_types')
    .delete()
    .eq('gnet_type', type)
    .select('gnet_type')
  if (error) {
    console.error('[admin/gnet/vehicle-types/[type].DELETE] delete failed:', error.message)
    return NextResponse.json({ error: 'DB delete failed' }, { status: 500 })
  }
  if (!data || data.length === 0) return NextResponse.json({ error: 'Vehicle type not found' }, { status: 404 })

  return NextResponse.json({ ok: true })
}
