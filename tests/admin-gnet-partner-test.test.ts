// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { mockGetAdminUser, mockFrom, mockRpc } = vi.hoisted(() => ({
  mockGetAdminUser: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ getAdminUser: mockGetAdminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom, rpc: mockRpc }) }))

import { GET, POST } from '@/app/api/admin/gnet/partners/[id]/test/route'
import { partnerPatchSchema } from '@/lib/gnet-admin-schemas'

// Phase 100 plan 16 (D-03; T-100-70, T-100-71, T-100-72, T-100-74): the Test sender switch of one GNet partner.
// GET previews what the switch would do, POST sets it; both only through the functions of migration 121.
// Plan 37 (WR-02, SIN-09): POST { restore: true } gives a wrongly marked sender its reservations back as real, and the
// switch answers how many reservations are test.
// The restore body carries the partner's account number; the route compares it with the stored one before any call.

const ID = '11111111-1111-4111-8111-111111111111'
const URL_ = `https://rideprestigo.com/api/admin/gnet/partners/${ID}/test`
const params = (id = ID) => ({ params: Promise.resolve({ id }) })
const getReq = () => new Request(URL_)
const postReq = (init: RequestInit = {}) =>
  new Request(URL_, { method: 'POST', body: JSON.stringify({ is_test: true }), ...init })
/** A body with its length header, as a browser sends it: the size limit reads that header. */
const oversized = () => postReq({ headers: { 'content-length': '2000000' }, body: 'x' })

const PREVIEW = {
  status: 'ok',
  is_service_record: false,
  is_test: false,
  reservations_total: 5,
  reservations_to_mark: 4,
  with_real_driver_count: 1,
  with_real_driver: [{ reference: 'PRG-1', status: 'assigned', pickup_date: '2027-01-05' }],
  reservations_to_restore: 1,
  with_test_driver_count: 1,
}

let errorSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.clearAllMocks()
  mockGetAdminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
  mockRpc.mockResolvedValue({ data: PREVIEW, error: null })
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

function nothingTouched() {
  expect(mockRpc).not.toHaveBeenCalled()
  expect(mockFrom).not.toHaveBeenCalled()
}

describe('GET /api/admin/gnet/partners/[id]/test (preview)', () => {
  it.each([
    ['401', 401],
    ['403', 403],
  ])('%s from the admin guard, before anything is read', async (error, status) => {
    mockGetAdminUser.mockResolvedValue({ user: null, error })
    const res = await GET(getReq(), params())
    expect(res.status).toBe(status)
    nothingTouched()
  })

  it('400 for an id that is not a uuid', async () => {
    const res = await GET(getReq(), params('not-a-uuid'))
    expect(res.status).toBe(400)
    nothingTouched()
  })

  it('calls gnet_partner_test_preview with the partner id and answers the counts and the list', async () => {
    const res = await GET(getReq(), params())
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(mockRpc).toHaveBeenCalledWith('gnet_partner_test_preview', { p_partner_id: ID })
    expect(mockFrom).not.toHaveBeenCalled()
    expect(await res.json()).toEqual({
      isServiceRecord: false,
      isTest: false,
      reservationsTotal: 5,
      reservationsToMark: 4,
      withRealDriverCount: 1,
      withRealDriver: [{ reference: 'PRG-1', status: 'assigned', pickupDate: '2027-01-05' }],
      reservationsToRestore: 1,
      withTestDriverCount: 1,
    })
  })

  it('answers 0 for the two new counts when the database answer has no such keys', async () => {
    const { reservations_to_restore: _r, with_test_driver_count: _d, ...older } = PREVIEW
    mockRpc.mockResolvedValue({ data: older, error: null })
    const res = await GET(getReq(), params())
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ reservationsTotal: 5, reservationsToRestore: 0, withTestDriverCount: 0 })
  })

  it('gives every missing or malformed field a default', async () => {
    mockRpc.mockResolvedValue({
      data: { status: 'ok', reservations_total: 'many', with_real_driver: [null, { reference: 7 }] },
      error: null,
    })
    const res = await GET(getReq(), params())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      isServiceRecord: false,
      isTest: false,
      reservationsTotal: 0,
      reservationsToMark: 0,
      withRealDriverCount: 0,
      withRealDriver: [
        { reference: '', status: '', pickupDate: '' },
        { reference: '', status: '', pickupDate: '' },
      ],
      reservationsToRestore: 0,
      withTestDriverCount: 0,
    })
  })

  it('copies named fields only: no client name, phone, e-mail or address leaves the route (T-100-74)', async () => {
    mockRpc.mockResolvedValue({
      data: {
        ...PREVIEW,
        client_name: 'Jan Novak',
        with_real_driver: [
          {
            ...PREVIEW.with_real_driver[0],
            client_first_name: 'Jan',
            client_phone: '+420123456789',
            client_email: 'jan@example.com',
            origin_address: 'Vaclavske namesti 1',
          },
        ],
      },
      error: null,
    })
    const res = await GET(getReq(), params())
    const text = await res.text()
    for (const secret of ['Jan', '+420123456789', 'jan@example.com', 'Vaclavske', 'client_']) {
      expect(text).not.toContain(secret)
    }
  })

  it('404 when the function finds no partner', async () => {
    mockRpc.mockResolvedValue({ data: { status: 'not_found' }, error: null })
    const res = await GET(getReq(), params())
    expect(res.status).toBe(404)
  })

  it.each([
    ['an unknown status', { status: 'something' }],
    ['no answer at all', null],
  ])('500 for %s', async (_name, data) => {
    mockRpc.mockResolvedValue({ data, error: null })
    const res = await GET(getReq(), params())
    expect(res.status).toBe(500)
    expect(errorSpy).toHaveBeenCalledTimes(1)
  })

  it('500 on a database error, logging one line with the tag, the partner id and the code only', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: '42883', message: 'function with secret text' } })
    const res = await GET(getReq(), params())
    expect(res.status).toBe(500)
    expect(errorSpy).toHaveBeenCalledTimes(1)
    const line = errorSpy.mock.calls[0].join(' ')
    expect(line).toContain('[admin/gnet/partners/[id]/test.GET]')
    expect(line).toContain(ID)
    expect(line).toContain('42883')
    expect(line).not.toContain('secret text')
    expect(await res.text()).not.toContain('secret text')
  })
})

