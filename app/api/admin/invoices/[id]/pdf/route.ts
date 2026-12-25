// The PDF of an issued invoice, for the admin (Backlog 999.13). Rendered once from the frozen invoice and stored.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { NO_STORE, forbidden, unauthorized } from '@/lib/quotes/admin-http'
import { getOrRenderInvoicePdf, invoicePdfFilename } from '@/lib/invoices/store'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user, error } = await getAdminUser()
  if (error === '401') return unauthorized()
  if (error === '403') return forbidden()
  if (!user) return unauthorized()
  const id = z.string().uuid().safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'Invalid invoice id' }, { status: 400, headers: NO_STORE })
  try {
    const file = await getOrRenderInvoicePdf(createSupabaseServiceClient(), id.data)
    if (!file) return NextResponse.json({ error: 'pdf_unavailable' }, { status: 503, headers: NO_STORE })
    return new Response(new Uint8Array(file.pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${invoicePdfFilename(file.number)}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch {
    console.error(`[invoice] pdf id=${id.data} outcome=failed`)
    return NextResponse.json({ error: 'DB read failed' }, { status: 500, headers: NO_STORE })
  }
}
