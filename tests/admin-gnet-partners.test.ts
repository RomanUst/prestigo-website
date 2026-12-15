import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockGetAdminUser, mockFrom } = vi.hoisted(() => ({
  mockGetAdminUser: vi.fn(),
  mockFrom: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ getAdminUser: mockGetAdminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom }) }))

import { GET, POST } from '@/app/api/admin/gnet/partners/route'
import * as idRoute from '@/app/api/admin/gnet/partners/[id]/route'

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

describe('PATCH /api/admin/gnet/partners/[id]', () => {
  const ID = '11111111-1111-4111-8111-111111111111'
  const params = (id: string = ID) => ({ params: Promise.resolve({ id }) })
  const patch = (body: unknown, raw?: string) =>
    new Request(`${URL_}/${ID}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: raw ?? JSON.stringify(body),
    })
  const PATCH = idRoute.PATCH

  let updates: Array<{ table: string; payload: Row; id: unknown }>

  function installUpdate(row: Row | null, dbError: unknown = null) {
    updates = []
    mockFrom.mockImplementation((table: string) => ({
      update: (payload: Row) => ({
        eq: (_col: string, id: unknown) => {
          updates.push({ table, payload, id })
          return { select: () => ({ maybeSingle: async () => ({ data: row, error: dbError }) }) }
        },
      }),
    }))
  }

  it('exports PATCH and nothing that deletes a partner', () => {
    expect(typeof idRoute.PATCH).toBe('function')
    expect('DELETE' in idRoute).toBe(false)
    expect('PUT' in idRoute).toBe(false)
  })

  it('401 / 403 before any parse or database call', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    expect((await PATCH(patch(null, '{not json'), params())).status).toBe(401)
    mockGetAdminUser.mockResolvedValue({ user: { id: 'u' }, error: '403' })
    expect((await PATCH(patch({ review_state: 'reviewed' }), params())).status).toBe(403)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('413 from enforceMaxBody before auth', async () => {
    const req = new Request(`${URL_}/${ID}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'content-length': '999999' },
      body: '{}',
    })
    expect((await PATCH(req, params())).status).toBe(413)
    expect(mockGetAdminUser).not.toHaveBeenCalled()
  })

  it('400 for a non-uuid id', async () => {
    const res = await PATCH(patch({ review_state: 'reviewed' }), params('not-a-uuid'))
    expect(res.status).toBe(400)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('400 for invalid JSON', async () => {
    const res = await PATCH(patch(null, '{not json'), params())
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid JSON' })
  })

  it('200 marks a partner reviewed and refreshes updated_at', async () => {
    installUpdate({ id: ID, review_state: 'reviewed' })
    const res = await PATCH(patch({ review_state: 'reviewed' }), params())
    expect(res.status).toBe(200)
    expect((await res.json()).partner).toMatchObject({ id: ID, review_state: 'reviewed' })
    expect(updates).toHaveLength(1)
    expect(updates[0].table).toBe('gnet_partners')
    expect(updates[0].id).toBe(ID)
    expect(updates[0].payload.review_state).toBe('reviewed')
    expect(typeof updates[0].payload.updated_at).toBe('string')
  })

  it('200 edits name and contact email', async () => {
    installUpdate({ id: ID, name: 'New name', contact_email: 'ops@example.com' })
    const res = await PATCH(patch({ name: ' New name ', contact_email: 'ops@example.com' }), params())
    expect(res.status).toBe(200)
    expect(updates[0].payload).toMatchObject({ name: 'New name', contact_email: 'ops@example.com' })
  })

  it.each([
    ['account_number (immutable)', { account_number: 'X' }],
    ['empty body', {}],
    ['review_state back to to_review', { review_state: 'to_review' }],
    ['source', { source: 'auto' }],
    ['name with a line break', { name: 'a\nb' }],
    ['bad email', { contact_email: 'nope' }],
  ])('422 for %s', async (_label, body) => {
    const res = await PATCH(patch(body), params())
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('Invalid payload')
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('404 for an unknown id', async () => {
    installUpdate(null)
    const res = await PATCH(patch({ review_state: 'reviewed' }), params())
    expect(res.status).toBe(404)
  })

  it('500 DB update failed on a database error', async () => {
    installUpdate(null, { message: 'boom' })
    const res = await PATCH(patch({ review_state: 'reviewed' }), params())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'DB update failed' })
  })
})