describe('POST /api/admin/gnet/partners/[id]/test (switch)', () => {
  beforeEach(() => {
    mockRpc.mockResolvedValue({ data: { status: 'on', marked: 4, test_total: 4 }, error: null })
  })

  it.each([
    ['401', 401],
    ['403', 403],
  ])('%s from the admin guard, before the body is read (T-100-70)', async (error, status) => {
    mockGetAdminUser.mockResolvedValue({ user: null, error })
    const request = postReq()
    const res = await POST(request, params())
    expect(res.status).toBe(status)
    expect(request.bodyUsed).toBe(false)
    nothingTouched()
  })

  it('401, not 413, for an oversized body without a session: auth comes before the body cap', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    const res = await POST(oversized(), params())
    expect(res.status).toBe(401)
    nothingTouched()
  })

  it('413 for an oversized body from an admin', async () => {
    const res = await POST(oversized(), params())
    expect(res.status).toBe(413)
    expect(res.headers.get('cache-control')).toBe('no-store')
    nothingTouched()
  })

  it('400 for an id that is not a uuid', async () => {
    const res = await POST(postReq(), params('1; drop'))
    expect(res.status).toBe(400)
    nothingTouched()
  })

  it.each([
    ['text that is not JSON', 'is_test=true'],
    ['an empty body', ''],
  ])('400 for %s', async (_name, body) => {
    const res = await POST(postReq({ body }), params())
    expect(res.status).toBe(400)
    nothingTouched()
  })

  it.each([
    ['an empty object', {}],
    ['a string flag', { is_test: 'true' }],
    ['a null flag', { is_test: null }],
    ['an array', [true]],
    ['an extra confirm key', { is_test: true, confirm: true }],
    ['a forged p_actor (T-100-71)', { is_test: true, p_actor: 'someone-else' }],
    ['a forged actor', { is_test: true, actor: 'someone-else' }],
    ['a forged operator', { is_test: true, operator: 'someone-else' }],
    ['restore false', { restore: false }],
    ['a restore as a string', { restore: 'true' }],
    ['a restore together with the switch', { restore: true, is_test: false }],
    ['a restore with a forged actor', { restore: true, actor: 'someone-else' }],
    ['a restore with a forged p_actor', { restore: true, p_actor: 'someone-else' }],
    ['a restore with the right number and a forged actor', { restore: true, accountNumber: 'ACC-BOT', actor: 'x' }],
    ['a restore whose account number is not a string', { restore: true, accountNumber: 7 }],
  ])('422 for %s, and the function is never called', async (_name, body) => {
    const res = await POST(postReq({ body: JSON.stringify(body) }), params())
    expect(res.status).toBe(422)
    nothingTouched()
  })

  it('turns the flag on with the operator id of the session', async () => {
    const res = await POST(postReq(), params())
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(mockRpc).toHaveBeenCalledWith('gnet_partner_set_test', {
      p_partner_id: ID,
      p_is_test: true,
      p_actor: 'admin-1',
    })
    expect(mockFrom).not.toHaveBeenCalled()
    expect(await res.json()).toEqual({ status: 'on', marked: 4, testTotal: 4 })
  })

  it('answers the true total when the switch is repeated and marks nothing (SIN-09)', async () => {
    mockRpc.mockResolvedValue({ data: { status: 'on', marked: 0, test_total: 23 }, error: null })
    const res = await POST(postReq(), params())
    expect(await res.json()).toEqual({ status: 'on', marked: 0, testTotal: 23 })
  })

  it.each([
    ['no test_total', { status: 'on', marked: 4 }],
    ['a test_total that is not a number', { status: 'on', marked: 4, test_total: '4' }],
  ])('answers testTotal 0 for %s', async (_name, data) => {
    mockRpc.mockResolvedValue({ data, error: null })
    const res = await POST(postReq(), params())
    expect(await res.json()).toEqual({ status: 'on', marked: 4, testTotal: 0 })
  })

  it('turns the flag off', async () => {
    mockRpc.mockResolvedValue({ data: { status: 'off', marked: 0 }, error: null })
    const res = await POST(postReq({ body: JSON.stringify({ is_test: false }) }), params())
    expect(res.status).toBe(200)
    expect(mockRpc).toHaveBeenCalledWith('gnet_partner_set_test', {
      p_partner_id: ID,
      p_is_test: false,
      p_actor: 'admin-1',
    })
    expect(await res.json()).toEqual({ status: 'off', marked: 0, testTotal: 0 })
  })

  it('422 service_record for the service record', async () => {
    mockRpc.mockResolvedValue({ data: { status: 'service_record', marked: 0 }, error: null })
    const res = await POST(postReq(), params())
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'service_record' })
  })

  it('404 for an unknown partner', async () => {
    mockRpc.mockResolvedValue({ data: { status: 'not_found', marked: 0 }, error: null })
    const res = await POST(postReq(), params())
    expect(res.status).toBe(404)
  })

  it.each([
    ['invalid', { status: 'invalid', marked: 0 }],
    ['an unknown status', { status: 'maybe' }],
    ['no answer at all', null],
  ])('500 for %s', async (_name, data) => {
    mockRpc.mockResolvedValue({ data, error: null })
    const res = await POST(postReq(), params())
    expect(res.status).toBe(500)
    expect(errorSpy).toHaveBeenCalledTimes(1)
  })

  it('500 on a database error, logging one line with the tag, the partner id and the code only', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: '57014', message: 'canceled with secret text' } })
    const res = await POST(postReq(), params())
    expect(res.status).toBe(500)
    expect(errorSpy).toHaveBeenCalledTimes(1)
    const line = errorSpy.mock.calls[0].join(' ')
    expect(line).toContain('[admin/gnet/partners/[id]/test.POST]')
    expect(line).toContain(ID)
    expect(line).toContain('57014')
    expect(line).not.toContain('secret text')
    expect(await res.text()).not.toContain('secret text')
  })
})

