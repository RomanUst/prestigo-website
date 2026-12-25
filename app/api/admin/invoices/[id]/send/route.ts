// Emails an issued invoice with its PDF attached (Backlog 999.13). Only on the office's click, never by itself.
// `to` is optional: without it the invoice goes to the buyer email stored on the invoice.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import { NO_STORE, forbidden, readOptionalCappedJson, unauthorized } from '@/lib/quotes/admin-http'
import { sendInvoiceEmail } from '@/lib/invoices/store'

export const runtime = 'nodejs'
export const maxDuration = 60
const MAX_BODY_BYTES = 4_000
const bodySchema = z.object({ to: z.string().trim().email().max(200).optional() }).strict()

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const tooBig = enforceMaxBody(request, MAX_BODY_BYTES)
  if (tooBig) return tooBig
  const { user, error } = await getAdminUser()
  if (error === '401') return unauthorized()
  if (error === '403') return forbidden()
  if (!user) return unauthorized()
  const id = z.string().uuid().safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'Invalid invoice id' }, { status: 400, headers: NO_STORE })
  const body = await readOptionalCappedJson(request, MAX_BODY_BYTES)
  if (!body.ok) return body.response
  const parsed = bodySchema.safeParse(body.json)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid payload' }, { status: 422, headers: NO_STORE })
  try {
    const result = await sendInvoiceEmail(createSupabaseServiceClient(), id.data, parsed.data.to)
    if (!result.ok) {
      const status = result.code === 'not_found' ? 404 : result.code === 'no_email' ? 422 : 502
      return NextResponse.json({ error: result.code }, { status, headers: NO_STORE })
    }
    return NextResponse.json({ sentTo: result.to }, { headers: NO_STORE })
  } catch {
    console.error(`[invoice] email id=${id.data} outcome=failed`)
    return NextResponse.json({ error: 'send_failed' }, { status: 500, headers: NO_STORE })
  }
}
