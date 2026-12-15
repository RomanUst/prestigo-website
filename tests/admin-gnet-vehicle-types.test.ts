import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockGetAdminUser, mockFrom } = vi.hoisted(() => ({
  mockGetAdminUser: vi.fn(),
  mockFrom: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ getAdminUser: mockGetAdminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom }) }))

import { GET, POST } from '@/app/api/admin/gnet/vehicle-types/route'
import * as typeRoute from '@/app/api/admin/gnet/vehicle-types/[type]/route'
import { GNET_VEHICLE_CLASSES } from '@/lib/gnet-admin-schemas'
import { VEHICLE_CLASS_LABELS } from '@/lib/panel-dto'

const BASE = 'https://rideprestigo.com/api/admin/gnet/vehicle-types'
type Row = Record<string, unknown>

const post = (body: unknown, raw?: string) =>
  new Request(BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw ?? JSON.stringify(body),
  })
const patch = (type: string, body: unknown, raw?: string) =>
  new Request(`${BASE}/${type}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: raw ?? JSON.stringify(body),
  })
const del = (type: string) => new Request(`${BASE}/${type}`, { method: 'DELETE' })
const params = (type: string) => ({ params: Promise.resolve({ type }) })

let writes: Array<{ op: string; table: string; payload?: Row; key?: unknown }>

beforeEach(() => {
  vi.clearAllMocks()
  writes = []
  mockGetAdminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
})

describe('GNET_VEHICLE_CLASSES', () => {
  it('equals the dispatched classes of VEHICLE_CLASS_LABELS', () => {
    expect([...GNET_VEHICLE_CLASSES].sort()).toEqual(Object.keys(VEHICLE_CLASS_LABELS).sort())
  })
})

describe('GET /api/admin/gnet/vehicle-types', () => {
  it('401 / 403 before the database is touched', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    expect((await GET()).status).toBe(401)
    mockGetAdminUser.mockResolvedValue({ user: { id: 'u' }, error: '403' })
    expect((await GET()).status).toBe(403)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('200 { vehicleTypes } ordered by gnet_type ascending', async () => {
    const order = vi.fn(async () => ({ data: [{ gnet_type: 'A' }, { gnet_type: 'B' }], error: null }))
    mockFrom.mockImplementation(() => ({ select: () => ({ order }) }))
    const res = await GET()
    expect(res.status).toBe(200)
    expect((await res.json()).vehicleTypes).toHaveLength(2)
    expect(order).toHaveBeenCalledWith('gnet_type', { ascending: true })
  })

  it('500 when the read fails', async () => {
    mockFrom.mockImplementation(() => ({ select: () => ({ order: async () => ({ data: null, error: { message: 'x' } }) }) }))
    const res = await GET()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB read failed' })
  })
})

describe('POST /api/admin/gnet/vehicle-types', () => {
  function installInsert(result: { data: Row | null; error: { code?: string; message: string } | null }) {
    mockFrom.mockImplementation((table: string) => ({
      insert: (payload: Row) => {
        writes.push({ op: 'insert', table, payload })
        return { select: () => ({ single: async () => result }) }
      },
    }))
  }
  const valid = { gnet_type: 'SUV_LUX', vehicle_class: 'business_van', is_exact: false }

  it('401 / 403 / 413 / 400 ordering', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    expect((await POST(post(null, '{bad'))).status).toBe(401)
    mockGetAdminUser.mockResolvedValue({ user: { id: 'u' }, error: '403' })
    expect((await POST(post(valid))).status).toBe(403)
    expect(mockFrom).not.toHaveBeenCalled()

    mockGetAdminUser.mockClear()
    const big = new Request(BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'content-length': '999999' },
      body: JSON.stringify(valid),
    })
    expect((await POST(big)).status).toBe(413)
    expect(mockGetAdminUser).not.toHaveBeenCalled()

    mockGetAdminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
    const res = await POST(post(null, '{bad'))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid JSON' })
  })

  it.each([
    ['lower-case type', { ...valid, gnet_type: 'suv_lux' }],
    ['type with a space', { ...valid, gnet_type: 'SUV LUX' }],
    ['type 51 chars', { ...valid, gnet_type: 'A'.repeat(51) }],
    ['class luxury', { ...valid, vehicle_class: 'luxury' }],
    ['missing is_exact', { gnet_type: 'SUV_LUX', vehicle_class: 'business' }],
    ['is_exact as a string', { ...valid, is_exact: 'true' }],
    ['note 201 chars', { ...valid, note: 'n'.repeat(201) }],
    ['note with a line break', { ...valid, note: 'a\nb' }],
    ['unknown key', { ...valid, created_at: 'x' }],
  ])('422 for %s', async (_label, body) => {
    const res = await POST(post(body))
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('Invalid payload')
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('201 creates a mapping', async () => {
    installInsert({ data: { ...valid, note: null }, error: null })
    const res = await POST(post(valid))
    expect(res.status).toBe(201)
    expect((await res.json()).vehicleType.gnet_type).toBe('SUV_LUX')
    expect(writes[0].table).toBe('gnet_vehicle_types')
    expect(writes[0].payload).toMatchObject(valid)
  })

  it('409 duplicate_type on 23505', async () => {
    installInsert({ data: null, error: { code: '23505', message: 'dup' } })
    const res = await POST(post(valid))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'duplicate_type' })
  })

  it('500 DB insert failed on any other error', async () => {
    installInsert({ data: null, error: { code: '42P01', message: 'boom' } })
    const res = await POST(post(valid))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB insert failed' })
  })
})

describe('PATCH /api/admin/gnet/vehicle-types/[type]', () => {
  function installUpdate(row: Row | null, dbError: unknown = null) {
    mockFrom.mockImplementation((table: string) => ({
      update: (payload: Row) => ({
        eq: (_col: string, key: unknown) => {
          writes.push({ op: 'update', table, payload, key })
          return { select: () => ({ maybeSingle: async () => ({ data: row, error: dbError }) }) }
        },
      }),
    }))
  }

  it('401 / 403 before any parse', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    expect((await typeRoute.PATCH(patch('SUV_LUX', null, '{bad'), params('SUV_LUX'))).status).toBe(401)
    mockGetAdminUser.mockResolvedValue({ user: { id: 'u' }, error: '403' })
    expect((await typeRoute.PATCH(patch('SUV_LUX', { is_exact: true }), params('SUV_LUX'))).status).toBe(403)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('200 updates a mapping', async () => {
    installUpdate({ gnet_type: 'SUV_LUX', is_exact: true })
    const res = await typeRoute.PATCH(patch('SUV_LUX', { is_exact: true }), params('SUV_LUX'))
    expect(res.status).toBe(200)
    expect((await res.json()).vehicleType.is_exact).toBe(true)
    expect(writes[0].key).toBe('SUV_LUX')
    expect(writes[0].payload).toMatchObject({ is_exact: true })
    expect(typeof writes[0].payload?.updated_at).toBe('string')
  })

  it('decodes the path segment', async () => {
    installUpdate({ gnet_type: 'SUV_LUX' })
    await typeRoute.PATCH(patch('SUV%5FLUX', { is_exact: true }), params('SUV%5FLUX'))
    expect(writes[0].key).toBe('SUV_LUX')
  })

  it('400 when the path type fails GNET_TYPE_RE', async () => {
    const res = await typeRoute.PATCH(patch('suv_lux', { is_exact: true }), params('suv_lux'))
    expect(res.status).toBe(400)
    const res2 = await typeRoute.PATCH(patch('%E0%A4%A', { is_exact: true }), params('%E0%A4%A'))
    expect(res2.status).toBe(400)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('400 for invalid JSON', async () => {
    const res = await typeRoute.PATCH(patch('SUV_LUX', null, '{bad'), params('SUV_LUX'))
    expect(res.status).toBe(400)
  })

  it.each([
    ['gnet_type in the body (immutable key)', { gnet_type: 'OTHER' }],
    ['empty body', {}],
    ['bad class', { vehicle_class: 'luxury' }],
    ['is_exact as a string', { is_exact: 'yes' }],
  ])('422 for %s', async (_label, body) => {
    const res = await typeRoute.PATCH(patch('SUV_LUX', body), params('SUV_LUX'))
    expect(res.status).toBe(422)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('404 for an unknown type', async () => {
    installUpdate(null)
    const res = await typeRoute.PATCH(patch('NOPE', { is_exact: true }), params('NOPE'))
    expect(res.status).toBe(404)
  })

  it('500 DB update failed on a database error', async () => {
    installUpdate(null, { message: 'boom' })
    const res = await typeRoute.PATCH(patch('SUV_LUX', { is_exact: true }), params('SUV_LUX'))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB update failed' })
  })
})

describe('DELETE /api/admin/gnet/vehicle-types/[type]', () => {
  function installDelete(rows: Row[] | null, dbError: unknown = null) {
    mockFrom.mockImplementation((table: string) => ({
      delete: () => ({
        eq: (_col: string, key: unknown) => {
          writes.push({ op: 'delete', table, key })
          return { select: async () => ({ data: rows, error: dbError }) }
        },
      }),
    }))
  }

  it('401 / 403 before the database is touched, no body needed', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    expect((await typeRoute.DELETE(del('SUV_LUX'), params('SUV_LUX'))).status).toBe(401)
    mockGetAdminUser.mockResolvedValue({ user: { id: 'u' }, error: '403' })
    expect((await typeRoute.DELETE(del('SUV_LUX'), params('SUV_LUX'))).status).toBe(403)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('200 { ok: true } when a row was removed', async () => {
    installDelete([{ gnet_type: 'SUV_LUX' }])
    const res = await typeRoute.DELETE(del('SUV_LUX'), params('SUV_LUX'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(writes[0]).toMatchObject({ op: 'delete', table: 'gnet_vehicle_types', key: 'SUV_LUX' })
  })

  it('404 when nothing was deleted', async () => {
    installDelete([])
    const res = await typeRoute.DELETE(del('NOPE'), params('NOPE'))
    expect(res.status).toBe(404)
  })

  it('400 when the path type fails GNET_TYPE_RE', async () => {
    const res = await typeRoute.DELETE(del('bad type'), params('bad type'))
    expect(res.status).toBe(400)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('500 DB delete failed on a database error', async () => {
    installDelete(null, { message: 'boom' })
    const res = await typeRoute.DELETE(del('SUV_LUX'), params('SUV_LUX'))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB delete failed' })
  })
})
