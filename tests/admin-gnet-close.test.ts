// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockGetAdminUser, mockFrom, mockRpc, mockDeliver, mockSummary, mockLoad, afterCallbacks } = vi.hoisted(() => ({
  mockGetAdminUser: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockDeliver: vi.fn(),
  mockSummary: vi.fn(),
  mockLoad: vi.fn(),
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
vi.mock('@/lib/gnet-close-data', async () => {
  const actual = await vi.importActual<typeof import('@/lib/gnet-close-data')>('@/lib/gnet-close-data')
  return { ...actual, loadCloseContext: mockLoad }
})

import { GET, POST } from '@/app/api/admin/bookings/[id]/gnet-close/route'
import type { CloseContext } from '@/lib/gnet-close-data'

const ID = '11111111-1111-4111-8111-111111111111'
const params = { params: Promise.resolve({ id: ID }) }
const req = (body: unknown, raw = false) =>
  new Request(`https://rideprestigo.com/api/admin/bookings/${ID}/gnet-close`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw ? (body as string) : JSON.stringify(body),
  })
const getReq = () => new Request(`https://rideprestigo.com/api/admin/bookings/${ID}/gnet-close`)

const CONTEXT: CloseContext = {
  bookedClass: 'business',
  classLabel: 'Business',
  rateEur: 12.5,
  baseEur: 72.89,
  pickup: { scheduledAt: '2026-12-20T09:00:00.000Z', onBoardAt: '2026-12-20T09:40:00Z', freeMinutes: 15, airportMeet: false, waitedMinutes: 40 },
  stops: [
    {
      position: 1,
      address: 'Hotel Pariz',
      arrived: { at: '2026-12-20T09:50:00Z', lat: 50.08, lng: 14.43, accuracy: 12 },
      left: { at: '2026-12-20T10:10:00Z', lat: 50.081, lng: 14.431, accuracy: 9 },
      markedMinutes: 20,
    },
  ],
  versions: [],
  inForceVersion: null,
  correctableUntil: null,
  exchangeClosedCode: null,
}
const BODY = { base_eur: 100, minutes: [{ kind: 'pickup', minutes: 40 }, { kind: 'stop', position: 1, minutes: 20 }] }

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
  mockGetAdminUser.mockResolvedValue({ user: { id: 'admin-1', email: 'office@rideprestigo.com' }, error: null })
  mockSummary.mockResolvedValue(SUMMARY)
  mockLoad.mockResolvedValue(CONTEXT)
  mockDeliver.mockResolvedValue({ sent: ['CLOSE'], stop: { reason: 'nothing_open' } })
  mockRpc.mockImplementation(async (_fn: string, args: { p_base_eur: number; p_lines: Array<{ amount_eur: number }> }) => ({
    data: {
      status: 'planned',
      reason: null,
      version: 1,
      closed_total_eur: args.p_lines.reduce((s, l) => s + l.amount_eur, args.p_base_eur),
      correctable_until: null,
      watchdog_key: 'gnet.push:k7',
    },
    error: null,
  }))
  install({ id: ID, status: 'completed', booking_source: 'gnet' })
})

