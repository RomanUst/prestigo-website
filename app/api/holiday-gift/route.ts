import { NextResponse } from 'next/server'
import { createSupabaseServiceClient } from '@/lib/supabase'

/**
 * Public: the promo code the admin chose to reveal in the website holiday gift
 * (promo_codes.show_in_gift, migration 102). Returns { gift: null } when no code
 * is flagged, it is switched off, expired or used up — the gift then hides.
 * Revealing this one code is intentional; nothing else from promo_codes leaves.
 * CDN-cached for 5 minutes, so admin changes show up within that window.
 */
export async function GET() {
  const today = new Date().toISOString().split('T')[0]
  let data: { code: string; discount_value: number | string; expiry_date: string | null; max_uses: number | null; current_uses: number } | null = null
  let error: unknown = null
  try {
    const supabase = createSupabaseServiceClient()
    const res = await supabase
      .from('promo_codes')
      .select('code, discount_value, expiry_date, max_uses, current_uses')
      .eq('show_in_gift', true)
      .eq('is_active', true)
      .or(`expiry_date.is.null,expiry_date.gte.${today}`)
      .maybeSingle()
    data = res.data
    error = res.error
  } catch (e) {
    // e.g. env not configured (local preview): no gift rather than a 500
    error = e
  }

  const headers = { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=60' }

  if (error) {
    console.error('holiday-gift error:', error)
    return NextResponse.json({ gift: null }, { headers: { 'Cache-Control': 'no-store' } })
  }
  if (!data || (data.max_uses !== null && data.current_uses >= data.max_uses)) {
    return NextResponse.json({ gift: null }, { headers })
  }

  return NextResponse.json(
    {
      gift: {
        code: data.code,
        discountPct: Number(data.discount_value),
        expiryDate: data.expiry_date,
      },
    },
    { headers },
  )
}
