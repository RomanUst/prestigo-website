// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockGetAdminUser, mockFrom, mockRpc, mockDeliver, mockSummary, afterCallbacks } = vi.hoisted(() => ({
  mockGetAdminUser: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockDeliver: vi.fn(),
  mockSummary: vi.fn(),
  afterCallbacks: [] as Array<() => unknown>,
}))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: (cb: () => unknown) => { afterCallbacks.push(cb) } }
})
vi.mock('@/lib/supabase/server', () => ({ getAdminUser: mockGetAdminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom, rpc: mockRpc }) }))
vi.mock('@/lib/gnet-push', () => ({ deliverPlannedGnetPushes: mockDeliver }))
vi.mock('@/lib/gnet-booking-info', () => ({ loadGnetPushSummary: mockSummary }))

import { POST } from '@/app/api/admin/bookings/[id]/gnet-decline/route'

const ID = '11111111-1111-4111-8111-111111111111'
const params = { params: Promise.resolve({ id: ID }) }
const req = (body: unknown, raw = false) =>
  new Request(`https://rideprestigo.com/api/admin/bookings/${ID}/gnet-decline`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw ? (body as string) : JSON.stringify(body),
  })

let audits: Array<Record<string, unknown>>
const SUMMARY = { declined: { reasonCode: 'no_vehicle' }, waiting: 1 }

function install(booking: Record<string, unknown> | null) {
  mockFrom.mockImplementation((table: string) => {
    if (table === 'booking_edit_audit_log') {
      return { insert: async (rows: Array<Record<string, unknown>>) => { audits.push(rows[0]); return { error: null } } }
    }
    return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: booking, error: null }) }) }) }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  afterCallbacks.length = 0
  audits = []
  mockGetAdminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
  mockSummary.mockResolvedValue(SUMMARY)
  mockDeliver.mockResolvedValue({ sent: ['REJECT'], stop: { reason: 'nothing_open' } })
  mockRpc.mockResolvedValue({
    data: { status: 'declined', reason: null, booking_reference: 'PRG-100', watchdog_key: 'gnet.push:k9' },
    error: null,
  })
  install({ id: ID, status: 'pending', booking_source: 'gnet' })
})

describe('POST /api/admin/bookings/[id]/gnet-decline', () => {
  it('401 without an admin session, before anything is read', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    const res = await POST(req({ reason: 'no_vehicle' }), params)
    expect(res.status).toBe(401)
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('403 for a non-admin', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '403' })
    expect((await POST(req({ reason: 'no_vehicle' }), params)).status).toBe(403)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('413 for an oversized body, before the auth check', async () => {
    const big = new Request(`https://rideprestigo.com/api/admin/bookings/${ID}/gnet-decline`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': '999999' },
      body: '{}',
    })
    expect((await POST(big, params)).status).toBe(413)
    expect(mockGetAdminUser).not.toHaveBeenCalled()
  })

  it('400 for a bad booking id', async () => {
    const res = await POST(req({ reason: 'no_vehicle' }), { params: Promise.resolve({ id: 'x' }) })
    expect(res.status).toBe(400)
  })

  it('400 for unparseable JSON', async () => {
    const res = await POST(req('{not json', true), params)
    expect(res.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it.each([
    [{ reason: 'because' }],
    [{}],
    [{ reason: 'no_vehicle', extra: 1 }],
    [{ reason: 'no_vehicle', comment: 'x'.repeat(2001) }],
    [{ reason: 'no_vehicle', comment: 5 }],
  ])('422 for the payload %j, no RPC', async (payload) => {
    const res = await POST(req(payload), params)
    expect(res.status).toBe(422)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('404 for an unknown booking', async () => {
    install(null)
    expect((await POST(req({ reason: 'no_vehicle' }), params)).status).toBe(404)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('422 not_gnet for a site booking', async () => {
    install({ id: ID, status: 'pending', booking_source: 'online' })
    const res = await POST(req({ reason: 'no_vehicle' }), params)
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('not_gnet')
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('declines: sanitised one-line comment and the actor go to the RPC; REJECT is sent after the response', async () => {
    const res = await POST(req({ reason: 'no_vehicle', comment: '  Fully\r\nbooked \u0007  that day  ' }), params)
    expect(mockRpc).toHaveBeenCalledWith('gnet_decline_reservation', {
      p_booking_id: ID,
      p_reason_code: 'no_vehicle',
      p_comment: 'Fully booked that day',
      p_actor_id: 'admin-1',
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, status: 'cancelled', booking_reference: 'PRG-100', push: SUMMARY })
    expect(audits[0]).toMatchObject({
      booking_id: ID,
      field: 'gnet_decline',
      new_value: 'no_vehicle',
      operator_id: 'admin-1',
    })
    expect(mockDeliver).not.toHaveBeenCalled()
    expect(afterCallbacks).toHaveLength(1)
    await afterCallbacks[0]()
    expect(mockDeliver).toHaveBeenCalledWith(ID, 'gnet.push:k9', 'after')
  })

  it('cuts the comment to 300 characters; a comment of only control characters becomes null', async () => {
    await POST(req({ reason: 'other', comment: 'a'.repeat(1500) }), params)
    expect((mockRpc.mock.calls[0][1] as { p_comment: string }).p_comment).toHaveLength(300)
    mockRpc.mockClear()
    await POST(req({ reason: 'other', comment: '\u0000\u0001' }), params)
    expect((mockRpc.mock.calls[0][1] as { p_comment: unknown }).p_comment).toBeNull()
  })

  it('a comment is plain text: markup is passed on as typed, never interpreted', async () => {
    await POST(req({ reason: 'other', comment: '<b>hi</b>' }), params)
    expect((mockRpc.mock.calls[0][1] as { p_comment: string }).p_comment).toBe('<b>hi</b>')
  })

  it.each(['not_pending', 'exchange_closed', 'not_gnet', 'bad_reason'])('422 %s from the rule, nothing scheduled', async (reason) => {
    mockRpc.mockResolvedValue({ data: { status: 'refused', reason, booking_reference: null, watchdog_key: null }, error: null })
    const res = await POST(req({ reason: 'no_vehicle' }), params)
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: reason })
    expect(afterCallbacks).toHaveLength(0)
    expect(audits).toEqual([])
  })

  it('409 already_declined on a second decline (a decline is final, D-04)', async () => {
    mockRpc.mockResolvedValue({
      data: { status: 'refused', reason: 'already_declined', booking_reference: null, watchdog_key: null },
      error: null,
    })
    const res = await POST(req({ reason: 'no_vehicle' }), params)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'already_declined' })
    expect(afterCallbacks).toHaveLength(0)
  })

  it('500 when the RPC fails', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'x' } })
    expect((await POST(req({ reason: 'no_vehicle' }), params)).status).toBe(500)
    expect(afterCallbacks).toHaveLength(0)
  })

  it('a drain that rejects after the response changes nothing', async () => {
    mockDeliver.mockRejectedValue(new Error('network'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(req({ reason: 'no_vehicle' }), params)
    expect(res.status).toBe(200)
    await expect(Promise.resolve(afterCallbacks[0]())).resolves.toBeUndefined()
  })

  it('no route or function reopens a declined booking: the route never writes a status', async () => {
    await POST(req({ reason: 'no_vehicle' }), params)
    const tables = mockFrom.mock.calls.map((c) => c[0])
    expect(tables).not.toContain('gnet_status_pushes')
    expect(mockRpc.mock.calls.map((c) => c[0])).toEqual(['gnet_decline_reservation'])
  })
})
