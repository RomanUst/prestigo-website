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

import { POST } from '@/app/api/admin/bookings/[id]/gnet-close/route'

const ID = '11111111-1111-4111-8111-111111111111'
const params = { params: Promise.resolve({ id: ID }) }
const req = (body: unknown, raw = false) =>
  new Request(`https://rideprestigo.com/api/admin/bookings/${ID}/gnet-close`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw ? (body as string) : JSON.stringify(body),
  })

let audits: Array<Record<string, unknown>>
let writes: Array<{ table: string; payload: unknown }>
const SUMMARY = { closeRequested: true, awaitingClose: true }

function install(booking: Record<string, unknown> | null, gnet: Record<string, unknown> | null = { agreed_amount_eur: 72.89 }) {
  mockFrom.mockImplementation((table: string) => {
    if (table === 'booking_edit_audit_log') {
      return { insert: async (rows: Array<Record<string, unknown>>) => { audits.push(rows[0]); return { error: null } } }
    }
    return {
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: table === 'gnet_bookings' ? gnet : booking, error: null }) }) }),
      update: (payload: unknown) => { writes.push({ table, payload }); return { eq: async () => ({ error: null }) } },
    }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  afterCallbacks.length = 0
  audits = []
  writes = []
  mockGetAdminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
  mockSummary.mockResolvedValue(SUMMARY)
  mockDeliver.mockResolvedValue({ sent: ['CLOSE'], stop: { reason: 'nothing_open' } })
  mockRpc.mockImplementation(async (_fn: string, args: { p_total_eur: number }) => ({
    data: { status: 'planned', reason: null, closed_total_eur: args.p_total_eur, watchdog_key: 'gnet.push:k7' },
    error: null,
  }))
  install({ id: ID, status: 'completed', booking_source: 'gnet' })
})

describe('POST /api/admin/bookings/[id]/gnet-close', () => {
  it('401 without an admin session, before anything is read', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    expect((await POST(req({ total_eur: 80 }), params)).status).toBe(401)
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('403 for a non-admin', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '403' })
    expect((await POST(req({ total_eur: 80 }), params)).status).toBe(403)
  })

  it('413 for an oversized body', async () => {
    const big = new Request(`https://rideprestigo.com/api/admin/bookings/${ID}/gnet-close`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': '999999' },
      body: '{}',
    })
    expect((await POST(big, params)).status).toBe(413)
    expect(mockGetAdminUser).not.toHaveBeenCalled()
  })

  it('400 for a bad booking id and for unparseable JSON', async () => {
    expect((await POST(req({ total_eur: 80 }), { params: Promise.resolve({ id: 'x' }) })).status).toBe(400)
    expect((await POST(req('{nope', true), params)).status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it.each([0.01, 100000, 80, 72.89])('accepts the total %s', async (total) => {
    const res = await POST(req({ total_eur: total }), params)
    expect(res.status).toBe(200)
    expect(mockRpc).toHaveBeenCalledWith('gnet_close_trip', { p_booking_id: ID, p_total_eur: total })
  })

  it.each([0, -1, 100000.01, 12.345, '80', null])('422 for the total %j before any database call', async (total) => {
    const res = await POST(req({ total_eur: total }), params)
    expect(res.status).toBe(422)
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('422 for an extra key or a missing total', async () => {
    expect((await POST(req({ total_eur: 80, agreed_amount_eur: 1 }), params)).status).toBe(422)
    expect((await POST(req({}), params)).status).toBe(422)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('404 for an unknown booking, 422 not_gnet for a site booking', async () => {
    install(null)
    expect((await POST(req({ total_eur: 80 }), params)).status).toBe(404)
    install({ id: ID, status: 'completed', booking_source: 'online' })
    const res = await POST(req({ total_eur: 80 }), params)
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('not_gnet')
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('planned: audits old agreed price and new total, drains after the response, answers the total and the summary', async () => {
    const res = await POST(req({ total_eur: 80 }), params)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, closed_total_eur: 80, push: SUMMARY })
    expect(audits[0]).toMatchObject({
      booking_id: ID,
      field: 'gnet_close_total_eur',
      old_value: '72.89',
      new_value: '80.00',
      operator_id: 'admin-1',
    })
    expect(afterCallbacks).toHaveLength(1)
    expect(mockDeliver).not.toHaveBeenCalled()
    await afterCallbacks[0]()
    expect(mockDeliver).toHaveBeenCalledWith(ID, 'gnet.push:k7', 'after')
  })

  it('old_value is null when no price was agreed', async () => {
    install({ id: ID, status: 'completed', booking_source: 'gnet' }, { agreed_amount_eur: null })
    await POST(req({ total_eur: 80 }), params)
    expect(audits[0].old_value).toBeNull()
  })

  it('never writes agreed_amount_eur or any table of its own (D-22)', async () => {
    await POST(req({ total_eur: 80 }), params)
    expect(writes).toEqual([])
  })

  it.each(['not_completed', 'exchange_closed', 'already_closing', 'bad_total', 'not_gnet'])('422 %s from the rule, nothing scheduled', async (reason) => {
    mockRpc.mockResolvedValue({ data: { status: 'refused', reason, closed_total_eur: null, watchdog_key: null }, error: null })
    const res = await POST(req({ total_eur: 80 }), params)
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: reason })
    expect(afterCallbacks).toHaveLength(0)
    expect(audits).toEqual([])
  })

  it('500 when the RPC fails', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'x' } })
    expect((await POST(req({ total_eur: 80 }), params)).status).toBe(500)
  })

  it('a drain that rejects after the response changes nothing', async () => {
    mockDeliver.mockRejectedValue(new Error('network'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(req({ total_eur: 80 }), params)
    expect(res.status).toBe(200)
    await expect(Promise.resolve(afterCallbacks[0]())).resolves.toBeUndefined()
  })
})
