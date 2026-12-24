// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockGetAdminUser, mockFrom, mockRpc, mockDeliver, mockSummary } = vi.hoisted(() => ({
  mockGetAdminUser: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockDeliver: vi.fn(),
  mockSummary: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ getAdminUser: mockGetAdminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom, rpc: mockRpc }) }))
vi.mock('@/lib/gnet-push', () => ({ deliverPlannedGnetPushes: mockDeliver }))
vi.mock('@/lib/gnet-booking-info', () => ({ loadGnetPushSummary: mockSummary }))

import { POST } from '@/app/api/admin/bookings/[id]/gnet-resend/route'

const ID = '11111111-1111-4111-8111-111111111111'
const params = { params: Promise.resolve({ id: ID }) }
const req = () =>
  new Request(`https://rideprestigo.com/api/admin/bookings/${ID}/gnet-resend`, { method: 'POST' })

let audits: Array<Record<string, unknown>>
let auditError: { message: string } | null

function install(booking: Record<string, unknown> | null) {
  mockFrom.mockImplementation((table: string) => {
    if (table === 'booking_edit_audit_log') {
      return {
        insert: async (rows: Array<Record<string, unknown>>) => {
          audits.push(rows[0])
          return { error: auditError }
        },
      }
    }
    return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: booking, error: null }) }) }) }
  })
}

const SUMMARY = { furthestDelivered: 'CONFIRMED', waiting: 0, canResend: false }

beforeEach(() => {
  vi.clearAllMocks()
  audits = []
  auditError = null
  mockGetAdminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
  mockSummary.mockResolvedValue(SUMMARY)
  mockDeliver.mockResolvedValue({ sent: ['ASSIGNED', 'EN_ROUTE'], stop: { reason: 'nothing_open' } })
  mockRpc.mockResolvedValue({ data: { status: 'queued', reset: 2, open: 2, watchdog_key: 'gnet.push:k1' }, error: null })
  install({ id: ID, status: 'assigned', booking_source: 'gnet' })
})

describe('POST /api/admin/bookings/[id]/gnet-resend', () => {
  it('401 without an admin session, before anything is read', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    const res = await POST(req(), params)
    expect(res.status).toBe(401)
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('403 for a non-admin', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '403' })
    const res = await POST(req(), params)
    expect(res.status).toBe(403)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('413 for an oversized body', async () => {
    const big = new Request(`https://rideprestigo.com/api/admin/bookings/${ID}/gnet-resend`, {
      method: 'POST',
      headers: { 'content-length': '999999' },
      body: 'x',
    })
    const res = await POST(big, params)
    expect(res.status).toBe(413)
    expect(mockGetAdminUser).not.toHaveBeenCalled()
  })

  it('400 for a bad booking id', async () => {
    const res = await POST(req(), { params: Promise.resolve({ id: 'not-a-uuid' }) })
    expect(res.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('404 for an unknown booking', async () => {
    install(null)
    const res = await POST(req(), params)
    expect(res.status).toBe(404)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('422 not_gnet for a site booking, no RPC', async () => {
    install({ id: ID, status: 'confirmed', booking_source: 'online' })
    const res = await POST(req(), params)
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('not_gnet')
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('422 nothing_to_send when nothing is undelivered; no drain, no audit', async () => {
    mockRpc.mockResolvedValue({ data: { status: 'nothing', reset: 0, open: 0, watchdog_key: null }, error: null })
    const res = await POST(req(), params)
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'nothing_to_send' })
    expect(mockDeliver).not.toHaveBeenCalled()
    expect(audits).toEqual([])
  })

  it('422 exchange_closed when the exchange ended', async () => {
    mockRpc.mockResolvedValue({ data: { status: 'closed', reset: 0, open: 0, watchdog_key: null }, error: null })
    const res = await POST(req(), params)
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'exchange_closed' })
    expect(mockDeliver).not.toHaveBeenCalled()
  })

  it('500 when the RPC itself fails', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'x' } })
    const res = await POST(req(), params)
    expect(res.status).toBe(500)
    expect(mockDeliver).not.toHaveBeenCalled()
  })

  it('queued: resets through the RPC, awaits one manual drain, audits and answers sent, stop and the fresh summary', async () => {
    const res = await POST(req(), params)
    expect(mockRpc).toHaveBeenCalledWith('gnet_push_manual_resend', { p_booking_id: ID })
    expect(mockDeliver).toHaveBeenCalledTimes(1)
    expect(mockDeliver).toHaveBeenCalledWith(ID, 'gnet.push:k1', 'manual')
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({
      booking_id: ID,
      field: 'gnet_resend',
      new_value: 'ASSIGNED,EN_ROUTE',
      operator_id: 'admin-1',
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      ok: true,
      sent: ['ASSIGNED', 'EN_ROUTE'],
      stop: { reason: 'nothing_open' },
      push: SUMMARY,
    })
    expect(mockSummary).toHaveBeenCalledWith(ID)
  })

  it('a drain that stops on a failure is reported, still 200, summary fresh', async () => {
    mockDeliver.mockResolvedValue({ sent: [], stop: { reason: 'failed', code: 'ASSIGNED', error: 'timeout' } })
    const res = await POST(req(), params)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.sent).toEqual([])
    expect(body.stop).toEqual({ reason: 'failed', code: 'ASSIGNED', error: 'timeout' })
    expect(audits[0]).toMatchObject({ field: 'gnet_resend', new_value: 'none' })
  })

  it('an audit insert failure never fails the answer', async () => {
    auditError = { message: 'boom' }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(req(), params)
    expect(res.status).toBe(200)
  })

  it('a drain that throws still answers with the summary', async () => {
    mockDeliver.mockRejectedValue(new Error('network'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(req(), params)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.sent).toEqual([])
    expect(body.stop.reason).toBe('error')
  })

  it('a missing summary answers push null', async () => {
    mockSummary.mockResolvedValue(null)
    const res = await POST(req(), params)
    expect((await res.json()).push).toBeNull()
  })
})