describe('POST /api/admin/gnet/partners/[id]/test { restore: true } (WR-02)', () => {
  const restoreBody = { restore: true, accountNumber: 'ACC-BOT' }
  const restoreReq = (init: RequestInit = {}) => postReq({ body: JSON.stringify(restoreBody), ...init })
  const mockSelect = vi.fn()
  const mockEq = vi.fn()
  const mockMaybeSingle = vi.fn()
  /** What the server reads for this partner: its stored account number. */
  const stored = (data: unknown, error: unknown = null) => mockMaybeSingle.mockResolvedValue({ data, error })
  const answer = (data: unknown) => mockRpc.mockResolvedValue({ data, error: null })

  beforeEach(() => {
    answer({ status: 'restored', restored: 4 })
    mockFrom.mockReturnValue({ select: mockSelect })
    mockSelect.mockReturnValue({ eq: mockEq })
    mockEq.mockReturnValue({ maybeSingle: mockMaybeSingle })
    stored({ account_number: 'ACC-BOT' })
  })

  it.each([
    ['401', 401],
    ['403', 403],
  ])('%s from the admin guard, before the body is read (T-100-149)', async (error, status) => {
    mockGetAdminUser.mockResolvedValue({ user: null, error })
    const request = restoreReq()
    const res = await POST(request, params())
    expect(res.status).toBe(status)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(request.bodyUsed).toBe(false)
    nothingTouched()
  })

  it('400 for an id that is not a uuid', async () => {
    const res = await POST(restoreReq(), params('not-a-uuid'))
    expect(res.status).toBe(400)
    expect(res.headers.get('cache-control')).toBe('no-store')
    nothingTouched()
  })

  it('reads the stored account number of that partner, then calls gnet_partner_restore_real once', async () => {
    const res = await POST(restoreReq(), params())
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(mockRpc).toHaveBeenCalledWith('gnet_partner_restore_real', { p_partner_id: ID, p_actor: 'admin-1' })
    expect(mockFrom.mock.calls).toEqual([['gnet_partners']])
    expect(mockSelect).toHaveBeenCalledWith('account_number')
    expect(mockEq).toHaveBeenCalledWith('id', ID)
    expect(mockMaybeSingle.mock.invocationCallOrder[0]).toBeLessThan(mockRpc.mock.invocationCallOrder[0])
    expect(await res.json()).toEqual({ status: 'restored', restored: 4 })
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('accepts the number with surrounding spaces', async () => {
    const res = await POST(restoreReq({ body: JSON.stringify({ restore: true, accountNumber: '  ACC-BOT ' }) }), params())
    expect(res.status).toBe(200)
    expect(mockRpc).toHaveBeenCalledTimes(1)
  })

  /** Refused by the route itself: 422, one fixed code, and the function is never called. */
  async function refused(body: unknown) {
    const res = await POST(restoreReq({ body: JSON.stringify(body) }), params())
    expect(res.status).toBe(422)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ error: 'account_number_mismatch' })
    expect(mockRpc).not.toHaveBeenCalled()
  }

  it.each([
    ['no account number', { restore: true }],
    ['an empty one', { restore: true, accountNumber: '' }],
    ['spaces only', { restore: true, accountNumber: '   ' }],
    ['a wrong one', { restore: true, accountNumber: 'ACC-OTHER' }],
    ['another letter case', { restore: true, accountNumber: 'acc-bot' }],
    ['a part of it', { restore: true, accountNumber: 'ACC-BO' }],
    ['more than it', { restore: true, accountNumber: 'ACC-BOT-2' }],
  ])('422 account_number_mismatch for %s, before any function call', async (_name, body) => {
    await refused(body)
  })

  it.each([
    ['no account number sent', { restore: true }],
    ['an empty one', { restore: true, accountNumber: '' }],
    ['the dash the edit form shows', { restore: true, accountNumber: '-' }],
    ['the word null', { restore: true, accountNumber: 'null' }],
  ])('a partner without an account number cannot be restored: %s', async (_name, body) => {
    stored({ account_number: null })
    await refused(body)
  })

  it('404 for an unknown partner, before any function call', async () => {
    stored(null)
    const res = await POST(restoreReq(), params())
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'Partner not found' })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('500 when the account number cannot be read: no function call, the code only in the log', async () => {
    stored(null, { code: '57014', message: 'canceled with secret text' })
    const res = await POST(restoreReq(), params())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB read failed' })
    expect(mockRpc).not.toHaveBeenCalled()
    expect(errorSpy.mock.calls).toEqual([
      [`[admin/gnet/partners/[id]/test.POST] restore read failed partner=${ID} code=57014`],
    ])
  })

  it.each([
    ['still_test', { status: 'still_test', restored: 0 }, 409, { error: 'still_test' }],
    [
      'test_driver_assigned',
      { status: 'test_driver_assigned', restored: 0, with_test_driver: 2 },
      409,
      { error: 'test_driver_assigned', withTestDriver: 2 },
    ],
    [
      'test_driver_assigned without a number',
      { status: 'test_driver_assigned', restored: 0 },
      409,
      { error: 'test_driver_assigned', withTestDriver: 0 },
    ],
    ['service_record', { status: 'service_record', restored: 0 }, 422, { error: 'service_record' }],
    ['not_found', { status: 'not_found', restored: 0 }, 404, { error: 'Partner not found' }],
  ])('maps %s', async (_name, data, status, body) => {
    answer(data)
    const res = await POST(restoreReq(), params())
    expect(res.status).toBe(status)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual(body)
  })

  it.each([
    ['invalid', { status: 'invalid', restored: 0 }],
    ['an unknown status', { status: 'secret text' }],
    ['the answer of the switch', { status: 'on', marked: 4 }],
    ['no answer at all', null],
  ])('500 for %s, one log line with a fixed code', async (_name, data) => {
    answer(data)
    const res = await POST(restoreReq(), params())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB update failed' })
    expect(errorSpy.mock.calls).toEqual([
      [`[admin/gnet/partners/[id]/test.POST] restore failed partner=${ID} code=unexpected_answer`],
    ])
  })

  it('500 on a database error (also: the function does not exist yet), logging the code only', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'no function with secret text' } })
    const res = await POST(restoreReq(), params())
    expect(res.status).toBe(500)
    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(errorSpy.mock.calls).toEqual([
      [`[admin/gnet/partners/[id]/test.POST] restore failed partner=${ID} code=PGRST202`],
    ])
    expect(await res.text()).not.toContain('secret text')
  })
})

describe('the generic partner save stays closed to the flag (T-100-72)', () => {
  it.each([[{ is_test: true }], [{ name: 'Acme', is_test: true }], [{ name: 'Acme', is_test: false }]])(
    'partnerPatchSchema refuses %o',
    (body) => {
      expect(partnerPatchSchema.safeParse(body).success).toBe(false)
    },
  )
})
