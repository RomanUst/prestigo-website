// Invoices for the admin (Backlog 999.13).
// GET lists the issued invoices and the seller settings. POST issues one invoice for one or several bookings: the
// office sends the buyer, the dates and the lines (total and VAT rate per line); the server computes base and VAT,
// takes the next number of the year and stores the frozen invoice. CSRF (Origin) is enforced for /api/admin by middleware.
// Deploy order: tables and the function exist after migration 125 is applied; do not merge before that.

import { NextResponse } from 'next/server'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import { NO_STORE, forbidden, readCappedJson, unauthorized } from '@/lib/quotes/admin-http'
import { issueInvoice, issueSchema, listInvoices, loadInvoiceSettings } from '@/lib/invoices/store'

export const runtime = 'nodejs'
const MAX_BODY_BYTES = 200_000

export async function GET() {
  const { user, error } = await getAdminUser()
  if (error === '401') return unauthorized()
  if (error === '403') return forbidden()
  if (!user) return unauthorized()
  try {
    const supabase = createSupabaseServiceClient()
    const [invoices, settings] = await Promise.all([listInvoices(supabase), loadInvoiceSettings(supabase)])
    return NextResponse.json({ invoices, settings }, { headers: NO_STORE })
  } catch {
    console.error('[invoice] list outcome=read_failed')
    return NextResponse.json({ error: 'DB read failed' }, { status: 500, headers: NO_STORE })
  }
}

export async function POST(request: Request) {
  const tooBig = enforceMaxBody(request, MAX_BODY_BYTES)
  if (tooBig) return tooBig
  const { user, error } = await getAdminUser()
  if (error === '401') return unauthorized()
  if (error === '403') return forbidden()
  if (!user) return unauthorized()
  const body = await readCappedJson(request, MAX_BODY_BYTES)
  if (!body.ok) return body.response
  const parsed = issueSchema.safeParse(body.json)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload', details: parsed.error.flatten() }, { status: 422, headers: NO_STORE })
  }
  try {
    const result = await issueInvoice(createSupabaseServiceClient(), parsed.data, user.id)
    if (!result.ok) {
      const status = result.code === 'db_failed' ? 500 : 422
      return NextResponse.json({ error: result.code }, { status, headers: NO_STORE })
    }
    return NextResponse.json({ id: result.id, number: result.number }, { status: 201, headers: NO_STORE })
  } catch {
    console.error('[invoice] issue outcome=failed')
    return NextResponse.json({ error: 'db_failed' }, { status: 500, headers: NO_STORE })
  }
}
