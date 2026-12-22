// The Test sender switch of one GNet partner (Phase 100, plan 100-16; D-03, T-100-70 to T-100-74).
// GET previews what turning it on would do: counts, and the reservations whose driver is not a test driver (reference,
// status and pickup date only). POST sets the flag. Turning it on also marks the partner's existing reservations, which
// cannot be undone here, so the switch has its own route and is never part of the generic partner save.
//
// Both halves go through the functions of migration 121 (gnet_partner_test_preview, gnet_partner_set_test), so they need
// that migration to be applied. The operator id comes only from the admin session, and the body takes no other key than
// `is_test`. CSRF (Origin) is enforced for /api/admin by middleware.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import {
  partnerTestPreviewSchema,
  partnerTestSwitchSchema,
  type GnetPartnerTestPreview,
} from '@/lib/gnet-admin-schemas'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const idSchema = z.string().uuid()
const TAG = '[admin/gnet/partners/[id]/test'
const NO_STORE = { 'Cache-Control': 'no-store' }

type Context = { params: Promise<{ id: string }> }

function reply(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE })
}

async function guard(): Promise<{ userId: string | null } | NextResponse> {
  const { user, error } = await getAdminUser()
  if (error === '401') return reply({ error: 'Unauthorized' }, 401)
  if (error === '403') return reply({ error: 'Forbidden' }, 403)
  return { userId: user?.id ?? null }
}

/** The status word of a function answer; anything else is treated as unknown. */
function statusOf(data: unknown): string {
  const status = (data as { status?: unknown } | null)?.status
  return typeof status === 'string' ? status : ''
}

export async function GET(_request: Request, { params }: Context) {
  const auth = await guard()
  if (auth instanceof NextResponse) return auth

  const id = idSchema.safeParse((await params).id)
  if (!id.success) return reply({ error: 'Invalid partner id' }, 400)

  const supabase = createSupabaseServiceClient()
  const { data, error } = await supabase.rpc('gnet_partner_test_preview', { p_partner_id: id.data })
  if (error) {
    // The code only: a database message can quote the values of the query.
    console.error(`${TAG}.GET] preview failed partner=${id.data} code=${error.code || 'unknown'}`)
    return reply({ error: 'DB read failed' }, 500)
  }

  const status = statusOf(data)
  if (status === 'not_found') return reply({ error: 'Partner not found' }, 404)
  const parsed = partnerTestPreviewSchema.safeParse(data)
  if (status !== 'ok' || !parsed.success) {
    console.error(`${TAG}.GET] unexpected answer partner=${id.data}`)
    return reply({ error: 'DB read failed' }, 500)
  }

  // Named fields only: nothing else of the answer can reach the browser.
  const raw = parsed.data
  const preview: GnetPartnerTestPreview = {
    isServiceRecord: raw.is_service_record,
    isTest: raw.is_test,
    reservationsTotal: raw.reservations_total,
    reservationsToMark: raw.reservations_to_mark,
    withRealDriverCount: raw.with_real_driver_count,
    withRealDriver: raw.with_real_driver.map((t) => ({
      reference: t.reference,
      status: t.status,
      pickupDate: t.pickup_date,
    })),
  }
  return reply(preview)
}

export async function POST(request: Request, { params }: Context) {
  const auth = await guard()
  if (auth instanceof NextResponse) return auth

  const tooBig = enforceMaxBody(request, 1_000)
  if (tooBig) {
    tooBig.headers.set('Cache-Control', 'no-store')
    return tooBig
  }

  const id = idSchema.safeParse((await params).id)
  if (!id.success) return reply({ error: 'Invalid partner id' }, 400)

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return reply({ error: 'Invalid JSON' }, 400)
  }
  const parsed = partnerTestSwitchSchema.safeParse(body)
  if (!parsed.success) return reply({ error: 'Invalid payload', details: parsed.error.flatten() }, 422)

  const supabase = createSupabaseServiceClient()
  const { data, error } = await supabase.rpc('gnet_partner_set_test', {
    p_partner_id: id.data,
    p_is_test: parsed.data.is_test,
    p_actor: auth.userId,
  })
  if (error) {
    console.error(`${TAG}.POST] switch failed partner=${id.data} code=${error.code || 'unknown'}`)
    return reply({ error: 'DB update failed' }, 500)
  }

  const status = statusOf(data)
  if (status === 'on' || status === 'off') {
    const marked = (data as { marked?: unknown }).marked
    return reply({ status, marked: typeof marked === 'number' ? marked : 0 })
  }
  if (status === 'service_record') return reply({ error: 'service_record' }, 422)
  if (status === 'not_found') return reply({ error: 'Partner not found' }, 404)

  console.error(`${TAG}.POST] unexpected answer partner=${id.data}`)
  return reply({ error: 'DB update failed' }, 500)
}
