// One exchange with GNet, with the request and the answer body (Phase 100, D-25, D-28). Read-only, admin only, and the
// only route that returns a body: one row, loaded when the office opens its JSON. The server decides what a body is
// (json, none, too_large or erased); the stored value is returned as data and never interpreted.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { loadExchangeBodies } from '@/lib/gnet-exchange-read'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const idSchema = z.string().uuid()

function answer(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await getAdminUser()
  if (error === '401') return answer({ error: 'Unauthorized' }, 401)
  if (error === '403') return answer({ error: 'Forbidden' }, 403)

  const id = idSchema.safeParse((await params).id)
  if (!id.success) return answer({ error: 'Invalid exchange id' }, 400)

  const result = await loadExchangeBodies(id.data)
  if (result.status === 'failed') return answer({ error: 'DB read failed' }, 500)
  if (result.status === 'not_found') return answer({ error: 'Exchange not found' }, 404)

  return answer({ request: result.request, answer: result.answer })
}
