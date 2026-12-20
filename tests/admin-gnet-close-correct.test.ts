// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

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

import { POST } from '@/app/api/admin/bookings/[id]/gnet-close-correct/route'
import type { CloseContext } from '@/lib/gnet-close-data'

const ID = '11111111-1111-4111-8111-111111111111'
const params = { params: Promise.resolve({ id: ID }) }
const req = (body: unknown, raw = false) =>
  new Request(`https://rideprestigo.com/api/admin/bookings/${ID}/gnet-close-correct`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw ? (body as string) : JSON.stringify(body),
  })

const NOW = Date.parse('2026-12-25T10:00:00Z')
const CLOSED_AT = '2026-12-21T10:00:00.000Z'
const CONTEXT: CloseContext = {
  bookedClass: 'business',
  classLabel: 'Business',
  rateEur: 12.5,
  baseEur: 100,
  pickup: { scheduledAt: '2026-12-20T09:00:00.000Z', onBoardAt: '2026-12-20T09:40:00Z', freeMinutes: 15, airportMeet: false, waitedMinutes: 40 },
  stops: [{ position: 1, address: 'Hotel Pariz', arrived: null, left: null, markedMinutes: null }],
  versions: [
    { version: 1, createdAt: CLOSED_AT, createdBy: 'office', baseEur: 100, lines: [], totalEur: 100, chip: 'in_force' },
  ],
  inForceVersion: 1,
  correctableUntil: '2027-01-20T10:00:00.000Z',
  exchangeClosedCode: 'CLOSE',
}
const BODY = { base_eur: 100, minutes: [{ kind: 'pickup', minutes: 40 }, { kind: 'stop', position: 1, minutes: 20 }] }

let audits: Array<Record<string, unknown>>
let writes: Array<{ table: string; payload: unknown }>
const SUMMARY = { correctionOpen: true }

