import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockGetAdminUser, mockFrom } = vi.hoisted(() => ({
  mockGetAdminUser: vi.fn(),
  mockFrom: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ getAdminUser: mockGetAdminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom }) }))

import { GET, POST } from '@/app/api/admin/gnet/partners/route'

const URL_ = 'https://rideprestigo.com/api/admin/gnet/partners'
const post = (body: unknown, raw?: string) =>
  new Request(URL_, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw ?? JSON.stringify(body),
  })

type Row = Record<string, unknown>
let inserts: Array<{ table: string; payload: Row }>

function installList(rows: Row[] | null, dbError: unknown = null) {
  mockFrom.mockImplementation(() => ({
    select: () => ({ order: async () => ({ data: rows, error: dbError }) }),
  }))
}

function installInsert(result: { data: Row | null; error: { code?: string; message: string } | null }) {
  mockFrom.mockImplementation((table: string) => ({
    insert: (payload: Row) => {
      inserts.push({ table, payload })
      return { select: () => ({ single: async () => result }) }
    },
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  inserts = []
  mockGetAdminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
})

describe('GET /api/admin/gnet/partners', () => {
  it('401 without an admin session, before the database is touched', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    const res = await GET()
    expect(res.status).toBe(401)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('403 for a non-admin user', async () => {
    mockGetAdminUser.mockResolvedValue({ user: { id: 'u' }, error: '403' })
    const res = await GET()
    expect(res.status).toBe(403)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('200 { partners } with to_review first, then newest first', async () => {
    installList([
      { id: 'a', review_state: 'reviewed', created_at: '2026-12-10T00:00:00Z' },
      { id: 'b', review_state: 'to_review', created_at: '2026-12-01T00:00:00Z' },
      { id: 'c', review_state: 'reviewed', created_at: '2026-12-12T00:00:00Z' },
      { id: 'd', review_state: 'to_review', created_at: '2026-12-05T00:00:00Z' },
    ])
    const res = await GET()
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.partners.map((p: Row) => p.id)).toEqual(['d', 'b', 'c', 'a'])
  })

  it('500 when the read fails', async () => {
    installList(null, { message: 'boom' })
    const res = await GET()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB read failed' })
  })
})

describe('POST /api/admin/gnet/partners', () => {
  it('401 / 403 before any parse or database call', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    expect((await POST(post({ account_number: 'A', name: 'N' }))).status).toBe(401)
    mockGetAdminUser.mockResolvedValue({ user: { id: 'u' }, error: '403' })
    expect((await POST(post({ account_number: 'A', name: 'N' }))).status).toBe(403)
    // invalid JSON with no session still answers 401, not 400
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    expect((await POST(post(null, '{not json'))).status).toBe(401)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('413 from enforceMaxBody before auth', async () => {
    const req = new Request(URL_, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'content-length': '999999' },
      body: JSON.stringify({ account_number: 'A', name: 'N' }),
    })
    const res = await POST(req)
    expect(res.status).toBe(413)
    expect(mockGetAdminUser).not.toHaveBeenCalled()
  })

  it('400 for invalid JSON', async () => {
    const res = await POST(post(null, '{not json'))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid JSON' })
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it.each([
    ['missing name', { account_number: 'ACME-1' }],
    ['missing account number', { name: 'Acme' }],
    ['account number with a line break', { account_number: 'AC\nME', name: 'Acme' }],
    ['account number 101 chars', { account_number: 'x'.repeat(101), name: 'Acme' }],
    ['name with a line break', { account_number: 'A', name: 'Ac\r\nme' }],
    ['bad email', { account_number: 'A', name: 'Acme', contact_email: 'not-an-email' }],
    ['phone too long', { account_number: 'A', name: 'Acme', contact_phone: '1'.repeat(51) }],
    ['note too long', { account_number: 'A', name: 'Acme', note: 'n'.repeat(1001) }],
    ['unknown key review_state', { account_number: 'A', name: 'Acme', review_state: 'to_review' }],
    ['unknown key source', { account_number: 'A', name: 'Acme', source: 'auto' }],
  ])('422 for %s', async (_label, body) => {
    const res = await POST(post(body))
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('Invalid payload')
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('201 trims the account number and stores reviewed / admin', async () => {
    installInsert({
      data: { id: 'p1', account_number: 'ACME-1', name: 'Acme', review_state: 'reviewed', source: 'admin' },
      error: null,
    })
    const res = await POST(post({ account_number: '  ACME-1 ', name: ' Acme ', contact_email: '' }))
    expect(res.status).toBe(201)
    expect((await res.json()).partner.id).toBe('p1')
    expect(inserts).toHaveLength(1)
    expect(inserts[0].table).toBe('gnet_partners')
    expect(inserts[0].payload).toMatchObject({
      account_number: 'ACME-1',
      name: 'Acme',
      contact_email: null,
      review_state: 'reviewed',
      source: 'admin',
    })
  })

  it('409 duplicate_account on Postgres 23505', async () => {
    installInsert({ data: null, error: { code: '23505', message: 'duplicate key' } })
    const res = await POST(post({ account_number: 'ACME-1', name: 'Acme' }))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'duplicate_account' })
  })

  it('500 DB insert failed for any other database error', async () => {
    installInsert({ data: null, error: { code: '42P01', message: 'boom' } })
    const res = await POST(post({ account_number: 'ACME-1', name: 'Acme' }))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB insert failed' })
  })
})
