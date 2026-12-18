import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const { mockGetAdminUser, mockFrom, mockRpc } = vi.hoisted(() => ({
  mockGetAdminUser: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ getAdminUser: mockGetAdminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom, rpc: mockRpc }) }))

import { PATCH } from '@/app/api/admin/bookings/[id]/notes/route'

const ID = '11111111-1111-4111-8111-111111111111'
const params = { params: Promise.resolve({ id: ID }) }
const req = (body: unknown, raw?: string) =>
  new Request(`https://rideprestigo.com/api/admin/bookings/${ID}/notes`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: raw ?? JSON.stringify(body),
  })

const BODY = 'Gate code 1234'
const valid = (over: Record<string, unknown> = {}) => ({ scope: 'driver', visible_to_driver: false, body: BODY, ...over })

let tables: string[]

// Only the bookings read goes through from(); the note flag and its audit row go through one rpc call (WR-10).
function install(opts: {
  booking?: Record<string, unknown> | null
  bookingError?: { message: string } | null
  rpc?: { data: unknown; error: { code?: string; message: string } | null } | (() => never)
}) {
  const booking = opts.booking === undefined ? { id: ID, booking_source: 'gnet' } : opts.booking
  mockFrom.mockImplementation((table: string) => {
    tables.push(table)
    const chain: Record<string, unknown> = {}
    for (const op of ['select', 'eq']) chain[op] = () => chain
    chain.maybeSingle = async () => ({ data: booking, error: opts.bookingError ?? null })
    return chain
  })
  const r = opts.rpc ?? { data: { status: 'updated', old_value: 'on', new_value: 'off' }, error: null }
  mockRpc.mockImplementation(async () => {
    if (typeof r === 'function') return r()
    return r
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  tables = []
  mockGetAdminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
})

describe('PATCH /api/admin/bookings/[id]/notes', () => {
  it('switches a driver note off through one rpc call and answers 200', async () => {
    install({})
    const res = await PATCH(req(valid()), params)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, scope: 'driver', stop_position: null, visible_to_driver: false })
    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(mockRpc).toHaveBeenCalledWith('admin_set_note_visibility', {
      p_booking_id: ID,
      p_scope: 'driver',
      p_stop_position: null,
      p_expected_body: BODY,
      p_visible: false,
      p_operator_id: 'admin-1',
    })
    // no separate write to the notes or the audit log: the function writes both in one transaction (WR-10)
    expect(tables).toEqual(['bookings'])
  })

  it('sends the stop position for a stop note and p_stop_position null for any other scope', async () => {
    install({})
    await PATCH(req(valid({ scope: 'stop', stop_position: 2, visible_to_driver: true })), params)
    expect(mockRpc.mock.calls[0][1]).toMatchObject({ p_scope: 'stop', p_stop_position: 2, p_visible: true })
    await PATCH(req(valid({ scope: 'trip' })), params)
    expect(mockRpc.mock.calls[1][1]).toMatchObject({ p_scope: 'trip', p_stop_position: null })
  })

  it('an unchanged answer is a 200 carrying the stored value', async () => {
    install({ rpc: { data: { status: 'unchanged', visible_to_driver: true }, error: null } })
    const res = await PATCH(req(valid({ visible_to_driver: true })), params)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, scope: 'driver', stop_position: null, visible_to_driver: true })
  })

  it('a stop note answer echoes the stop position', async () => {
    install({})
    const res = await PATCH(req(valid({ scope: 'stop', stop_position: 3 })), params)
    expect(await res.json()).toMatchObject({ success: true, scope: 'stop', stop_position: 3, visible_to_driver: false })
  })

  it('404 note_not_found when the function finds no such switchable note', async () => {
    install({ rpc: { data: { status: 'not_found' }, error: null } })
    const res = await PATCH(req(valid()), params)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'note_not_found' })
  })

  it('409 note_changed when the stored text differs from the text the office saw (CR-01)', async () => {
    install({ rpc: { data: { status: 'changed' }, error: null } })
    const res = await PATCH(req(valid({ visible_to_driver: true })), params)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'note_changed' })
  })

  it('an rpc error answers 500 and logs the code only, never the note text', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    install({ rpc: { data: null, error: { code: '23514', message: `audit failed for ${BODY}` } } })
    const res = await PATCH(req(valid()), params)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB update failed' })
    const logged = JSON.stringify(spy.mock.calls)
    expect(logged).toContain('23514')
    expect(logged).not.toContain(BODY)
    spy.mockRestore()
  })

  it('a thrown rpc answers 500', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    install({ rpc: () => { throw new Error(`boom ${BODY}`) } })
    const res = await PATCH(req(valid()), params)
    expect(res.status).toBe(500)
    expect(JSON.stringify(spy.mock.calls)).not.toContain(BODY)
    spy.mockRestore()
  })

  it.each([[null], [{}], [{ status: 'weird' }]])('an unknown rpc answer %j is a 500', async (data) => {
    install({ rpc: { data, error: null } })
    const res = await PATCH(req(valid()), params)
    expect(res.status).toBe(500)
  })

  it('a body of 16 000 bytes passes the size guard, a larger one is refused before any auth call', async () => {
    install({})
    const ok = new Request(`https://rideprestigo.com/api/admin/bookings/${ID}/notes`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'content-length': '16000' },
      body: JSON.stringify(valid()),
    })
    expect((await PATCH(ok, params)).status).toBe(200)
    mockGetAdminUser.mockClear()
    mockFrom.mockClear()
    const big = new Request(`https://rideprestigo.com/api/admin/bookings/${ID}/notes`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'content-length': '16001' },
      body: JSON.stringify(valid()),
    })
    const res = await PATCH(big, params)
    expect(res.status).toBe(413)
    expect(mockGetAdminUser).not.toHaveBeenCalled()
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).toHaveBeenCalledTimes(1)
  })

  describe('refusals answer before any write', () => {
    it('401 without an admin session, before anything is read', async () => {
      mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
      const res = await PATCH(req(valid()), params)
      expect(res.status).toBe(401)
      expect(mockFrom).not.toHaveBeenCalled()
      expect(mockRpc).not.toHaveBeenCalled()
    })

    it('403 for a signed-in non-admin, before anything is read', async () => {
      mockGetAdminUser.mockResolvedValue({ user: null, error: '403' })
      const res = await PATCH(req(valid()), params)
      expect(res.status).toBe(403)
      expect(mockFrom).not.toHaveBeenCalled()
      expect(mockRpc).not.toHaveBeenCalled()
    })

    it('the admin guard runs before the id and the body are looked at', async () => {
      mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
      const res = await PATCH(req(null, '{not json'), { params: Promise.resolve({ id: 'x' }) })
      expect(res.status).toBe(401)
    })

    it('400 for an id that is not a uuid', async () => {
      install({})
      const res = await PATCH(req(valid()), { params: Promise.resolve({ id: 'x' }) })
      expect(res.status).toBe(400)
      expect(mockFrom).not.toHaveBeenCalled()
      expect(mockRpc).not.toHaveBeenCalled()
    })

    it('400 for malformed JSON', async () => {
      install({})
      const res = await PATCH(req(null, '{not json'), params)
      expect(res.status).toBe(400)
      expect(mockFrom).not.toHaveBeenCalled()
      expect(mockRpc).not.toHaveBeenCalled()
    })

    it.each([
      ['affiliate', valid({ scope: 'affiliate', visible_to_driver: true })],
      ['name_sign', valid({ scope: 'name_sign', visible_to_driver: true })],
      ['an unknown scope', valid({ scope: 'nope', visible_to_driver: true })],
      ['stop without a position', valid({ scope: 'stop', visible_to_driver: true })],
      ['trip with a position', valid({ scope: 'trip', stop_position: 1, visible_to_driver: true })],
      ['stop position 0', valid({ scope: 'stop', stop_position: 0, visible_to_driver: true })],
      ['stop position 21', valid({ scope: 'stop', stop_position: 21, visible_to_driver: true })],
      ['a non-boolean switch', valid({ visible_to_driver: 'yes' })],
      ['a missing switch', { scope: 'driver', body: BODY }],
      ['a missing body', { scope: 'driver', visible_to_driver: false }],
      ['an empty body', valid({ body: '' })],
      ['a body over 4000 characters', valid({ body: 'x'.repeat(4001) })],
      ['a non-string body', valid({ body: 42 })],
    ])('422 for %s', async (_name, body) => {
      install({})
      const res = await PATCH(req(body), params)
      expect(res.status).toBe(422)
      expect(mockFrom).not.toHaveBeenCalled()
      expect(mockRpc).not.toHaveBeenCalled()
    })

    it('a body of exactly 4000 characters passes the schema', async () => {
      install({})
      const res = await PATCH(req(valid({ body: 'x'.repeat(4000) })), params)
      expect(res.status).toBe(200)
    })

    it('422 not_gnet for a site booking', async () => {
      install({ booking: { id: ID, booking_source: 'online' } })
      const res = await PATCH(req(valid()), params)
      expect(res.status).toBe(422)
      expect(await res.json()).toEqual({ error: 'not_gnet' })
      expect(mockRpc).not.toHaveBeenCalled()
    })

    it('404 for an unknown booking', async () => {
      install({ booking: null })
      const res = await PATCH(req(valid()), params)
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'booking_not_found' })
      expect(mockRpc).not.toHaveBeenCalled()
    })

    it('500 when the booking read fails, with no rpc call', async () => {
      install({ booking: null, bookingError: { message: 'down' } })
      const res = await PATCH(req(valid()), params)
      expect(res.status).toBe(500)
      expect(mockRpc).not.toHaveBeenCalled()
    })
  })
})

describe('CSRF for the notes route', () => {
  // The route has no Origin check of its own: middleware enforces it for every /api/admin mutation, and a missing
  // Origin is refused too (strict list). Lock that the prefix stays in both lists.
  const source = readFileSync(join(process.cwd(), 'middleware.ts'), 'utf8')
  const list = (name: string) => source.slice(source.indexOf(`const ${name}`), source.indexOf(']', source.indexOf(`const ${name}`)))

  it('/api/admin is in the CSRF protected and the strict (Origin required) lists, and PATCH is a mutation method', () => {
    expect(list('CSRF_PROTECTED_PREFIXES')).toContain("'/api/admin'")
    expect(list('CSRF_STRICT_ORIGIN_REQUIRED')).toContain("'/api/admin'")
    expect(source).toMatch(/MUTATION_METHODS = new Set\(\[[^\]]*'PATCH'/)
  })
})
