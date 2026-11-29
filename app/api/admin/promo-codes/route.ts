import { createClient } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { enforceMaxBody } from '@/lib/request-guards'

async function getAdminUser() {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return { user: null, error: '401' as const }
  if (!user.app_metadata?.is_admin) return { user: null, error: '403' as const }
  return { user, error: null }
}

const promoCreateSchema = z.object({
  code: z.string().min(3).max(50).transform(v => v.trim().toUpperCase()),
  discount_value: z.coerce.number().positive().max(100),
  expiry_date: z.string().nullable().optional(),
  max_uses: z.coerce.number().int().positive().nullable().optional(),
})

const promoPatchSchema = z
  .object({
    id: z.string().uuid(),
    is_active: z.boolean().optional(),
    // Migration 102: reveal this code in the website holiday gift (max one code).
    show_in_gift: z.boolean().optional(),
  })
  .refine(v => v.is_active !== undefined || v.show_in_gift !== undefined, {
    message: 'Nothing to update',
  })

export async function GET(_request: Request) {
  const { error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const supabase = createSupabaseServiceClient()
  const { data, error: dbError } = await supabase
    .from('promo_codes')
    .select('*')
    .order('created_at', { ascending: false })

  if (dbError) return NextResponse.json({ error: 'DB read failed' }, { status: 500 })

  return NextResponse.json({ data })
}

export async function POST(request: Request) {
  const tooBig = enforceMaxBody(request, 50_000)
  if (tooBig) return tooBig

  const { error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const body = await request.json()
  const parsed = promoCreateSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid payload', issues: parsed.error.issues },
      { status: 400 }
    )
  }

  const supabase = createSupabaseServiceClient()
  const { data, error: dbError } = await supabase
    .from('promo_codes')
    .insert({
      code: parsed.data.code,
      discount_value: parsed.data.discount_value,
      expiry_date: parsed.data.expiry_date || null,
      max_uses: parsed.data.max_uses || null,
      is_active: true,
    })
    .select()

  if (dbError) {
    if (dbError.code === '23505') {
      return NextResponse.json({ error: 'Code already exists.' }, { status: 400 })
    }
    return NextResponse.json({ error: 'DB insert failed' }, { status: 500 })
  }

  return NextResponse.json({ data }, { status: 201 })
}

export async function PATCH(request: Request) {
  const tooBig = enforceMaxBody(request, 50_000)
  if (tooBig) return tooBig

  const { error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const body = await request.json()
  const parsed = promoPatchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid payload', issues: parsed.error.issues },
      { status: 400 }
    )
  }

  const { id, is_active, show_in_gift } = parsed.data
  const supabase = createSupabaseServiceClient()

  // Only one gift code at a time (unique partial index): clear the current one first.
  if (show_in_gift === true) {
    const { error: clearError } = await supabase
      .from('promo_codes')
      .update({ show_in_gift: false })
      .eq('show_in_gift', true)
      .neq('id', id)
    if (clearError) return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
  }

  const update: { is_active?: boolean; show_in_gift?: boolean } = {}
  if (is_active !== undefined) update.is_active = is_active
  if (show_in_gift !== undefined) update.show_in_gift = show_in_gift

  const { error: dbError } = await supabase
    .from('promo_codes')
    .update(update)
    .eq('id', id)

  if (dbError) return NextResponse.json({ error: 'DB update failed' }, { status: 500 })

  return NextResponse.json({ ok: true })
}

export async function DELETE(request: Request) {
  const { error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const id = new URL(request.url).searchParams.get('id')
  if (!id) {
    return NextResponse.json({ error: 'Missing id parameter' }, { status: 400 })
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: 'Invalid id format' }, { status: 400 })
  }

  const supabase = createSupabaseServiceClient()
  const { error: dbError } = await supabase
    .from('promo_codes')
    .delete()
    .eq('id', id)

  if (dbError) return NextResponse.json({ error: 'DB delete failed' }, { status: 500 })

  return NextResponse.json({ ok: true })
}