describe('POST /api/admin/bookings/[id]/gnet-close', () => {
  it('401 without an admin session, before anything is read', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    expect((await POST(req(BODY), params)).status).toBe(401)
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('403 for a non-admin', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '403' })
    expect((await POST(req(BODY), params)).status).toBe(403)
    expect(mockRpc).not.toHaveBeenCalled()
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
    expect((await POST(req(BODY), { params: Promise.resolve({ id: 'x' }) })).status).toBe(400)
    expect((await POST(req('{nope', true), params)).status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('rebuilds the lines on the server: 40 min at pickup (15 free) and 20 min at stop 1 are 25 + 25', async () => {
    const res = await POST(req(BODY), params)
    expect(res.status).toBe(200)
    expect(mockRpc).toHaveBeenCalledTimes(1)
    const [fn, args] = mockRpc.mock.calls[0]
    expect(fn).toBe('gnet_close_trip_lines')
    expect(args.p_booking_id).toBe(ID)
    expect(args.p_base_eur).toBe(100)
    expect(args.p_actor).toBe('office@rideprestigo.com')
    expect(args.p_lines.map((l: { amount_eur: number }) => l.amount_eur)).toEqual([25, 25])
    expect(args.p_lines[0]).toEqual({
      kind: 'pickup', position: null, minutes: 40, free_minutes: 15, charged_minutes: 25, blocks: 2, rate_eur: 12.5, amount_eur: 25,
    })
    expect(args.p_lines[1]).toEqual({
      kind: 'stop', position: 1, minutes: 20, free_minutes: 0, charged_minutes: 20, blocks: 2, rate_eur: 12.5, amount_eur: 25,
    })
    expect(await res.json()).toEqual({ ok: true, closed_total_eur: 150, version: 1, push: SUMMARY })
  })

  it('falls back to the admin id as the actor when there is no email', async () => {
    mockGetAdminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
    await POST(req(BODY), params)
    expect(mockRpc.mock.calls[0][1].p_actor).toBe('admin-1')
  })

  it('a base with no minutes closes with one base line and no waiting', async () => {
    const res = await POST(req({ base_eur: 80, minutes: [] }), params)
    expect(res.status).toBe(200)
    expect(mockRpc.mock.calls[0][1]).toMatchObject({ p_base_eur: 80, p_lines: [] })
  })

  it('the free minutes and the rate come from the stored context, not from the request', async () => {
    mockLoad.mockResolvedValue({ ...CONTEXT, rateEur: 20, pickup: { ...CONTEXT.pickup, freeMinutes: 60 } })
    await POST(req({ base_eur: 100, minutes: [{ kind: 'pickup', minutes: 70 }] }), params)
    expect(mockRpc.mock.calls[0][1].p_lines[0]).toMatchObject({ free_minutes: 60, charged_minutes: 10, blocks: 1, rate_eur: 20, amount_eur: 20 })
  })

  it.each([
    [{ ...BODY, total_eur: 999 }],
    [{ ...BODY, amount: 999 }],
    [{ ...BODY, fee: 999 }],
    [{ ...BODY, agreed_amount_eur: 1 }],
    [{ base_eur: 100, minutes: [{ kind: 'pickup', minutes: 5, amount_eur: 999 }] }],
    [{ total_eur: 80 }],
    [{ base_eur: 0, minutes: [] }],
    [{ base_eur: 100000.01, minutes: [] }],
    [{ base_eur: 12.345, minutes: [] }],
    [{ base_eur: '80', minutes: [] }],
    [{ base_eur: 100 }],
  ])('422 for %j before any database call (D-19: no amount from the browser)', async (body) => {
    const res = await POST(req(body), params)
    expect(res.status).toBe(422)
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('422 bad_minutes for 481 minutes, before any database call', async () => {
    const res = await POST(req({ base_eur: 100, minutes: [{ kind: 'pickup', minutes: 481 }] }), params)
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('bad_minutes')
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('422 unknown_stop for a stop position the booking does not have', async () => {
    const res = await POST(req({ base_eur: 100, minutes: [{ kind: 'stop', position: 3, minutes: 10 }] }), params)
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('unknown_stop')
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('422 duplicate_line for the same stop twice', async () => {
    const res = await POST(
      req({ base_eur: 100, minutes: [{ kind: 'stop', position: 1, minutes: 10 }, { kind: 'stop', position: 1, minutes: 20 }] }),
      params,
    )
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('duplicate_line')
  })

  it('422 waiting_rate_missing when minutes are charged and the booked class has no rate', async () => {
    mockLoad.mockResolvedValue({ ...CONTEXT, rateEur: null })
    const res = await POST(req(BODY), params)
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('waiting_rate_missing')
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('422 total_too_high when base and waiting go over the cap', async () => {
    mockLoad.mockResolvedValue({ ...CONTEXT, rateEur: 5000 })
    const res = await POST(req({ base_eur: 99999, minutes: [{ kind: 'stop', position: 1, minutes: 30 }] }), params)
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('total_too_high')
  })

  it('404 for an unknown booking, 422 not_gnet for a site booking', async () => {
    install(null)
    expect((await POST(req(BODY), params)).status).toBe(404)
    install({ id: ID, status: 'completed', booking_source: 'online' })
    const res = await POST(req(BODY), params)
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('not_gnet')
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockLoad).not.toHaveBeenCalled()
  })

  it('404 when the context cannot be built, 500 when it cannot be read', async () => {
    mockLoad.mockResolvedValue(null)
    expect((await POST(req(BODY), params)).status).toBe(404)
    mockLoad.mockRejectedValue(new Error('close context read failed'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await POST(req(BODY), params)).status).toBe(500)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('planned: audits the agreed price and the new total, drains after the response, answers total, version and summary', async () => {
    const res = await POST(req({ base_eur: 80, minutes: [] }), params)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, closed_total_eur: 80, version: 1, push: SUMMARY })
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

  it('the audit total is the sum of base and lines', async () => {
    await POST(req(BODY), params)
    expect(audits[0].new_value).toBe('150.00')
  })

  it('old_value is null when no price was agreed', async () => {
    install({ id: ID, status: 'completed', booking_source: 'gnet' }, { agreed_amount_eur: null })
    await POST(req(BODY), params)
    expect(audits[0].old_value).toBeNull()
  })

  it('never writes agreed_amount_eur or any table of its own (D-19)', async () => {
    await POST(req(BODY), params)
    expect(writes).toEqual([])
  })

  it.each(['not_completed', 'exchange_closed', 'already_closing', 'bad_lines', 'not_gnet'])('422 %s from the rule, nothing scheduled', async (reason) => {
    mockRpc.mockResolvedValue({ data: { status: 'refused', reason, version: null, closed_total_eur: null, watchdog_key: null }, error: null })
    const res = await POST(req(BODY), params)
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: reason })
    expect(afterCallbacks).toHaveLength(0)
    expect(audits).toEqual([])
  })

  it('500 when the RPC fails', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'x' } })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await POST(req(BODY), params)).status).toBe(500)
  })

  it('a drain that rejects after the response changes nothing', async () => {
    mockDeliver.mockRejectedValue(new Error('network'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(req(BODY), params)
    expect(res.status).toBe(200)
    await expect(Promise.resolve(afterCallbacks[0]())).resolves.toBeUndefined()
  })

  it('logs no address or coordinate on a failure', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'x' } })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await POST(req(BODY), params)
    const logged = JSON.stringify(spy.mock.calls)
    expect(logged).not.toContain('Hotel Pariz')
    expect(logged).not.toContain('50.08')
  })
})

