// The Test sender switch of one GNet partner (Phase 100, plan 100-16; D-03, T-100-70 to T-100-74).
// GET previews what turning it on would do: counts, and the reservations whose driver is not a test driver (reference,
// status and pickup date only). It also answers what a restore would give back and how much of that would block it.
// POST { is_test } sets the flag. Turning it on also marks the partner's existing reservations; turning it off un-marks
// nothing. The way back is the explicit POST { restore: true, accountNumber } of this route (WR-02). The route reads the
// stored account number of that partner and refuses any other value, and a partner without one, before it calls the
// database; the database refuses while the sender is still on or while a test driver is assigned to one of those
// reservations. The generic partner save takes neither body.
//
// All three go through the functions of migration 121 (gnet_partner_test_preview, gnet_partner_set_test,
// gnet_partner_restore_real), so they need that migration to be applied; before that a call fails and changes nothing.
// The operator id comes only from the admin session, and each body takes no other key than its own. CSRF (Origin) is
// enforced for /api/admin by middleware.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import {
  partnerTestActionSchema,
  partnerTestPreviewSchema,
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

/** A count of a function answer; anything else is 0. */
function countOf(data: unknown, key: string): number {
  const value = (data as Record<string, unknown> | null)?.[key]
  return typeof value === 'number' ? value : 0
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
    reservationsToRestore: raw.reservations_to_restore,
    withTestDriverCount: raw.with_test_driver_count,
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
  const parsed = partnerTestActionSchema.safeParse(body)
  if (!parsed.success) return reply({ error: 'Invalid payload', details: parsed.error.flatten() }, 422)

  if ('restore' in parsed.data) return restore(id.data, parsed.data.accountNumber, auth.userId)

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
    // testTotal: how many reservations of the sender are test after the call. A repeat marks 0 and says so truthfully.
    return reply({ status, marked: countOf(data, 'marked'), testTotal: countOf(data, 'test_total') })
  }
  if (status === 'service_record') return reply({ error: 'service_record' }, 422)
  if (status === 'not_found') return reply({ error: 'Partner not found' }, 404)

  console.error(`${TAG}.POST] unexpected answer partner=${id.data}`)
  return reply({ error: 'DB update failed' }, 500)
}

/**
 * WR-02: the reservations of a sender that is switched off become real again. Guard and body checks are done by POST.
 * `typed` must be the stored account number of this partner: the database has no guard against restoring a true test
 * sender once it is switched off.
 */
async function restore(partnerId: string, typed: string, actor: string | null): Promise<NextResponse> {
  const supabase = createSupabaseServiceClient()
  const partner = await supabase.from('gnet_partners').select('account_number').eq('id', partnerId).maybeSingle()
  if (partner.error) {
    console.error(`${TAG}.POST] restore read failed partner=${partnerId} code=${partner.error.code || 'unknown'}`)
    return reply({ error: 'DB read failed' }, 500)
  }
  if (!partner.data) return reply({ error: 'Partner not found' }, 404)
  const stored: unknown = partner.data.account_number
  if (typeof stored !== 'string' || typed === '' || typed !== stored) {
    return reply({ error: 'account_number_mismatch' }, 422)
  }

  const { data, error } = await supabase.rpc('gnet_partner_restore_real', { p_partner_id: partnerId, p_actor: actor })
  const failed = (code: string) => {
    console.error(`${TAG}.POST] restore failed partner=${partnerId} code=${code}`)
    return reply({ error: 'DB update failed' }, 500)
  }
  if (error) return failed(error.code || 'unknown')

  const status = statusOf(data)
  if (status === 'restored') return reply({ status, restored: countOf(data, 'restored') })
  if (status === 'still_test') return reply({ error: 'still_test' }, 409)
  if (status === 'test_driver_assigned') {
    return reply({ error: 'test_driver_assigned', withTestDriver: countOf(data, 'with_test_driver') }, 409)
  }
  if (status === 'service_record') return reply({ error: 'service_record' }, 422)
  if (status === 'not_found') return reply({ error: 'Partner not found' }, 404)
  return failed('unexpected_answer')
}