function install(booking: Record<string, unknown> | null) {
  mockFrom.mockImplementation((table: string) => {
    if (table === 'booking_edit_audit_log') {
      return { insert: async (rows: Array<Record<string, unknown>>) => { audits.push(rows[0]); return { error: null } } }
    }
    return {
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: booking, error: null }) }) }),
      update: (payload: unknown) => { writes.push({ table, payload }); return { eq: async () => ({ error: null }) } },
    }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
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
      version: 2,
      closed_total_eur: args.p_lines.reduce((s, l) => s + l.amount_eur, args.p_base_eur),
      correctable_until: '2027-01-20T10:00:00.000Z',
      watchdog_key: 'gnet.push:k9',
    },
    error: null,
  }))
  install({ id: ID, status: 'completed', booking_source: 'gnet' })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('POST /api/admin/bookings/[id]/gnet-close-correct', () => {
  it('401 and 403 first, nothing read or called', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    expect((await POST(req(BODY), params)).status).toBe(401)
    mockGetAdminUser.mockResolvedValue({ user: null, error: '403' })
    expect((await POST(req(BODY), params)).status).toBe(403)
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('413 for an oversized body, 400 for a bad id and for broken JSON', async () => {
    const big = new Request(`https://rideprestigo.com/api/admin/bookings/${ID}/gnet-close-correct`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': '999999' },
      body: '{}',
    })
    expect((await POST(big, params)).status).toBe(413)
    expect((await POST(req(BODY), { params: Promise.resolve({ id: 'x' }) })).status).toBe(400)
    expect((await POST(req('{nope', true), params)).status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('rebuilds the lines on the server and calls gnet_close_correct: 200 with version, total, window and summary', async () => {
    const res = await POST(req(BODY), params)
    expect(res.status).toBe(200)
    const [fn, args] = mockRpc.mock.calls[0]
    expect(fn).toBe('gnet_close_correct')
    expect(args.p_booking_id).toBe(ID)
    expect(args.p_base_eur).toBe(100)
    expect(args.p_actor).toBe('office@rideprestigo.com')
    expect(args.p_lines.map((l: { amount_eur: number }) => l.amount_eur)).toEqual([25, 25])
    expect(await res.json()).toEqual({
      ok: true,
      version: 2,
      closed_total_eur: 150,
      correctable_until: '2027-01-20T10:00:00.000Z',
      push: SUMMARY,
    })
  })

  it('audits field gnet_close_correct with "v{version} {total}" and the previous total as old value', async () => {
    await POST(req(BODY), params)
    expect(audits[0]).toMatchObject({
      booking_id: ID,
      field: 'gnet_close_correct',
      old_value: '100.00',
      new_value: 'v2 150.00',
      operator_id: 'admin-1',
    })
  })

  it('drains the correction after the response', async () => {
    await POST(req(BODY), params)
    expect(afterCallbacks).toHaveLength(1)
    expect(mockDeliver).not.toHaveBeenCalled()
    await afterCallbacks[0]()
    expect(mockDeliver).toHaveBeenCalledWith(ID, 'gnet.push:k9', 'after')
  })

  it('a correction can be sent again and again: the route keeps no counter (D-21)', async () => {
    for (let i = 0; i < 5; i += 1) expect((await POST(req(BODY), params)).status).toBe(200)
    expect(mockRpc).toHaveBeenCalledTimes(5)
  })

  it.each([
    [{ ...BODY, total_eur: 999 }],
    [{ ...BODY, amount: 999 }],
    [{ ...BODY, fee: 999 }],
    [{ base_eur: 100, minutes: [{ kind: 'pickup', minutes: 5, amount_eur: 999 }] }],
    [{ minutes: [] }],
    [{ base_eur: 0, minutes: [] }],
    [{ base_eur: 100, minutes: [{ kind: 'pickup', minutes: 481 }] }],
  ])('422 for %j before any database call (D-19)', async (body) => {
    const res = await POST(req(body), params)
    expect(res.status).toBe(422)
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('404 for an unknown booking, 422 not_gnet for a site booking', async () => {
    install(null)
    expect((await POST(req(BODY), params)).status).toBe(404)
    install({ id: ID, status: 'completed', booking_source: 'online' })
    const res = await POST(req(BODY), params)
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('not_gnet')
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('422 not_closed before the RPC when the exchange is open or was closed by another code', async () => {
    for (const code of [null, 'CANCEL', 'NO_SHOW']) {
      mockLoad.mockResolvedValue({ ...CONTEXT, exchangeClosedCode: code, correctableUntil: null })
      const res = await POST(req(BODY), params)
      expect(res.status).toBe(422)
      expect((await res.json()).error).toBe('not_closed')
    }
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('422 window_over before the RPC after 30 days; the very instant of the window is still accepted', async () => {
    mockLoad.mockResolvedValue({ ...CONTEXT, correctableUntil: '2026-12-25T09:59:59.000Z' })
    const late = await POST(req(BODY), params)
    expect(late.status).toBe(422)
    expect((await late.json()).error).toBe('window_over')
    expect(mockRpc).not.toHaveBeenCalled()

    mockLoad.mockResolvedValue({ ...CONTEXT, correctableUntil: '2026-12-25T10:00:00.000Z' })
    expect((await POST(req(BODY), params)).status).toBe(200)
  })

  it.each(['not_closed', 'window_over', 'bad_lines', 'not_gnet'])('422 %s from the rule: nothing audited or scheduled', async (reason) => {
    mockRpc.mockResolvedValue({ data: { status: 'refused', reason, version: null, closed_total_eur: null, watchdog_key: null }, error: null })
    const res = await POST(req(BODY), params)
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: reason })
    expect(afterCallbacks).toHaveLength(0)
    expect(audits).toEqual([])
  })

  it('422 for the line errors of the shared builder: unknown_stop, waiting_rate_missing, duplicate_line', async () => {
    const unknown = await POST(req({ base_eur: 100, minutes: [{ kind: 'stop', position: 4, minutes: 5 }] }), params)
    expect((await unknown.json()).error).toBe('unknown_stop')
    mockLoad.mockResolvedValue({ ...CONTEXT, rateEur: null })
    const noRate = await POST(req(BODY), params)
    expect((await noRate.json()).error).toBe('waiting_rate_missing')
    mockLoad.mockResolvedValue(CONTEXT)
    const dup = await POST(req({ base_eur: 100, minutes: [{ kind: 'pickup', minutes: 1 }, { kind: 'pickup', minutes: 2 }] }), params)
    expect((await dup.json()).error).toBe('duplicate_line')
    expect(mockRpc).not.toHaveBeenCalled()
  })

  describe('IN-04: a correction must not silently drop charged waiting lines', () => {
    const chargedVersion = (over: Record<string, unknown> = {}) => ({
      version: 2,
      createdAt: CLOSED_AT,
      createdBy: 'office',
      baseEur: 100,
      lines: [{ kind: 'pickup' as const, position: null, minutes: 33, chargedMinutes: 18, amountEur: 25 }],
      totalEur: 125,
      chip: 'in_force' as const,
      ...over,
    })
    const rateless = (versions: CloseContext['versions'], inForceVersion: number | null) => ({
      ...CONTEXT,
      rateEur: null,
      versions,
      inForceVersion,
    })

    it('422 waiting_rate_missing when the rate is unset and the version in force has a charged line: nothing is called, audited or drained', async () => {
      mockLoad.mockResolvedValue(rateless([chargedVersion()], 2))
      const res = await POST(req({ base_eur: 100, minutes: [] }), params)
      expect(res.status).toBe(422)
      expect(await res.json()).toEqual({ error: 'waiting_rate_missing' })
      expect(mockRpc).not.toHaveBeenCalled()
      expect(audits).toEqual([])
      expect(afterCallbacks).toHaveLength(0)
      expect(mockDeliver).not.toHaveBeenCalled()
    })

    it('checks the version in force, not an older one', async () => {
      const older = chargedVersion({ version: 1, chip: 'replaced' })
      const inForce = chargedVersion({ version: 2, lines: [{ kind: 'pickup', position: null, minutes: 5, chargedMinutes: 0, amountEur: 0 }], totalEur: 100 })
      mockLoad.mockResolvedValue(rateless([older, inForce], 2))
      expect((await POST(req({ base_eur: 100, minutes: [] }), params)).status).toBe(200)
      // the newest stored version is charged, but the one in force (v1) is not: the one in force is what a correction replaces
      const newestCharged = chargedVersion({ version: 2, chip: 'not_delivered' })
      const inForceZero = { ...inForce, version: 1 }
      mockLoad.mockResolvedValue(rateless([inForceZero, newestCharged], 1))
      expect((await POST(req({ base_eur: 100, minutes: [] }), params)).status).toBe(200)
    })

    it('falls back to the newest stored version when none is in force', async () => {
      mockLoad.mockResolvedValue(rateless([chargedVersion({ version: 1, chip: 'not_delivered' }), chargedVersion({ version: 2, chip: 'not_delivered' })], null))
      const res = await POST(req({ base_eur: 100, minutes: [] }), params)
      expect(res.status).toBe(422)
      expect((await res.json()).error).toBe('waiting_rate_missing')
      expect(mockRpc).not.toHaveBeenCalled()
    })

    it('proceeds (base only, 200) when the version in force has only zero-charged lines or none', async () => {
      const zero = chargedVersion({
        lines: [{ kind: 'pickup', position: null, minutes: 10, chargedMinutes: 0, amountEur: 0 }],
        totalEur: 100,
      })
      mockLoad.mockResolvedValue(rateless([zero], 2))
      expect((await POST(req({ base_eur: 100, minutes: [] }), params)).status).toBe(200)
      mockLoad.mockResolvedValue(rateless([chargedVersion({ lines: [], totalEur: 100 })], 2))
      expect((await POST(req({ base_eur: 100, minutes: [] }), params)).status).toBe(200)
      expect(mockRpc).toHaveBeenCalledTimes(2)
      expect(mockRpc.mock.calls[0][1].p_lines).toEqual([])
    })

    it('does not refuse when the rate is set, even if the version carries charged lines', async () => {
      mockLoad.mockResolvedValue({ ...CONTEXT, versions: [chargedVersion()], inForceVersion: 2 })
      expect((await POST(req(BODY), params)).status).toBe(200)
      expect(mockRpc).toHaveBeenCalledTimes(1)
    })
  })

  it('500 when the RPC fails or the context cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRpc.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'x' } })
    expect((await POST(req(BODY), params)).status).toBe(500)
    mockLoad.mockRejectedValue(new Error('close context read failed'))
    expect((await POST(req(BODY), params)).status).toBe(500)
  })

  it('never writes agreed_amount_eur or closed_total_eur itself (the RPC does)', async () => {
    await POST(req(BODY), params)
    expect(writes).toEqual([])
  })
})
