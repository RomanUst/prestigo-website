// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { mockGetAdminUser, mockFrom, mockRpc } = vi.hoisted(() => ({
  mockGetAdminUser: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ getAdminUser: mockGetAdminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom, rpc: mockRpc }) }))

import { GET as getOne } from '@/app/api/admin/gnet/exchange-log/[id]/route'

const xid = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`

type Row = Record<string, unknown>
type Call = { method: string; args: unknown[] }
type Query = { table: string; calls: Call[] }

let tables: Record<string, Row[]>
let queries: Query[]
let fails: (query: Query) => boolean

const columnsOf = (query: Query) =>
  String(query.calls.find((c) => c.method === 'select')?.args[0] ?? '')
    .split(',')
    .map((c) => c.trim())

const has = (query: Query, method: string, column?: string) =>
  query.calls.some((c) => c.method === method && (column === undefined || c.args[0] === column))

/** Filters by eq / is / in, orders and limits as asked and returns the selected columns only. The keyset expression of
 *  or() is not evaluated: the tests assert its exact text. */
function respond(query: Query) {
  if (fails(query)) return { data: null, error: { code: 'XX001', message: 'database text quoting a value' } }
  let rows = [...(tables[query.table] ?? [])]
  for (const { method, args } of query.calls) {
    const column = args[0] as string
    if (method === 'eq' || method === 'is') rows = rows.filter((r) => (r[column] ?? null) === args[1])
    if (method === 'in') rows = rows.filter((r) => (args[1] as unknown[]).includes(r[column]))
  }
  const orders = query.calls.filter((c) => c.method === 'order')
  rows.sort((a, b) => {
    for (const { args } of orders) {
      const column = args[0] as string
      const x = String(a[column])
      const y = String(b[column])
      if (x !== y) {
        const ascending = (args[1] as { ascending?: boolean } | undefined)?.ascending !== false
        return (x < y ? -1 : 1) * (ascending ? 1 : -1)
      }
    }
    return 0
  })
  const limit = query.calls.find((c) => c.method === 'limit')?.args[0] as number | undefined
  if (limit !== undefined) rows = rows.slice(0, limit)
  const columns = columnsOf(query)
  const data = rows.map((r) => Object.fromEntries(columns.map((c) => [c, r[c] ?? null])))
  if (has(query, 'maybeSingle')) return { data: data[0] ?? null, error: null }
  return { data, error: null }
}

function makeQuery(table: string) {
  const query: Query = { table, calls: [] }
  queries.push(query)
  const builder: Record<string, unknown> = {
    then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(respond(query)).then(resolve, reject),
  }
  for (const method of ['select', 'eq', 'is', 'in', 'order', 'limit', 'or', 'filter', 'maybeSingle']) {
    builder[method] = (...args: unknown[]) => {
      query.calls.push({ method, args })
      return builder
    }
  }
  return builder
}

let logged: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.clearAllMocks()
  queries = []
  tables = {}
  fails = () => false
  mockFrom.mockImplementation(makeQuery)
  mockGetAdminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
  logged = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  logged.mockRestore()
})

// == One exchange with its bodies =====================================================================================

describe('GET /api/admin/gnet/exchange-log/[id]', () => {
  const one = (id: string = xid(1)) =>
    getOne(new Request(`https://rideprestigo.com/api/admin/gnet/exchange-log/${id}`), {
      params: Promise.resolve({ id }),
    })

  const stored = (over: Row = {}): Row => ({
    id: xid(1),
    message: 'Booking created',
    request_body: { transactionId: 'T1', passengers: [{ firstName: 'Jan' }] },
    response_body: { success: true },
    ...over,
  })

  const view = async (over: Row) => {
    tables.gnet_exchange_log = [stored(over)]
    return (await one()).json()
  }

  it('401 without a session, before anything is read', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    const res = await one()
    expect(res.status).toBe(401)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('403 for a signed-in user without the admin flag, before anything is read', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '403' })
    const res = await one()
    expect(res.status).toBe(403)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('400 for an id that is not a uuid', async () => {
    const res = await one('abc')
    expect(res.status).toBe(400)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('404 for an unknown row', async () => {
    tables.gnet_exchange_log = [stored()]
    const res = await one(xid(2))
    expect(res.status).toBe(404)
  })

  it('returns both bodies as they are stored, for the one row, and nothing else', async () => {
    tables.gnet_exchange_log = [stored(), stored({ id: xid(2), request_body: { other: true } })]
    const res = await one()
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(await res.json()).toEqual({
      request: { state: 'json', value: { transactionId: 'T1', passengers: [{ firstName: 'Jan' }] } },
      answer: { state: 'json', value: { success: true } },
    })
    expect(queries).toHaveLength(1)
    expect(queries[0].calls.filter((c) => c.method === 'eq').map((c) => c.args)).toEqual([['id', xid(1)]])
    expect(columnsOf(queries[0])).toEqual(['request_body', 'response_body', 'message'])
  })

  it('says none for a body that is not there', async () => {
    expect(await view({ response_body: null })).toMatchObject({ answer: { state: 'none' } })
  })

  it('says too_large with the byte count for the truncation marker', async () => {
    const body = await view({ request_body: { truncated: true, bytes: 70000 } })
    expect(body.request).toEqual({ state: 'too_large', bytes: 70000 })
  })

  it('says erased on both sides for an erased row', async () => {
    expect(await view({ message: null, request_body: null, response_body: null })).toEqual({
      request: { state: 'erased' },
      answer: { state: 'erased' },
    })
  })

  it('gives markup and script text back as the same data', async () => {
    const hostile = {
      note: '<script>alert(1)</script>',
      link: 'javascript:alert(1)',
      '<img src=x onerror=alert(1)>': '"\'&',
    }
    const body = await view({ request_body: hostile, response_body: '<html>Bad gateway</html>' })
    expect(body.request).toEqual({ state: 'json', value: hostile })
    expect(JSON.stringify(body.request.value)).toBe(JSON.stringify(hostile))
    expect(body.answer).toEqual({ state: 'json', value: '<html>Bad gateway</html>' })
  })

  it('has no header, token or credential field in the answer', async () => {
    const body = await view({})
    expect(Object.keys(body)).toEqual(['request', 'answer'])
  })

  it('answers 500 and logs the row id and the code only when the read fails', async () => {
    fails = () => true
    const res = await one()
    expect(res.status).toBe(500)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(await res.json()).toEqual({ error: 'DB read failed' })
    expect(logged.mock.calls).toEqual([[`[admin/gnet-exchange-log:one] read failed id=${xid(1)} code=XX001`]])
  })
})
