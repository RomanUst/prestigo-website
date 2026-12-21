// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { mockGetAdminUser, mockFrom, mockRpc, mockSummary } = vi.hoisted(() => ({
  mockGetAdminUser: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockSummary: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ getAdminUser: mockGetAdminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom, rpc: mockRpc }) }))
vi.mock('@/lib/gnet-booking-info', () => ({ loadPartnerChangeSummary: mockSummary }))

import { POST } from '@/app/api/admin/bookings/[id]/gnet-change-reviewed/route'

// Phase 99 plan 10 (D-15, D-16; T-99-34, T-99-35, T-99-36): the office "Reviewed" press.

const ID = '11111111-1111-4111-8111-111111111111'
const URL_ = `https://rideprestigo.com/api/admin/bookings/${ID}/gnet-change-reviewed`
const params = (id = ID) => ({ params: Promise.resolve({ id }) })
const req = (init: RequestInit = {}) => new Request(URL_, { method: 'POST', ...init })

const SUMMARY = {
  unreviewed: [],
  cancelRefusedAt: null,
  updateRefusedAt: null,
  changedAt: null,
  driverNotSeenAt: '2026-12-22T13:30:00Z',
  cancelledByPartnerAt: null,
  priceCheck: null,
}

let tables: string[]

function install(booking: Record<string, unknown> | null, error: { message: string } | null = null) {
  mockFrom.mockImplementation((table: string) => {
    tables.push(table)
    return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: booking, error }) }) }) }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  tables = []
  mockGetAdminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
  mockSummary.mockResolvedValue(SUMMARY)
  mockRpc.mockResolvedValue({ data: { status: 'reviewed', count: 2 }, error: null })
  install({ id: ID, booking_source: 'gnet' })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('POST /api/admin/bookings/[id]/gnet-change-reviewed', () => {
  it('401 without an admin session, before anything is read', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    const res = await POST(req(), params())
    expect(res.status).toBe(401)
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('403 for a non-admin', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '403' })
    const res = await POST(req(), params())
    expect(res.status).toBe(403)
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('413 for a body over 2 KB, before the admin check', async () => {
    const res = await POST(req({ headers: { 'content-length': '2001' }, body: 'x' }), params())
    expect(res.status).toBe(413)
    expect(mockGetAdminUser).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('400 for an id that is not a uuid', async () => {
    const res = await POST(req(), params('abc'))
    expect(res.status).toBe(400)
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('404 for an unknown booking', async () => {
    install(null)
    const res = await POST(req(), params())
    expect(res.status).toBe(404)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('500 when the booking cannot be read; the RPC is not called', async () => {
    install(null, { message: 'down' })
    const res = await POST(req(), params())
    expect(res.status).toBe(500)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('422 not_gnet for a site booking, no RPC', async () => {
    install({ id: ID, booking_source: 'online' })
    const res = await POST(req(), params())
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'not_gnet' })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('calls the audited RPC once with the session operator id and answers the count and the fresh summary', async () => {
    const res = await POST(req(), params())
    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(mockRpc).toHaveBeenCalledWith('gnet_partner_mark_reviewed', { p_booking_id: ID, p_operator_id: 'admin-1' })
    expect(mockSummary).toHaveBeenCalledWith(ID)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, reviewed: 2, partnerChanges: SUMMARY })
    // The audit row is written by the RPC in its own transaction: the route writes no table itself.
    expect(tables).toEqual(['bookings'])
  })

  it('answers reviewed 0 when there was nothing to review', async () => {
    mockRpc.mockResolvedValue({ data: { status: 'nothing', count: 0 }, error: null })
    const res = await POST(req(), params())
    expect(res.status).toBe(200)
    expect((await res.json()).reviewed).toBe(0)
  })

  it('answers partnerChanges null, still 200, when the summary cannot be read', async () => {
    mockSummary.mockResolvedValue(null)
    const res = await POST(req(), params())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, reviewed: 2, partnerChanges: null })
  })

  it('500 review_failed on an RPC error, with only the error code in the log', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'secret detail' } })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(req(), params())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'review_failed' })
    expect(mockSummary).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledTimes(1)
    const line = log.mock.calls[0].map(String).join(' ')
    expect(line).toContain('42501')
    expect(line).not.toContain('secret detail')
  })

  it('reads no body field: a forged p_operator_id changes nothing', async () => {
    const forged = req({
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ p_operator_id: 'other', operator_id: 'other', p_booking_id: 'other' }),
    })
    const res = await POST(forged, params())
    expect(res.status).toBe(200)
    expect(mockRpc).toHaveBeenCalledWith('gnet_partner_mark_reviewed', { p_booking_id: ID, p_operator_id: 'admin-1' })
    expect(forged.bodyUsed).toBe(false)
  })
})
