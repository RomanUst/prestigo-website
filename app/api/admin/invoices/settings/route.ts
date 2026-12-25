// The seller block printed on every new invoice (Backlog 999.13). An issued invoice keeps the block it was issued with.

import { NextResponse } from 'next/server'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import { NO_STORE, forbidden, readCappedJson, unauthorized } from '@/lib/quotes/admin-http'
import { saveInvoiceSettings, settingsSchema } from '@/lib/invoices/store'

export const runtime = 'nodejs'
const MAX_BODY_BYTES = 16_000

export async function PATCH(request: Request) {
  const tooBig = enforceMaxBody(request, MAX_BODY_BYTES)
  if (tooBig) return tooBig
  const { user, error } = await getAdminUser()
  if (error === '401') return unauthorized()
  if (error === '403') return forbidden()
  if (!user) return unauthorized()
  const body = await readCappedJson(request, MAX_BODY_BYTES)
  if (!body.ok) return body.response
  const parsed = settingsSchema.safeParse(body.json)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid payload' }, { status: 422, headers: NO_STORE })
  try {
    const settings = await saveInvoiceSettings(createSupabaseServiceClient(), parsed.data)
    console.log('[invoice] settings outcome=saved')
    return NextResponse.json({ settings }, { headers: NO_STORE })
  } catch {
    console.error('[invoice] settings outcome=write_failed')
    return NextResponse.json({ error: 'DB write failed' }, { status: 500, headers: NO_STORE })
  }
}
