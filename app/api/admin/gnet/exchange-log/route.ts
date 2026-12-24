// The Exchange log tab of the GNet section (Phase 100, D-30, A-04): recent exchanges with GNet, also the requests that
// never became a booking. Read-only, admin only. 50 rows a page, newest first, without bodies.
// Query: cursor (the nextCursor of the previous page), tx (one transaction id, exact), unlinked=1 (only rows without a
// booking). The cursor and the search are checked before anything is read.

import { NextResponse } from 'next/server'
import { getAdminUser } from '@/lib/supabase/server'
import { decodeCursor } from '@/lib/custom-tours/admin-store'
import { loadExchangePage } from '@/lib/gnet-exchange-read'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The column limit of gnet_exchange_log.transaction_id (migration 107), counted in characters. */
const TRANSACTION_ID_MAX_CHARS = 200

function answer(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

export async function GET(request: Request) {
  const { error } = await getAdminUser()
  if (error === '401') return answer({ error: 'Unauthorized' }, 401)
  if (error === '403') return answer({ error: 'Forbidden' }, 403)

  const params = new URL(request.url).searchParams

  const rawCursor = params.get('cursor')
  const cursor = rawCursor === null ? null : decodeCursor(rawCursor)
  if (rawCursor !== null && !cursor) return answer({ error: 'Invalid cursor' }, 400)

  const transactionId = (params.get('tx') ?? '').trim()
  if (Array.from(transactionId).length > TRANSACTION_ID_MAX_CHARS) {
    return answer({ error: 'Invalid transaction id' }, 400)
  }

  const result = await loadExchangePage({
    cursor,
    transactionId: transactionId || null,
    unlinkedOnly: params.get('unlinked') === '1',
  })
  if (result.status === 'failed') return answer({ error: 'DB read failed' }, 500)

  return answer({ rows: result.rows, nextCursor: result.nextCursor })
}
