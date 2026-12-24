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
// Plan 17 (WR-05, UWR-02, T-99-58): the press names the events it confirms.

const ID = '11111111-1111-4111-8111-111111111111'
const EVENT_IDS = ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']
const URL_ = `https://rideprestigo.com/api/admin/bookings/${ID}/gnet-change-reviewed`
const params = (id = ID) => ({ params: Promise.resolve({ id }) })
const req = (init: RequestInit = {}) =>
  new Request(URL_, { method: 'POST', body: JSON.stringify({ eventIds: EVENT_IDS }), ...init })
/** A body with its length header, as a browser sends it: the size limit reads that header. */
const sized = (body: string) => req({ body, headers: { 'content-length': String(Buffer.byteLength(body)) } })
const uuid = (n: number) => `${String(n).padStart(8, '0')}-2222-4222-8222-222222222222`
const RPC_ARGS = { p_booking_id: ID, p_operator_id: 'admin-1', p_event_ids: EVENT_IDS }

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
  it('401 without an admin session, before the body or anything else is read', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    const request = req()
    const res = await POST(request, params())
    expect(res.status).toBe(401)
    expect(request.bodyUsed).toBe(false)
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('403 for a non-admin, before the body is read', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '403' })
    const request = req()
    const res = await POST(request, params())
    expect(res.status).toBe(403)
    expect(request.bodyUsed).toBe(false)
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('413 for a body over 5 KB, before the admin check', async () => {
    const res = await POST(req({ headers: { 'content-length': '5001' }, body: 'x' }), params())
    expect(res.status).toBe(413)
    expect(mockGetAdminUser).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it.each([
    ['text that is not JSON', 'eventIds='],
    ['an empty body', ''],
  ])('400 for %s, before the booking is read', async (_name, body) => {
    const res = await POST(req({ body }), params())
    expect(res.status).toBe(400)
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it.each<[string, unknown]>([
    ['no eventIds', {}],
    ['an empty list', { eventIds: [] }],
    ['101 entries', { eventIds: Array.from({ length: 101 }, (_, i) => uuid(i)) }],
    ['an entry that is not a uuid', { eventIds: [EVENT_IDS[0], 'abc'] }],
    ['an entry that is not a string', { eventIds: [7] }],
    ['a value that is not a list', { eventIds: EVENT_IDS[0] }],
    ['a second key', { eventIds: EVENT_IDS, p_operator_id: 'other' }],
    ['a list instead of an object', EVENT_IDS],
    ['null', null],
  ])('422 for %s, before the booking is read', async (_name, body) => {
    const res = await POST(sized(JSON.stringify(body)), params())
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('Invalid payload')
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('takes a full list of 100 events: the size limit does not cut it off', async () => {
    const eventIds = Array.from({ length: 100 }, (_, i) => uuid(i))
    const res = await POST(sized(JSON.stringify({ eventIds })), params())
    expect(res.status).toBe(200)
    expect(mockRpc).toHaveBeenCalledWith('gnet_partner_mark_reviewed', { ...RPC_ARGS, p_event_ids: eventIds })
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

  it('calls the audited RPC once with the session operator id and the listed events, and answers the fresh summary', async () => {
    const res = await POST(req(), params())
    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(mockRpc).toHaveBeenCalledWith('gnet_partner_mark_reviewed', RPC_ARGS)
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

  it('500 review_failed on an RPC error, with only the booking id and the error code in the log', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'secret detail' } })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(req(), params())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'review_failed' })
    expect(mockSummary).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledTimes(1)
    const line = log.mock.calls[0].map(String).join(' ')
    expect(line).toContain(ID)
    expect(line).toContain('42501')
    expect(line).not.toContain('secret detail')
  })

  it('takes the operator only from the session: a body that names one is refused', async () => {
    const forged = sized(JSON.stringify({ eventIds: EVENT_IDS, operator_id: 'other' }))
    const res = await POST(forged, params())
    expect(res.status).toBe(422)
    expect(mockRpc).not.toHaveBeenCalled()
  })
})
