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
import { GET as getPage } from '@/app/api/admin/gnet/exchange-log/route'
import { TOO_LARGE_MARKER_KEY } from '@/lib/gnet-exchange-log'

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
    const body = await view({ request_body: { [TOO_LARGE_MARKER_KEY]: true, bytes: 70000 } })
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

// == The paged log ====================================================================================================

const BOOKING_A = '11111111-1111-4111-8111-111111111111'
const BOOKING_B = '22222222-2222-4222-8222-222222222222'

/** Row n is one second older than row n - 1, so the newest row is number 1. */
const logRow = (n: number, over: Row = {}): Row => ({
  id: xid(n),
  booking_id: BOOKING_A,
  transaction_id: `T${n}`,
  direction: 'in',
  kind: 'new',
  http_status: 200,
  success: true,
  message: 'Booking created',
  request_body: { passenger: 'Jan Novak' },
  response_body: { success: true },
  created_at: `2026-12-22T10:${String(59 - Math.floor(n / 60)).padStart(2, '0')}:${String(59 - (n % 60)).padStart(2, '0')}.000000+00:00`,
  ...over,
})

const cursorOf = (at: string, id: string) => Buffer.from(`${at}|${id}`, 'utf8').toString('base64url')

describe('GET /api/admin/gnet/exchange-log', () => {
  const list = (params: Record<string, string> = {}) =>
    getPage(new Request(`https://rideprestigo.com/api/admin/gnet/exchange-log?${new URLSearchParams(params)}`))

  const logQueries = () => queries.filter((q) => q.table === 'gnet_exchange_log')
  const pageQuery = () => logQueries()[0]
  const callsOf = (query: Query, method: string) => query.calls.filter((c) => c.method === method).map((c) => c.args)
  const allCalls = (method: string) => queries.flatMap((q) => callsOf(q, method))

  beforeEach(() => {
    tables = {
      gnet_exchange_log: [logRow(1), logRow(2), logRow(3)],
      bookings: [
        { id: BOOKING_A, booking_reference: 'PRG-A' },
        { id: BOOKING_B, booking_reference: 'PRG-B' },
      ],
    }
  })

  it.each([
    ['401', 401],
    ['403', 403],
  ])('%s before any read', async (error, status) => {
    mockGetAdminUser.mockResolvedValue({ user: null, error })
    const res = await list({ tx: 'T1' })
    expect(res.status).toBe(status)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('reads the newest rows by time then id, 51 of them, without a filter', async () => {
    const res = await list()
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(callsOf(pageQuery(), 'order')).toEqual([
      ['created_at', { ascending: false }],
      ['id', { ascending: false }],
    ])
    expect(callsOf(pageQuery(), 'limit')).toEqual([[51]])
    for (const method of ['or', 'filter', 'eq']) expect(callsOf(pageQuery(), method)).toEqual([])
    expect(callsOf(pageQuery(), 'is')).toEqual([])
  })

  it('returns { rows, nextCursor } with the list fields and the booking reference, and no body', async () => {
    const res = await list()
    const text = await res.text()
    expect(text).not.toContain('Jan Novak')
    const body = JSON.parse(text)
    expect(Object.keys(body)).toEqual(['rows', 'nextCursor'])
    expect(body.rows[0]).toEqual({
      id: xid(1),
      at: '2026-12-22T10:59:58.000000+00:00',
      direction: 'in',
      kind: 'new',
      transactionId: 'T1',
      httpStatus: 200,
      success: true,
      message: 'Booking created',
      erased: false,
      bookingReference: 'PRG-A',
    })
    expect(body.nextCursor).toBeNull()
    for (const query of queries) {
      expect(columnsOf(query)).not.toContain('request_body')
      expect(columnsOf(query)).not.toContain('response_body')
      expect(columnsOf(query)).not.toContain('*')
    }
  })

  it('reads the booking references of the page with one query on its booking ids', async () => {
    tables.gnet_exchange_log = [logRow(1), logRow(2, { booking_id: null }), logRow(3, { booking_id: BOOKING_B }), logRow(4)]
    const body = await (await list()).json()
    expect(body.rows.map((r: Row) => r.bookingReference)).toEqual(['PRG-A', null, 'PRG-B', 'PRG-A'])
    const bookingReads = queries.filter((q) => q.table === 'bookings')
    expect(bookingReads).toHaveLength(1)
    expect(callsOf(bookingReads[0], 'in')).toEqual([['id', [BOOKING_A, BOOKING_B]]])
  })

  it('reads no booking when no row of the page has one', async () => {
    tables.gnet_exchange_log = [logRow(1, { booking_id: null })]
    await list()
    expect(queries.filter((q) => q.table === 'bookings')).toEqual([])
  })

  it('marks an erased row', async () => {
    tables.gnet_exchange_log = [logRow(1), logRow(2, { message: null, request_body: null, response_body: null })]
    const body = await (await list()).json()
    expect(body.rows.map((r: Row) => r.erased)).toEqual([false, true])
  })

  it('answers an empty page for an empty log, with one read', async () => {
    tables.gnet_exchange_log = []
    expect(await (await list()).json()).toEqual({ rows: [], nextCursor: null })
    expect(queries).toHaveLength(1)
  })

  it('sends 50 rows and a cursor of the last one when a 51st exists', async () => {
    tables.gnet_exchange_log = Array.from({ length: 51 }, (_, i) => logRow(i + 1))
    const body = await (await list()).json()
    expect(body.rows).toHaveLength(50)
    expect(body.rows[49].id).toBe(xid(50))
    expect(body.nextCursor).toBe(cursorOf(body.rows[49].at, xid(50)))
    expect(body.nextCursor).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  it('gives no cursor for exactly 50 rows', async () => {
    tables.gnet_exchange_log = Array.from({ length: 50 }, (_, i) => logRow(i + 1))
    const body = await (await list()).json()
    expect(body.rows).toHaveLength(50)
    expect(body.nextCursor).toBeNull()
  })

  it('writes the keyset filter with the decoded time and id, double-quoted', async () => {
    const at = '2026-12-22T10:59:09.123456+00:00'
    const res = await list({ cursor: cursorOf(at, xid(50)) })
    expect(res.status).toBe(200)
    expect(allCalls('or')).toEqual([[`created_at.lt."${at}",and(created_at.eq."${at}",id.lt."${xid(50)}")`]])
    expect(callsOf(pageQuery(), 'limit')).toEqual([[51]])
  })

  it.each([
    ['is empty', ''],
    ['is not base64url', '!!!'],
    ['has no separator', Buffer.from('2026-12-22T10:00:00Z', 'utf8').toString('base64url')],
    ['has no time', cursorOf('yesterday', xid(1))],
    ['has no uuid', cursorOf('2026-12-22T10:00:00.000000+00:00', 'abc')],
    ['carries filter syntax in the time', cursorOf('2026-12-22T10:00:00Z",id.neq."0', xid(1))],
    ['carries filter syntax after the id', cursorOf('2026-12-22T10:00:00Z', `${xid(1)}"),or(id.neq."0`)],
  ])('answers 400 before any query when the cursor %s', async (_name, cursor) => {
    const res = await list({ cursor })
    expect(res.status).toBe(400)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(await res.json()).toEqual({ error: 'Invalid cursor' })
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it.each([
    'a,b.c(d)',
    'T,1.booking_id.eq.x),or(id.neq."0"',
    "quo'te\"d",
    '*%_\\',
  ])('searches %s as the argument of eq and puts it in no filter string', async (value) => {
    tables.gnet_exchange_log = [logRow(1, { transaction_id: value }), logRow(2)]
    const res = await list({ tx: `  ${value}  `, cursor: cursorOf('2026-12-22T10:59:59.000000+00:00', xid(1)) })
    expect(res.status).toBe(200)
    expect(callsOf(pageQuery(), 'eq')).toEqual([['transaction_id', value]])
    expect(allCalls('or').flat().join()).not.toContain(value)
    expect(allCalls('filter')).toEqual([])
    expect((await res.json()).rows.map((r: Row) => r.id)).toEqual([xid(1)])
  })

  it('applies no transaction filter for a blank search', async () => {
    await list({ tx: '   ' })
    expect(callsOf(pageQuery(), 'eq')).toEqual([])
  })

  it('takes 200 characters and refuses 201 before any query', async () => {
    expect((await list({ tx: 'x'.repeat(200) })).status).toBe(200)
    queries = []
    mockFrom.mockClear()
    const res = await list({ tx: 'x'.repeat(201) })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid transaction id' })
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('keeps only rows without a booking for unlinked=1', async () => {
    tables.gnet_exchange_log = [logRow(1), logRow(2, { booking_id: null })]
    const body = await (await list({ unlinked: '1' })).json()
    expect(callsOf(pageQuery(), 'is')).toEqual([['booking_id', null]])
    expect(body.rows.map((r: Row) => r.id)).toEqual([xid(2)])
  })

  it.each(['0', 'true', ''])('ignores unlinked=%s', async (unlinked) => {
    await list({ unlinked })
    expect(callsOf(pageQuery(), 'is')).toEqual([])
  })

  it.each([
    ['page', (q: Query) => q.table === 'gnet_exchange_log' && has(q, 'limit')],
    ['erased', (q: Query) => has(q, 'in', 'id') && q.table === 'gnet_exchange_log'],
    ['bookings', (q: Query) => q.table === 'bookings'],
  ])('answers 500 and logs the code only when the %s read fails', async (part, failing) => {
    fails = failing
    const res = await list({ tx: 'T1' })
    expect(res.status).toBe(500)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(await res.json()).toEqual({ error: 'DB read failed' })
    expect(logged.mock.calls).toEqual([[`[admin/gnet-exchange-log:${part}] read failed code=XX001`]])
  })
})