describe('GET /api/admin/bookings/[id]/gnet-close', () => {
  it('401 and 403 first, nothing read', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    expect((await GET(getReq(), params)).status).toBe(401)
    mockGetAdminUser.mockResolvedValue({ user: null, error: '403' })
    expect((await GET(getReq(), params)).status).toBe(403)
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockLoad).not.toHaveBeenCalled()
  })

  it('400 for a bad booking id', async () => {
    expect((await GET(getReq(), { params: Promise.resolve({ id: 'x' }) })).status).toBe(400)
  })

  it('answers the close context with the stop marks and their positions, never cached', async () => {
    const res = await GET(getReq(), params)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = await res.json()
    expect(body).toEqual(CONTEXT)
    expect(body.stops[0].arrived).toEqual({ at: '2026-12-20T09:50:00Z', lat: 50.08, lng: 14.43, accuracy: 12 })
  })

  it('404 for an unknown booking, 422 not_gnet for a site booking', async () => {
    install(null)
    expect((await GET(getReq(), params)).status).toBe(404)
    install({ id: ID, status: 'completed', booking_source: 'online' })
    const res = await GET(getReq(), params)
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('not_gnet')
    expect(mockLoad).not.toHaveBeenCalled()
  })

  it('500 on a read error, with nothing personal in the log', async () => {
    mockLoad.mockRejectedValue(new Error('close context read failed'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await GET(getReq(), params)).status).toBe(500)
    expect(JSON.stringify(spy.mock.calls)).not.toContain('Hotel Pariz')
  })
})
